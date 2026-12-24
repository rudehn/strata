import { cn } from "@rudehn/ui";
import { EdgeLabelRenderer, useInternalNode } from "@xyflow/react";
import type { EdgeProps, InternalNode } from "@xyflow/react";
import { memo, useRef, useState } from "react";
import { useStore } from "zustand";
import { edgePath } from "./edgePaths.ts";
import type { LineData, LineEdge } from "./elements.ts";
import { viewOf } from "../layer.ts";
import { STRAIGHT } from "./routes.ts";
import { useArrivalFocus } from "./focus.ts";
import { useEditor } from "./ui.ts";

const ARROW = "strata-arrow";
// As wide as a name shown whole gets before it wraps.
const WHOLE = 256;

export const rectOf = ({ internals, measured }: InternalNode) => ({
  ...internals.positionAbsolute,
  width: measured.width ?? 0,
  height: measured.height ?? 0,
});

/** Where the line really ends, each of two cut on its own where there is not room for both. */
function Ends({ from, to }: { from: string; to: string }) {
  return (
    <div className="strata-edge-ends">
      {from && <span>{to ? from : `from ${from}`}</span>}
      {from && to && " "}
      {to && <span>to {to}</span>}
    </div>
  );
}

/** What there is room for: the first row, and the second under it where it has room too. */
function Short({ data: { words, from, to }, second }: { data: LineData; second: boolean }) {
  return (
    <>
      {words.main && <div className="strata-edge-main">{words.main}</div>}
      {(second || !words.main) && <Ends from={from} to={to} />}
    </>
  );
}

function Whole({ main, ends }: { main: string; ends: string }) {
  return (
    <>
      {main && <div className="strata-edge-main">{main}</div>}
      {ends && <div className="strata-edge-ends">{ends}</div>}
    </>
  );
}

/**
 * A connection from border to border, with its arrowhead and what it says. Where it passes under a card it is left out,
 * in separate pieces; picked or pointed at, it is drawn whole over the cards as well.
 */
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
  const [pointed, setPointed] = useState(false);
  if (!from || !to || !data) return null;
  const { words, label, route = STRAIGHT } = data;
  const { path, pieces } = edgePath(rectOf(from), rectOf(to), data.offset, source === target, route.bend);
  const drawn = pieces(route.gaps);
  const head = `url(#${ARROW}${selected || focused ? "-selected" : ""})`;
  const said = words.main || words.ends;
  const whole = selected || focused || pointed;
  const point = { onPointerEnter: () => setPointed(true), onPointerLeave: () => setPointed(false) };
  return (
    <>
      {drawn.map((piece, i) => (
        <path
          key={i}
          ref={i === 0 ? line : undefined}
          className="react-flow__edge-path"
          d={piece.path}
          // Only where there is something to say, which for most lines there is not.
          strokeDashoffset={piece.offset || undefined}
          markerEnd={i === drawn.length - 1 ? head : undefined}
        />
      ))}
      <path className="react-flow__edge-interaction" d={path} fill="none" strokeOpacity={0} strokeWidth={16} {...point}>
        {/* For when the view is too far out for any label. */}
        {said && !label && <title>{[words.whole.main, words.whole.ends].filter(Boolean).join(", ")}</title>}
      </path>
      {/* Also while its card is dragged, when it is whole but would else go back behind the cards. */}
      {whole && (route.gaps.length > 0 || from.dragging || to.dragging) && (
        // Among the names, which lie over the cards. It takes no pointer, so the card under it can still be clicked.
        <EdgeLabelRenderer>
          <svg aria-hidden="true" data-edge={id} className={cn("strata-edge-over", (selected || focused) && "selected")}>
            <path d={path} markerEnd={head} />
          </svg>
        </EdgeLabelRenderer>
      )}
      {said && label && (label.width > 0 || whole) && (
        <EdgeLabelRenderer>
          {/* The edge's own label says the name to a screen reader, and takes the keyboard. */}
          <div
            aria-hidden="true"
            data-edge={id}
            className={cn(
              "strata-edge-name nodrag nopan",
              selected && "selected",
              focused && "focused",
              label.lines === 2 && "two-lines",
              whole && "whole",
            )}
            {...point}
            style={{
              maxWidth: whole ? WHOLE : label.width,
              transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)`,
            }}
          >
            {whole ? <Whole {...words.whole} /> : <Short data={data} second={label.ends} />}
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
