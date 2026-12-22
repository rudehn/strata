// Whether a mouse button or finger is down. What moves things on the page waits for it to lift, so that a click lands
// on what was pointed at.

/** How lately a press must have lifted to still be the one that did something. */
const JUST = 450;

let down = false;
let x = 0;
let y = 0;
let lifted = -Infinity;
const waiting = new Set<() => void>();

function press(event: MouseEvent): void {
  down = true;
  [x, y] = [event.clientX, event.clientY];
}

function lift(): void {
  if (!down) return;
  down = false;
  lifted = performance.now();
  // After the click that the lifting makes.
  setTimeout(() => {
    if (down) return;
    for (const then of waiting) {
      waiting.delete(then);
      then();
    }
  });
}

// From the start, ahead of the canvas's own, which keep some of these to themselves. A finger lifts and only then
// presses the mouse, so both kinds are watched.
if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "mousedown"] as const) window.addEventListener(type, press, true);
  for (const type of ["pointerup", "pointercancel", "mouseup", "contextmenu"]) window.addEventListener(type, lift, true);
}

export const isPressed = () => down;

/** Where the press was that is down now or has only just lifted. */
export const lastPress = () => (down || performance.now() - lifted < JUST ? { x, y } : undefined);

/** Runs it now, or once nothing is pressed. @returns what calls it off. */
export function afterPress(then: () => void): () => void {
  if (down) waiting.add(then);
  else then();
  return () => void waiting.delete(then);
}
