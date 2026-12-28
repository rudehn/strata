// Where each edge's name goes, so that names keep clear of the cards, of one another and of other lines.
import type { Point, Rect } from "../geometry.ts";
import { Grid, overlaps } from "../grid.ts";
import { edgePath, loopBox, loopHeight, loopMiddle } from "./edgePaths.ts";
import type { EdgePath } from "./edgePaths.ts";
import { STRAIGHT } from "./routes.ts";
import type { Route, Routes } from "./routes.ts";

/** What a label says, in its rows. */
export interface Rows {
  /** The first row, or "" for no label at all. */
  name: string;
  /** The second row, or "" for none. */
  ends: string;
  /** Whether `name` is a name or a count, which get their places before types and ends do. */
  named: boolean;
  /** Whether `name` is where the line ends, there being nothing else to say, and so in the second row's smaller text. */
  small: boolean;
}

/**
 * The rows of what a line says, as the canvas and whatever judges a layout are both to have them.
 * @param main What the line is called, or "".
 * @param ends Which things it really joins, or "".
 * @param named Whether `main` is a name or a count.
 */
export function rowsOf(main: string, ends: string, named: boolean): Rows {
  // Where there is nothing but where the line ends, that is the first row, in its own smaller text.
  return main ? { name: main, ends, named, small: false } : { name: ends, ends: "", named, small: ends !== "" };
}

export interface Named extends Rows {
  id: string;
  sourceId: string;
  targetId: string;
  /** As given by fanOut. */
  offset: number;
  /** Whether a sign stands before the name, which there is then room to be made for, also with no name. */
  sign?: boolean;
}

export interface Label {
  /** The middle of the name. */
  x: number;
  y: number;
  /** How wide it may be, or 0 where the line has no room for a name. */
  width: number;
  /** How many the first row takes. */
  lines: 1 | 2;
  /** Whether the second row has room. */
  ends: boolean;
}

export const LABEL_HEIGHT = 18;
/** With the second row under the first. */
export const TWO_ROWS = 31;
// The second row's 10.5 px, of the 12 px names are measured in.
const SMALL = 10.5 / 12;
const WIDEST = 176;
// A sign before a name, and the gap after it.
export const SIGN = 16;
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
/** How wide a text is in the labels' font, 12 px of IBM Plex Sans. What draws the names measures it as it draws it. */
export type Measure = (text: string) => number;

/** How wide a row is, in the labels' font or the smaller one of a second row. */
function textWidth(measure: Measure, text: string, small = false): number {
  // And a pixel to spare, so that rounding cuts no name short.
  return Math.ceil(measure(text) * (small ? SMALL : 1)) + 1;
}

const heightOf = ({ lines, ends }: Pick<Label, "lines" | "ends">) => (ends ? TWO_ROWS : LABEL_HEIGHT * lines);

/** The box a label takes up. */
export const labelBox = (label: Label): Rect => ({
  x: label.x - label.width / 2,
  y: label.y - heightOf(label) / 2,
  width: label.width,
  height: heightOf(label),
});

/**
 * Lines a name is given in a box of this width. A second takes up what the first cannot, but only where no word is so
 * long that it would be broken in the middle.
 */
function linesFor(measure: Measure, name: string, width: number): 1 | 2 {
  const fits = (text: string) => textWidth(measure, text) + PADDING <= width;
  return !fits(name) && name.includes(" ") && name.split(" ").every(fits) ? 2 : 1;
}

/** Whether all of a name shows in a box of this width, on one line or on the two it may take. */
function wholeIn(measure: Measure, name: string, width: number): boolean {
  const fits = (text: string) => textWidth(measure, text) + PADDING <= width;
  let [lines, line] = [1, ""];
  for (const word of name.split(" ")) {
    const longer = line ? `${line} ${word}` : word;
    if (fits(longer)) line = longer;
    else if (fits(word)) [lines, line] = [lines + 1, word];
    else return false;
  }
  return lines <= 2;
}

/** Whether the first row shows whole in the label it was given, on its one line or its two. */
export function showsWhole(measure: Measure, { name, small, sign }: Named, { width, lines }: Label): boolean {
  const room = width - (sign ? SIGN : 0);
  return lines === 2 ? wholeIn(measure, name, room) : textWidth(measure, name, small) + PADDING <= room;
}

/** The widest a label of this height can be on a line without hiding where it comes from and goes to. */
function room({ x, y }: Point, height = LABEL_HEIGHT): number {
  const length = Math.hypot(x, y) || 1;
  const across = Math.abs(x) / length;
  const along = length - SHOWING * 2 - (Math.abs(y) / length) * height;
  if (along < 0) return 0;
  return Math.min(WIDEST, across > 0 ? Math.floor(along / across) : WIDEST);
}

/** The box round an arrowhead, whose point is at `end` and which comes from `before`. */
export function headBox(end: Point, before: Point): Rect {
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
  route: Route;
  /** The stretches its line leaves out, as straight pieces, which no name is to stand on. */
  gaps: Point[][];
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
  /** Whether there is nothing more to be had: the label is on top of nothing, and says all that it could. */
  content: boolean;
}

const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** How much of the line from a to b is in the box. */
export function lengthInside({ x, y, width, height }: Rect, a: Point, b: Point): number {
  const [right, bottom] = [x + width, y + height];
  // Most steps are wholly to one side of the box, which is quick to tell. This is asked millions of times where a layer
  // is large, so nothing is made along the way.
  if ((a.x < x && b.x < x) || (a.x > right && b.x > right) || (a.y < y && b.y < y) || (a.y > bottom && b.y > bottom)) {
    return 0;
  }
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  let from = 0;
  let to = 1;
  if (dx !== 0) {
    const one = (x - a.x) / dx;
    const other = (right - a.x) / dx;
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  if (dy !== 0) {
    const one = (y - a.y) / dy;
    const other = (bottom - a.y) / dy;
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  return to > from ? (to - from) * Math.hypot(dx, dy) : 0;
}

/** The length of a line's pieces in the box, a little more of it than the box holds. */
function crossing(box: Rect, points: readonly Point[]): number {
  const wider = { x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 };
  let length = 0;
  for (let i = 1; i < points.length; i++) length += lengthInside(wider, points[i - 1]!, points[i]!);
  return length;
}

function area(a: Rect, b: Rect): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return across > 0 && down > 0 ? across * down : 0;
}

/** How much of what a label could say a place has room for: both rows, the first, or the first cut short. */
type Form = 0 | 1 | 2;

/** A place a label could take. */
interface Candidate {
  label: Label;
  /** Beside its line rather than on it, where another line would be in the way. */
  beside: boolean;
  form: Form;
  /** Only to be taken where it covers nothing, as there is something shorter to say instead, or nothing. */
  spare: boolean;
}

/** A size for a label, and how far from its line it then is. */
interface Size {
  width: number;
  lines: 1 | 2;
  ends: boolean;
  dx: number;
  dy: number;
  form: Form;
  spare: boolean;
}

/** The parts of a line between its gaps. */
function between(gaps: Route["gaps"]): [number, number][] {
  const starts = [0, ...gaps.map(([, to]) => to)];
  const ends = [...gaps.map(([from]) => from), 1];
  return starts.map((from, i): [number, number] => [from, ends[i]!]).filter(([from, to]) => to > from);
}

/** The places for a label along a line, the best first. */
function candidates(measure: Measure, { edge, source, loops, path, route }: Line): Candidate[] {
  const { name, ends, named, small, offset, sign } = edge;
  const extra = sign ? SIGN : 0;
  const full = textWidth(measure, name, small) + PADDING + extra;
  const widest = Math.min(WIDEST, full);
  // A type says less than a name, so is left out rather than cut short or put on top of something.
  const type = !named && !small;
  // Where a line ends is left out rather than put on top of something too, though cut short it still helps.
  const droppable = !named;
  if (!path) {
    // Above the outermost loop of its node, or where that is taken, to one side. A loop has no end deeper than its card.
    const y = source.y - loopHeight(loops - 1) - STACK * (loops - offset) + LABEL_HEIGHT / 2 - 1;
    return [0, 1, -1].map((side) => ({
      label: { x: loopMiddle(source) + (side * widest) / 2, y, width: widest, lines: 1, ends: false },
      beside: true,
      form: 1,
      spare: droppable,
    }));
  }
  const { x: across, y: down } = path.chord;
  const length = Math.hypot(across, down);
  const level = Math.abs(down) / (length || 1) <= LEVEL;
  const steep = Math.abs(across) / (length || 1) <= LEVEL;
  // A short line has no room for much on it, but beside it a name can take more.
  const besideUpTo = (most: number) => (level ? Math.min(most, Math.floor(length)) : steep ? most : 0);
  // Far enough that a sloping line stays clear of the whole width of the label, or of its height.
  const aside = (width: number, height: number) =>
    level
      ? { dx: 0, dy: height / 2 + CLEAR + (Math.abs(down / across) * width) / 2 }
      : { dx: width / 2 + CLEAR + (Math.abs(across / down) * height) / 2, dy: 0 };
  const bothSides = (size: Omit<Size, "dx" | "dy">) => {
    const { dx, dy } = aside(size.width, heightOf(size));
    return [-1, 1].map((side) => ({ ...size, dx: dx * side, dy: dy * side }));
  };

  const inline = Math.min(room(path.chord), full);
  const beside = besideUpTo(widest);
  const on: Size[] = [];
  const off: Size[] = [];
  // Not where the second row would have a name cut that shows whole without it.
  if (ends && (full <= WIDEST || !wholeIn(measure, name, Math.max(inline, beside) - extra))) {
    const width = Math.min(WIDEST, Math.max(full, textWidth(measure, ends, true) + PADDING + extra));
    const both = { width, lines: 1, ends: true, form: 0, spare: true } as const;
    if (room(path.chord, TWO_ROWS) >= width) on.push({ ...both, dx: 0, dy: 0 });
    if (besideUpTo(width) >= width) off.push(...bothSides(both));
  }
  // A name of a letter or two is narrower than that, and all of it.
  const narrowest = Math.min(NARROWEST, full);
  const first = (width: number) => {
    // Where a line ends is never wrapped: each of its two ends is cut on its own.
    const lines = small ? 1 : linesFor(measure, name, width - extra);
    const form: Form = width < widest && lines === 1 ? 2 : 1;
    return { width, lines, ends: false, form, spare: droppable };
  };
  if (inline >= narrowest) on.push({ ...first(inline), dx: 0, dy: 0 });
  // A shorter form of a long name may fit where the whole of it does not.
  if (inline > 96) on.push({ ...first(96), dx: 0, dy: 0 });
  // And on a line that passes under cards, what the longest part of it that shows has room for.
  const shown = between(route.gaps);
  const [longest] = shown.toSorted(([a, b], [c, d]) => d - c - (b - a));
  if (route.gaps.length > 0 && longest) {
    const [start, end] = [path.at(longest[0]), path.at(longest[1])];
    const most = Math.min(room({ x: end.x - start.x, y: end.y - start.y }), full);
    if (most >= narrowest && most < inline) on.push({ ...first(most), dx: 0, dy: 0 });
  }
  if (beside >= narrowest) off.push(...bothSides(first(beside)));

  // On the line, unless that would cut it short and beside it would cut less. Either is better than on top of
  // something.
  const sizes = beside > inline && inline < full ? [...off, ...on] : [...on, ...off];
  const at = (along: number[], of: Size[]): Candidate[] =>
    of
      .filter(({ form }) => !type || form < 2)
      .flatMap(({ width, lines, ends, dx, dy, form, spare }) =>
        along.map((t) => {
          const point = path.at(t);
          const label = { x: point.x + dx, y: point.y + dy, width, lines, ends };
          return { label, beside: dx !== 0 || dy !== 0, form, spare };
        }),
      );
  // The middles of the parts that show, for where those of the whole line are under a card.
  const places = [...PLACES, ...(route.gaps.length > 0 ? shown.map(([a, b]) => (a + b) / 2) : [])];
  // Beside the line and a row further out, for where another name has all that is closer.
  const further = off.map((size) => ({
    ...size,
    dx: size.dx + Math.sign(size.dx) * LABEL_HEIGHT,
    dy: size.dy + Math.sign(size.dy) * LABEL_HEIGHT,
  }));
  // Those that say more before those that say less.
  const inOrder = (places: Candidate[]) => places.sort((a, b) => a.form - b.form);
  return [
    ...inOrder([...at(places, sizes), ...at(ENDS, sizes)]),
    ...inOrder([...at(places, further), ...at(ENDS, further)]),
  ];
}

const NONE: ReadonlyMap<string, Label> = new Map();
const UNROUTED: Pick<Routes, "get"> = new Map<string, Route>();

/**
 * Places names, and keeps what it has worked out, so that a change costs no more than what is near it. A name is given
 * the first place along its line where it covers nothing, or else where it covers least. It keeps that place for as
 * long as it covers nothing there, or nowhere else is clearly better. So a change disturbs only the names it comes
 * near.
 */
export class Labeller {
  readonly #measure: Measure;
  readonly #boxes = new Map<string, Rect>();
  readonly #lines = new Map<string, Line>();
  /** The lines that end on each node. */
  readonly #ends = new Map<string, Set<Line>>();
  /** The edges last looked over, whose lines these are. */
  #edges?: readonly Named[];
  /** How the lines that do not run straight and whole get past cards. */
  #routes = UNROUTED;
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

  constructor(measure: Measure) {
    this.#measure = measure;
  }

  /**
   * @param edges The same array as last time where no edge has changed, which saves looking at each of them.
   * @param view What is to be read, in the model's coordinates: names are placed for the lines that come into it. Null
   * where no name can be read, or it is not yet known what can: then nothing is looked at.
   * @param routes How lines get past cards. One that is not in it is straight and whole.
   * @returns where each name goes, the same map as last time if none has moved.
   */
  update(
    nodes: ReadonlyMap<string, Rect>,
    edges: readonly Named[],
    view: Rect | null,
    routes: Pick<Routes, "get"> = UNROUTED,
  ): ReadonlyMap<string, Label> {
    if (!view) return NONE;
    const rerouted = routes !== this.#routes;
    this.#routes = routes;
    const moved = this.#takeNodes(nodes);
    // A node that is new or gone may bring a line with it, or take one, which only a look at every edge finds.
    if (edges === this.#edges && moved.every((id) => this.#ends.has(id) && nodes.has(id))) {
      this.#followNodes(moved);
      if (rerouted) this.#followRoutes();
    } else this.#takeEdges(edges);
    this.#edges = edges;
    this.#disturb();
    this.#place(view);
    this.#given = true;
    return this.#placed;
  }

  /** Whether there are names in the view that have yet to be placed, or the lines have not been looked at at all. */
  wants(view: Rect): boolean {
    if (!this.#edges) return true;
    for (const line of this.#pending) if (overlaps(line.bounds, view)) return true;
    return false;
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
    const { id, sourceId, targetId, name, ends, named, small, offset } = edge;
    const last = this.#lines.get(id);
    const [source, target] = [this.#boxes.get(sourceId), this.#boxes.get(targetId)];
    if (!source || !target) {
      if (last) this.#drop(last);
      return;
    }
    const route = this.#routes.get(id) ?? STRAIGHT;
    const unmoved =
      last &&
      last.route === route &&
      last.edge.offset === offset &&
      last.edge.sourceId === sourceId &&
      last.edge.targetId === targetId &&
      last.loops === loops &&
      sameRect(last.source, source) &&
      sameRect(last.target, target);
    const was = last?.edge;
    if (
      unmoved &&
      was!.name === name &&
      was!.ends === ends &&
      was!.named === named &&
      was!.small === small &&
      was!.sign === edge.sign
    ) {
      return;
    }
    if (unmoved) {
      last.edge = edge;
      last.choice = undefined;
      // The place it leaves may be what another name was waiting for.
      if (last.label) this.#gone.push(labelBox(last.label));
      if (name === "" && !edge.sign) this.#pending.delete(last);
      else this.#pending.add(last);
      this.#unlabel(last);
      return;
    }
    if (last) this.#drop(last);
    const line = this.#line(edge, source, target, loops, route);
    line.choice = last?.choice;
    this.#lines.set(id, line);
    for (const end of [sourceId, targetId]) {
      const lines = this.#ends.get(end);
      if (lines) lines.add(line);
      else this.#ends.set(end, new Set([line]));
    }
    this.#lineGrid.add(line.cells, line);
    this.#come.push({ line });
    if (name !== "" || edge.sign) this.#pending.add(line);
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

  /** The lines whose routes have changed are looked at again. */
  #followRoutes(): void {
    for (const line of [...this.#lines.values()]) {
      if ((this.#routes.get(line.edge.id) ?? STRAIGHT) !== line.route) this.#takeEdge(line.edge, line.loops);
    }
  }

  #line(edge: Named, source: Rect, target: Rect, loops: number, route: Route): Line {
    let gaps: Point[][] = [];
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
      path = edgePath(source, target, edge.offset, false, route.bend);
      const { at } = path;
      const straight = edge.offset === 0 && route.bend === 0;
      points = straight ? [at(0), at(1)] : Array.from({ length: PIECES + 1 }, (_, i) => at(i / PIECES));
      gaps = route.gaps.map(([from, to]) => Array.from({ length: PIECES + 1 }, (_, i) => at(from + ((to - from) * i) / PIECES)));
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
    return { edge, source, target, loops, path, route, gaps, points, head, loop, bounds, cells: [...cells], content: true };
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
            if (other !== line && overlaps(labelBox(other.label!), solid)) again(other);
          }
        }
        if (!line || line.points.length === 0) continue;
        for (const key of this.#labelGrid.along(line.points)) {
          for (const other of this.#labelGrid.at(key)) {
            // One on its own line is plainly that line's, whatever else passes under it.
            if (other !== line && crossing(labelBox(other.label!), line.points) > 0) again(other);
          }
        }
      }
      // A name that had to cover something may not have to any more.
      for (const gone of this.#gone) {
        for (const other of this.#labelGrid.near(gone)) if (!other.content) again(other);
      }
    }
    this.#come = [];
    this.#gone = [];
  }

  /** What a name there would hide, or could be taken for part of. */
  #cost(line: Line, { label, beside }: Candidate, limit: number): number {
    const box = labelBox(label);
    let covered = 0;
    for (const id of this.#nodeGrid.near(box)) covered += area(box, this.#boxes.get(id)!);
    // A name where its own line is left out would be floating there, as good as on top of the card.
    for (const gap of line.gaps) covered += crossing(box, gap) * LABEL_HEIGHT;
    // What already costs too much needs no closer look.
    if (covered * 100 >= limit) return covered * 100;
    for (const other of this.#labelGrid.near(box)) covered += area(box, labelBox(other.label!)) * ON_A_NAME;
    if (covered * 100 >= limit) return covered * 100;
    const lines = this.#lineGrid.near(box);
    for (const { head, loop } of lines) covered += area(box, head) + (loop ? area(box, loop) : 0);
    // Hiding something is far worse than crossing a line.
    let cost = covered * 100;
    // Looked for only where it could still make the difference.
    if (cost < limit && beside) {
      // A bent line can come back under a name that stands beside it.
      for (const other of lines) if (other !== line || line.route.bend !== 0) cost += crossing(box, other.points) * STROKE;
    }
    return cost;
  }

  /** The place to take, and what it costs, or -1 where there is none that will do. */
  #choose(line: Line, places: readonly Candidate[]): [number, number] {
    const fits = (place: Candidate, cost: number) => !place.spare || cost === 0;
    let held = line.choice !== undefined && line.choice < places.length ? line.choice : -1;
    let heldCost = held < 0 ? Infinity : this.#cost(line, places[held]!, Infinity);
    if (held >= 0 && !fits(places[held]!, heldCost)) [held, heldCost] = [-1, Infinity];
    if (heldCost === 0) {
      // Kept, unless there is now room to say more.
      const more = places.findIndex((place) => place.form < places[held]!.form && this.#cost(line, place, 1) === 0);
      return [more < 0 ? held : more, 0];
    }
    let [best, least] = [held, heldCost];
    for (const [index, place] of places.entries()) {
      const cost = this.#cost(line, place, place.spare ? 1 : least);
      if (fits(place, cost) && cost < least) [best, least] = [index, cost];
      if (cost === 0) break;
    }
    // Where nothing is clear, a name that moved for every small gain would flicker as things are dragged past.
    if (held >= 0 && least > 0 && least >= heldCost * CLEARLY_BETTER) return [held, heldCost];
    return [best, least];
  }

  #put(line: Line): void {
    const places = candidates(this.#measure, line);
    const [best, least] = this.#choose(line, places);
    const chosen = places[best];
    if (chosen) {
      line.choice = best;
      line.label = chosen.label;
      line.content = least === 0 && places.every(({ form }) => form >= chosen.form);
    } else {
      // Where there is no room for a label, its place is still wanted, to show it whole when picked.
      const { x, y } = line.path ? { x: line.path.labelX, y: line.path.labelY } : places[0]!.label;
      line.choice = undefined;
      line.label = { x, y, width: 0, lines: 1, ends: false };
      // Tried again when something near goes.
      line.content = places.length === 0;
    }
    line.labelCells = this.#labelGrid.cells(labelBox(places[0] && !chosen ? places[0].label : line.label));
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
    // Names and counts before types, then loops, whose labels have the least choice, and then by id.
    due.sort(
      (a, b) =>
        Number(b.edge.named) - Number(a.edge.named) ||
        Number(!!a.path) - Number(!!b.path) ||
        (a.edge.id < b.edge.id ? -1 : 1),
    );
    for (const line of due) {
      this.#pending.delete(line);
      this.#put(line);
    }
  }
}

const EVERYWHERE: Rect = { x: -1e12, y: -1e12, width: 2e12, height: 2e12 };

/** Every name, placed at once. The same input gives the same answer. */
export function placeLabels(
  nodes: ReadonlyMap<string, Rect>,
  edges: readonly Named[],
  measure: Measure,
  routes?: Pick<Routes, "get">,
): Map<string, Label> {
  return new Map(new Labeller(measure).update(nodes, edges, EVERYWHERE, routes));
}
