// What the routes read from a request, and refuse in the same words.
import { LIMITS } from "@strata/core";
import type { Context } from "hono";
import { z } from "zod";
import { HttpError } from "../errors.ts";
import { readBody } from "../security.ts";

const idSchema = z.uuid().toLowerCase();

export const noSuchModel = () => new HttpError(404, "not-found", "There is no such model.");

/** The id of the model that the address names. */
export function modelId(c: Context): string {
  const id = idSchema.safeParse(c.req.param("id"));
  if (!id.success) throw noSuchModel();
  return id.data;
}

// Enough for any place and reason, and short of what a request could put in them, such as all its own key names.
const LONGEST_REFUSAL = 200;

/** The first thing wrong with what was sent, and where, in a few words. */
export function firstWrong(error: z.ZodError): string {
  const [issue] = error.issues;
  return `${issue?.path.join(".") || "request"}: ${issue?.message}`.slice(0, LONGEST_REFUSAL);
}

/** The request's body, if it is of the schema and no larger than a request may be. */
export async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  // Reading fails only if the client leaves or garbles the upload, which is no fault of the server's to log. Nor of the
  // request's: 408 asks for it to be sent again.
  const text = await readBody(c.req.raw, LIMITS.requestBytes).catch(() => {
    throw new HttpError(408, "cut-off", "The request was cut off.");
  });
  if (text === null) throw new HttpError(413, "too-large", "The request is larger than 32 MB.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HttpError(400, "malformed", "The request is not valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new HttpError(400, "malformed", firstWrong(parsed.error));
  return parsed.data;
}
