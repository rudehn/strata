// The properties of one node or edge, in an order that holds while they are being worked on, and the way to add one.
import { Button, Combobox } from "@rudehn/ui";
import { LIMITS, propertyKeySchema } from "@strata/core";
import type { Properties, PropertyPatch, PropertyValue } from "@strata/core";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import type { FocusEvent } from "react";
import { randomId } from "../../lib/randomId.ts";
import { ERROR, KINDS } from "./PropertyValueInput.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
import { PropertyRow, taken } from "./PropertyRow.tsx";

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

export function PropertyList({ of, properties, suggestions, change }: Props) {
  const [held, setRows] = useState<Row[]>([]);
  const [working, setWorking] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [listOpen, setListOpen] = useState(true);
  const [refused, setRefused] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const rows = rowsFor(held, properties, working);
  if (rows !== held) setRows(rows);

  const update = (id: string, next: Partial<Row>) =>
    setRows((all) => all.map((row) => (row.id === id ? { ...row, ...next } : row)));
  const full = rows.length >= LIMITS.properties;

  function add(typed: string): void {
    const name = typed.trim();
    if (!propertyKeySchema.safeParse(name).success) return setRefused("Use a shorter name.");
    if (rows.some((row) => row.name === name)) return setRefused(taken(name));
    const kind = suggestions.find((each) => each.name === name)?.kind ?? "text";
    // Text can be empty, so it is there at once. Other kinds are saved with their first value.
    if (kind === "text") {
      const error = change(`Add ${name} to ${of}`, { [name]: { kind, value: "" } });
      if (error !== null) return setRefused(error);
    }
    const id = randomId();
    setRows((all) => [...all, { id, name, pending: kind === "text" ? undefined : kind }]);
    setAdded(id);
    setWorking(id);
    setAdding(false);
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
    <section aria-label="Properties" className="flex flex-col gap-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Properties</h3>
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
      {adding ? (
        <div className="flex flex-col gap-1">
          <Combobox<Suggestion>
            aria-label="New property name"
            placeholder="Property name"
            autoFocus
            open={listOpen}
            onOpenChange={setListOpen}
            items={free}
            itemToString={({ name }) => name}
            renderItem={({ name, kind }) => (
              <span className="flex w-full items-center gap-2">
                <span className="truncate">{name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{KINDS[kind]}</span>
              </span>
            )}
            emptyMessage={null}
            onValueChange={(picked) => picked && add(picked.name)}
            onCreate={add}
            createOnBlur
            createOnExactMatch
            onInputValueChange={() => setRefused(null)}
            onBlur={(event) => {
              // Left empty, it was not wanted.
              if (event.currentTarget.value.trim() === "") setAdding(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setAdding(false);
              requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
            }}
          />
          {refused !== null && (
            <p role="alert" className={ERROR}>
              {refused}
            </p>
          )}
        </div>
      ) : null}
      <Button
        ref={addButton}
        variant="ghost"
        aria-disabled={full}
        className="-ml-3 self-start text-muted-foreground"
        onClick={() => {
          if (full) return;
          setRefused(null);
          setListOpen(true);
          setAdding(true);
        }}
      >
        <Plus aria-hidden="true" />
        Add property
      </Button>
      {full && <p className="text-xs text-muted-foreground">A thing can hold {LIMITS.properties} properties.</p>}
    </section>
  );
}
