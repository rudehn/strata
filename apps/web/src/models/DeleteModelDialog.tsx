import { Button, Dialog, DialogClose } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import { useState } from "react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  /** The model's name. */
  name: string;
  /** Deletes the model. It reports its own failures, so the dialog closes either way. */
  onDelete: () => Promise<void>;
}

export function DeleteModelDialog({ open, onOpenChange, onOpenChangeComplete, name, onDelete }: Props) {
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    await onDelete();
    onOpenChange(false);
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
    </Dialog>
  );
}
