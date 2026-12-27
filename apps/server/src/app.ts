import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Agent } from "@strata/agent";
import type { ErrorResponse, Settings } from "@strata/core";
import { Hono } from "hono";
import type { Context } from "hono";
import { compress } from "hono/compress";
import { HttpError } from "./errors.ts";
import { chatRoutes } from "./routes/chat.ts";
import { modelRoutes } from "./routes/models.ts";
import { contentSecurityPolicy, ownSiteOnly, securityHeaders } from "./security.ts";
import type { ModelStore } from "./store/modelStore.ts";

interface Options {
  store: ModelStore;
  /** The values of the Host header to answer to, each with its port if it has one. */
  allowedHosts: string[];
  /** The folder holding the built web app. Without one, only the API is served. */
  webRoot?: string;
  /** What answers in the chat. Without one there is no chat. */
  agent?: Agent;
  /** Aborts when the server is told to stop. */
  stopping?: AbortSignal;
}

const sendError = (c: Context, { status, code, message, index }: HttpError) =>
  c.json<ErrorResponse>({ error: { code, message, index } }, status);

const nothingHere = () => new HttpError(404, "not-found", "There is nothing at this address.");

export function createApp({ store, allowedHosts, webRoot, agent, stopping }: Options): Hono {
  const indexHtml = webRoot === undefined ? undefined : readFileSync(join(webRoot, "index.html"), "utf8");

  const app = new Hono();
  app.use(securityHeaders(contentSecurityPolicy(indexHtml ?? "")), compress(), ownSiteOnly(allowedHosts));

  app.get("/api/health", async (c) => {
    try {
      await store.ping();
    } catch (error) {
      console.error("The health check could not reach the database:", error instanceof Error ? error.message : error);
      throw new HttpError(503, "unavailable", "The database does not answer.");
    }
    return c.json({ status: "ok" });
  });
  app.get("/api/settings", (c) => c.json<Settings>({ chat: agent?.about ?? null }));
  app.route("/api", modelRoutes(store));
  if (agent) app.route("/api", chatRoutes(store, agent, stopping));
  app.all("/api/*", () => {
    throw nothingHere();
  });

  if (webRoot !== undefined && indexHtml !== undefined) {
    // The copy read at startup, which is the one whose scripts the policy allows.
    const sendIndex = (c: Context) => c.html(indexHtml, 200, { "Cache-Control": "no-cache" });
    app.on("GET", ["/", "/index.html"], sendIndex);
    app.get(
      "*",
      serveStatic({
        root: webRoot,
        onFound: (_, c) => {
          // The build names each file under assets/ after its contents.
          const hashed = c.req.path.startsWith("/assets/");
          c.header("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "no-cache");
        },
      }),
      (c) => {
        // A missing file is not a page: after a deploy, a tab left open asks for files that are gone, and the page in
        // their place would be taken for them. Not kept, so that a file that comes back is fetched.
        if (c.req.path.startsWith("/assets/")) {
          c.header("Cache-Control", "no-store");
          throw nothingHere();
        }
        return sendIndex(c);
      },
    );
  }

  app.notFound((c) => sendError(c, nothingHere()));
  app.onError((error, c) => {
    if (error instanceof HttpError) return sendError(c, error);
    // Only the stack: a database error also carries fields that can quote what was sent.
    console.error(`${c.req.method} ${c.req.path} failed:`, error.stack);
    return sendError(c, new HttpError(500, "internal", "Something went wrong on the server."));
  });
  return app;
}
