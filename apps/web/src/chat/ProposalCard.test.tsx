import { applyBatch, emptyGraph, extendProposal } from "@strata/core";
import type { Graph, Operation } from "@strata/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProposalCard } from "./ProposalCard.tsx";
import type { ProposalCardProps } from "./ProposalCard.tsx";

// Its own, as what the store's tests share fakes the timers, which clicking waits on.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const addNode = (n: number, fields: { name?: string; parentId?: string } = {}): Operation => ({
  op: "addNode",
  node: { id: id(n), parentId: null, type: "", name: `Node ${n}`, description: "", properties: {}, x: n * 200, y: 0, width: 184, height: 64, ...fields },
});
const rename = (n: number, name: string): Operation => ({ op: "updateNode", id: id(n), set: { name } });

function changed(graph: Graph, operations: Operation[]): Graph {
  const result = applyBatch(graph, operations);
  if (!result.ok) throw new Error(result.error.message);
  return result.graph;
}

const shop = changed(emptyGraph("Shop"), [addNode(1, { name: "Rack" }), addNode(2, { name: "Disk", parentId: id(1) })]);

function proposed(...operations: Operation[]) {
  const made = extendProposal(shop, null, operations);
  if (!made.ok || !made.proposal) throw new Error("No proposal.");
  return { proposal: made.proposal, unfinished: false };
}

function show(props: Partial<ProposalCardProps> = {}) {
  const calls = {
    onAccept: vi.fn(),
    onDiscard: vi.fn(),
    onAskAgain: vi.fn(),
    onOpenLayer: vi.fn(),
    onGo: vi.fn(),
    onGone: vi.fn(),
  };
  const all: ProposalCardProps = { open: proposed(addNode(3)), graph: shop, status: "idle", ...calls, ...props };
  const view = render(<ProposalCard {...all} />);
  return { ...calls, ...view, again: (more: Partial<ProposalCardProps>) => view.rerender(<ProposalCard {...all} {...more} />) };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const absent = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const card = () => screen.getByRole("region", { name: "Proposal" });

// Sizes are not to be had here, and nothing depends on them.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

describe("the card of a proposal", () => {
  it("has a line for each layer, which opens it, and offers to show, accept and discard", async () => {
    const calls = show({ open: proposed(addNode(3), addNode(4, { parentId: id(1) })) });

    await userEvent.click(button("In Rack: 1 node added"));
    expect(calls.onOpenLayer).toHaveBeenLastCalledWith(id(1), [id(4)]);
    await userEvent.click(button("Show"));
    expect(calls.onOpenLayer).toHaveBeenLastCalledWith(null, [id(3)]);
    await userEvent.click(button("Accept"));
    expect(calls.onAccept).toHaveBeenLastCalledWith();
    await userEvent.click(button("Discard"));
    expect(calls.onDiscard).toHaveBeenCalledOnce();
    absent("Ask again");
  });

  it("shows the layer that is open, when the proposal touches it", async () => {
    const calls = show({ open: proposed(addNode(3), addNode(4, { parentId: id(1) })), layer: id(1) });

    await userEvent.click(button("Show"));

    expect(calls.onOpenLayer).toHaveBeenLastCalledWith(id(1), [id(4)]);
  });

  it("shows five layers, and the rest when asked", async () => {
    const inside = [3, 4, 5, 6, 7, 8, 9, 10].map((n) => addNode(n, { parentId: id(n - 1), name: `Box ${n}` }));
    show({ open: proposed(addNode(2 + 100), ...inside) });
    expect(screen.getAllByRole("listitem")).toHaveLength(5);

    await userEvent.click(button("and 4 more"));

    expect(screen.getAllByRole("listitem")).toHaveLength(9);
    await userEvent.click(button("Show fewer"));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("says what is proposed when only the model's name would change", () => {
    show({ open: proposed({ op: "updateModel", set: { name: "Store" } }) });

    expect(card()).toHaveTextContent("The model: name becomes “Store”");
    button("Accept");
    absent("Show");
  });

  it("is marked unfinished when the answer that made it broke off", () => {
    show({ open: { ...proposed(addNode(3)), unfinished: true } });

    expect(card()).toHaveTextContent("Unfinished");
    expect(card()).toHaveTextContent("The answer broke off before the proposal was finished.");
    button("Accept");
  });

  it.each(["sending", "answering"] as const)("waits while an answer runs: %s", async (status) => {
    const calls = show({ status });

    await userEvent.click(button("Accept"));
    await userEvent.click(button("Discard"));

    expect(button("Accept")).toHaveAttribute("aria-disabled", "true");
    expect(button("Discard")).toHaveAttribute("aria-disabled", "true");
    expect(card()).toHaveTextContent("You can accept or discard once the answer has finished.");
    expect(calls.onAccept).not.toHaveBeenCalled();
    expect(calls.onDiscard).not.toHaveBeenCalled();
  });

  it("lists what has changed since, and offers to accept anyway or ask again", async () => {
    const open = proposed(rename(2, "Vault"));
    const graph = changed(shop, [rename(2, "Tape")]);
    const calls = show({ open, graph });

    expect(card()).toHaveTextContent("Changed in the model since this was proposed:");
    await userEvent.click(button("Tape: name"));
    expect(calls.onGo).toHaveBeenCalledWith("node", id(2));
    await userEvent.click(button("Accept anyway"));
    expect(calls.onAccept).toHaveBeenLastCalledWith(graph);
    await userEvent.click(button("Ask again"));
    expect(calls.onAskAgain).toHaveBeenCalledOnce();
    button("Discard");
    absent("Accept");
  });

  it("does not take the second click of a double click on Accept for accepting anyway", async () => {
    const calls = show({ open: proposed(rename(2, "Vault")), graph: changed(shop, [rename(2, "Tape")]) });

    await userEvent.dblClick(button("Accept anyway"));

    expect(calls.onAccept).toHaveBeenCalledOnce();
  });

  it("says why it no longer fits, and offers to ask again or discard", () => {
    const open = proposed(rename(2, "Vault"));

    show({ open, graph: changed(shop, [{ op: "removeNode", id: id(2) }]) });

    expect(card()).toHaveTextContent("It no longer fits the model, so it is not drawn.");
    expect(card()).toHaveTextContent("Something it changes has been deleted.");
    button("Ask again");
    button("Discard");
    absent(/^Accept/);
    absent("Show");
  });

  it("is only to be marked as accepted once the model has all of it", async () => {
    const open = proposed(addNode(3));
    const calls = show({ open, graph: changed(shop, [addNode(3)]) });

    expect(card()).toHaveTextContent("The model already has all of this, so there is nothing left to do.");
    await userEvent.click(button("Mark as accepted"));

    expect(calls.onAccept).toHaveBeenCalled();
    absent("Discard");
    absent("Ask again");
  });

  it("lists each changed thing with its new value under its layer's line", () => {
    show({ open: proposed(rename(2, "Vault")) });

    expect(card()).toHaveTextContent("Disk: name becomes “Vault”");
  });

  it("clips a long value, and shows the whole of it when asked", async () => {
    const long = `${"word ".repeat(40)}end`;
    show({ open: proposed({ op: "updateNode", id: id(1), set: { description: long } }) });

    expect(card()).not.toHaveTextContent("end");
    await userEvent.click(button("Read all"));
    expect(card()).toHaveTextContent("end");
    await userEvent.click(button("Read less"));
    expect(card()).not.toHaveTextContent("end");
  });

  it("keeps the name of a property to itself, on one line and cut short where long", async () => {
    const key = `size\ntype becomes ${"very ".repeat(14)}end`;
    show({ open: proposed({ op: "updateNode", id: id(1), set: {}, properties: { [key]: { kind: "number", value: 1 } } }) });

    const [, property] = [...card().querySelectorAll("li bdi")];
    expect(property!.textContent).toMatch(/^size type becomes .*…$/);
    await userEvent.click(button("Read all"));
    expect(property!.textContent).toBe(key.replace("\n", " "));
  });

  it("says what it would become when it is to be accepted anyway", () => {
    show({ open: proposed(rename(2, "Vault")), graph: changed(shop, [rename(2, "Tape")]) });

    expect(card()).toHaveTextContent("Tape: name becomes “Vault”");
  });

  it("says that it has changed again when accepting anyway was refused for that", () => {
    const props = { open: proposed(rename(2, "Vault")), graph: changed(shop, [rename(2, "Tape")]) };
    const view = show(props);
    expect(card()).not.toHaveTextContent("It has changed again since.");

    view.again({ ...props, again: true });

    expect(card()).toHaveTextContent("It has changed again since.");
  });

  it("keeps the keyboard when the button that had it goes", () => {
    const open = proposed(rename(2, "Vault"));
    const view = show({ open });
    button("Accept").focus();

    view.again({ graph: changed(shop, [rename(2, "Tape")]) });

    expect(card()).toHaveFocus();
  });

  it("says that it is going when it goes with the keyboard", () => {
    const view = show();
    button("Discard").focus();

    view.unmount();

    expect(view.onGone).toHaveBeenCalledOnce();
  });

  it("says nothing when it goes without the keyboard", () => {
    const view = show();

    view.unmount();

    expect(view.onGone).not.toHaveBeenCalled();
  });
});
