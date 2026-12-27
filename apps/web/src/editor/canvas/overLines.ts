// The lines of a layer with what a proposal would do to them: those it would change or remove marked, and those it
// would add drawn beside them.
import { lineLook } from "@strata/core";
import type { Graph, GraphEdge, LayerView } from "@strata/core";
import { fanOut } from "@strata/core/drawing";
import { ranksOf } from "../ranks.ts";
import type { LineData, LineEdge } from "./elements.ts";
import { lineText } from "./lineWords.ts";
import type { Drawn, Mark } from "./proposed.ts";

const SAID: Record<Mark, string> = {
  changed: "proposed to change",
  moved: "proposed to change",
  removed: "proposed to be removed",
};

/** What is to be marked on a line, which may stand for several connections, and what is then said of it. */
function markOf(edges: readonly GraphEdge[], marks: ReadonlyMap<string, Mark>): [Mark, string] | undefined {
  const found = edges.flatMap(({ id }) => marks.get(id) ?? []);
  if (found.length === 0) return undefined;
  const removed = found.filter((mark) => mark === "removed").length;
  if (removed === edges.length) return ["removed", SAID.removed];
  if (edges.length === 1) return ["changed", SAID.changed];
  // Some only: the line stays, and says how many.
  const said = removed === found.length ? SAID.removed : SAID.changed;
  return ["changed", `${found.length} of ${edges.length} ${said}`];
}

const remade = new WeakMap<LineEdge, LineEdge>();

/** The same object for a line that is drawn as before, so that neither React Flow nor its name is worked out again. */
function again(line: LineEdge, offset: number, mark: LineData["mark"], label: string | undefined): LineEdge {
  if (line.data!.offset === offset && mark === undefined) return line;
  const last = remade.get(line);
  if (last && last.data!.offset === offset && last.data!.mark === mark && last.ariaLabel === label) return last;
  const next = { ...line, ariaLabel: label, data: { ...line.data!, offset, mark } };
  remade.set(line, next);
  return next;
}

const added = new WeakMap<GraphEdge, LineEdge>();

/**
 * @param lines The layer's own, as linesOf gives them.
 * @param graph The model as it is, and `proposed` as it would be.
 */
export function overLines(
  lines: readonly LineEdge[],
  view: LayerView,
  marks: ReadonlyMap<string, Mark>,
  drawn: Drawn,
  graph: Graph,
  proposed: Graph,
): LineEdge[] {
  // Fanned with those it adds, so that none lies on another.
  const offsets = fanOut([...view.lines, ...drawn.lines]);
  // Kinds that the model has look as they do, whatever is proposed of them.
  const ranks = new Map([...ranksOf(proposed.edges), ...ranksOf(graph.edges)]);
  const byId = new Map(view.lines.map((line) => [line.id, line]));
  const real = lines.map((line) => {
    const found = markOf(byId.get(line.id)!.edges, marks);
    const label = found ? `${line.ariaLabel}, ${found[1]}` : line.ariaLabel;
    return again(line, offsets.get(line.id)!, found?.[0], label);
  });
  const extra = drawn.lines.map(({ id, sourceId, targetId, line }): LineEdge => {
    const { edge, source, target } = line;
    const offset = offsets.get(id)!;
    const look = lineLook([edge], ranks);
    const text = lineText(proposed, { id, sourceId: source.id, targetId: target.id, edges: [edge] });
    // One there already is, is only drawn here for the cards it joins.
    const mark = !line.quiet ? "added" : marks.get(edge.id) === "changed" ? "changed" : undefined;
    const said = mark === "added" ? "proposed to be added" : mark && SAID[mark];
    const label = [text.spoken, said].filter(Boolean).join(", ");
    const last = added.get(edge);
    if (
      last &&
      last.id === id &&
      last.source === sourceId &&
      last.target === targetId &&
      last.ariaLabel === label &&
      last.data!.offset === offset &&
      JSON.stringify(last.data!.look) === JSON.stringify(look)
    ) {
      return last;
    }
    const { words, from, to } = text;
    const next: LineEdge = {
      id,
      type: "line",
      source: sourceId,
      target: targetId,
      selectable: false,
      focusable: false,
      reconnectable: false,
      className: "strata-proposed",
      data: { words, from, to, offset, look, mark, proposed: true },
      ariaLabel: label,
      domAttributes: { "aria-roledescription": "connection" },
    };
    added.set(edge, next);
    return next;
  });
  return [...real, ...extra];
}
