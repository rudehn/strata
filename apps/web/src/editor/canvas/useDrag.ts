// A drag of nodes, from its start to whatever ends it.
import { useCallback, useEffect } from "react";
import type { Commands } from "./commands.ts";
import { useEditor } from "./ui.ts";

/**
 * React Flow says a drag has ended when a finger or button lifts, but not when a second finger lands or the node
 * goes. So the ends it keeps to itself are watched for here. A drag cut off that way goes back: a pinch is not a wish
 * to move anything, and a drag that was cut off may not have got where it was going.
 */
export function useDrag(commands: Commands) {
  const { store, ui } = useEditor();

  useEffect(() => {
    /** Puts the nodes back. Whatever React Flow still says about this drag is ignored. */
    function abandon() {
      if (ui.getState().dragging) ui.setState({ dragging: false, moving: new Map() });
    }
    const touched = (event: TouchEvent) => {
      if (event.touches.length > 1) abandon();
    };
    // By the time this runs, React Flow has said so if it is going to. If the drag is still on, it was not.
    const released = () => setTimeout(abandon);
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
    onStart: useCallback(() => ui.setState({ dragging: true }), [ui]),
    /** One change, when the drag ends where it was meant to. */
    onStop: useCallback(() => {
      if (!ui.getState().dragging) return;
      ui.setState({ dragging: false });
      commands.settle();
    }, [ui, commands]),
  };
}
