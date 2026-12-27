// Whether a mouse button or finger is down. What moves things on the page waits for them all to lift, so that a click
// lands on what was pointed at and the view stays put under a pinch.

/** How lately a press must have lifted to still be the one that did something. */
const JUST = 450;

// The second press of something that the first took away lands on whatever is there instead. Three guards keep it from
// doing anything: `clickedHere` in canvas/Canvas.tsx, `stray` in panel/PropertiesPanel.tsx, and the shield that the same
// panel lays over itself as it comes back on a phone, where clicks are not counted the same way by every browser.

/** Two taps of a finger this near in time are a double tap. */
export const BETWEEN_TAPS = 400;

// The pointers that are down, by id, with their kind.
const pointers = new Map<number, string>();
// A mouse button, as mouse events tell it.
let mouse = false;
let x = 0;
let y = 0;
let lifted = -Infinity;
let keyed = false;
const waiting = new Set<() => void>();

const down = () => mouse || pointers.size > 0;

function pointerDown({ pointerId, pointerType, isPrimary, clientX, clientY }: PointerEvent): void {
  keyed = false;
  // The first of its kind to touch: any other still counted has lifted without saying so.
  if (isPrimary) forget(pointerType);
  pointers.set(pointerId, pointerType);
  [x, y] = [clientX, clientY];
}

function mouseDown({ clientX, clientY }: MouseEvent): void {
  mouse = true;
  [x, y] = [clientX, clientY];
}

function forget(kind: string): void {
  for (const [id, other] of pointers) if (other === kind) pointers.delete(id);
}

/** Runs what is waiting, if this leaves nothing down. */
function lift(release: () => void): void {
  if (!down()) return;
  release();
  if (down()) return;
  lifted = performance.now();
  // After the click that the lifting makes.
  setTimeout(() => {
    if (down()) return;
    for (const then of waiting) {
      waiting.delete(then);
      then();
    }
  });
}

function pointerGone({ pointerId }: PointerEvent): void {
  lift(() => {
    pointers.delete(pointerId);
    // The mouse's own events need not follow, as after a drag that the browser takes over.
    mouse = false;
  });
}

const allGone = () =>
  lift(() => {
    pointers.clear();
    mouse = false;
  });

// From the start, ahead of the canvas's own, which keep some of these to themselves. A finger lifts and only then
// presses the mouse, so both kinds are watched.
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => (keyed = true), true);
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("mousedown", mouseDown, true);
  window.addEventListener("pointerup", pointerGone, true);
  window.addEventListener("pointercancel", pointerGone, true);
  window.addEventListener("mouseup", () => lift(() => (mouse = false)), true);
  // A pointer's end can go unheard, and must not be waited for for good. A menu takes it, as does another window.
  window.addEventListener("contextmenu", allGone, true);
  window.addEventListener("blur", allGone);
  window.addEventListener(
    "touchend",
    ({ touches }: TouchEvent) => {
      if (touches.length === 0) lift(() => forget("touch"));
    },
    true,
  );
  window.addEventListener(
    "pointermove",
    ({ pointerType, buttons }: PointerEvent) => {
      if (pointerType === "mouse" && buttons === 0) lift(() => ((mouse = false), forget("mouse")));
    },
    true,
  );
}

export const isPressed = () => down();

/** Whether the last thing pressed was a key, so that what comes of it is to take the keyboard. */
export const byKeyboard = () => keyed;

/** Where the press was that is down now or has only just lifted. */
export const lastPress = () => (down() || performance.now() - lifted < JUST ? { x, y } : undefined);

/** Runs it now, or once nothing is pressed. @returns what calls it off. */
export function afterPress(then: () => void): () => void {
  if (down()) waiting.add(then);
  else then();
  return () => void waiting.delete(then);
}
