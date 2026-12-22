import { Alert, Button } from "@rudehn/ui";
import { useEffect, useRef } from "react";
import type { ApiError } from "../api/client.ts";
import { bringIntoView } from "./bringIntoView.ts";

interface Props {
  error: ApiError;
  /** Whether another attempt is on its way. */
  retrying: boolean;
  onRetry: () => void;
  /** Changes when something else has failed under this error, to bring it into view again. */
  nudge?: number;
}

export function LoadError({ error, retrying, onRetry, nudge }: Props) {
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => bringIntoView(alert.current), []);
  useEffect(() => {
    // Not when a nudge is taken away, which is nothing to look at.
    if (nudge !== undefined) bringIntoView(alert.current);
  }, [nudge]);
  const unreachable = error.status === 0;
  return (
    <Alert
      ref={alert}
      variant="destructive"
      title={unreachable ? "Cannot reach the server" : "That did not load"}
      className="max-w-none scroll-my-4"
      action={
        <Button variant="outline" size="sm" aria-disabled={retrying} onClick={() => !retrying && onRetry()}>
          Retry
        </Button>
      }
    >
      {unreachable ? "Check that you are on the network where Strata runs." : error.message}
    </Alert>
  );
}
