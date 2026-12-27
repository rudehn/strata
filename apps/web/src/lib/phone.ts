// A screen as narrow as a phone's, where the panel is a sheet at the bottom. The same width as Tailwind's `max-sm`.
import { useSyncExternalStore } from "react";

export const PHONE = "(max-width: 40rem)";
/** A phone, or a screen too short for all that stands under one another in a panel, such as one held sideways. */
export const CRAMPED = `${PHONE}, (max-height: 32rem)`;

function subscribeTo(media: string) {
  return (changed: () => void) => {
    const query = window.matchMedia?.(media);
    query?.addEventListener("change", changed);
    return () => query?.removeEventListener("change", changed);
  };
}

const matches = (media: string) => window.matchMedia?.(media).matches ?? false;
const whenCramped = subscribeTo(CRAMPED);
const whenPhone = subscribeTo(PHONE);

export const isPhone = () => matches(PHONE);
const isCramped = () => matches(CRAMPED);
/** Whether there is no height to spare, drawn again when that changes. */
export const useCramped = () => useSyncExternalStore(whenCramped, isCramped);
/** Whether this is a phone, drawn again when that changes. */
export const usePhone = () => useSyncExternalStore(whenPhone, isPhone);
