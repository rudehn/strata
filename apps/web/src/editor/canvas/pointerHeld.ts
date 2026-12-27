// Which pointers are down, told by the page itself. What React Flow says of a box or a connection is not enough: it
// keeps the start of a box after some releases, and says nothing of a connection before the pointer has moved.

const down = new Set<number>();

// Before anything on the page can stop the event.
window.addEventListener("pointerdown", ({ pointerId }) => down.add(pointerId), true);
for (const type of ["pointerup", "pointercancel"] as const) {
  window.addEventListener(type, ({ pointerId }) => down.delete(pointerId), true);
}
// A release can go unseen, as under a dialog of the browser's own. No button is down on a move that says so, and none
// is taken to be once the window has lost the keyboard.
window.addEventListener("pointermove", ({ pointerId, buttons }) => void (buttons === 0 && down.delete(pointerId)), true);
window.addEventListener("blur", () => down.clear());

/** Whether a mouse button, a finger or a pen is down. */
export const pointerHeld = (): boolean => down.size > 0;
