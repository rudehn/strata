// Whether this browser has been told whom what is written goes to.
const KEY = "strata.chat.privacy-seen";

// As it was before this visit, during which what was said stays on the screen.
let before: string | null | undefined;

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    // Better said again than never.
    return null;
  }
}

/** Whether an earlier visit said that it goes to sentTo. From the next visit on, it has been said. */
export function toldBefore(sentTo: string): boolean {
  if (before === undefined) before = read();
  try {
    localStorage.setItem(KEY, sentTo);
  } catch {
    // Then it is said again.
  }
  return before === sentTo;
}
