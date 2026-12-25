// What went wrong, in the few kinds the app can say something about, read from what either provider sends.
import { APICallError, InvalidResponseDataError, NoOutputGeneratedError, RetryError } from "ai";
import type { Failure, FailureKind } from "./client.ts";

interface Details {
  statusCode?: number;
  type?: string;
  code?: unknown;
  message?: string;
  /** Where Anthropic says more, such as which limit was reached. */
  details?: { error_code?: unknown };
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
    details: sent?.details,
  };
}

function parsed(body: string | undefined): Details | undefined {
  try {
    return (JSON.parse(body ?? "") as { error?: Details }).error;
  } catch {
    return undefined;
  }
}

function kindOf({ statusCode, type, code, message = "", details }: Details): FailureKind {
  const names = [type, code, details?.error_code].join(" ");
  if (/insufficient_quota|billing_error|spend_limit/.test(names) || statusCode === 402) return "credit";
  // A limit the key's owner set says so in words alone.
  if (/credit balance|reached your specified .*usage limits/i.test(message)) return "credit";
  if (/context_length_exceeded|request_too_large/.test(names) || statusCode === 413) return "too-long";
  if (/prompt is too long|maximum context length|context window/i.test(message)) return "too-long";
  if (/content_filter|content_policy/.test(names)) return "refused";
  if (/authentication_error|permission_error|invalid_api_key/.test(names) || statusCode === 401 || statusCode === 403) {
    return "key";
  }
  if (/rate_limit|overloaded/.test(names) || [429, 503, 529].includes(statusCode ?? 0)) return "busy";
  if (statusCode === 502 || statusCode === 504) return "unreachable";
  // An unknown model, or an address that has no such path.
  if (statusCode === 404) return "no-model";
  return "failed";
}

/** A name such as an error's type, and nothing that could be a sentence with something said in it. */
const isName = (value: unknown): value is string => typeof value === "string" && /^[a-z_0-9.-]{1,64}$/i.test(value);

/** Whether the answer's stream ended or broke without an end, which each part of the SDK says in its own way. */
function isCutOff(error: unknown): boolean {
  if (NoOutputGeneratedError.isInstance(error)) return true;
  return InvalidResponseDataError.isInstance(error) && /without a finish reason/.test(error.message);
}

export function failureOf(error: unknown): Failure {
  if (isCutOff(error)) return { kind: "failed", code: "cut-off" };
  const details = detailsOf(error);
  // A call that got no status never reached anyone.
  const last = RetryError.isInstance(error) ? error.lastError : error;
  if (APICallError.isInstance(last) && last.statusCode === undefined) return { kind: "unreachable" };

  const { statusCode } = details;
  // A status of success tells of the answer's start alone: the connection was lost after it.
  if (statusCode !== undefined && statusCode >= 200 && statusCode < 300) return { kind: "failed", code: "cut-off" };
  const code = statusCode ?? [details.code, details.type].find(isName);
  return { kind: kindOf(details), ...(code !== undefined && { code }) };
}
