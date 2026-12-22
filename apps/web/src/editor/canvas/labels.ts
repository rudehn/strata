// Where each edge's name goes, so that names keep clear of the cards and of one another.
import { edgePath, loopBox, loopHeight, loopMiddle } from "./edgePaths.ts";
import type { Point, Rect } from "./edgePaths.ts";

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
const CELL = 200;
// Lines are noted as points this far apart, in models with no more edges than this: beyond it that takes too long.
const DOTS = 12;
const DOTTED = 2000;
// Far more points than boxes, so they are looked up by smaller parts of the plane.
const DOT_CELL = 48;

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

/** Loads the labels' font. Names placed before it came were measured in another, so are to be placed again. */
export async function loadLabelFont(): Promise<void> {
  await document.fonts?.load(FONT);
}

/** The boxes taken so far, looked up by the part of the plane they are in. */
class Taken {
  readonly #cells = new Map<string, Rect[]>();
  readonly #size: number;

  /** @param size The side of the squares boxes are looked up by. */
  constructor(size = CELL) {
    this.#size = size;
  }

  *#keys({ x, y, width, height }: Rect) {
    const size = this.#size;
    for (let column = Math.floor(x / size); column <= Math.floor((x + width) / size); column++) {
      for (let row = Math.floor(y / size); row <= Math.floor((y + height) / size); row++) yield `${column} ${row}`;
    }
  }

  add(box: Rect): void {
    for (const key of this.#keys(box)) {
      const cell = this.#cells.get(key);
      if (cell) cell.push(box);
      else this.#cells.set(key, [box]);
    }
  }

  /** How much of the box is on top of something, as an area. */
  covered(box: Rect): number {
    const near = new Set<Rect>();
    for (const key of this.#keys(box)) for (const other of this.#cells.get(key) ?? []) near.add(other);
    let area = 0;
    for (const other of near) {
      const across = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
      const down = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
      if (across > 0 && down > 0) area += across * down;
    }
    return area;
  }
}

const boxAt = ({ x, y, width, lines }: Label): Rect => ({
  x: x - width / 2,
  y: y - (LABEL_HEIGHT * lines) / 2,
  width,
  height: LABEL_HEIGHT * lines,
});

/** Lines a name needs in a box of this width. A second takes up what the first cannot, with some lost at the break. */
const linesFor = (name: string, width: number): 1 | 2 => (textWidth(name) + PADDING > width && name.includes(" ") ? 2 : 1);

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

/**
 * Loops are named first, above the outermost of their node's. The rest follow in id order, each at the first place
 * along its line where it covers nothing, or else where it covers least. The same input gives the same answer, and
 * a node that moves disturbs only the names it comes near.
 */
export function placeLabels(nodes: ReadonlyMap<string, Rect>, edges: readonly Named[]): Map<string, Label> {
  const labels = new Map<string, Label>();
  const taken = new Taken();
  for (const node of nodes.values()) taken.add(node);
  const named = edges.filter(({ name }) => name !== "").sort((a, b) => (a.id < b.id ? -1 : 1));

  const loops = new Map<string, number>();
  for (const { sourceId, targetId, offset } of edges) {
    if (sourceId === targetId) loops.set(sourceId, Math.max(loops.get(sourceId) ?? 0, offset + 1));
  }
  for (const { id, sourceId, targetId, name, offset } of named) {
    const node = nodes.get(sourceId);
    if (sourceId !== targetId || !node) continue;
    const count = loops.get(sourceId)!;
    const above = node.y - loopHeight(count - 1) - STACK * (count - offset) + LABEL_HEIGHT / 2 - 1;
    const width = Math.min(WIDEST, textWidth(name) + PADDING);
    const label: Label = { x: loopMiddle(node), y: above, width, lines: 1 };
    labels.set(id, label);
    taken.add(boxAt(label));
  }
  // What no name is to hide: the loops themselves, and where each line ends.
  for (const [id, count] of loops) {
    const node = nodes.get(id);
    if (node) taken.add(loopBox(node, count - 1));
  }
  for (const { sourceId, targetId, offset } of edges) {
    const [source, target] = [nodes.get(sourceId), nodes.get(targetId)];
    if (sourceId === targetId || !source || !target) continue;
    const path = edgePath(source, target, offset);
    taken.add(headBox(path.end, path.at(0.9)));
  }
  // And where the other lines run, which a name beside its own line could be taken to belong to.
  const strokes = new Taken(DOT_CELL);
  if (edges.length <= DOTTED) {
    for (const { sourceId, targetId, offset } of edges) {
      const [source, target] = [nodes.get(sourceId), nodes.get(targetId)];
      if (sourceId === targetId || !source || !target) continue;
      const { at, chord } = edgePath(source, target, offset);
      const dots = Math.ceil(Math.hypot(chord.x, chord.y) / DOTS);
      for (let i = 0; i <= dots; i++) {
        const { x, y } = at(i / (dots || 1));
        strokes.add({ x: x - 2, y: y - 2, width: 4, height: 4 });
      }
    }
  }

  for (const { id, sourceId, targetId, name, offset } of named) {
    const [source, target] = [nodes.get(sourceId), nodes.get(targetId)];
    if (sourceId === targetId || !source || !target) continue;
    const path = edgePath(source, target, offset);
    const full = textWidth(name) + PADDING;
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
    if (places.length === 0) {
      labels.set(id, { x: path.labelX, y: path.labelY, width: 0, lines: 1 });
      continue;
    }
    let best: Label | undefined;
    let least = Infinity;
    for (const { width, dx, dy, lines } of places) {
      for (const t of PLACES) {
        const point = path.at(t);
        const label: Label = { x: point.x + dx, y: point.y + dy, width, lines };
        // Hiding something is far worse than crossing a line. A name on its line is plainly that line's.
        let covered = taken.covered(boxAt(label)) * 100;
        // Looked for only where it could still make the difference.
        if (covered < least && (dx !== 0 || dy !== 0)) covered += strokes.covered(boxAt(label));
        if (covered < least) [best, least] = [label, covered];
        if (covered === 0) break;
      }
      if (least === 0) break;
    }
    labels.set(id, best!);
    taken.add(boxAt(best!));
  }
  return labels;
}
