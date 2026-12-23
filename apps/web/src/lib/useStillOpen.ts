import { useLayoutEffect, useRef } from "react";

/** Whether a dialog is still up, for a request it made that finishes after people may have dismissed it. */
export function useStillOpen(open: boolean) {
  const still = useRef(open);
  useLayoutEffect(() => {
    still.current = open;
    return () => {
      still.current = false;
    };
  }, [open]);
  return still;
}
