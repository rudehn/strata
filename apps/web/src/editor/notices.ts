// What an editor last had to say about each model. It may say it after its page has been left.
import { useToast } from "@rudehn/ui";
import { useEffect } from "react";
import { createStore } from "zustand/vanilla";

// Each in an object of its own, so that the same words said again are news again.
export const notices = createStore<Partial<Record<string, { message: string }>>>()(() => ({}));

export const say = (modelId: string, message: string) => notices.setState({ [modelId]: { message } });

/** Shows each notice as a toast, on whichever page it arrives. */
export function Notices() {
  const toast = useToast();
  useEffect(
    () =>
      notices.subscribe((next, last) => {
        for (const [id, notice] of Object.entries(next)) {
          if (notice && notice !== last[id]) toast.show({ title: notice.message, variant: "destructive" });
        }
      }),
    [toast],
  );
  return null;
}
