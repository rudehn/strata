// What an editor has to say about each model. It may say it after its page has been left.
import { useToast } from "@rudehn/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMatch, useNavigate } from "react-router";
import { createStore } from "zustand/vanilla";

// Why what was last asked for was not done. Each in an object of its own, so that the same words are news again.
export const notices = createStore<Partial<Record<string, { message: string }>>>()(() => ({}));

export const say = (modelId: string, message: string) => notices.setState({ [modelId]: { message } });

export interface Loss {
  /** The model's name, to say which it was where it is not on screen. */
  name: string;
  messages: readonly string[];
}

// What has been lost in each model, by its own id: the only record of it, so it stays until it is dismissed.
export const losses = createStore<Partial<Record<string, Loss>>>()(() => ({}));

export const reportLoss = (modelId: string, name: string, message: string) =>
  losses.setState((all) => ({ [modelId]: { name, messages: [...(all[modelId]?.messages ?? []), message] } }));

export const dismissLosses = (modelId: string) => losses.setState({ [modelId]: undefined });

// The refusal on screen, of which there is one at most.
let refusal: { close: () => void; offers: boolean } | undefined;

/** The next thing asked for makes the last refusal old news. */
export function closeRefusal(): void {
  refusal?.close();
  refusal = undefined;
}

/** Takes back a refusal that offers to do something, as what it would do is no longer on screen. */
export function closeOffer(): void {
  if (refusal?.offers) closeRefusal();
}

/** Says why what was just asked for was not done, and may offer a way to it. */
export function useRefuse() {
  const toast = useToast();
  return useCallback(
    (title: string, description?: string, action?: { label: string; onClick: () => void }) => {
      closeRefusal();
      const shown = toast.show({ title, description, action, variant: "destructive" });
      refusal = { close: () => shown.close(), offers: action !== undefined };
    },
    [toast],
  );
}

/** Says where a model is not on screen that something of it was lost: its editor has the rest. */
function useLossesElsewhere(): void {
  const toast = useToast();
  const navigate = useNavigate();
  const here = useMatch("/models/:id/:node?")?.params.id?.toLowerCase();
  const onScreen = useRef(here);
  // One for each model, however many times it has lost something.
  const [shown] = useState(() => new Map<string, { close: () => void }>());

  useLayoutEffect(() => {
    onScreen.current = here;
    if (here !== undefined) shown.get(here)?.close();
  }, [here, shown]);

  useEffect(
    () =>
      losses.subscribe((next, last) => {
        for (const [id, loss] of Object.entries(next)) {
          if (!loss || loss === last[id] || id === onScreen.current) continue;
          shown.get(id)?.close();
          const open = { label: "Open", onClick: () => void navigate(`/models/${id}`) };
          const title = `Some changes to “${loss.name}” were not saved.`;
          shown.set(id, toast.show({ title, variant: "destructive", action: open }));
        }
      }),
    [toast, navigate, shown],
  );
}

/** Shows as toasts what has to be said on whichever page it arrives. */
export function Notices() {
  const refuse = useRefuse();
  useLossesElsewhere();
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
