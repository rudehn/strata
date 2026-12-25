// The name, type and description fields.
import type { BaseUIEvent } from "@base-ui/react/types";
import { Combobox, Field, Textarea } from "@rudehn/ui";
import { useState } from "react";
import { GROWS } from "./PropertyValueInput.tsx";
import { useDraft } from "./useDraft.ts";
import type { Parsed } from "./useDraft.ts";

interface Props {
  /** What the model holds. */
  value: string;
  /** For a message: "The name of API". */
  what: string;
  parse: (text: string) => Parsed;
}

export function NameField({ value, what, parse }: Props) {
  const draft = useDraft({ stored: value, what, parse, oneLine: true });
  const [typed, setTyped] = useState(false);
  return (
    <Field label="Name" error={draft.error ?? undefined} className="max-w-none">
      <Textarea
        {...draft.props}
        // Empty and not typed in, it has nothing to undo, and the key for that is the model's: see useShortcuts.
        data-untouched={(draft.text === "" && !typed) || undefined}
        onChange={(event) => {
          setTyped(true);
          draft.props.onChange(event);
        }}
        onFocus={() => {
          setTyped(false);
          draft.props.onFocus();
        }}
        autoGrow
        rows={1}
        maxRows={GROWS}
        className="strata-field font-medium wrap-anywhere"
      />
    </Field>
  );
}

export function DescriptionField({ value, what, parse }: Props) {
  const draft = useDraft({ stored: value, what, parse, lines: true });
  return (
    <Field label="Description" error={draft.error ?? undefined} className="max-w-none">
      <Textarea {...draft.props} autoGrow rows={1} maxRows={GROWS} className="strata-field wrap-anywhere" />
    </Field>
  );
}

/** Free text, with the types in use to choose from. */
export function TypeField({ value, what, parse, types }: Props & { types: string[] }) {
  // A type is a choice, so it is saved when made, not at every rest in typing it.
  const draft = useDraft({ stored: value, what, parse, pause: false, oneLine: true });
  const { onChange, onFocus, onBlur, onKeyDown } = draft.props;
  const [open, setOpen] = useState(false);
  return (
    <Field label="Type" error={draft.error ?? undefined} className="max-w-none">
      <Combobox<string>
        // With nothing to suggest, the button that opens the list would do nothing.
        className={types.length === 0 ? "[&_button]:hidden" : undefined}
        items={types}
        open={open}
        onOpenChange={setOpen}
        itemToString={(type) => type}
        // An emptied field has no choice made, or its list would highlight the old type for Enter to take back.
        value={draft.text.trim() ? value || null : null}
        inputValue={draft.text}
        onValueChange={(type) => type !== null && draft.pick(type)}
        // Typing only: the component also rewrites its input on its own account, which must not count.
        onInput={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(event) => {
          // With the list closed, the component would take Escape to empty the field. It is for leaving the panel.
          if (event.key === "Escape" && event.currentTarget.getAttribute("aria-expanded") !== "true") {
            (event as BaseUIEvent<typeof event>).preventBaseUIHandler();
          }
          // With an entry of the list highlighted, Enter takes that instead.
          if (event.currentTarget.getAttribute("aria-activedescendant")) return;
          onKeyDown(event);
          // The type is saved, so the list has done its work, and would otherwise lie over the next field.
          // Not one that saved nothing: it only accepted a composed character, or came with Shift.
          if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.shiftKey) setOpen(false);
        }}
        emptyMessage={null}
        placeholder="No type"
        autoComplete="off"
      />
    </Field>
  );
}
