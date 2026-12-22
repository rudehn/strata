// The properties of one node or edge, in an order that holds while they are being worked on, and the way to add one.
import { Button, Combobox } from "@rudehn/ui";
import { LIMITS, propertyKeySchema } from "@strata/core";
import type { Properties, PropertyPatch, PropertyValue } from "@strata/core";
import { Plus } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { FocusEvent, Ref } from "react";
import { randomId } from "../../lib/randomId.ts";
import { afterPress } from "../press.ts";
import { KINDS } from "./PropertyValueInput.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
import { PropertyRow, taken } from "./PropertyRow.tsx";
import { Refusal } from "./Refusal.tsx";
import { useDraft } from "./useDraft.ts";

interface Row {
  /** Stays with the row when the property is renamed. */
  id: string;
  name: string;
  pending?: PropertyKind;
}

export interface Suggestion {
  name: string;
  kind: PropertyKind;
}

interface Props {
  /** The name of the thing that has them. */
  of: string;
  properties: Properties;
  /** Names used on other things of the same type. */
  suggestions: Suggestion[];
  /** Makes one change to the properties. @returns why it cannot be made, or null. */
  change: (summary: string, patch: PropertyPatch, visit?: object) => string | null;
}

// "item 2" before "item 10".
export const collator = new Intl.Collator(undefined, { numeric: true });
const byName = (a: Row, b: Row) => collator.compare(a.name, b.name);

/**
 * The rows for the properties there are now. While one is being worked in, those there stay where they are and new ones
 * join at the end; otherwise they are in order of name.
 * @param working The row with the focus, which stays even if its property has gone.
 */
function rowsFor(rows: Row[], properties: Properties, working: string | null): Row[] {
  // A row without a value is one that is waiting for its first.
  const kept = rows.filter((row) => Object.hasOwn(properties, row.name) || row.pending || row.id === working);
  const listed = new Set(kept.map(({ name }) => name));
  const added = Object.keys(properties)
    .filter((name) => !listed.has(name))
    .map((name) => ({ id: randomId(), name }))
    .sort(byName);
  if (working !== null) return added.length > 0 || kept.length < rows.length ? [...kept, ...added] : rows;
  const next = [...kept, ...added].sort(byName);
  return next.length === rows.length && next.every((row, index) => row === rows[index]) ? rows : next;
}

interface NewPropertyHandle {
  /**
   * Takes up the name in the field.
   * @returns how many properties that added, or null if the name is refused and the field has the focus again.
   */
  finish: () => number | null;
}

interface NewPropertyProps {
  ref: Ref<NewPropertyHandle>;
  of: string;
  /** The suggestions not yet on this thing. */
  free: Suggestion[];
  names: ReadonlySet<string>;
  add: (name: string) => { id: string } | { error: string };
  /** @param focus The row to take the focus, when the name was entered rather than left. */
  onDone: (focus?: string) => void;
  onCancel: () => void;
}

/** The field a new property is named in. A name that is refused stays in it, with the reason. */
function NewProperty({ ref, of, free, names, add, onDone, onCancel }: NewPropertyProps) {
  const errorId = useId();
  const [open, setOpen] = useState(true);
  const added = useRef<string>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // Calls off the closing that leaving has set, which must not outlive this field and close the next.
  const callOff = useRef<() => void>(undefined);
  useEffect(() => () => callOff.current?.(), []);
  const draft = useDraft({
    stored: "",
    what: `The new property of ${of}`,
    pause: false,
    moves: true,
    oneLine: true,
    parse: (text) => {
      const name = text.trim();
      if (name === "") return { save: () => null };
      const parsed = propertyKeySchema.safeParse(name);
      if (!parsed.success) return { error: parsed.error.issues[0]!.message };
      if (names.has(name)) return { error: taken(name) };
      return {
        save: () => {
          const result = add(name);
          if ("error" in result) return result.error;
          added.current = result.id;
          return null;
        },
      };
    },
  });
  const { onChange, onFocus, onBlur, onKeyDown } = draft.props;

  useImperativeHandle(ref, () => ({
    finish() {
      const before = added.current;
      if (draft.commit()) return added.current === before ? 0 : 1;
      input.current?.focus();
      return null;
    },
  }));

  /** Closes if the name was taken up, and goes to it. */
  function enter(saved: boolean): void {
    if (saved && added.current !== undefined) onDone(added.current);
  }

  return (
    <div className="flex flex-col gap-1">
      <Combobox<Suggestion>
        ref={input}
        aria-label="New property name"
        aria-describedby={draft.error === null ? undefined : errorId}
        aria-invalid={draft.error !== null || undefined}
        placeholder="Property name"
        autoComplete="off"
        autoFocus
        open={open}
        onOpenChange={setOpen}
        items={free}
        itemToString={({ name }) => name}
        inputValue={draft.text}
        renderItem={({ name, kind }) => (
          <span className="flex w-full items-center gap-2">
            <span className="truncate">{name}</span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{KINDS[kind]}</span>
          </span>
        )}
        emptyMessage={null}
        onValueChange={(picked) => picked && enter(draft.pick(picked.name))}
        // Typing only: the component also rewrites its input on its own account, which must not count.
        onInput={onChange}
        onFocus={onFocus}
        onBlur={(event) => {
          const text = event.currentTarget.value.trim();
          onBlur();
          // Closed once the press that left has ended, unless the name is refused.
          callOff.current = afterPress(() => {
            if (text === "" || draft.commit()) onDone();
          });
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            draft.discard();
            onCancel();
          } else if (!event.currentTarget.getAttribute("aria-activedescendant")) {
            // With an entry of the list highlighted, Enter takes that instead.
            onKeyDown(event);
            if (event.key === "Enter") enter(draft.commit());
          }
        }}
      />
      {draft.error !== null && <Refusal id={errorId}>{draft.error}</Refusal>}
    </div>
  );
}

export function PropertyList({ of, properties, suggestions, change }: Props) {
  const [held, setRows] = useState<Row[]>([]);
  const [working, setWorking] = useState<string | null>(null);
  // Which field for a new name is open, counted so that one asked for while another is open is a fresh one.
  const [adding, setAdding] = useState<number | null>(null);
  const opened = useRef(0);
  const newName = useRef<NewPropertyHandle>(null);
  const [added, setAdded] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const rows = rowsFor(held, properties, working);
  if (rows !== held) setRows(rows);

  const update = (id: string, next: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.id === id ? { ...row, ...next } : row)));
  const full = rows.length >= LIMITS.properties;
  const roomFor = `A thing can hold ${LIMITS.properties} properties.`;

  /** Adds the property, leaving the focus where it is. */
  function add(name: string): { id: string } | { error: string } {
    // The last place may have been taken, elsewhere, while the name was being typed.
    if (full) return { error: roomFor };
    const kind = suggestions.find((each) => each.name === name)?.kind ?? "text";
    // Text can be empty, so it is there at once. Other kinds are saved with their first value.
    if (kind === "text") {
      const error = change(`Add ${name} to ${of}`, { [name]: { kind, value: "" } });
      if (error !== null) return { error };
    }
    const id = randomId();
    setRows((all) => [...all, { id, name, pending: kind === "text" ? undefined : kind }]);
    return { id };
  }

  function remove(row: Row): void {
    if (Object.hasOwn(properties, row.name)) change(`Remove ${row.name} from ${of}`, { [row.name]: null });
    setRows((all) => all.filter(({ id }) => id !== row.id));
    setWorking(null);
    // Not left on the page's body, where the next Delete would mean the node.
    addButton.current?.focus({ preventScroll: true });
  }

  function onFocus(event: FocusEvent) {
    const id = event.target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (id) setWorking(id);
  }

  function onBlur(event: FocusEvent) {
    const next = event.relatedTarget;
    // A row's menu is outside the list on the page, but not to the person.
    if (next && (event.currentTarget.contains(next) || next.closest("[role=menu]"))) return;
    setWorking(null);
  }

  const free = suggestions.filter(({ name }) => !rows.some((row) => row.name === name));

  return (
    <section aria-label="Properties" className="mt-2 flex flex-col gap-3">
      <h3 className="-mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Properties</h3>
      {rows.length > 0 && (
        <ul className="flex flex-col gap-3" onFocus={onFocus} onBlur={onBlur}>
          {rows.map((row) => {
            const value: PropertyValue | undefined = Object.hasOwn(properties, row.name)
              ? properties[row.name]
              : undefined;
            return (
                <PropertyRow
                  key={row.id}
                  id={row.id}
                  name={row.name}
                  of={of}
                  value={value}
                  pending={row.pending === value?.kind ? undefined : row.pending}
                  others={new Set(rows.filter((other) => other !== row).map(({ name }) => name))}
                  focus={row.id === added}
                  onRename={(name) => {
                    if (value) {
                      const error = change(`Rename ${row.name} to ${name} on ${of}`, { [row.name]: null, [name]: value });
                      if (error !== null) return error;
                    }
                    update(row.id, { name });
                    return null;
                  }}
                  onSave={(next, visit) => {
                    const error = change(`Set ${row.name} of ${of}`, { [row.name]: next }, visit);
                    if (error === null) update(row.id, { pending: undefined });
                    return error;
                  }}
                  onAsk={(pending) => update(row.id, { pending: pending ?? (value ? undefined : "text") })}
                  onRemove={() => remove(row)}
                />
            );
          })}
        </ul>
      )}
      {adding !== null && (
        <NewProperty
          key={adding}
          ref={newName}
          of={of}
          free={free}
          names={new Set(rows.map(({ name }) => name))}
          add={add}
          onDone={(focus) => {
            setAdding(null);
            if (focus === undefined) return;
            setAdded(focus);
            setWorking(focus);
          }}
          onCancel={() => {
            setAdding(null);
            requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
          }}
        />
      )}
      <Button
        ref={addButton}
        variant="ghost"
        aria-disabled={full}
        className="-ml-[calc(var(--space-2)+var(--control-border-width))] self-start px-2 text-muted-foreground"
        onClick={() => {
          // A name still in the open field is taken up first. One that is refused stays, to be put right.
          if (full) return;
          const added = newName.current ? newName.current.finish() : 0;
          if (added === null) return;
          // That may have been the last there is room for.
          setAdding(rows.length + added < LIMITS.properties ? (opened.current += 1) : null);
        }}
      >
        <Plus aria-hidden="true" />
        Add property
      </Button>
      {full && <p className="text-xs text-muted-foreground">{roomFor}</p>}
    </section>
  );
}
