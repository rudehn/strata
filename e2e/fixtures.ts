import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { test as base, expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import type { ModelDocument, ModelSummary, Operation } from "@strata/core";
import { startStack } from "./harness.ts";
import type { Stack } from "./harness.ts";
import type { Language } from "./language.ts";

interface Problems {
  /** Lets through errors that a test causes on purpose. */
  allow(pattern: RegExp): void;
}

/** Makes models through the API, to set a test up. */
class Seed {
  readonly #request: APIRequestContext;

  constructor(request: APIRequestContext) {
    this.#request = request;
  }

  async model(name: string, description = ""): Promise<ModelSummary> {
    const response = await this.#request.post("/api/models", { data: { name, description } });
    expect(response.status()).toBe(201);
    return (await response.json()) as ModelSummary;
  }

  async change(id: string, operations: Operation[]): Promise<void> {
    const data = { batchId: randomUUID(), sessionId: randomUUID(), summary: "Set up", operations };
    const response = await this.#request.post(`/api/models/${id}/changes`, { data });
    expect(response.status()).toBe(200);
  }

  async read(id: string): Promise<ModelDocument> {
    return (await (await this.#request.get(`/api/models/${id}`)).json()) as ModelDocument;
  }

  async trash(id: string): Promise<void> {
    expect((await this.#request.delete(`/api/models/${id}`)).status()).toBe(204);
  }

  async models(): Promise<ModelSummary[]> {
    return (await (await this.#request.get("/api/models")).json()) as ModelSummary[];
  }
}

/** Every test starts with an empty database, and fails on any console error, page error or policy violation. */
export const test = base.extend<{ problems: Problems; seed: Seed; language: Language }, { chat: boolean; stack: Stack }>({
  /** Whether the server has a language model, and so a chat. `test.use({ chat: false })` starts one without. */
  chat: [true, { option: true, scope: "worker" }],
  stack: [
    async ({ chat }, use) => {
      const stack = await startStack({ chat });
      await use(stack);
      await stack.stop();
    },
    { scope: "worker", timeout: 180_000 },
  ],
  baseURL: async ({ stack }, use) => {
    await stack.reset();
    await use(stack.url);
  },
  seed: async ({ request }, use) => use(new Seed(request)),
  language: async ({ stack }, use) => {
    const { language } = stack;
    if (!language) throw new Error("This server was started without a chat.");
    language.reset();
    await use(language);
    language.reset();
  },
  problems: [
    // Watched on the context, so that what a second tab of it does is heard too. Policy violations inside a worker are
    // not: a test of one has to listen in it.
    async ({ context }, use) => {
      const found: string[] = [];
      const allowed: RegExp[] = [];
      // What the policy blocks is not always said in the console: nothing is, of an eval that the page goes on without.
      await context.exposeFunction("reportViolation", (text: string) => void found.push(text));
      await context.addInitScript(() => {
        addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI, sourceFile }) => {
          const report = (window as unknown as { reportViolation: (text: string) => void }).reportViolation;
          report(`The policy (${violatedDirective}) blocked ${blockedURI} in ${sourceFile}`);
        });
      });
      // A warning is just as much a fault.
      context.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") found.push(message.text());
      });
      context.on("weberror", (failed) => found.push(String(failed.error())));
      await use({ allow: (pattern) => allowed.push(pattern) });
      expect(found.filter((text) => !allowed.some((pattern) => pattern.test(text)))).toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Brings all of a layer into view, which one too large to read at once does not open with, and waits for the view to
 * come to rest, the fit being animated. It is also the way to a card that the layer opens with out of the window, as
 * the one for "N more" may: a click from here would have Playwright scroll the canvas to it, which nobody can do and
 * React Flow undoes, before the click or after it.
 */
export async function zoomToFit(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Add node" })).toBeVisible();
  await page.keyboard.press("Shift+Digit1");
  const view = page.locator(".react-flow__viewport");
  let last: string | null = null;
  await expect.poll(async () => last === (last = await view.getAttribute("style"))).toBe(true);
}

/** Waits for whatever is fading or sliding in to be there. What goes on for good, as a spinner does, is left to. */
export async function atRest(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // What has just appeared starts to fade a frame or two later.
    for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished),
    );
  });
}

/** @param off Rules that do not fit what is on screen. */
export async function expectAccessible(page: Page, off: string[] = []): Promise<void> {
  // A popup that is still fading in has less contrast than it will have.
  await atRest(page);
  const { violations } = await new AxeBuilder({ page }).disableRules(off).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }))).toEqual([]);
}

export { expect };
