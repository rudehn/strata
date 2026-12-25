// What could not be saved, until it is dismissed. It lies over the top of the canvas rather than pushing it down, which
// would move everything on it, in the middle of a drag too: see where it is put.
import { Alert, Button } from "@rudehn/ui";
import { X } from "lucide-react";
import { useStore } from "zustand";
import { dismissLosses, losses } from "./notices.ts";

export function LostAlert({ modelId }: { modelId: string }) {
  const messages = useStore(losses, (all) => all[modelId]?.messages);
  if (!messages) return null;

  function dismiss(): void {
    dismissLosses(modelId);
    // The button goes with the alert, and the keyboard would go nowhere.
    document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true });
  }

  return (
    <Alert
      variant="destructive"
      data-lost
      // A screen reader is told of what is added, not of all of it again.
      aria-atomic="false"
      className="pointer-events-auto max-w-none flex-nowrap items-start self-stretch rounded-none border-x-0 border-t-0 pr-2"
      // The button is taller than a line of the text, and centred on the first.
      action={
        <Button variant="ghost" size="icon" aria-label="Dismiss" className="-my-2 pointer-coarse:-my-3" onClick={dismiss}>
          <X aria-hidden="true" />
        </Button>
      }
    >
      {/* A long list scrolls, cut part way through a line to show it, and takes the keyboard to be scrolled with. */}
      <div
        role="group"
        aria-label="Changes that were not saved"
        tabIndex={0}
        className="max-h-[min(10.5rem,25dvh)] overflow-y-auto rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-sm:max-h-[min(6.875rem,25dvh)]"
      >
        {messages.map((message, index) => (
          // Only ever added to at the end.
          <p key={index} className="not-first:mt-2">
            {message}
          </p>
        ))}
      </div>
    </Alert>
  );
}
