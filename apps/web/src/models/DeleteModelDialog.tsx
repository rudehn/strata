import { Alert, Button, Dialog, DialogClose } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import { useState } from "react";
import type { ApiError } from "../api/client.ts";
import { asApiError } from "../lib/useLoad.ts";
import { useStillOpen } from "../lib/useStillOpen.ts";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete?: (open: boolean) => void;
  /** The model's name. */
  name: string;
  /** Deletes the model. The dialog stays open, with the reason, if this fails. */
  onDelete: () => Promise<void>;
  /** Takes the reason for a failure that came after the dialog was dismissed. */
  onLateFailure: (error: ApiError) => void;
  /** Where the focus goes on closing, if not back to what opened the dialog. */
  finalFocus?: () => HTMLElement | null;
}

export function DeleteModelDialog(props: Props) {
  const { open, onOpenChange, onOpenChangeComplete, name, onDelete, onLateFailure, finalFocus } = props;
  const stillOpen = useStillOpen(open);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await onDelete();
      // Once dismissed, there is nothing of this dialog's left to close, and another may be open.
      if (stillOpen.current) onOpenChange(false);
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
      title="Delete model?"
      finalFocus={() => finalFocus?.() ?? true}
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
