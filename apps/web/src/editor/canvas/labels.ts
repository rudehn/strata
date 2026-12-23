// Where each edge's name goes, so that names keep clear of the cards, of one another and of other lines.
import type { Point, Rect } from "@strata/core";
import { Grid, overlaps } from "@strata/core";
import { edgePath, loopBox, loopHeight, loopMiddle } from "./edgePaths.ts";
import type { EdgePath } from "./edgePaths.ts";

export interface Named {
  id: string;
  sourceId: string;
  targetId: string;
  name: string;
  /** As given by fanOut. */
  offset: number;
}

export interface Label {
  /** The middle of the name. */
  x: number;
  y: number;
  /** How wide it may be, or 0 where the line has no room for a name. */
  width: number;
  lines: 1 | 2;
}

export const LABEL_HEIGHT = 18;
const WIDEST = 176;
// Narrower than this shows too little of a name to be worth it.
const NARROWEST = 28;
// Left to see of the line at each end of a name, arrowhead and all.
const SHOWING = 12;
const PADDING = 12;
// Left between a line and a name beside it: more than half an arrowhead is wide.
const CLEAR = 6;
// How level a line has to be for a name to go above or below it, and how steep for one to go to its left or right.
const LEVEL = 0.3;
// The square an arrowhead takes up.
const HEAD = 10;
// Between the names of the loops of one node, and between those and the outer loop.
const STACK = LABEL_HEIGHT + 1;
// The middle first, then further out on either side.
const PLACES = [0.5, 0.38, 0.62, 0.28, 0.72, 0.2, 0.8];
// For a line with a card across all but the gap next to one of its ends. Tried only after every other place, on the
// line and beside it.
const ENDS = [0.13, 0.87, 0.08, 0.92];
const FONT = '12px "IBM Plex Sans Variable", sans-serif';
const measured = new Map<string, number>();
let context: OffscreenCanvasRenderingContext2D | null | undefined;

/** How wide a name is in the labels' font. */
function textWidth(name: string): number {
  let width = measured.get(name);
  if (width !== undefined) return width;
  context ??= typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (context) context.font = FONT;
  // Where nothing can measure it, a generous guess.
  // And a pixel to spare, so that rounding cuts no name short.
  width = Math.ceil(context ? context.measureText(name).width : name.length * 6.6) + 1;
  // One made in another font, while this one is on its way, is not worth keeping.
  if (typeof document === "undefined" || document.fonts?.check(FONT) !== false) measured.set(name, width);
  return width;
}

/** Whether names can be measured as they will be drawn. */
export const hasLabelFont = (): boolean => typeof document === "undefined" || document.fonts?.check(FONT) !== false;

/** Loads the labels' font. Names placed before it came were measured in another, so are to be placed again. */
export async function loadLabelFont(): Promise<void> {
  await document.fonts?.load(FONT);
}

const boxAt = ({ x, y, width, lines }: Label): Rect => ({
  x: x - width / 2,
  y: y - (LABEL_HEIGHT * lines) / 2,
  width,
  height: LABEL_HEIGHT * lines,
});

/**
 * Lines a name is given in a box of this width. A second takes up what the first cannot, but only where no word is so
 * long that it would be broken in the middle.
 */
function linesFor(name: string, width: number): 1 | 2 {
  const fits = (text: string) => textWidth(text) + PADDING <= width;
  return !fits(name) && name.includes(" ") && name.split(" ").every(fits) ? 2 : 1;
}

/** The widest a name can be on a line without hiding where it comes from and goes to. */
function room({ x, y }: Point): number {
  const length = Math.hypot(x, y) || 1;
  const across = Math.abs(x) / length;
  const along = length - SHOWING * 2 - (Math.abs(y) / length) * LABEL_HEIGHT;
  if (along < 0) return 0;
  return Math.min(WIDEST, across > 0 ? Math.floor(along / across) : WIDEST);
}

/** The box round an arrowhead, whose point is at `end` and which comes from `before`. */
function headBox(end: Point, before: Point): Rect {
  const length = Math.hypot(end.x - before.x, end.y - before.y) || 1;
  const x = end.x - ((end.x - before.x) / length) * (HEAD / 2);
  const y = end.y - ((end.y - before.y) / length) * (HEAD / 2);
  return { x: x - HEAD / 2, y: y - HEAD / 2, width: HEAD, height: HEAD };
}

// The side of the squares things are looked up by.
const CELL = 128;
// How many straight pieces a curved line is taken to be.
const PIECES = 8;
// What a place has to cost, of what the held one does, for a name to move there when neither is clear.
const CLEARLY_BETTER = 0.5;
// How much worse it is for a name to cover another name than a card: there, neither can be read.
const ON_A_NAME = 30;
// What crossing a line costs, for each unit of its length under a name: about what a stroke of it covers.
const STROKE = 4 / 3;

/** What is known of one edge: where its line runs, and where its name went. */
interface Line {
  edge: Named;
  source: Rect;
  target: Rect;
  /** For a self-edge, how many loops its node has. */
  loops: number;
  /** Absent for a self-edge. */
  path: EdgePath | null;
  /** The line as straight pieces, for names beside other lines to keep off. */
  points: Point[];
  /** What no name is to hide: the arrowhead, and for the outermost loop of a node, the loops. */
  head: Rect;
  loop: Rect | null;
  /** All of it, and room round it for its name. */
  bounds: Rect;
  cells: number[];
  label?: Label;
  labelCells?: number[];
  /** Which of the places there were for the name it took. */
  choice?: number;
  /** Whether the name is on top of nothing. */
  clear: boolean;
}

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** How much of the line from a to b is in the box. */
function inside(box: Rect, a: Point, b: Point): number {
  let [from, to] = [0, 1];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  for (const [p, q] of [
    [-dx, a.x - box.x],
    [dx, box.x + box.width - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.height - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return 0;
    } else if (p < 0) from = Math.max(from, q / p);
    else to = Math.min(to, q / p);
  }
  return to > from ? (to - from) * Math.hypot(dx, dy) : 0;
}

/** The length of a line's pieces in the box, a little more of it than the box holds. */
function crossing(box: Rect, points: readonly Point[]): number {
  const wider = { x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 };
  let length = 0;
  for (let i = 1; i < points.length; i++) length += inside(wider, points[i - 1]!, points[i]!);
  return length;
}

function area(a: Rect, b: Rect): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return across > 0 && down > 0 ? across * down : 0;
}

/** A place a name could take. */
interface Candidate {
  label: Label;
  /** Beside its line rather than on it, where another line would be in the way. */
  beside: boolean;
}

/** The places for a name along a line, the best first. */
function candidates({ edge, source, loops, path }: Line): Candidate[] {
  const { name, offset } = edge;
  const full = textWidth(name) + PADDING;
  if (!path) {
    // Above the outermost loop of its node, or where that is taken, to one side.
    const y = source.y - loopHeight(loops - 1) - STACK * (loops - offset) + LABEL_HEIGHT / 2 - 1;
    const width = Math.min(WIDEST, full);
    return [0, 1, -1].map((side) => ({
      label: { x: loopMiddle(source) + (side * width) / 2, y, width, lines: 1 },
      beside: true,
    }));
  }
  const inline = Math.min(room(path.chord), full);
  const { x: across, y: down } = path.chord;
  const length = Math.hypot(across, down);
  const flat = Math.abs(down) / (length || 1);
  // A short line has no room for much on it, but beside it a name can take more.
  const level = flat <= LEVEL;
  const steep = Math.abs(across) / (length || 1) <= LEVEL;
  const widest = Math.min(WIDEST, full);
  const beside = level ? Math.min(widest, Math.floor(length)) : steep ? widest : 0;

  const on = inline < NARROWEST ? [] : [{ width: inline, dx: 0, dy: 0, lines: linesFor(name, inline) }];
  // A shorter form of a long name may fit where the whole of it does not.
  if (inline > 96) on.push({ width: 96, dx: 0, dy: 0, lines: linesFor(name, 96) });
  const off = [];
  if (beside >= NARROWEST) {
    const lines = linesFor(name, beside);
    const height = LABEL_HEIGHT * lines;
    // Far enough that a sloping line stays clear of the whole width of the name, or of its height.
    const aside = level
      ? { dx: 0, dy: height / 2 + CLEAR + (Math.abs(down / across) * beside) / 2 }
      : { dx: beside / 2 + CLEAR + (Math.abs(across / down) * height) / 2, dy: 0 };
    for (const side of [-1, 1]) off.push({ width: beside, dx: aside.dx * side, dy: aside.dy * side, lines });
  }
  // On the line, unless that would cut it short and beside it would cut less. Either is better than on top of
  // something.
  const places = beside > inline && inline < full ? [...off, ...on] : [...on, ...off];
  const at = (along: number[], sides: typeof places) =>
    sides.flatMap(({ width, dx, dy, lines }) =>
      along.map((t) => {
        const point = path.at(t);
        return { label: { x: point.x + dx, y: point.y + dy, width, lines }, beside: dx !== 0 || dy !== 0 };
      }),
    );
  // Beside the line and a row further out, for where another name has all that is closer.
  const further = off.map((side) => ({
    ...side,
    dx: side.dx + Math.sign(side.dx) * LABEL_HEIGHT,
    dy: side.dy + Math.sign(side.dy) * LABEL_HEIGHT,
  }));
  return [...at(PLACES, places), ...at(ENDS, places), ...at(PLACES, further), ...at(ENDS, further)];
}

const NONE: ReadonlyMap<string, Label> = new Map();

/**
 * Places names, and keeps what it has worked out, so that a change costs no more than what is near it. A name is given
 * the first place along its line where it covers nothing, or else where it covers least. It keeps that place for as
 * long as it covers nothing there, or nowhere else is clearly better. So a change disturbs only the names it comes
 * near.
 */
export class Labeller {
  readonly #boxes = new Map<string, Rect>();
  readonly #lines = new Map<string, Line>();
  /** The lines that end on each node. */
  readonly #ends = new Map<string, Set<Line>>();
  /** The edges last looked over, whose lines these are. */
  #edges?: readonly Named[];
  readonly #nodeGrid = new Grid<string>(CELL);
  readonly #lineGrid = new Grid<Line>(CELL);
  readonly #labelGrid = new Grid<Line>(CELL);
  /** Named edges whose names are to be placed once they are in view. */
  readonly #pending = new Set<Line>();
  #placed = new Map<string, Label>();
  // Whether that has been given out, and so is to be copied before it is changed.
  #given = false;
  // What has come and gone since names were last looked over.
  #come: { box?: Rect; line?: Line }[] = [];
  #gone: Rect[] = [];

  /**
   * @param edges The same array as last time where no edge has changed, which saves looking at each of them.
   * @param view What is to be read, in the model's coordinates: names are placed for the lines that come into it. Null
   * where the model is too small on screen for any name to be read.
   * @returns where each name goes, the same map as last time if none has moved.
   */
  update(nodes: ReadonlyMap<string, Rect>, edges: readonly Named[], view: Rect | null): ReadonlyMap<string, Label> {
    const moved = this.#takeNodes(nodes);
    // A node that is new or gone may bring a line with it, or take one, which only a look at every edge finds.
    if (edges === this.#edges && moved.every((id) => this.#ends.has(id) && nodes.has(id))) this.#followNodes(moved);
    else this.#takeEdges(edges);
    this.#edges = edges;
    this.#disturb();
    if (!view) return NONE;
    this.#place(view);
    this.#given = true;
    return this.#placed;
  }

  /** The names placed, ready to be changed. */
  #writable(): Map<string, Label> {
    if (this.#given) this.#placed = new Map(this.#placed);
    this.#given = false;
    return this.#placed;
  }

  /** @returns the ids of the nodes that have come, gone or changed. */
  #takeNodes(nodes: ReadonlyMap<string, Rect>): string[] {
    const changed: string[] = [];
    const drop = (id: string, box: Rect) => {
      this.#nodeGrid.remove(this.#nodeGrid.cells(box), id);
      this.#gone.push(box);
    };
    for (const [id, box] of nodes) {
      const last = this.#boxes.get(id);
      if (last && sameRect(last, box)) continue;
      if (last) drop(id, last);
      this.#boxes.set(id, box);
      this.#nodeGrid.add(this.#nodeGrid.cells(box), id);
      this.#come.push({ box });
      changed.push(id);
    }
    for (const [id, box] of this.#boxes) {
      if (nodes.has(id)) continue;
      drop(id, box);
      this.#boxes.delete(id);
      changed.push(id);
    }
    return changed;
  }

  #unlabel(line: Line): void {
    if (line.labelCells) this.#labelGrid.remove(line.labelCells, line);
    line.labelCells = undefined;
    if (this.#placed.has(line.edge.id)) this.#writable().delete(line.edge.id);
  }

  #drop(line: Line): void {
    this.#lineGrid.remove(line.cells, line);
    // A node with no lines left has no entry, so that one which comes back is seen to need its edges looked over.
    for (const end of [line.edge.sourceId, line.edge.targetId]) {
      const lines = this.#ends.get(end);
      lines?.delete(line);
      if (lines?.size === 0) this.#ends.delete(end);
    }
    this.#pending.delete(line);
    this.#lines.delete(line.edge.id);
    this.#gone.push(line.bounds);
    this.#unlabel(line);
  }

  /** Makes the line of an edge anew if its ends or its place among others have changed. */
  #takeEdge(edge: Named, loops: number): void {
    const { id, sourceId, targetId, name, offset } = edge;
    const last = this.#lines.get(id);
    const [source, target] = [this.#boxes.get(sourceId), this.#boxes.get(targetId)];
    if (!source || !target) {
      if (last) this.#drop(last);
      return;
    }
    const unmoved =
      last &&
      last.edge.offset === offset &&
      last.edge.sourceId === sourceId &&
      last.edge.targetId === targetId &&
      last.loops === loops &&
      sameRect(last.source, source) &&
      sameRect(last.target, target);
    if (unmoved && last.edge.name === name) return;
    if (unmoved) {
      last.edge = edge;
      last.choice = undefined;
      // The place it leaves may be what another name was waiting for.
      if (last.label) this.#gone.push(boxAt(last.label));
      if (name === "") this.#pending.delete(last);
      else this.#pending.add(last);
      this.#unlabel(last);
      return;
    }
    if (last) this.#drop(last);
    const line = this.#line(edge, source, target, loops);
    line.choice = last?.choice;
    this.#lines.set(id, line);
    for (const end of [sourceId, targetId]) {
      const lines = this.#ends.get(end);
      if (lines) lines.add(line);
      else this.#ends.set(end, new Set([line]));
    }
    this.#lineGrid.add(line.cells, line);
    this.#come.push({ line });
    if (name !== "") this.#pending.add(line);
  }

  #takeEdges(edges: readonly Named[]): void {
    const loops = new Map<string, number>();
    for (const { sourceId, targetId, offset } of edges) {
      if (sourceId === targetId) loops.set(sourceId, Math.max(loops.get(sourceId) ?? 0, offset + 1));
    }
    const seen = new Set<string>();
    for (const edge of edges) {
      seen.add(edge.id);
      this.#takeEdge(edge, edge.sourceId === edge.targetId ? loops.get(edge.sourceId)! : 0);
    }
    for (const line of this.#lines.values()) if (!seen.has(line.edge.id)) this.#drop(line);
  }

  /** The same edges with some nodes moved: only the lines ending on those are looked at. */
  #followNodes(moved: readonly string[]): void {
    const theirs = new Set(moved.flatMap((id) => [...(this.#ends.get(id) ?? [])]));
    for (const line of theirs) this.#takeEdge(line.edge, line.loops);
  }

  #line(edge: Named, source: Rect, target: Rect, loops: number): Line {
    let path: EdgePath | null = null;
    let loop: Rect | null = null;
    let points: Point[] = [];
    let head: Rect;
    let bounds: Rect;
    if (edge.sourceId === edge.targetId) {
      const own = edgePath(source, target, edge.offset, true);
      head = headBox(own.end, { x: own.end.x, y: own.end.y - 1 });
      if (edge.offset === loops - 1) loop = loopBox(source, loops - 1);
      const outer = loopBox(source, loops - 1);
      const top = outer.y - STACK * (loops + 1);
      bounds = { x: outer.x - WIDEST, y: top, width: outer.width + WIDEST * 2, height: source.y - top };
    } else {
      path = edgePath(source, target, edge.offset);
      const { at } = path;
      points = edge.offset === 0 ? [at(0), at(1)] : Array.from({ length: PIECES + 1 }, (_, i) => at(i / PIECES));
      head = headBox(path.end, at(0.9));
      const xs = points.map(({ x }) => x);
      const ys = points.map(({ y }) => y);
      const [left, top] = [Math.min(...xs), Math.min(...ys)];
      // A name beside it stands out by as much as half its own width.
      bounds = {
        x: left - WIDEST,
        y: top - LABEL_HEIGHT * 3,
        width: Math.max(...xs) - left + WIDEST * 2,
        height: Math.max(...ys) - top + LABEL_HEIGHT * 6,
      };
    }
    const cells = new Set(this.#lineGrid.along(points));
    for (const box of loop ? [head, loop] : [head]) for (const key of this.#lineGrid.cells(box)) cells.add(key);
    return { edge, source, target, loops, path, points, head, loop, bounds, cells: [...cells], clear: true };
  }

  /** Marks the names that what has come or gone bears on. */
  #disturb(): void {
    // A model read for the first time has no names yet to disturb.
    if (this.#placed.size > 0) {
      const again = (line: Line) => {
        this.#pending.add(line);
      };
      for (const { box, line } of this.#come) {
        for (const solid of line ? (line.loop ? [line.head, line.loop] : [line.head]) : [box!]) {
          for (const other of this.#labelGrid.near(solid)) {
            if (other !== line && overlaps(boxAt(other.label!), solid)) again(other);
          }
        }
        if (!line || line.points.length === 0) continue;
        for (const key of this.#labelGrid.along(line.points)) {
          for (const other of this.#labelGrid.at(key)) {
            // One on its own line is plainly that line's, whatever else passes under it.
            if (other !== line && crossing(boxAt(other.label!), line.points) > 0) again(other);
          }
        }
      }
      // A name that had to cover something may not have to any more.
      for (const gone of this.#gone) {
        for (const other of this.#labelGrid.near(gone)) if (!other.clear) again(other);
      }
    }
    this.#come = [];
    this.#gone = [];
  }

  /** What a name there would hide, or could be taken for part of. */
  #cost(line: Line, { label, beside }: Candidate, limit: number): number {
    const box = boxAt(label);
    let covered = 0;
    for (const id of this.#nodeGrid.near(box)) covered += area(box, this.#boxes.get(id)!);
    for (const other of this.#labelGrid.near(box)) covered += area(box, boxAt(other.label!)) * ON_A_NAME;
    const lines = this.#lineGrid.near(box);
    for (const { head, loop } of lines) covered += area(box, head) + (loop ? area(box, loop) : 0);
    // Hiding something is far worse than crossing a line.
    let cost = covered * 100;
    // Looked for only where it could still make the difference.
    if (cost < limit && beside) {
      for (const other of lines) if (other !== line) cost += crossing(box, other.points) * STROKE;
    }
    return cost;
  }

  #put(line: Line): void {
    const places = candidates(line);
    // Where there is no room for a name, its place is still wanted, to show it whole when picked.
    if (places.length === 0) {
      const { labelX: x, labelY: y } = line.path!;
      line.label = { x, y, width: 0, lines: 1 };
      line.clear = true;
      this.#writable().set(line.edge.id, line.label);
      return;
    }
    const held = line.choice !== undefined && line.choice < places.length ? line.choice : -1;
    const heldCost = held < 0 ? Infinity : this.#cost(line, places[held]!, Infinity);
    let [best, least] = [held, heldCost];
    if (heldCost > 0) {
      for (const [index, place] of places.entries()) {
        const cost = this.#cost(line, place, least);
        if (cost < least) [best, least] = [index, cost];
        if (cost === 0) break;
      }
      // Where nothing is clear, a name that moved for every small gain would flicker as things are dragged past.
      if (held >= 0 && least > 0 && least >= heldCost * CLEARLY_BETTER) [best, least] = [held, heldCost];
    }
    line.choice = best;
    line.label = places[best]!.label;
    line.clear = least === 0;
    line.labelCells = this.#labelGrid.cells(boxAt(line.label));
    this.#labelGrid.add(line.labelCells, line);
    this.#writable().set(line.edge.id, line.label);
  }

  #place(view: Rect): void {
    const due: Line[] = [];
    for (const line of this.#pending) {
      // Out of view, what it had is out of date.
      this.#unlabel(line);
      if (overlaps(line.bounds, view)) due.push(line);
    }
    // Loops first, whose names have the least choice, and then by id.
    due.sort((a, b) => Number(!!a.path) - Number(!!b.path) || (a.edge.id < b.edge.id ? -1 : 1));
    for (const line of due) {
      this.#pending.delete(line);
      this.#put(line);
    }
  }
}

const EVERYWHERE: Rect = { x: -1e12, y: -1e12, width: 2e12, height: 2e12 };

/** Every name, placed at once. The same input gives the same answer. */
export function placeLabels(nodes: ReadonlyMap<string, Rect>, edges: readonly Named[]): Map<string, Label> {
  return new Map(new Labeller().update(nodes, edges, EVERYWHERE));
}
