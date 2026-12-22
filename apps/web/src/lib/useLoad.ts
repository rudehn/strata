import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client.ts";

export interface Loaded<T> {
  /** The last answer, kept while the next is on its way. */
  data?: T;
  error?: ApiError;
  loading: boolean;
  reload: () => void;
}

export const asApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError(0, "unknown", "Something went wrong.");

/** Reads something from the server when first shown, and again on reload(). `load` must keep its identity. */
export function useLoad<T>(load: () => Promise<T>): Loaded<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ data?: T; error?: ApiError; attempt: number; load?: () => Promise<T> }>({
    attempt: -1,
  });

  useEffect(() => {
    // An answer that arrives after a newer request was made is of no use.
    let current = true;
    load().then(
      (data) => current && setResult({ data, attempt, load }),
      (error: unknown) =>
        current && setResult((last) => ({ data: last.data, error: asApiError(error), attempt, load })),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const reload = useCallback(() => setAttempt((last) => last + 1), []);
  const same = result.load === load;
  return {
    data: same ? result.data : undefined,
    error: same ? result.error : undefined,
    loading: !same || result.attempt !== attempt,
    reload,
  };
}
