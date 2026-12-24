// A drag of nodes, from its start to whatever ends it.
import { useCallback, useEffect, useRef } from "react";
import type { Commands } from "./commands.ts";
import type { Point } from "../actions.ts";
import { useEditor } from "./ui.ts";

/**
 * React Flow says a drag has ended when a finger or button lifts, but not when a second finger lands or the node
 * goes. So the ends it keeps to itself are watched for here. A drag cut off that way goes back: a pinch is not a wish
 * to move anything, and a drag that was cut off may not have got where it was going.
 */
export function useDrag(commands: Commands) {
  const { store, ui } = useEditor();
  // The look taken after a lift, while it has yet to be taken.
  const look = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    /** Puts the nodes back. Whatever React Flow still says about this drag is ignored. */
    function abandon() {
      if (ui.getState().dragging) ui.setState({ dragging: false, drag: null, moving: new Map() });
    }
    const touched = (event: TouchEvent) => {
      if (event.touches.length > 1) abandon();
    };
    // By the time this runs, React Flow has said so if it is going to. If the drag is still on, it was not.
    const released = () => {
      clearTimeout(look.current);
      look.current = setTimeout(abandon);
    };
    const lifted = (event: TouchEvent) => {
      if (event.touches.length === 0) released();
    };
    const listening = [
      ["touchstart", touched],
      ["touchend", lifted],
      ["touchcancel", abandon],
      ["mouseup", released],
      ["blur", abandon],
    ] as const;
    // On the way down, before React Flow can stop them. A blur is the window's own, not that of something in it.
    for (const [type, listener] of listening) window.addEventListener(type, listener as EventListener, type !== "blur");
    const unsubscribe = store.subscribe(({ graph }) => {
      if ([...ui.getState().moving.keys()].some((id) => !graph.nodes.has(id))) abandon();
    });
    return () => {
      for (const [type, listener] of listening) window.removeEventListener(type, listener as EventListener, type !== "blur");
      unsubscribe();
    };
  }, [store, ui]);

  return {
    /**
     * @param lead A card of the drag, the one under the pointer where there is one.
     * @param from Where each card is as it begins. Another tab may move one before it ends.
     */
    onStart: useCallback(
      (lead: string, from: ReadonlyMap<string, Point>) => {
        // A look still to be taken is for the drag before, and would end this one. What it would have put back goes now.
        clearTimeout(look.current);
        ui.setState({ dragging: true, drag: { lead, from }, moving: new Map() });
      },
      [ui],
    ),
    /** One change, when the drag ends where it was meant to. */
    onStop: useCallback(() => {
      if (!ui.getState().dragging) return;
      ui.setState({ dragging: false, drag: null });
      commands.settle();
    }, [ui, commands]),
  };
}
