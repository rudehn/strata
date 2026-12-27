import { arrange } from "@strata/layout";
import type { LayoutInput } from "@strata/layout";
import { createEngine } from "@strata/layout/engine";
import { id } from "@strata/core/testFixtures";
import { beforeEach, expect, test, vi } from "vitest";
import type { Answer, Message } from "./layoutWorker.ts";

// An engine that puts every node in one place, or throws: ELK itself is the package's to try.
const engine = vi.hoisted(() => ({ broken: false }));
vi.mock("@strata/layout/engine", () => ({
  createEngine: () => ({
    layout: (graph: { children: object[] }) =>
      engine.broken
        ? Promise.reject(new Error("no room"))
        : Promise.resolve({ ...graph, children: graph.children.map((child) => ({ ...child, x: 0, y: 0 })) }),
  }),
}));

const card = (n: number) => ({ id: id(n), type: "service", name: `Node ${n}`, width: 184, height: 64 });
const input: LayoutInput = {
  cards: [card(1), card(2)],
  lines: [{ id: id(3), sourceId: id(1), targetId: id(2) }],
  outside: [],
  corner: { x: 0, y: 0 },
};

// In a test there is no worker: what the file sets on `self` is set on the window, and what it sends is kept here.
const sent: Answer[] = [];
const keep = () => vi.spyOn(self, "postMessage").mockImplementation((answer: Answer) => void sent.push(answer));
keep();
await import("./layoutWorker.ts");
const onLoading = [...sent];
const tell = (message: Message) => (self.onmessage as (event: { data: Message }) => void)({ data: message });

beforeEach(() => {
  sent.length = 0;
  engine.broken = false;
  keep();
});

const answers = (count: number) => vi.waitFor(() => expect(sent).toHaveLength(count));

test("it says when it is ready for runs", () => {
  expect(onLoading).toEqual([{ ready: true }]);
});

test("a run is answered with its places", async () => {
  tell({ id: 1, input, kind: "force" });
  await answers(1);
  expect(sent).toEqual([{ id: 1, places: await arrange(input, "force", createEngine()) }]);
});

test("a run that another has followed is answered with null", async () => {
  tell({ id: 1, input, kind: "force" });
  tell({ id: 2, input, kind: "right" });
  await answers(2);
  expect(sent).toContainEqual({ id: 1, places: null });
  expect(sent).toContainEqual({ id: 2, places: expect.any(Map) as unknown });
});

test("a run that is stopped is answered with null", async () => {
  tell({ id: 1, input, kind: "force" });
  tell({ stop: true });
  await answers(1);
  expect(sent).toEqual([{ id: 1, places: null }]);
});

test("a run that fails is answered with what went wrong", async () => {
  engine.broken = true;
  tell({ id: 1, input, kind: "force" });
  await answers(1);
  expect(sent).toEqual([{ id: 1, error: "Error: no room" }]);
});
