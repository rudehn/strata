// What an editor last had to say about each model. It may say it after its page has been left.
import { useToast } from "@rudehn/ui";
import { useCallback, useEffect } from "react";
import { createStore } from "zustand/vanilla";

interface Notice {
  message: string;
  /** Only about what was just asked for. */
  ofATry: boolean;
}

// Each in an object of its own, so that the same words said again are news again.
export const notices = createStore<Partial<Record<string, Notice>>>()(() => ({}));

export const say = (modelId: string, message: string, ofATry = false) =>
  notices.setState({ [modelId]: { message, ofATry } });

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

/** Shows each notice as a toast, on whichever page it arrives. */
export function Notices() {
  const toast = useToast();
  const refuse = useRefuse();
  useEffect(
    () =>
      notices.subscribe((next, last) => {
        for (const [id, notice] of Object.entries(next)) {
          if (!notice || notice === last[id]) continue;
          // What was lost stays until it has been read.
          if (notice.ofATry) refuse(notice.message);
          else toast.show({ title: notice.message, variant: "destructive" });
        }
      }),
    [toast, refuse],
  );
  return null;
}
