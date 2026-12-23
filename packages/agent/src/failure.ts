// What went wrong, in the few kinds the app can say something about, read from what either provider sends.
import { APICallError, RetryError } from "ai";
import type { Failure, FailureKind } from "./client.ts";

interface Details {
  statusCode?: number;
  type?: string;
  code?: unknown;
  message?: string;
}

/** What an error of the SDK, of a provider's stream or of a server's own says about itself. */
function detailsOf(error: unknown): Details {
  if (RetryError.isInstance(error)) return detailsOf(error.lastError);
  if (typeof error !== "object" || error === null) return {};
  const own = error as Details & { responseBody?: string; data?: unknown };
  // The body of a refused request, or the error an event in the stream carried.
  const data = own.data as { error?: Details } & Details;
  const sent = data?.error ?? data ?? (APICallError.isInstance(error) ? parsed(own.responseBody) : undefined);
  return {
    ...own,
    message: own.message,
    type: sent?.type ?? own.type,
    code: sent?.code ?? own.code,
  };
}

function parsed(body: string | undefined): Details | undefined {
  try {
    return (JSON.parse(body ?? "") as { error?: Details }).error;
  } catch {
    return undefined;
  }
}

function kindOf({ statusCode, type, code, message = "" }: Details): FailureKind {
  const names = [type, code].join(" ");
  if (/insufficient_quota|billing_error/.test(names) || statusCode === 402 || /credit balance/i.test(message)) {
    return "credit";
  }
  if (/context_length_exceeded|request_too_large/.test(names) || statusCode === 413) return "too-long";
  if (/prompt is too long|maximum context length|context window/i.test(message)) return "too-long";
  if (/content_filter|content_policy/.test(names)) return "refused";
  if (/authentication_error|permission_error|invalid_api_key/.test(names) || statusCode === 401 || statusCode === 403) {
    return "key";
  }
  if (/rate_limit|overloaded/.test(names) || [429, 503, 529].includes(statusCode ?? 0)) return "busy";
  if (statusCode === 502 || statusCode === 504) return "unreachable";
  return "failed";
}

/** A name such as an error's type, and nothing that could be a sentence with something said in it. */
const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z_0-9.-]{1,64}$/i.test(value);

export function failureOf(error: unknown): Failure {
  const details = detailsOf(error);
  // A call that got no status never reached anyone.
  const last = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(last) && last.statusCode === undefined) return { kind: "unreachable" };

  const code = details.statusCode ?? [details.code, details.type].find(isName);
  return { kind: kindOf(details), ...(code !== undefined && { code }) };
}
