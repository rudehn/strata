import { Alert, Button, Dialog, DialogClose, Field, Input, Textarea } from "@rudehn/ui";
import { LIMITS, modelSchema } from "@strata/core";
import { useId, useRef, useState } from "react";
import type { SyntheticEvent } from "react";
import { asApiError } from "../lib/useLoad.ts";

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
  onSubmit: (fields: ModelFields) => Promise<void>;
}

/** Asks for a model's name and description. Stays open, with the reason, if submitting them fails. */
export function ModelDialog({ open, onOpenChange, onOpenChangeComplete, title, action, initial, onSubmit }: Props) {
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
      await onSubmit(fields);
      onOpenChange(false);
    } catch (error) {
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
