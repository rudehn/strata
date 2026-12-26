import { EDGE_COLORS } from "@strata/core";
import type { Look } from "@strata/core";
import { cn } from "@rudehn/ui";
import { EdgeLabelRenderer, useInternalNode } from "@xyflow/react";
import type { EdgeProps, InternalNode } from "@xyflow/react";
import { memo, useRef, useState } from "react";
import type { Ref } from "react";
import { useStore } from "zustand";
import { DASHES } from "./dashes.ts";
import { edgePath } from "./edgePaths.ts";
import type { EdgePath, Span } from "./edgePaths.ts";
import type { LineData, LineEdge } from "./elements.ts";
import { viewOf } from "../layer.ts";
import { STRAIGHT } from "./routes.ts";
import type { Route } from "./routes.ts";
import { Band, LabelSign, LineSign } from "./ProposedLine.tsx";
import { useArrivalFocus } from "./focus.ts";
import { useEditor } from "./ui.ts";

const ARROW = "strata-arrow";
// As wide as a name shown whole gets before it wraps.
const WHOLE = 256;

export const rectOf = ({ internals, measured, data }: InternalNode) => ({
  ...internals.positionAbsolute,
  width: measured.width ?? 0,
  height: measured.height ?? 0,
  round: data.round === true,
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

/** The middle of the longest part of a line that shows. */
function shownMiddle({ gaps }: Route): number {
  let [from, best, length] = [0, 0.5, 0];
  for (const [start, end] of [...gaps, [1, 1] as const]) {
    if (start - from > length) [best, length] = [(from + start) / 2, start - from];
    from = end;
  }
  return best;
}

interface StrokeProps {
  look: Look | "double";
  line: EdgePath;
  gaps: readonly Span[];
  /** The arrowhead, on the part that ends the line. */
  head: string;
  className?: string;
  ref?: Ref<SVGPathElement>;
  /** Marks a line that holds a selected connection among others. */
  held?: boolean;
}

/** A line in its look: one path, in parts where there are gaps. */
function Stroke({ look, line, gaps, head, className, ref, held }: StrokeProps) {
  const style = cn(className, "strata-line");
  if (look === "double") {
    const path = line.drawn(gaps);
    return (
      <>
        <path ref={ref} className={style} data-color="gray" data-double data-held={held || undefined} d={path} />
        <path className="strata-line-between" d={path} markerEnd={head} />
      </>
    );
  }
  const dashes = DASHES[look.pattern];
  return (
    <path
      ref={ref}
      className={style}
      data-color={look.color}
      data-pattern={look.pattern}
      data-held={held || undefined}
      d={line.drawn(gaps, dashes)}
      strokeDasharray={dashes.join(" ") || undefined}
      markerEnd={head}
    />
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
  // As a selected one is drawn, which a line that holds a selected connection among others is too.
  const marked = selected || data.holds;
  const picked = marked || focused;
  const kind = look === "double" ? (picked ? "double-selected" : "double") : picked ? "selected" : look.color;
  const head = `url(#${ARROW}-${kind})`;
  const { mark } = data;
  const said = words.main || words.ends;
  const whole = picked || pointed;
  const named = (said || mark) && label && (label.width > 0 || whole);
  const point = { onPointerEnter: () => setPointed(true), onPointerLeave: () => setPointed(false) };
  return (
    <>
      {mark === "added" && <Band path={line.drawn(route.gaps)} />}
      {/* Left out where it passes under cards. */}
      <Stroke
        ref={first}
        className={cn("react-flow__edge-path", mark === "removed" && "strata-line-removed")}
        look={look}
        line={line}
        gaps={route.gaps}
        head={head}
        held={data.holds}
      />
      <path className="react-flow__edge-interaction" d={line.path} {...point}>
        {/* For when the view is too far out for any label. Only made when it is wanted: a thousand take their time. */}
        {pointed && said && !label && <title>{[words.whole.main, words.whole.ends].filter(Boolean).join(", ")}</title>}
      </path>
      {/* Also while its card is dragged, when it is whole but would else go back behind the cards. */}
      {whole && (route.gaps.length > 0 || from.dragging || to.dragging) && (
        // Among the names, which lie over the cards. It takes no pointer, so the card under it can still be clicked.
        <EdgeLabelRenderer>
          <svg aria-hidden="true" data-edge={id} className={cn("strata-edge-over", picked && "selected")}>
            <Stroke look={look} line={line} gaps={NO_GAPS} head={head} />
          </svg>
        </EdgeLabelRenderer>
      )}
      {mark && !named && <LineSign mark={mark} at={line.at(shownMiddle(route))} />}
      {named && (
        <EdgeLabelRenderer>
          {/* The edge's own label says the name to a screen reader, and takes the keyboard. */}
          <div
            aria-hidden="true"
            data-edge={id}
            className={cn(
              "strata-edge-name nodrag nopan",
              marked && "selected",
              focused && "focused",
              label.lines === 2 && "two-lines",
              whole && "whole",
              mark && "signed",
              data.proposed && "strata-proposed",
            )}
            {...point}
            style={{
              maxWidth: whole ? WHOLE : label.width,
              transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)`,
            }}
          >
            {mark ? (
              <>
                <LabelSign mark={mark} />
                {said && <div className="min-w-0">{whole ? <Whole {...words.whole} /> : <Short data={data} second={label.ends} />}</div>}
              </>
            ) : whole ? (
              <Whole {...words.whole} />
            ) : (
              <Short data={data} second={label.ends} />
            )}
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
