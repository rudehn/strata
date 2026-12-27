// The long press and the double tap, for touch screens.
//
// React Flow stops touch events before they reach anything that would listen for them the usual way, and iOS sends no
// contextmenu or dblclick of its own. So they are watched on the way down, in the capture phase.
import { useEffect, useMemo, useRef } from "react";
import type { TouchEvent } from "react";
import { BETWEEN_TAPS } from "../press.ts";

const LONG = 500;
const TAP = 300;
// A finger is never quite still.
const SLOP = 10;

interface Press {
  x: number;
  y: number;
  at: number;
  target: Element;
  timer: ReturnType<typeof setTimeout>;
  held: boolean;
}

/** @param onDoubleTap Told what was tapped twice, if it is a node or a connection. */
export function useTouchGestures(onDoubleTap: (target: Element) => void) {
  const press = useRef<Press>(null);
  const tapped = useRef<{ id: string; at: number }>(null);

  const handlers = useMemo(() => {
    function cancel() {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
    }
    return {
      cancel,
      onTouchStartCapture: (event: TouchEvent) => {
        cancel();
        const finger = event.touches[0];
        if (!finger || event.touches.length > 1) return;
        const { clientX: x, clientY: y } = finger;
        const target = event.target as Element;
        const timer = setTimeout(() => {
          if (!press.current) return;
          press.current.held = true;
          // What a right click sends, which the menu already listens for.
          const where = { bubbles: true, cancelable: true, clientX: x, clientY: y };
          target.dispatchEvent(new MouseEvent("contextmenu", where));
        }, LONG);
        press.current = { x, y, at: event.timeStamp, target, timer, held: false };
      },
      onTouchMoveCapture: (event: TouchEvent) => {
        const finger = event.touches[0];
        const from = press.current;
        if (finger && from && Math.hypot(finger.clientX - from.x, finger.clientY - from.y) > SLOP) cancel();
      },
      onTouchEndCapture: (event: TouchEvent) => {
        const from = press.current;
        cancel();
        if (!from) return;
        // Lifting after a long press must not also click what is under the finger, and so close the menu.
        if (from.held) return event.preventDefault();
        const on = from.target.closest<HTMLElement>(".react-flow__node, .react-flow__edge, [data-edge]");
        const id = on?.dataset.id ?? on?.dataset.edge;
        const last = tapped.current;
        tapped.current = null;
        // A tap on a button does what it says, at once.
        if (!id || event.timeStamp - from.at > TAP || from.target.closest("input, button")) return;
        if (last?.id === id && from.at - last.at < BETWEEN_TAPS) {
          // The clicks a browser makes of a tap would take the focus back from the field.
          event.preventDefault();
          onDoubleTap(from.target);
        } else tapped.current = { id, at: event.timeStamp };
      },
    };
  }, [onDoubleTap]);

  useEffect(() => handlers.cancel, [handlers]);
  return handlers;
}
