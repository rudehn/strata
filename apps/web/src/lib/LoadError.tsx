import { Alert, Button } from "@rudehn/ui";
import type { ApiError } from "../api/client.ts";
import { bringIntoView } from "./bringIntoView.ts";

interface Props {
  error: ApiError;
  /** Whether another attempt is on its way. */
  retrying: boolean;
  onRetry: () => void;
}

export function LoadError({ error, retrying, onRetry }: Props) {
  const unreachable = error.status === 0;
  return (
    <Alert
      ref={bringIntoView}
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
