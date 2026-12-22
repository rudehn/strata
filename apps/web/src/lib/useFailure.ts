import { useCallback, useRef, useState } from "react";
import type { ApiError } from "../api/client.ts";

export interface Failure {
  message: string;
  status: number;
  /** Whether the message says what was being done. */
  named: boolean;
  /** Counts the failures, so that each one is brought into view, the same as the last or not. */
  number: number;
}

/** The last action on a page that failed. */
export function useFailure() {
  const [failure, setFailure] = useState<Failure>();
  const count = useRef(0);

  const clear = useCallback(() => setFailure(undefined), []);
  /** @param what Says what was being done, for where the place it is shown does not. */
  const report = useCallback(({ message, status }: ApiError, what?: string) => {
    count.current += 1;
    const text = what === undefined ? message : `${what} ${message}`;
    setFailure({ message: text, status, named: what !== undefined, number: count.current });
  }, []);

  return { failure, clear, report };
}

/** Whether a load error already says it all: the server cannot be reached. */
export const saidAlready = (failure: Failure, loadError: ApiError | undefined) =>
  loadError?.status === 0 && failure.status === 0 && !failure.named;
