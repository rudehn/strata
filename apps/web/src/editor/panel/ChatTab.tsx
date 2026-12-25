// The chat's side of the panel. Its code is a chunk of its own, fetched when it is first opened.
import { Button } from "@rudehn/ui";
import { useEffect, useState } from "react";
import type { ComponentType } from "react";

let loaded: ComponentType | undefined;
const load = async () => (loaded ??= (await import("../../chat/ChatPanel.tsx")).ChatPanel);

export function ChatTab() {
  const [Panel, setPanel] = useState(() => loaded);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Panel || failed) return;
    void load().then(
      (panel) => setPanel(() => panel),
      () => setFailed(true),
    );
  }, [Panel, failed]);

  if (Panel) return <Panel />;
  return (
    <div role="status" className="flex flex-col items-start gap-3 p-4 text-sm text-muted-foreground">
      {failed ? "The chat could not be loaded." : "Loading..."}
      {failed && (
        <Button variant="outline" onClick={() => setFailed(false)}>
          Try again
        </Button>
      )}
    </div>
  );
}
