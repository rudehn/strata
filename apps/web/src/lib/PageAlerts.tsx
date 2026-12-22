import { Alert } from "@rudehn/ui";
import { bringIntoView } from "./bringIntoView.ts";
import { LoadError } from "./LoadError.tsx";
import { saidAlready } from "./useFailure.ts";
import type { Failure } from "./useFailure.ts";
import type { Loaded } from "./useLoad.ts";

interface Props {
  /** What the page is showing. */
  load: Loaded<unknown>;
  failure: Failure | undefined;
  onRetry: () => void;
}

/** What has gone wrong on a page: with reading it, and with the last action. */
export function PageAlerts({ load, failure, onRetry }: Props) {
  const hidden = failure !== undefined && saidAlready(failure, load.error);
  return (
    <>
      {load.error && (
        <LoadError
          error={load.error}
          retrying={load.loading}
          onRetry={onRetry}
          nudge={hidden ? failure.number : undefined}
        />
      )}
      {failure !== undefined && !hidden && (
        <Alert key={failure.number} ref={bringIntoView} variant="destructive" className="max-w-none scroll-my-4">
          {failure.message}
        </Alert>
      )}
    </>
  );
}
