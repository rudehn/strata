import { createHash } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { HttpError } from "./errors.ts";

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

/** A policy that runs the app's own script files and the inline scripts found in its index.html, and no others. */
export function contentSecurityPolicy(indexHtml: string): string {
  // A browser makes the line endings uniform before it hashes a script.
  const scripts = [...indexHtml.replace(/\r\n?/g, "\n").matchAll(INLINE_SCRIPT)]
    .filter(([, attributes = ""]) => !/(^|\s)src\s*=/i.test(attributes))
    .map(([, , script = ""]) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scripts].join(" "),
    "style-src 'self'",
    // React Flow and Base UI position things with style attributes.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(policy: string): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.res.headers.set("Content-Security-Policy", policy);
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    // A link in a model leads elsewhere, which need not learn this server's name.
    c.res.headers.set("Referrer-Policy", "no-referrer");
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
// The health check is made from inside the container, under whatever name reaches it there.
const HEALTH_PATH = "/api/health";

/**
 * There is no login, so this keeps a website open in the same browser from using the API: it may reach the server
 * under a name of its own (DNS rebinding) or send writes to it from its own origin.
 */
export function ownSiteOnly(allowedHosts: string[]): MiddlewareHandler {
  const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()));

  return async (c, next) => {
    if (c.req.path !== HEALTH_PATH && !allowed.has(c.req.header("host")?.toLowerCase() ?? "")) {
      throw new HttpError(403, "forbidden-host", "This server is not set up to answer under that host name.");
    }
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("origin");
      // Browsers send an Origin with every write, so one without it comes from something else.
      if (origin !== undefined && !allowed.has(URL.parse(origin)?.host ?? "")) {
        throw new HttpError(403, "forbidden-origin", "Changes from that website are not accepted.");
      }
      // Another website cannot send DELETE without asking first, and it has no body.
      const type = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (c.req.method !== "DELETE" && type !== "application/json") {
        throw new HttpError(415, "unsupported-media-type", "Send the request as application/json.");
      }
    }
    await next();
  };
}

/** The request's body as text, or null if it is over the limit. Counts the bytes as they arrive. */
export async function readBody(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  const body: ReadableStream<Uint8Array> | null = request.body;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > limit) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
