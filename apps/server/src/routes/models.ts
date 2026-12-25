import { batchSchema, LIMITS, modelSchema } from "@strata/core";
import type { ChangeRequest, ChangeResponse } from "@strata/core";
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { HttpError } from "../errors.ts";
import { readBody } from "../security.ts";
import type { ModelStore } from "../store/modelStore.ts";

const SUMMARY_LIMIT = 200;

// Part of a model's ETag, or a browser would go on showing the copy it kept from before an update of the app.
// Raise it whenever the response with a model gains, loses or changes a field.
const MODEL_SHAPE = 2;

const idSchema = z.uuid().toLowerCase();

const duplicateSchema = modelSchema.pick({ name: true });

const changeSchema: z.ZodType<ChangeRequest> = z.strictObject({
  batchId: z.uuid(),
  sessionId: z.uuid(),
  summary: z
    .string()
    .max(SUMMARY_LIMIT)
    // Postgres stores neither.
    .refine((value) => !value.includes("\0") && value.isWellFormed(), "Remove the unreadable characters."),
  operations: batchSchema,
  expectedRevision: z.int().nonnegative().optional(),
});

const noSuchModel = () => new HttpError(404, "not-found", "There is no such model.");

function modelId(c: Context): string {
  const id = idSchema.safeParse(c.req.param("id"));
  if (!id.success) throw noSuchModel();
  return id.data;
}

async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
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
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new HttpError(400, "malformed", `${issue?.path.join(".") || "request"}: ${issue?.message}`);
  }
  return parsed.data;
}

/** Whether an If-None-Match header names the tag. Compression marks tags as weak, which changes nothing here. */
const names = (header: string | undefined, tag: string) =>
  header?.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === tag) ?? false;

export function modelRoutes(store: ModelStore): Hono {
  return new Hono()
    .get("/models", async (c) => c.json(await store.list()))
    .get("/trash", async (c) => c.json(await store.listTrash()))
    .post("/models", async (c) => c.json(await store.create(await parseBody(c, modelSchema)), 201))
    .get("/models/:id", async (c) => {
      const model = await store.get(modelId(c));
      if (!model) throw noSuchModel();
      // Not the revision alone, which a restored backup comes to again with other contents.
      const tag = `"${MODEL_SHAPE}-${model.document.revision}-${model.updatedAt.getTime()}"`;
      c.header("ETag", tag);
      // Kept by the browser, but checked against the server before each use.
      c.header("Cache-Control", "no-cache");
      return names(c.req.header("if-none-match"), tag) ? c.body(null, 304) : c.json(model.document);
    })
    .post("/models/:id/changes", async (c) => {
      const id = modelId(c);
      const result = await store.change(id, await parseBody(c, changeSchema));
      switch (result.status) {
        case "applied":
          return c.json<ChangeResponse>({ revision: result.revision, effects: result.effects });
        case "stale":
          throw new HttpError(409, "stale", `The model has changed and is now at revision ${result.revision}.`);
        case "invalid":
          throw new HttpError(422, result.error.code, result.error.message, result.error.index);
        case "not-found":
          throw noSuchModel();
      }
    })
    .post("/models/:id/duplicate", async (c) => {
      const id = modelId(c);
      const { name } = await parseBody(c, duplicateSchema);
      const copy = await store.duplicate(id, name);
      if (!copy) throw noSuchModel();
      return c.json(copy, 201);
    })
    .delete("/models/:id", async (c) => {
      if (!(await store.trash(modelId(c)))) throw noSuchModel();
      return c.body(null, 204);
    })
    .post("/trash/:id/restore", async (c) => {
      if (!(await store.restore(modelId(c)))) throw noSuchModel();
      return c.body(null, 204);
    });
}
