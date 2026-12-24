import { EDGE_COLORS } from "@strata/core";
import type { Look } from "@strata/core";
import { cn } from "@rudehn/ui";
import { EdgeLabelRenderer, useInternalNode } from "@xyflow/react";
import type { EdgeProps, InternalNode } from "@xyflow/react";
import { memo, useRef, useState } from "react";
import type { Ref } from "react";
import { useStore } from "zustand";
import { edgePath } from "./edgePaths.ts";
import type { EdgePath, Span } from "./edgePaths.ts";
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

const NO_GAPS: readonly Span[] = [];

interface StrokeProps {
  look: Look | "double";
  line: EdgePath;
  gaps: readonly Span[];
  /** The arrowhead, on the part that ends the line. */
  head: string;
  className?: string;
  ref?: Ref<SVGPathElement>;
}

/**
 * A line in its look. Without a pattern it is one path, in parts where there are gaps. A pattern starts anew with each
 * part of a path, so a line with one is a path for each, which takes the pattern up where the line has got to.
 */
function Stroke({ look, line, gaps, head, className, ref }: StrokeProps) {
  const style = cn(className, "strata-line");
  if (look === "double") {
    const path = line.drawn(gaps);
    return (
      <>
        <path ref={ref} className={style} data-color="gray" data-double d={path} />
        <path className="strata-line-between" d={path} markerEnd={head} />
      </>
    );
  }
  const styled = { className: style, "data-color": look.color, "data-pattern": look.pattern };
  if (look.pattern === "solid") return <path ref={ref} {...styled} d={line.drawn(gaps)} markerEnd={head} />;
  return line.pieces(gaps).map(({ path, offset, from }, index, all) => (
    <path
      key={from}
      ref={index === 0 ? ref : undefined}
      {...styled}
      d={path}
      strokeDashoffset={offset}
      markerEnd={index === all.length - 1 ? head : undefined}
    />
  ));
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
  const first = useRef<SVGPathElement>(null);
  useArrivalFocus(
    first,
    (target) =>
      "edge" in target &&
      viewOf(store.getState().graph, layer, hidden.getState().types).lines.some(
        (drawn) => drawn.id === id && drawn.edges.some((edge) => edge.id === target.edge),
      ),
  );
  const focused = useStore(ui, (state) => state.focusedEdge === id);
  const [pointed, setPointed] = useState(false);
  if (!from || !to || !data) return null;
  const { words, label, look, route = STRAIGHT } = data;
  const line = edgePath(rectOf(from), rectOf(to), data.offset, source === target, route.bend);
  const picked = selected || focused;
  const kind = look === "double" ? (picked ? "double-selected" : "double") : picked ? "selected" : look.color;
  const head = `url(#${ARROW}-${kind})`;
  const said = words.main || words.ends;
  const whole = selected || focused || pointed;
  const point = { onPointerEnter: () => setPointed(true), onPointerLeave: () => setPointed(false) };
  return (
    <>
      {/* Left out where it passes under cards. */}
      <Stroke ref={first} className="react-flow__edge-path" look={look} line={line} gaps={route.gaps} head={head} />
      <path className="react-flow__edge-interaction" d={line.path} {...point}>
        {/* For when the view is too far out for any label. Only made when it is wanted: a thousand take their time. */}
        {pointed && said && !label && <title>{[words.whole.main, words.whole.ends].filter(Boolean).join(", ")}</title>}
      </path>
      {/* Also while its card is dragged, when it is whole but would else go back behind the cards. */}
      {whole && (route.gaps.length > 0 || from.dragging || to.dragging) && (
        // Among the names, which lie over the cards. It takes no pointer, so the card under it can still be clicked.
        <EdgeLabelRenderer>
          <svg aria-hidden="true" data-edge={id} className={cn("strata-edge-over", (selected || focused) && "selected")}>
            <Stroke look={look} line={line} gaps={NO_GAPS} head={head} />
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

const HEADS = [
  ...EDGE_COLORS.map((color) => ({ kind: color, className: "strata-arrow", color })),
  { kind: "selected", className: "strata-arrow-selected", color: undefined },
  { kind: "double", className: "strata-arrow-double", color: undefined },
  { kind: "double-selected", className: "strata-arrow-selected", color: undefined },
];

/** The arrowheads edges end with, one of each kind, once for the whole canvas. */
export function ArrowHeads() {
  return (
    <svg aria-hidden="true" className="absolute size-0">
      <defs>
        {HEADS.map(({ kind, className, color }) => (
          <marker
            key={kind}
            id={`${ARROW}-${kind}`}
            className={className}
            data-color={color}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            {/* The two lines of a double one would run on past the point: the ground takes them from the head's base. */}
            {kind.startsWith("double") && <rect x="0.5" y="1" width="9" height="8" />}
            <path d="M 0 0.5 L 10 5 L 0 9.5 z" />
          </marker>
        ))}
      </defs>
    </svg>
  );
}
