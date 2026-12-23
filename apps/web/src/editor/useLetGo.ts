import { useLayoutEffect } from "react";

/**
 * For a list that has lost its highlighted item: whoever draws it shows it empty while `lost`, for one drawing that is
 * never seen, which lets go of the highlight. The person then says which, by typing or by an arrow.
 * @param done Draws the list again, with `lost` no longer set.
 */
export function useLetGo(lost: boolean, done: () => void): void {
  useLayoutEffect(() => {
    // Once the list has seen itself empty, and before anything is painted.
    if (lost) queueMicrotask(done);
  }, [lost, done]);
}
