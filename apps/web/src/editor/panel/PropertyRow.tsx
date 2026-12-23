// A property: its name, its kind, its value and the way to remove it.
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Textarea } from "@rudehn/ui";
import { asText, propertyKeySchema } from "@strata/core";
import type { PropertyValue } from "@strata/core";
import { ChevronDown, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { convertText, GROWS, KINDS, parseValue, PropertyValueInput } from "./PropertyValueInput.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
import { Refusal } from "./Refusal.tsx";
import { useDraft } from "./useDraft.ts";

export const taken = (name: string) => `This already has a property called ${name}.`;

interface Props {
  /** Of the row, for whoever watches where the focus is. */
  id: string;
  name: string;
  /** The name of the thing that has it. */
  of: string;
  /** Absent until it is first given one. */
  value: PropertyValue | undefined;
  /** The kind that was chosen, while its value is still to be given. */
  pending: PropertyKind | undefined;
  /** The names the other properties have. */
  others: ReadonlySet<string>;
  /** Whether to take the focus, as one just added does. */
  focus: boolean;
  onRename: (name: string) => string | null;
  onSave: (value: PropertyValue, visit: object) => string | null;
  /** Asks for a value of another kind. */
  onAsk: (kind: PropertyKind | undefined) => void;
  onRemove: () => void;
}

export function PropertyRow({ id, name, of, value, pending, others, focus, onRename, onSave, onAsk, onRemove }: Props) {
  const errorId = useId();
  const row = useRef<HTMLLIElement>(null);
  const kind = pending ?? value?.kind ?? "text";
  const naming = useDraft({
    stored: name,
    what: `The new name of ${name} on ${of}`,
    // A name is one change, not one for every rest in typing it.
    pause: false,
    oneLine: true,
    parse: (text) => {
      const next = text.trim();
      if (next === name) return { save: () => null };
      const parsed = propertyKeySchema.safeParse(next);
      if (!parsed.success) return { error: next === "" ? "Give the property a name." : parsed.error.issues[0]!.message };
      if (others.has(next)) return { error: taken(next) };
      return { save: () => onRename(next) };
    },
  });
  const typed = useDraft({
    // While another kind is asked for, what is there stays in the field to be corrected.
    stored: value ? asText(value) : "",
    what: `${name} of ${of}`,
    oneLine: kind !== "text",
    parse: (text) => {
      const read = parseValue(kind, text);
      return "error" in read ? read : { save: (visit) => onSave(read.value, visit) };
    },
  });

  useLayoutEffect(() => {
    if (focus) row.current?.querySelector<HTMLElement>("[data-value] :is(textarea, input, button)")?.focus();
  }, [focus]);

  /** Converts what is in the field, saved or not. */
  function choose(next: PropertyKind): void {
    const text = typed.text;
    const same = next === value?.kind;
    const read = convertText(text, next);
    if (text === "" || (same && text === asText(value))) {
      typed.discard();
      return onAsk(next);
    }
    onAsk(next);
    if ("error" in read) return typed.refuse(read.error);
    typed.discard();
    const refused = onSave(read.value, {});
    if (refused !== null) typed.refuse(refused);
  }

  function pick(yes: boolean): void {
    typed.discard();
    const refused = onSave({ kind: "boolean", value: yes }, {});
    if (refused !== null) typed.refuse(refused);
  }

  function remove(): void {
    // What was typed goes with it.
    naming.discard();
    typed.discard();
    onRemove();
  }

  return (
    <li ref={row} data-row={id} className="flex flex-col gap-0.5">
      <div className="flex items-start gap-1">
        <Textarea
          {...naming.props}
          aria-label={`Name of property ${name}`}
          aria-describedby={naming.error === null ? undefined : errorId}
          autoGrow
          rows={1}
          maxRows={GROWS}
          className="strata-small strata-quiet -ml-[calc(var(--space-2)+var(--control-border-width))] min-w-0 flex-1 px-2 font-medium wrap-anywhere"
        />
        <Menu
          align="end"
          trigger={
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Kind of ${name}: ${KINDS[kind]}`}
              className="shrink-0 gap-1 px-2 text-xs font-normal text-muted-foreground"
            >
              {KINDS[kind]}
              <ChevronDown aria-hidden="true" />
            </Button>
          }
        >
          <MenuRadioGroup<PropertyKind> value={kind} onValueChange={choose}>
            {(Object.keys(KINDS) as PropertyKind[]).map((each) => (
              <MenuRadioItem key={each} value={each}>
                {KINDS[each]}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </Menu>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove ${name}`}
          title="Remove property"
          // Centred under the panel's own close button, whose middle is 14px in from the panel's padding.
          className="mr-[calc(0.875rem-var(--control-height-compact)/2)] w-(--control-height-compact) shrink-0 px-0 text-muted-foreground"
          onClick={remove}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {naming.error !== null && <Refusal id={errorId}>{naming.error}</Refusal>}
      <div data-value>
        <PropertyValueInput name={name} kind={kind} value={value} draft={typed} onPick={pick} />
      </div>
    </li>
  );
}
