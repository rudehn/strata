import { isMore } from "@strata/core";
import { useReactFlow, useReactFlowStoreApi } from "@xyflow/react";
import type { ConnectionLineComponentProps } from "@xyflow/react";
import { useLayoutEffect } from "react";
import { useStore } from "zustand";
import { bothOutside, viewOf } from "../layer.ts";
import { rectOf } from "./EdgeLine.tsx";
import { edgePath, fanOut } from "./edgePaths.ts";
import type { CardNode } from "./elements.ts";
import { onCanvas } from "./onCanvas.ts";
import { useEditor } from "./ui.ts";

// Sorts after any id, as a new edge is as likely as not to.
const NEW = "\uffff";

/** A connection being drawn: the line it will be, ending on the card it would go to. */
export function ConnectionPreview({ fromNode, fromHandle, toX, toY, pointer }: ConnectionLineComponentProps<CardNode>) {
  const { store, ui, layer, hidden } = useEditor();
  const graph = useStore(store, (state) => state.graph);
  const unseen = useStore(hidden, (state) => state.types);
  const flow = useReactFlow<CardNode>();
  // Where the pointer is on the screen: toX and toY may have snapped to a dot that lies hidden.
  const box = useReactFlowStoreApi().optionsStore.getState().domNode?.getBoundingClientRect();
  const at = box && { x: box.x + pointer.x, y: box.y + pointer.y };
  const covered = at !== undefined && onCanvas(at.x, at.y).length === 0;
  // The last drawn is on top.
  const under = flow.getNodes().findLast(
    // What is only proposed cannot be connected to.
    ({ type, position: { x, y }, width = 0, height = 0 }) =>
      type !== "ghost" && toX >= x && toX <= x + width && toY >= y && toY <= y + height,
  );
  const onto = under && flow.getInternalNode(under.id);
  // Back on the dot it set off from, it would be taken back.
  const back =
    under?.id === fromNode.id &&
    fromHandle !== null &&
    Math.hypot(toX - (fromHandle.x + fromNode.internals.positionAbsolute.x), toY - (fromHandle.y + fromNode.internals.positionAbsolute.y)) <= 16;
  // Nothing is connected to what stands for several.
  const refused = under && (isMore(under.id) || bothOutside(graph, layer, unseen, fromNode.id, under.id));
  const target = covered || back || refused ? undefined : onto;

  useLayoutEffect(() => {
    ui.setState({ target: target?.id ?? null });
  }, [ui, target?.id]);
  useLayoutEffect(() => () => ui.setState({ target: null }), [ui]);

  const from = rectOf(fromNode);
  const self = target?.id === fromNode.id;
  const offset = target
    ? fanOut([...viewOf(graph, layer, unseen).lines, { id: NEW, sourceId: fromNode.id, targetId: target.id }]).get(NEW)!
    : 0;
  const end = covered ? flow.screenToFlowPosition(at, { snapToGrid: false }) : { x: toX, y: toY };
  const { path } = edgePath(from, target ? rectOf(target) : { ...end, width: 0, height: 0 }, offset, self);
  return <path className="react-flow__connection-path" d={path} fill="none" />;
}
