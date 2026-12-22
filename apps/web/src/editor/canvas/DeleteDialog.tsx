import { Button, Dialog, DialogClose } from "@rudehn/ui";
import { useStore } from "zustand";
import type { Commands } from "./commands.ts";
import { useEditor } from "./ui.ts";

/** Asks before a deletion that takes more than what is selected. */
export function DeleteDialog({ commands }: { commands: Commands }) {
  const { ui } = useEditor();
  const asking = useStore(ui, (state) => state.asking);
  if (!asking?.question) return null;
  const close = () => ui.setState({ asking: null });
  const split = asking.question.indexOf("? ") + 1;

  return (
    <Dialog
      open
      onOpenChange={close}
      title={asking.question.slice(0, split)}
      description={asking.question.slice(split + 1)}
      footer={
        <>
          <DialogClose>Cancel</DialogClose>
          <Button
            variant="destructive"
            autoFocus
            onClick={() => {
              commands.deleteAgreed();
              close();
            }}
          >
            Delete
          </Button>
        </>
      }
    />
  );
}
