// A field's text between the model and the person typing in it.
import { useToast } from "@rudehn/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { afterPress, isPressed } from "../press.ts";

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
  /** Saving moves things on the page, so that on leaving it waits for the press that left to end. */
  moves?: boolean;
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
 * the model; once left, or not yet typed in, it shows what the model holds. Text not yet saved is saved, or said to be
 * lost, when the field goes and when the page does. Everything that is typed goes through here.
 */
export function useDraft(options: DraftOptions) {
  const { stored } = options;
  const toast = useToast();
  const [held, setHeld] = useState<Held | null>(null);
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

  /** Lets the text go, saved or not. */
  function discard(): void {
    clearTimeout(timer.current);
    hold(null);
  }

  function rest(): void {
    if (!now.current?.unsaved && !now.current?.error) hold(null);
  }

  function leave(): void {
    if (latest.current.moves && isPressed()) {
      afterPress(() => {
        committer.current();
      });
      return;
    }
    // An error takes room, which would move what is being clicked: it is shown once the click is over.
    const pressed = isPressed();
    const error = commit(pressed);
    if (error !== null && pressed) {
      afterPress(() => {
        if (now.current?.unsaved) hold({ ...now.current, error });
      });
    }
    rest();
  }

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
    const send = () => void committer.current();
    // Whatever has not been saved: a browser cannot say whether the server can be reached.
    const warn = (event: BeforeUnloadEvent) => {
      const last = now.current;
      // Typed and taken back, there is nothing to lose.
      if (last?.unsaved && last.text !== latest.current.stored) event.preventDefault();
    };
    window.addEventListener("pagehide", send, true);
    window.addEventListener("beforeunload", warn, true);
    return () => {
      window.removeEventListener("pagehide", send, true);
      window.removeEventListener("beforeunload", warn, true);
    };
  }, []);

  const text = held?.text ?? stored;
  const error = held?.error ?? null;

  return {
    text,
    error,
    change,
    discard,
    /** @returns whether nothing is left unsaved. */
    commit: () => commit() === null,
    /** Takes a value that was picked rather than typed. @returns whether it was saved. */
    pick(value: string): boolean {
      change(value);
      return commit() === null;
    },
    /** Says why the text cannot be taken, and keeps it. */
    refuse(error: string): void {
      hold({ text, unsaved: now.current?.unsaved ?? false, error });
    },
    /** What the input or textarea is given. */
    props: {
      value: text,
      "aria-invalid": error !== null || undefined,
      onChange: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => change(event.currentTarget.value),
      onFocus: () => {
        visit.current = {};
        rest();
      },
      onBlur: leave,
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

export type Draft = ReturnType<typeof useDraft>;
