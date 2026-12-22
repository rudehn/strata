import { Alert, Button, Dialog, DialogClose } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import { useState } from "react";
import { asApiError } from "../lib/useLoad.ts";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  /** The model's name. */
  name: string;
  /** Deletes the model. The dialog stays open, with the reason, if this fails. */
  onDelete: () => Promise<void>;
}

export function DeleteModelDialog({ open, onOpenChange, onOpenChangeComplete, name, onDelete }: Props) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await onDelete();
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
      title="Delete model?"
      footer={
        <>
          <DialogClose render={<Button variant="outline">Cancel</Button>} />
          <Button variant="destructive" aria-disabled={busy} onClick={() => void confirm()}>
            Delete
          </Button>
        </>
      }
    >
      <p className="line-clamp-6 text-sm text-muted-foreground wrap-anywhere">
        “{name}” moves to the trash for {TRASH_DAYS} days, where you can restore it.
      </p>
      {failure !== undefined && (
        <Alert variant="destructive" className="mt-4 max-w-none">
          {failure}
        </Alert>
      )}
    </Dialog>
  );
}
