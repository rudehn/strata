// Where a message is written: Enter sends it, and Shift makes a line.
import { Button, Textarea } from "@rudehn/ui";
import { Send, Square, X } from "lucide-react";
import type { KeyboardEvent, ReactNode, Ref } from "react";
import { useCramped } from "../lib/phone.ts";

export interface ComposerProps {
  draft: string;
  /** An answer is being asked for or read, which "Stop" ends. */
  busy: boolean;
  /** Nothing can be sent for now. */
  blocked: boolean;
  onDraft: (draft: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** What is selected, which goes with the message. */
  about?: string;
  onLeaveOut?: () => void;
  /** Beside the buttons. */
  aside?: ReactNode;
  fieldRef?: Ref<HTMLTextAreaElement>;
}

export function Composer(props: ComposerProps) {
  const { draft, busy, blocked, onDraft, onSend, onStop, about, onLeaveOut, aside, fieldRef } = props;
  const ready = !busy && !blocked && draft.trim() !== "";

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== "Enter" || event.shiftKey) return;
    // The Enter that ends a composition chooses what was meant. Safari gives it the code of one still composing.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (ready) onSend();
  }

  // Where there is no height to spare: one row while empty, and what is selected beside the buttons.
  const cramped = useCramped();
  const chosen = about !== undefined && (
    <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground flex-1">
      <p className="min-w-0 truncate" title={about}>
        About: {about}
      </p>
      <Button variant="ghost" size="icon" aria-label="Leave the selection out" onClick={onLeaveOut}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );

  return (
    <div className="flex shrink-0 flex-col gap-2 px-4 pt-2 pb-3 max-sm:gap-1.5 max-sm:pt-1 max-sm:pb-2 [@media(max-height:32rem)]:gap-1.5 [@media(max-height:32rem)]:pt-1 [@media(max-height:32rem)]:pb-2">
      {!cramped && chosen}
      <Textarea
        ref={fieldRef}
        data-chat-field
        aria-label="Message"
        placeholder="Ask or tell..."
        autoGrow
        rows={cramped ? 1 : 2}
        maxRows={8}
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={onKeyDown}
        enterKeyHint="send"
      />
      <div className="flex items-center justify-between gap-2">
        {cramped && chosen}
        <div className="flex min-w-0 items-center gap-2">{aside}</div>
        {/* One button in two guises. The second click of a double click on "Send" is not a wish to stop. */}
        {busy ? (
          <Button variant="outline" size="sm" className="shrink-0" onClick={(event) => event.detail < 2 && onStop()}>
            <Square aria-hidden="true" />
            <span className={cramped ? "sr-only" : undefined}>Stop</span>
          </Button>
        ) : (
          <Button size="sm" className="shrink-0" aria-disabled={!ready} onClick={() => ready && onSend()}>
            <Send aria-hidden="true" />
            {/* The sign says it where the row has what is selected too. */}
            <span className={cramped ? "sr-only" : undefined}>Send</span>
          </Button>
        )}
      </div>
    </div>
  );
}
