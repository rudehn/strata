// A field's text between the model and the person typing in it.
import { useToast } from "@rudehn/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

/** How long typing rests before it is saved. */
const PAUSE = 1000;

/** What typed text comes to: why it cannot be saved, or the saving of it, which may still be refused. */
export type Parsed = { error: string } | { save: (visit: object) => string | null };

export interface DraftOptions {
  /** What the model holds. */
  stored: string;
  /** What the field holds, for a message: "The name of API". */
  what: string;
  /** Bound to the thing the field is for, so that text never goes to another. */
  parse: (text: string) => Parsed;
  /** Whether a rest in typing saves. */
  pause?: boolean;
  /** Enter adds a line rather than saving. */
  lines?: boolean;
  /** Line breaks are turned into spaces. */
  oneLine?: boolean;
  /** A value to be corrected, shown as though it had been typed. */
  initial?: { text: string; error: string };
}

/** What the field shows while it differs from the model, or may. */
interface Held {
  text: string;
  /** Typed since it was last saved. */
  unsaved: boolean;
  error: string | null;
}

/**
 * Saves on Enter, on leaving and after a rest. While the field is being typed in it keeps its text, whatever happens to
 * the model; once left, or not yet typed in, it shows what the model holds.
 */
export function useDraft(options: DraftOptions) {
  const { initial, stored } = options;
  const toast = useToast();
  const [held, setHeld] = useState<Held | null>(initial ? { ...initial, unsaved: false } : null);
  // The same, for what runs between a change and the next drawing.
  const now = useRef(held);
  const latest = useRef(options);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // One visit to the field is one step to undo.
  const visit = useRef<object>({});
  useLayoutEffect(() => {
    latest.current = options;
  });

  function hold(next: Held | null): void {
    now.current = next;
    setHeld(next);
  }

  /** @param quiet Whether to keep to itself why the text cannot be saved, as the person may not have finished. */
  function commit(quiet = false): string | null {
    clearTimeout(timer.current);
    const last = now.current;
    if (!last?.unsaved) return null;
    const parsed = latest.current.parse(last.text);
    const error = "error" in parsed ? parsed.error : parsed.save(visit.current);
    hold({ text: last.text, unsaved: error !== null, error: quiet ? null : error });
    return error;
  }

  function change(text: string): void {
    hold({ text: latest.current.oneLine ? text.replace(/[\r\n]+/g, " ") : text, unsaved: true, error: null });
    clearTimeout(timer.current);
    if (latest.current.pause !== false) timer.current = setTimeout(() => commit(true), PAUSE);
  }

  // What the listeners and the last drawing call.
  const committer = useRef(commit);
  useLayoutEffect(() => {
    committer.current = commit;
  });

  // Gone with something unsaved, as when another thing is selected: saved, or said to be lost.
  useLayoutEffect(
    () => () => {
      const error = committer.current();
      if (error === null) return;
      toast.show({ title: `${latest.current.what} was not saved`, description: error, variant: "destructive" });
    },
    [toast],
  );

  // The page may be closing. These listen on the way down, ahead of the store's own, which then has the text to send.
  useEffect(() => {
    const leave = () => void committer.current();
    const warn = (event: BeforeUnloadEvent) => {
      const last = now.current;
      if (!last?.unsaved) return;
      // Nothing can be sent without a connection, and what cannot be saved would go without a word.
      if (navigator.onLine && !("error" in latest.current.parse(last.text))) return;
      event.preventDefault();
      committer.current();
    };
    window.addEventListener("pagehide", leave, true);
    window.addEventListener("beforeunload", warn, true);
    return () => {
      window.removeEventListener("pagehide", leave, true);
      window.removeEventListener("beforeunload", warn, true);
    };
  }, []);

  const text = held?.text ?? stored;
  const error = held?.error ?? null;

  return {
    text,
    error,
    change,
    /** Takes a value that was picked rather than typed. */
    pick(value: string): void {
      change(value);
      commit();
    },
    /** What the input or textarea is given. */
    props: {
      value: text,
      "aria-invalid": error !== null || undefined,
      onChange: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => change(event.currentTarget.value),
      onFocus: () => {
        visit.current = {};
        if (!now.current?.unsaved && !now.current?.error) hold(null);
      },
      onBlur: () => {
        commit();
        if (!now.current?.unsaved && !now.current?.error) hold(null);
      },
      onKeyDown: (event: KeyboardEvent) => {
        // An Enter that only accepts a composed character is not the end of the text.
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        if (latest.current.lines || event.shiftKey) return;
        event.preventDefault();
        commit();
      },
    },
  };
}
