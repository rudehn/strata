import { applyBatch, emptyGraph } from "@strata/core";
import { addEdge, addNode, id } from "@strata/core/testFixtures";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@rudehn/ui";
import { describe, expect, it } from "vitest";
import { modelServer } from "../fakeModelServer.ts";
import { createEditorStore } from "../store.ts";
import { LookFields } from "./LookFields.tsx";

const typed = (n: number, type: string) => addEdge(n, 1, 2, { type });

/** Two connections of type a and one of type b. */
function show(...ids: number[]) {
  const built = applyBatch(emptyGraph("Shop"), [addNode(1), addNode(2), typed(10, "a"), typed(11, "a"), typed(12, "b")]);
  if (!built.ok) throw new Error(built.error.message);
  const server = modelServer(built.graph);
  const store = createEditorStore(server.document(), server.client().api, () => {});
  render(
    <ToastProvider>
      <LookFields store={store} ids={ids.map(id)} />
    </ToastProvider>,
  );
  return store;
}

const field = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name} `) });

describe("the look of connections in the panel", () => {
  it("says what automatic gives now", () => {
    const store = show(12);

    expect(field("Color")).toHaveAccessibleName("Color Automatic (orange)");
    expect(field("Pattern")).toHaveAccessibleName("Pattern Automatic (dashed)");
    store.dispose();
  });

  it("says Mixed where what was chosen differs, and keeps Automatic where only its looks do", async () => {
    const user = userEvent.setup();
    const store = show(10, 12);
    // Neither was chosen, though the two look unlike.
    expect(field("Color")).toHaveAccessibleName("Color Automatic");

    await user.click(field("Color"));
    await user.click(await screen.findByRole("menuitemradio", { name: "Red" }));
    expect([...store.getState().graph.edges.values()].map(({ color }) => color)).toEqual(["red", null, "red"]);
    expect(field("Color")).toHaveAccessibleName("Color Red");
    expect(field("Pattern")).toHaveAccessibleName("Pattern Automatic");
    store.dispose();
  });

  it("says Mixed for two that differ", async () => {
    const store = show(10, 11);
    store.getState().edit("Change", [{ op: "updateEdge", id: id(10), set: { pattern: "dotted" } }]);

    expect(await screen.findByRole("button", { name: "Pattern Mixed" })).toBeInTheDocument();
    store.dispose();
  });
});
