// What an editor has to say about each model. It may say it after its page has been left.
import { useToast } from "@rudehn/ui";
import { useCallback, useEffect } from "react";
import { createStore } from "zustand/vanilla";

// Why what was last asked for was not done. Each in an object of its own, so that the same words are news again.
export const notices = createStore<Partial<Record<string, { message: string }>>>()(() => ({}));

export const say = (modelId: string, message: string) => notices.setState({ [modelId]: { message } });

// What has been lost in each model: the only record of it, so it stays until it is dismissed.
export const losses = createStore<Partial<Record<string, readonly string[]>>>()(() => ({}));

export const reportLoss = (modelId: string, message: string) =>
  losses.setState((all) => ({ [modelId]: [...(all[modelId] ?? []), message] }));

export const dismissLosses = (modelId: string) => losses.setState({ [modelId]: undefined });

// The refusal on screen, of which there is one at most.
let refusal: { close: () => void } | undefined;

/** The next thing asked for makes the last refusal old news. */
export function closeRefusal(): void {
  refusal?.close();
  refusal = undefined;
}

/** Says why what was just asked for was not done. */
export function useRefuse() {
  const toast = useToast();
  return useCallback(
    (title: string, description?: string) => {
      closeRefusal();
      refusal = toast.show({ title, description, variant: "destructive" });
    },
    [toast],
  );
}

/** Shows each refusal as a toast, on whichever page it arrives. */
export function Notices() {
  const refuse = useRefuse();
  useEffect(
    () =>
      notices.subscribe((next, last) => {
        for (const [id, notice] of Object.entries(next)) {
          if (notice && notice !== last[id]) refuse(notice.message);
        }
      }),
    [refuse],
  );
  return null;
}
