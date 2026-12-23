// The interface is in English, so dates are written the same way whatever the browser is set to.
const LOCALE = "en-US";

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
const date = new Intl.DateTimeFormat(LOCALE, { dateStyle: "long" });
const dateAndTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: "long", timeStyle: "short" });

// Each unit with its length in seconds, longest first.
const UNITS = [
  ["year", 365 * 86_400],
  ["month", 30 * 86_400],
  ["week", 7 * 86_400],
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
] as const;

/** How long ago a time was, in words. One in the future, from a clock that differs, is "just now". */
export function relativeTime(iso: string, now: Date): string {
  const seconds = (now.getTime() - Date.parse(iso)) / 1000;
  if (seconds < 45) return "just now";
  for (const [unit, length] of UNITS) {
    if (seconds >= length) return relative.format(-Math.floor(seconds / length), unit);
  }
  return relative.format(-1, "minute");
}

export const fullDate = (iso: string) => date.format(new Date(iso));

export const fullTime = (iso: string) => dateAndTime.format(new Date(iso));
