// Whether the server has a language model, and so there is a chat. Asked once; without it the editor is as it always was.
import type { Settings } from "@strata/core";
import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { api } from "../api/client.ts";

export const chatSettings = createStore<{ chat: Settings["chat"] }>()(() => ({ chat: null }));

let asking: Promise<void> | undefined;

function load(): void {
  asking ??= api.settings().then(
    ({ chat }) => chatSettings.setState({ chat }),
    // Asked again the next time something wants to know.
    () => {
      asking = undefined;
    },
  );
}

/** null until it is known that there is a chat. */
export function useChatSettings(): Settings["chat"] {
  useEffect(load, []);
  return useStore(chatSettings, (state) => state.chat);
}
