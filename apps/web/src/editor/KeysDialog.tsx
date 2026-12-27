import { Dialog } from "@rudehn/ui";
import { Fragment } from "react";
import { useStore } from "zustand";
import { returnPastPreview } from "./canvas/focus.ts";
import { useEditor } from "./canvas/ui.ts";
import { SHORTCUTS, written } from "./keys.ts";
import { useChatSettings } from "./chatSettings.ts";

/** Every shortcut there is, which "?" asks for. */
export function KeysDialog() {
  const { ui } = useEditor();
  const open = useStore(ui, (state) => state.showingKeys);
  const chat = useChatSettings();
  return (
    <Dialog
      open={open}
      onOpenChange={(showingKeys) => ui.setState({ showingKeys })}
      title="Keyboard shortcuts"
      // Where it was opened from, unless that went with a preview.
      finalFocus={() => returnPastPreview(ui) ?? true}
    >
      {/* The list is what scrolls, so that the keyboard can do it, and its ring is round what is in sight. */}
      <dl tabIndex={0} aria-label="Shortcuts" className="-mx-2 grid max-h-[calc(100dvh-11rem)] grid-cols-[minmax(0,1fr)_auto] overflow-y-auto rounded-sm px-2 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        {SHORTCUTS.filter(({ id }) => chat || id !== "ask").map(({ id, keys, says }) => (
          <Fragment key={id}>
            <dt className="border-t border-border py-1.5 pr-4 first:border-t-0">{says}</dt>
            <dd className="flex flex-wrap items-center justify-end gap-1 border-t border-border py-1.5 text-muted-foreground first-of-type:border-t-0">
              {keys.map((each, n) => (
                <Fragment key={each}>
                  {n > 0 && <span className="text-xs">or</span>}
                  <kbd className="rounded-sm border border-border bg-card px-1.5 font-sans text-xs whitespace-nowrap text-foreground">
                    {written(each)}
                  </kbd>
                </Fragment>
              ))}
            </dd>
          </Fragment>
        ))}
      </dl>
    </Dialog>
  );
}
