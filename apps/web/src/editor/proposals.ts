// The open proposal of each model, as the canvas is to draw it. The chat, whose code is fetched only when it is wanted,
// puts it here. A mark in this browser says that there is one, so that after a reload the chat is fetched for it.
import { standingOf } from "@strata/core";
import type { Graph, Proposal } from "@strata/core";
import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { chatSettings, useChatSettings } from "./chatSettings.ts";
import type { EditorStore } from "./store.ts";

/** By model. One that is absent has yet to be heard of. */
export const proposals = createStore<Record<string, Proposal | null | undefined>>()(() => ({}));

export const keyOfProposal = (modelId: string) => `strata.proposal.${modelId.toLowerCase()}`;

/**
 * @param drawn What the canvas is to draw now.
 * @param kept Whether a proposal is kept, which one that is being accepted is although it is not drawn.
 */
export function showProposal(modelId: string, drawn: Proposal | null, kept: boolean): void {
  const id = modelId.toLowerCase();
  try {
    if (kept) localStorage.setItem(keyOfProposal(id), "1");
    else localStorage.removeItem(keyOfProposal(id));
  } catch {
    // Without storage no conversation is kept either.
  }
  const all = proposals.getState();
  if (!(id in all) || all[id] !== drawn) proposals.setState({ [id]: drawn });
}

/** Whether there is a proposal to be had that has yet to be heard of. */
export function isExpected(modelId: string): boolean {
  const id = modelId.toLowerCase();
  if (id in proposals.getState()) return false;
  try {
    return localStorage.getItem(keyOfProposal(id)) !== null;
  } catch {
    return false;
  }
}

const made = new WeakMap<Proposal, { graph: Graph; proposed: Graph }>();

/** The model as it would be, or as it is where nothing is proposed or what was no longer fits. */
export function proposedOf(graph: Graph, proposal: Proposal | null | undefined): Graph {
  if (!proposal) return graph;
  let last = made.get(proposal);
  if (last?.graph !== graph) {
    const standing = standingOf(graph, proposal);
    made.set(proposal, (last = { graph, proposed: standing.state === "broken" ? graph : standing.graph }));
  }
  return last.proposed;
}

export const useProposal = (modelId: string): Proposal | null =>
  useStore(proposals, (all) => all[modelId.toLowerCase()] ?? null);

/** Says that there is none to be had after all, and keeps the mark for another time. */
const giveUp = (id: string) => {
  if (!(id in proposals.getState())) proposals.setState({ [id]: null });
};

/**
 * Fetches the chat where there is a proposal to be drawn, so that it is there after a reload, or once another tab has
 * made one. Its code is not fetched otherwise.
 */
export function useKeptProposal(modelId: string, editor: EditorStore): void {
  const chat = useChatSettings();
  const known = useStore(chatSettings, (state) => state.known === true);
  useEffect(() => {
    if (!known) return;
    const id = modelId.toLowerCase();
    if (!chat) return giveUp(id);
    function load() {
      try {
        if (localStorage.getItem(keyOfProposal(id)) === null) return;
      } catch {
        return;
      }
      void import("../chat/chatStore.ts").then(
        ({ openChat }) => openChat(id, editor),
        () => giveUp(id),
      );
    }
    load();
    const listen = (event: StorageEvent) => {
      if (event.key === keyOfProposal(id)) load();
    };
    window.addEventListener("storage", listen);
    return () => window.removeEventListener("storage", listen);
  }, [chat, known, modelId, editor]);
}
