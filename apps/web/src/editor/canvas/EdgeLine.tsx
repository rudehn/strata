import { useInternalNode } from "@xyflow/react";
import type { EdgeProps, InternalNode } from "@xyflow/react";
import { memo } from "react";
import { edgePath } from "./edgePaths.ts";
import type { LineEdge } from "./elements.ts";

export const ARROW = "strata-arrow";

// A longer name would run over the nodes at either end. The whole of it is in the tooltip.
const LABEL = 28;

const rectOf = ({ internals, measured }: InternalNode) => ({
  ...internals.positionAbsolute,
  width: measured.width ?? 0,
  height: measured.height ?? 0,
});

/** A connection from border to border, with its arrowhead and name. */
export const EdgeLine = memo(function EdgeLine({ source, target, data, selected }: EdgeProps<LineEdge>) {
  // Follows these two nodes only, so that a drag redraws no other edge.
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  if (!from || !to || !data) return null;
  const { path, labelX, labelY } = edgePath(rectOf(from), rectOf(to), data.offset, source === target);
  const characters = [...data.name];
  return (
    <>
      <path className="react-flow__edge-path" d={path} markerEnd={`url(#${ARROW}${selected ? "-selected" : ""})`} />
      <path className="react-flow__edge-interaction" d={path} fill="none" strokeOpacity={0} strokeWidth={16} />
      {data.name && (
        <text className="strata-edge-name" x={labelX} y={labelY} textAnchor="middle" dominantBaseline="central">
          <title>{data.name}</title>
          {characters.length > LABEL ? `${characters.slice(0, LABEL - 1).join("")}…` : data.name}
        </text>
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
