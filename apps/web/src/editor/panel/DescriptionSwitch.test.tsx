import { ToastProvider } from "@rudehn/ui";
import type { GraphNode, Operation } from "@strata/core";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomId } from "../../lib/randomId.ts";
import { modelServer } from "../fakeModelServer.ts";
import { createEditorStore } from "../store.ts";
import type { EditorStore } from "../store.ts";
import { DescriptionSwitch } from "./DescriptionSwitch.tsx";

// jsdom lays nothing out: a description takes as many lines as it has words, and a name two if it has a space.
vi.mock("../canvas/measureText.ts", () => ({
  loadCardFonts: async () => {},
  linesIn: (className: string, text: string) =>
    className.includes("line-clamp-2") ? (text.includes(" ") ? 2 : 1) : text.split(" ").length,
}));

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [API, DB, BARE, NOTED, KID] = [id(1), id(2), id(3), id(4), id(5)];

const node = (nodeId: string, name: string, description: string, part: Partial<GraphNode> = {}): Operation => ({
  op: "addNode",
  node: {
    id: nodeId, parentId: null, type: "service", name, description, properties: {}, x: 40, y: 56, width: 184, height: 64,
    ...part,
  },
});

let server: ReturnType<typeof modelServer>;
let store: EditorStore;

function show(...ids: string[]) {
  store = createEditorStore(server.document(), server.client().api, () => {});
  render(
    <ToastProvider>
      <DescriptionSwitch store={store} ids={ids} />
    </ToastProvider>,
  );
  return userEvent.setup();
}

const toggle = () => screen.getByRole("switch", { name: "Description on the card" });
const sizeOf = (nodeId: string) => {
  const { x, y, width, height } = store.getState().graph.nodes.get(nodeId)!;
  return { x, y, width, height };
};
const AT = { x: 40, y: 56 };

beforeEach(() => {
  server = modelServer();
  server.change({
    batchId: randomId(),
    sessionId: randomId(),
    summary: "Set up",
    operations: [
      node(API, "API", "Takes every request"),
      node(DB, "The store", "a b c d e f g h", { type: "" }),
      node(BARE, "Bare", "   "),
      node(NOTED, "Noted", "One", { type: "" }),
      node(KID, "Kid", "", { parentId: NOTED }),
    ],
  });
});

describe("the switch for one node", () => {
  it("makes its card as tall as the description needs, keeping the corner, and back", async () => {
    const user = show(API);
    expect(toggle()).not.toBeChecked();

    await user.click(toggle());

    await waitFor(() => expect(sizeOf(API)).toEqual({ ...AT, width: 232, height: 114 }));
    expect(toggle()).toBeChecked();
    expect(store.getState().undoLabel).toBe("Show the description of API on its card");

    await user.click(toggle());

    await waitFor(() => expect(sizeOf(API)).toEqual({ ...AT, width: 184, height: 64 }));
    expect(store.getState().undoLabel).toBe("Take the description of API off its card");
  });

  it("makes it tall enough for five lines at most, and allows for a name of two", async () => {
    const user = show(DB);
    await user.click(toggle());
    await waitFor(() => expect(sizeOf(DB).height).toBe(148));
  });

  it("allows for what is inside a node with no type", async () => {
    const user = show(NOTED);
    await user.click(toggle());
    await waitFor(() => expect(sizeOf(NOTED).height).toBe(82));
  });

  it("is off and not to be had without a description", () => {
    show(BARE);
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAttribute("aria-disabled", "true");
  });
});

describe("the switch for several", () => {
  it("is one change and one undo, and leaves those without a description alone", async () => {
    const user = show(API, DB, BARE);
    await user.click(toggle());

    await waitFor(() => expect(sizeOf(API).height).toBe(114));
    expect(sizeOf(DB).height).toBe(148);
    expect(sizeOf(BARE)).toEqual({ ...AT, width: 184, height: 64 });
    expect(store.getState().undoLabel).toBe("Show the description of 2 nodes on their cards");

    await act(async () => void (await store.getState().undo()));
    expect(sizeOf(API)).toEqual({ ...AT, width: 184, height: 64 });
    expect(sizeOf(DB)).toEqual({ ...AT, width: 184, height: 64 });
    expect(store.getState().canUndo).toBe(false);
  });

  it("is off while any card that could show one does not, and on turns them all on", async () => {
    server.change({
      batchId: randomId(),
      sessionId: randomId(),
      summary: "Tall",
      operations: [{ op: "updateNode", id: API, set: { width: 232, height: 114 } }],
    });
    const user = show(API, DB);
    expect(toggle()).not.toBeChecked();
    await user.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(store.getState().undoLabel).toBe("Show the description of The store on its card");
  });
});
