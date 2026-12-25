import { useSyncExternalStore } from "react";

const query = () => window.matchMedia?.("(pointer: coarse)");

function subscribe(changed: () => void) {
  const coarse = query();
  coarse?.addEventListener("change", changed);
  return () => coarse?.removeEventListener("change", changed);
}

/** Whether the screen is mainly touched. */
export const isCoarse = () => query()?.matches ?? false;
/** As isCoarse, and drawn again when that changes. */
export const useCoarsePointer = () => useSyncExternalStore(subscribe, isCoarse);
