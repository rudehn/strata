import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePanelOpen } from "./usePanelPlacement.ts";

// A press that the test holds and lifts, and sight of what is waiting for it to lift.
const press = vi.hoisted(() => ({ down: false, waiting: new Set<() => void>() }));

vi.mock("../press.ts", () => ({
  // On the right of the canvas, where the panel would cover it.
  lastPress: () => ({ x: 900, y: 100 }),
  afterPress: (then: () => void) => {
    if (press.down) press.waiting.add(then);
    else then();
    return () => void press.waiting.delete(then);
  },
}));

function lift() {
  press.down = false;
  act(() => {
    for (const then of press.waiting) then();
    press.waiting.clear();
  });
}

/** Lets go by the time a second click has to come in. */
const pause = () => act(() => void vi.advanceTimersByTime(1000));

const show = () => renderHook(({ wanted }) => usePanelOpen(wanted, false), { initialProps: { wanted: true } });

beforeEach(() => {
  vi.useFakeTimers();
  press.down = false;
  press.waiting.clear();
  const canvas = document.body.appendChild(document.createElement("div"));
  canvas.dataset.canvas = "";
  canvas.getBoundingClientRect = () => ({ left: 0, right: 1000, top: 0, bottom: 800 }) as DOMRect;
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("a panel that would cover what was pressed", () => {
  it("opens once there has been time for a second click", () => {
    const { result } = show();
    expect(result.current).toBe(false);

    pause();

    expect(result.current).toBe(true);
  });

  it("waits for a press that is down when that time is up", () => {
    const { result } = show();
    press.down = true;

    pause();
    expect(result.current).toBe(false);
    lift();

    expect(result.current).toBe(true);
  });

  it.each([
    ["it is no longer wanted", ({ rerender }: ReturnType<typeof show>) => rerender({ wanted: false })],
    ["its editor is gone", ({ unmount }: ReturnType<typeof show>) => unmount()],
  ])("stops waiting for that press when %s", (_, leave) => {
    const hook = show();
    press.down = true;
    pause();
    expect(press.waiting.size).toBe(1);

    leave(hook);

    expect(press.waiting.size).toBe(0);
  });
});
