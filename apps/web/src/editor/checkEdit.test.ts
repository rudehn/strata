import { describe, expect, it } from "vitest";
import { checkEdit } from "./checkEdit.ts";
import { graphOf } from "./graph.ts";
import { addNode, id, node, rename } from "./storeTesting.ts";

const screen = graphOf({
  id: id(9),
  name: "Shop",
  description: "",
  revision: 1,
  nodes: [node(1)],
  edges: [],
});

describe("checking an edit", () => {
  it("says what it would do", () => {
    const checked = checkEdit(screen, [addNode(2)]);

    expect(checked.error).toBeUndefined();
    expect(!checked.error && checked.graph.nodes.size).toBe(2);
    expect(screen.nodes.size).toBe(1);
  });

  it("refuses in words for a person", () => {
    const checked = checkEdit(screen, [rename(3, "Three")]);

    expect(checked.error).toMatchObject({ code: "not-found", message: "Something this was about has been deleted." });
  });
});
