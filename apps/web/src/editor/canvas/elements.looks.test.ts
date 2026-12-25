// A line is made anew whenever its look changes, and only then, however the change comes.
import type { Operation } from "@strata/core";
import { describe, expect, it } from "vitest";
import { randomId } from "../../lib/randomId.ts";
import { addEdge, addNode, id, open, seed, server, settle } from "../storeTesting.ts";
import { viewOf } from "../layer.ts";
import { linesOf } from "./elements.ts";

const typed = (n: number, source: number, target: number, type: string): Operation => {
  const { op, edge } = addEdge(n, source, target) as Extract<Operation, { op: "addEdge" }>;
  return { op, edge: { ...edge, type } };
};
const set = (n: number, set: Extract<Operation, { op: "updateEdge" }>["set"]): Operation => ({
  op: "updateEdge",
  id: id(n),
  set,
});

const plain = { color: "gray", pattern: "solid" };
const teal = { color: "teal", pattern: "solid" };
const orange = { color: "orange", pattern: "dashed" };

/** Three cards with two connections of type a from 1 into 2, which are one line, and one of type b from 2 to 3. */
function canvas() {
  seed(
    addNode(1),
    addNode(2),
    addNode(3),
    addNode(4, { parentId: id(2) }),
    addNode(5, { parentId: id(2) }),
    typed(10, 1, 4, "a"),
    typed(11, 1, 5, "a"),
    typed(12, 2, 3, "b"),
  );
  const tab = open();
  const model = {};
  const lines = () => {
    const { graph, selection } = tab.state;
    return linesOf(graph, viewOf(graph, null, new Set()), selection, model);
  };
  const line = (source: number, target: number) =>
    lines().find((each) => each.source === id(source) && each.target === id(target))!;
  return { tab, line };
}

const CASES: { what: string; change: Operation[]; first: unknown; second: unknown }[] = [
  { what: "its color", change: [set(12, { color: "red" })], first: teal, second: { color: "red", pattern: "dashed" } },
  { what: "its pattern", change: [set(12, { pattern: "dotted" })], first: teal, second: { color: "orange", pattern: "dotted" } },
  // One type is left, which has nothing to be told apart from.
  { what: "its type", change: [set(12, { type: "a" })], first: plain, second: plain },
  // b becomes the most used, so that the line of the a's changes without having been touched.
  { what: "the order of use", change: [typed(13, 3, 1, "b"), typed(14, 3, 1, "b")], first: orange, second: teal },
  { what: "one of several", change: [set(11, { color: "red" })], first: "double", second: orange },
];

describe("a line's look", () => {
  it("goes by type, and is double where its connections differ", () => {
    const { line } = canvas();

    expect([line(1, 2).data!.look, line(2, 3).data!.look]).toEqual([teal, orange]);
  });

  for (const { what, change, first, second } of CASES) {
    it(`follows an edit of ${what}, and its undo`, async () => {
      const { tab, line } = canvas();
      const before = [line(1, 2), line(2, 3)];

      expect(tab.state.edit("Change", change)).toBeNull();

      expect([line(1, 2).data!.look, line(2, 3).data!.look]).toEqual([first, second]);
      await settle(1000);
      await tab.state.undo();
      await settle(1000);
      expect([line(1, 2).data!.look, line(2, 3).data!.look]).toEqual(before.map((each) => each.data!.look));
    });

    it(`follows a change of ${what} from another tab`, async () => {
      const { tab, line } = canvas();
      line(1, 2);

      server.change({ batchId: randomId(), sessionId: id(999), summary: "Other", operations: change });
      const reading = tab.state.refresh();
      await settle();
      await reading;

      expect([line(1, 2).data!.look, line(2, 3).data!.look]).toEqual([first, second]);
    });
  }

  it("is left as it was by a change that does not touch it", () => {
    const { tab, line } = canvas();
    const before = line(1, 2);

    tab.state.edit("Change", [set(12, { color: "red" })]);

    expect(line(1, 2)).toBe(before);
  });
});
