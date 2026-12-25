// Whether the server has a language model, and so there is a chat. Asked once; without it the editor is as it always was.
import type { Settings } from "@strata/core";
import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { api } from "../api/client.ts";

/** `known` once it has been said whether there is a chat. */
export const chatSettings = createStore<{ chat: Settings["chat"]; known?: boolean }>()(() => ({ chat: null }));

let asking: Promise<void> | undefined;

/** Asks until it is answered, less and less often: without the answer the chat's button stays away. */
function load(wait = 1000): void {
  asking ??= api.settings().then(
    ({ chat }) => chatSettings.setState({ chat, known: true }),
    () => {
      setTimeout(() => {
        asking = undefined;
        load(Math.min(wait * 2, 30_000));
      }, wait);
    },
  );
}

/** null until it is known that there is a chat. */
export function useChatSettings(): Settings["chat"] {
  useEffect(() => load(), []);
  return useStore(chatSettings, (state) => state.chat);
}
