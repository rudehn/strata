// A property: its name, its kind, its value and the way to remove it.
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Textarea } from "@rudehn/ui";
import { propertyKeySchema } from "@strata/core";
import type { PropertyValue } from "@strata/core";
import { ChevronDown, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { convert, ERROR, KINDS, PropertyValueInput } from "./PropertyValueInput.tsx";
import type { PropertyKind } from "./PropertyValueInput.tsx";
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
      if (text === name) return { save: () => null };
      const parsed = propertyKeySchema.safeParse(text);
      if (!parsed.success || text.trim() === "") return { error: "Give the property a name." };
      if (others.has(text)) return { error: taken(text) };
      return { save: () => onRename(text) };
    },
  });

  useLayoutEffect(() => {
    if (focus) row.current?.querySelector<HTMLElement>("[data-value] :is(textarea, input, button)")?.focus();
  }, [focus]);

  function choose(next: PropertyKind): void {
    if (!value) return onAsk(next);
    const read = convert(value, next);
    if ("error" in read) return onAsk(next === value.kind ? undefined : next);
    onAsk(undefined);
    if (next !== value.kind) onSave(read.value, {});
  }

  const asked = pending && value ? convert(value, pending) : undefined;

  return (
    <li ref={row} data-row={id} className="flex flex-col gap-0.5">
      <div className="flex items-start gap-1">
        <Textarea
          {...naming.props}
          aria-label={`Name of property ${name}`}
          aria-describedby={naming.error === null ? undefined : errorId}
          autoGrow
          rows={1}
          maxRows={4}
          className="strata-small strata-quiet -ml-2 min-w-0 flex-1 px-2 font-medium wrap-anywhere"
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
          className="w-(--control-height-compact) shrink-0 px-0 text-muted-foreground"
          onClick={onRemove}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {naming.error !== null && (
        <p id={errorId} role="alert" className={ERROR}>
          {naming.error}
        </p>
      )}
      <div data-value>
        <PropertyValueInput
          key={kind}
          name={name}
          of={of}
          kind={kind}
          value={value}
          asked={asked && "error" in asked ? asked.error : undefined}
          onSave={onSave}
        />
      </div>
    </li>
  );
}
