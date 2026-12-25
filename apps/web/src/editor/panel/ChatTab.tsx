// The chat's side of the panel. Its code is a chunk of its own, fetched when it is first opened.
import { Button } from "@rudehn/ui";
import { useEffect, useRef, useState } from "react";
import type { ComponentType } from "react";

let loaded: ComponentType | undefined;
const load = async () => (loaded ??= (await import("../../chat/ChatPanel.tsx")).ChatPanel);

export function ChatTab() {
  const [Panel, setPanel] = useState(() => loaded);
  const [failed, setFailed] = useState(false);
  // Stays while what is in it changes, so it can keep the keyboard when "Try again" goes.
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (Panel || failed) return;
    void load().then(
      (panel) => setPanel(() => panel),
      () => setFailed(true),
    );
  }, [Panel, failed]);

  return (
    <div
      ref={box}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
      {Panel ? (
        <Panel />
      ) : (
        <div role="status" className="flex flex-col items-start gap-3 p-4 text-sm text-muted-foreground">
          {failed ? "The chat could not be loaded." : "Loading..."}
          {failed && (
            <Button
              variant="outline"
              onClick={() => {
                box.current?.focus({ preventScroll: true });
                setFailed(false);
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
