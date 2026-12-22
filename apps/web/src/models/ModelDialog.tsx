import { Alert, Button, Dialog, DialogClose, Field, Input, Textarea } from "@rudehn/ui";
import { LIMITS, modelSchema } from "@strata/core";
import { useId, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import type { ApiError } from "../api/client.ts";
import { asApiError } from "../lib/useLoad.ts";
import { useStillOpen } from "../lib/useStillOpen.ts";

export interface ModelFields {
  name: string;
  description: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called when the dialog has finished opening or closing. */
  onOpenChangeComplete?: (open: boolean) => void;
  title: string;
  /** The label of the button that submits. */
  action: string;
  initial?: ModelFields;
  /** Saves the fields. What it resolves to is then told whether the dialog is still open or has been dismissed. */
  onSubmit: (fields: ModelFields) => Promise<((stillOpen: boolean) => unknown) | void>;
  /** Takes the reason for a failure that came after the dialog was dismissed. */
  onLateFailure: (error: ApiError) => void;
}

/** Asks for a model's name and description. Stays open, with the reason, if submitting them fails. */
export function ModelDialog(props: Props) {
  const { open, onOpenChange, onOpenChangeComplete, title, action, initial, onSubmit, onLateFailure } = props;
  const stillOpen = useStillOpen(open);
  const form = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [nameError, setNameError] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    const fields = { name: name.trim(), description };
    const parsed = modelSchema.safeParse(fields);
    const nameIssue = parsed.error?.issues.find((issue) => issue.path[0] === "name");
    setNameError(nameIssue?.message);
    if (nameIssue) nameInput.current?.focus();
    setFailure(parsed.success || nameIssue ? undefined : parsed.error.issues[0]?.message);
    if (!parsed.success) return;
    setBusy(true);
    try {
      const next = await onSubmit(fields);
      const shown = stillOpen.current;
      if (shown) onOpenChange(false);
      await next?.(shown);
    } catch (error) {
      if (!stillOpen.current) return onLateFailure(asApiError(error));
      setFailure(asApiError(error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      title={title}
      footer={
        <>
          <DialogClose render={<Button variant="outline">Cancel</Button>} />
          <Button type="submit" form={form} variant="primary" aria-disabled={busy}>
            {action}
          </Button>
        </>
      }
    >
      <form id={form} noValidate className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <Field label="Name" error={nameError} className="max-w-none">
          <Input
            ref={nameInput}
            value={name}
            maxLength={LIMITS.name}
            autoComplete="off"
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Description" hint="Optional." className="max-w-none">
          <Textarea
            autoGrow
            maxRows={8}
            value={description}
            maxLength={LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        {failure !== undefined && (
          <Alert variant="destructive" className="max-w-none">
            {failure}
          </Alert>
        )}
      </form>
    </Dialog>
  );
}
