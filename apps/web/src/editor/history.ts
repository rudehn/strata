// What can be undone and redone: the steps, and the rules by which they move between the two.
import { sameValue } from "@strata/core";
import type { Effect } from "@strata/core";

const UNDO_LIMIT = 100;

/** What one batch did. */
export interface Part {
  /** What this tab expects the batch to do until the server says what it did. Empty if there is nothing to take back. */
  effects: Effect[];
}

/** One step in the history: what was done, so that it can be taken back. */
export interface Entry {
  label: string;
  parts: Part[];
  /** What the parts were typed in, if in a field: later batches from the same visit join this step. */
  visit?: object;
  /** Told when this step, or what takes it back or brings it back, has been done. */
  followed?: Followed;
  /** Its place among all the steps, which puts it back where it was once it has been taken out. */
  order: number;
}

export type Stack = "undo" | "redo";

/** Hears what has since become of a change. */
export type Followed = (now: "undone" | "redone") => void;

/** A change the server has yet to confirm, as far as the history is concerned. */
export interface Waiting {
  /** For an edit, what could be redone until it was made. */
  cleared?: Entry[];
}

export interface History {
  /** The step that would be taken next from a stack, if it has one that does anything. */
  next(stack: Stack): Entry | undefined;
  /**
   * Makes what an edit did undoable, joining the step before if both are of one visit, and clears what could be redone.
   * Returns the step, and what was cleared.
   */
  record(label: string, part: Part, visit?: object): { entry: Entry; cleared: Entry[] };
  /** Takes out an edit that is never going to be saved, and brings back what it had cleared. */
  unrecord(entry: Entry, part: Part, cleared: Entry[]): void;
  /** Removes the next step from a stack, for it to be reversed. */
  take(stack: Stack): Entry | undefined;
  /** Adds the step that a reversal makes, to the other stack. */
  add(stack: Stack, label: string, part: Part): Entry;
  /** Puts back a step that was taken, when its reversal is not to be had. */
  restore(stack: Stack, entry: Entry): void;
  /** Gives up a step with all its parts: there is nothing of it to take back. */
  drop(entry: Entry): void;
  /**
   * Makes what a visit did before the part a step of its own, if the server says that someone else wrote in between:
   * undoing the rest then stops at what they wrote rather than going past it.
   */
  split(entry: Entry, part: Part): void;
}

const inOrder = (entries: Entry[]) => entries.toSorted((a, b) => a.order - b.order);

export const effectsOf = ({ parts }: Entry) => parts.flatMap(({ effects }) => effects);

type Change = Extract<Effect, { field: string }>;

const fieldOf = ({ entity, id, field }: Change) => `${entity}:${id}:${field}`;

/** Whether the part found each field as the parts before it left it: else someone else wrote there in between. */
function follows(before: Part[], { effects }: Part): boolean {
  const left = new Map<string, unknown>();
  for (const part of before) {
    for (const effect of part.effects) if ("field" in effect) left.set(fieldOf(effect), effect.after);
  }
  return effects.every(
    (effect) => !("field" in effect) || !left.has(fieldOf(effect)) || sameValue(left.get(fieldOf(effect)), effect.before),
  );
}

/** Whether there is anything to take back: not so for a field left as it was found. */
function undoable(entry: Entry): boolean {
  const effects = effectsOf(entry);
  if (entry.parts.length < 2) return effects.length > 0;
  const ends = new Map<string, [unknown, unknown]>();
  for (const effect of effects) {
    // Only fields are typed in. Anything else is taken to have changed something.
    if (!("field" in effect)) return true;
    const key = fieldOf(effect);
    ends.set(key, [ends.has(key) ? ends.get(key)![0] : effect.before, effect.after]);
  }
  return [...ends.values()].some(([before, after]) => !sameValue(before, after));
}

/** @param waiting The changes the server has yet to confirm, the oldest first. */
export function createHistory(waiting: () => readonly Waiting[]): History {
  const stacks: Record<Stack, Entry[]> = { undo: [], redo: [] };
  let steps = 0;

  function forget(stack: Stack, entry: Entry): void {
    const others = (entries: Entry[]) => entries.filter((other) => other !== entry);
    stacks[stack] = others(stacks[stack]);
    if (stack === "undo") return;
    // Nor is it to come back with what an edit had cleared.
    for (const change of waiting()) change.cleared &&= others(change.cleared);
  }

  /**
   * Makes entries redoable again. While an edit made after what is being taken back still waits, that one has cleared
   * them as far as anyone can tell, and hands them on should it be lost too.
   */
  function redoable(entries: Entry[]): void {
    const later = waiting().find((change) => change.cleared);
    if (later) later.cleared = inOrder([...later.cleared!, ...entries]);
    else stacks.redo = inOrder([...stacks.redo, ...entries]);
  }

  return {
    next: (stack) => stacks[stack].findLast(undoable),

    record(label, part, visit) {
      const last = stacks.undo.at(-1);
      const joined = visit !== undefined && last?.visit === visit && follows(last.parts, part) ? last : undefined;
      const entry: Entry = joined ?? { label, parts: [], visit, order: steps++ };
      const cleared = stacks.redo;
      stacks.redo = [];
      entry.parts.push(part);
      if (!joined) stacks.undo = [...stacks.undo, entry].slice(-UNDO_LIMIT);
      return { entry, cleared };
    },

    unrecord(entry, part, cleared) {
      entry.parts = entry.parts.filter((other) => other !== part);
      if (entry.parts.length === 0) forget("undo", entry);
      redoable(cleared);
    },

    take(stack) {
      // Those that changed nothing stay: the server may yet say otherwise of one.
      const at = stacks[stack].findLastIndex(undoable);
      return at < 0 ? undefined : stacks[stack].splice(at, 1)[0];
    },

    add(stack, label, part) {
      const entry: Entry = { label, parts: [part], order: steps++ };
      stacks[stack].push(entry);
      return entry;
    },

    restore(stack, entry) {
      if (stack === "redo") redoable([entry]);
      else stacks.undo = inOrder([...stacks.undo, entry]);
    },

    drop(entry) {
      entry.parts = [];
      forget("undo", entry);
      forget("redo", entry);
    },

    split(entry, part) {
      const from = entry.parts.indexOf(part);
      if (from < 1 || follows(entry.parts.slice(0, from), part)) return;
      // The entry keeps the later parts, which are still to be confirmed and which the visit goes on adding to.
      const earlier: Entry = { label: entry.label, parts: entry.parts.slice(0, from), order: entry.order };
      entry.parts = entry.parts.slice(from);
      const at = stacks.undo.indexOf(entry);
      if (at < 0) stacks.undo = inOrder([...stacks.undo, earlier]);
      else stacks.undo.splice(at, 0, earlier);
    },
  };
}
