import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterPress, isPressed, lastPress } from "./press.ts";

interface Finger {
  pointerId: number;
  isPrimary?: boolean;
  pointerType?: string;
  clientX?: number;
  clientY?: number;
  buttons?: number;
}

const send = (type: string, init: Finger) =>
  window.dispatchEvent(new PointerEvent(type, { pointerType: "touch", isPrimary: false, ...init }));
const mouse = (type: string) => window.dispatchEvent(new MouseEvent(type));
const touchEnd = (left: number) =>
  window.dispatchEvent(new TouchEvent("touchend", { touches: Array.from({ length: left }, () => ({}) as Touch) }));

const first = { pointerId: 1, isPrimary: true };
const second = { pointerId: 2 };

/** Says whether it has run, which it does once nothing is pressed. */
function waiting() {
  const then = vi.fn();
  afterPress(then);
  return then;
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  window.dispatchEvent(new Event("blur"));
  vi.runAllTimers();
  vi.useRealTimers();
});

describe("press", () => {
  it.each(["pointerup", "pointercancel"])("is down until both of two fingers have gone, by %s", (end) => {
    send("pointerdown", first);
    send("pointerdown", second);
    const then = waiting();

    send(end, first);
    vi.runAllTimers();
    expect(isPressed()).toBe(true);
    expect(then).not.toHaveBeenCalled();

    send(end, second);
    vi.runAllTimers();
    expect(isPressed()).toBe(false);
    expect(then).toHaveBeenCalledOnce();
  });

  it("is down under a pinch that follows a tap, with the tap's late mouse events between", () => {
    send("pointerdown", first);
    send("pointerup", first);
    mouse("mousedown");
    mouse("mouseup");
    send("pointerdown", { pointerId: 3, isPrimary: true });
    send("pointerdown", { pointerId: 4 });
    send("pointerup", { pointerId: 4 });

    expect(isPressed()).toBe(true);
  });

  it("forgets a finger that never said it lifted, once a first finger touches again", () => {
    send("pointerdown", first);
    send("pointerdown", second);

    send("pointerdown", { pointerId: 3, isPrimary: true });
    send("pointerup", { pointerId: 3, isPrimary: true });

    expect(isPressed()).toBe(false);
  });

  it.each([
    ["no touch is left on the screen", () => touchEnd(0)],
    ["the window loses focus", () => window.dispatchEvent(new Event("blur"))],
    ["a menu opens", () => mouse("contextmenu")],
  ])("is over when %s, though a finger never said it lifted", (_when, happen) => {
    send("pointerdown", first);
    const then = waiting();

    happen();
    vi.runAllTimers();

    expect(isPressed()).toBe(false);
    expect(then).toHaveBeenCalledOnce();
  });

  it("goes on while a touch is left on the screen", () => {
    send("pointerdown", first);
    send("pointerdown", second);

    touchEnd(1);

    expect(isPressed()).toBe(true);
  });

  it("is over for a mouse that moves with no button down, its lifting having gone unheard", () => {
    send("pointerdown", { ...first, pointerType: "mouse" });
    send("pointermove", { ...first, pointerType: "mouse", buttons: 1 });
    expect(isPressed()).toBe(true);

    send("pointermove", { ...first, pointerType: "mouse", buttons: 0 });

    expect(isPressed()).toBe(false);
  });

  it("remembers where the last press was", () => {
    send("pointerdown", { ...first, clientX: 3, clientY: 4 });
    send("pointerup", first);

    expect(lastPress()).toEqual({ x: 3, y: 4 });
  });
});
