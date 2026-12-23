import { cn } from "@rudehn/ui";
import { EdgeLabelRenderer, useInternalNode } from "@xyflow/react";
import type { EdgeProps, InternalNode } from "@xyflow/react";
import { memo, useRef } from "react";
import { useStore } from "zustand";
import { edgePath } from "./edgePaths.ts";
import type { LineEdge } from "./elements.ts";
import { viewOf } from "../layer.ts";
import { useArrivalFocus } from "./focus.ts";
import { useEditor } from "./ui.ts";

export const ARROW = "strata-arrow";
// As wide as a name shown whole gets before it wraps.
const WHOLE = 256;

export const rectOf = ({ internals, measured }: InternalNode) => ({
  ...internals.positionAbsolute,
  width: measured.width ?? 0,
  height: measured.height ?? 0,
});

/** A connection from border to border, with its arrowhead and name. */
export const EdgeLine = memo(function EdgeLine({ id, source, target, data, selected }: EdgeProps<LineEdge>) {
  // Follows these two nodes only, so that a drag redraws no other edge.
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  const { store, ui, layer, hidden } = useEditor();
  const line = useRef<SVGPathElement>(null);
  useArrivalFocus(
    line,
    (target) =>
      "edge" in target &&
      viewOf(store.getState().graph, layer, hidden.getState().types).lines.some(
        (drawn) => drawn.id === id && drawn.edges.some((edge) => edge.id === target.edge),
      ),
  );
  const focused = useStore(ui, (state) => state.focusedEdge === id);
  if (!from || !to || !data) return null;
  const { path } = edgePath(rectOf(from), rectOf(to), data.offset, source === target);
  const { name, label } = data;
  const whole = selected || focused;
  return (
    <>
      <path ref={line} className="react-flow__edge-path" d={path} markerEnd={`url(#${ARROW}${selected || focused ? "-selected" : ""})`} />
      <path className="react-flow__edge-interaction" d={path} fill="none" strokeOpacity={0} strokeWidth={16}>
        {/* For a line too short to carry its name. */}
        {name && <title>{name}</title>}
      </path>
      {name && label && (label.width > 0 || whole) && (
        <EdgeLabelRenderer>
          {/* The edge's own label says the name to a screen reader, and takes the keyboard. */}
          <div
            aria-hidden="true"
            data-edge={id}
            title={name}
            className={cn(
              "strata-edge-name nodrag nopan",
              selected && "selected",
              label.lines === 2 && "two-lines",
              whole && "whole",
            )}
            style={{
              maxWidth: whole ? WHOLE : label.width,
              transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)`,
            }}
          >
            {name}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

/** The arrowheads edges end with, once for the whole canvas. */
export function ArrowHeads() {
  return (
    <svg aria-hidden="true" className="absolute size-0">
      <defs>
        {["", "-selected"].map((state) => (
          <marker
            key={state}
            id={`${ARROW}${state}`}
            className={`strata-arrow${state}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M 0 0.5 L 10 5 L 0 9.5 z" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}
