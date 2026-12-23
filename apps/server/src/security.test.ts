import { createHash } from "node:crypto";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, readBody } from "./security.ts";

const hashOf = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

const directive = (policy: string, name: string) =>
  policy.split("; ").find((part) => part.startsWith(`${name} `));

describe("contentSecurityPolicy", () => {
  it("allows the app's own files, and each inline script by its hash", () => {
    const theme = 'document.documentElement.dataset.theme = "dark";';
    const policy = contentSecurityPolicy(
      `<script>${theme}</script><script type="module">start()</script><script type="module" src="/assets/a.js"></script>`,
    );

    expect(directive(policy, "script-src")).toBe(`script-src 'self' ${hashOf(theme)} ${hashOf("start()")}`);
  });

  it("hashes a script as the browser reads it, with line endings made uniform", () => {
    const policy = contentSecurityPolicy("<script data-src='x'>\r\na();\r\n</script>");

    expect(directive(policy, "script-src")).toBe(`script-src 'self' ${hashOf("\na();\n")}`);
  });

  it("allows inline style attributes but no inline scripts or framing", () => {
    const policy = contentSecurityPolicy("");

    expect(directive(policy, "script-src")).toBe("script-src 'self'");
    expect(directive(policy, "style-src")).toBe("style-src 'self'");
    expect(directive(policy, "style-src-attr")).toBe("style-src-attr 'unsafe-inline'");
    expect(directive(policy, "frame-ancestors")).toBe("frame-ancestors 'none'");
  });
});

describe("readBody", () => {
  const app = new Hono().post("/", async (c) => c.text((await readBody(c.req.raw, 10)) ?? "too large"));

  const chunked = (...chunks: string[]) =>
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });

  const send = async (body: RequestInit["body"], headers: Record<string, string> = {}) => {
    // A stream is only sent with duplex set, which the type does not know of.
    const init: RequestInit & { duplex: "half" } = { method: "POST", body, headers, duplex: "half" };
    const response = await app.request("/", init);
    return response.text();
  };

  it("reads a body up to the limit, counted in bytes", async () => {
    expect(await send("0123456789")).toBe("0123456789");
    expect(await send("0123456789a")).toBe("too large");
    expect(await send("ééééé!")).toBe("too large");
    expect(await send(undefined)).toBe("");
  });

  it("keeps characters that are split between chunks", async () => {
    const bytes = new TextEncoder().encode("é");
    const split = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1));
        controller.enqueue(bytes.slice(1));
        controller.close();
      },
    });

    expect(await send(split)).toBe("é");
  });

  it("measures what arrives, whatever Content-Length says", async () => {
    expect(await send(chunked("012345", "678901"))).toBe("too large");
    expect(await send(chunked("012345", "678901"), { "content-length": "2" })).toBe("too large");
  });

  it("refuses a declared length over the limit without reading", async () => {
    expect(await send("x", { "content-length": "11" })).toBe("too large");
  });
});
