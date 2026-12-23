import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client.ts";

export interface Loaded<T> {
  /** The last answer, kept while the next is on its way. */
  data?: T;
  error?: ApiError;
  loading: boolean;
  /** Resolves once the next answer has come, whether or not it is a success. */
  reload: () => Promise<void>;
}

export const asApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError(0, "unknown", "Something went wrong.");

/** Reads something from the server when first shown, and again on reload(). `load` must keep its identity. */
export function useLoad<T>(load: () => Promise<T>): Loaded<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ data?: T; error?: ApiError; attempt: number; load?: () => Promise<T> }>({
    attempt: -1,
  });

  // Those waiting for the answer to a reload.
  const waiting = useRef<(() => void)[]>([]);

  useEffect(() => {
    // An answer that arrives after a newer request was made is of no use.
    let current = true;
    const answered = (next: (last: { data?: T }) => { data?: T; error?: ApiError }) => {
      if (!current) return;
      setResult((last) => ({ ...next(last), attempt, load }));
      for (const resolve of waiting.current.splice(0)) resolve();
    };
    load().then(
      (data) => answered(() => ({ data })),
      (error: unknown) => answered((last) => ({ data: last.data, error: asApiError(error) })),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const reload = useCallback(
    () =>
      new Promise<void>((resolve) => {
        waiting.current.push(resolve);
        setAttempt((last) => last + 1);
      }),
    [],
  );
  const same = result.load === load;
  return {
    data: same ? result.data : undefined,
    error: same ? result.error : undefined,
    loading: !same || result.attempt !== attempt,
    reload,
  };
}
