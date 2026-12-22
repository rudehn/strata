// Where each edge's name goes, so that names keep clear of the cards and of one another.
import { edgePath, loopHeight, loopMiddle } from "./edgePaths.ts";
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
}

export const LABEL_HEIGHT = 18;
const WIDEST = 176;
// Narrower than this shows too little of a name to be worth it.
const NARROWEST = 28;
// Left to see of the line at each end of a name, arrowhead and all.
const SHOWING = 12;
const PADDING = 12;
// From the middle of a line to the middle of a name beside it, and how level a line has to be for that to read well.
const BESIDE = LABEL_HEIGHT / 2 + 3;
const LEVEL = 0.3;
// Between the names of the loops of one node, and between those and the outer loop.
const STACK = LABEL_HEIGHT + 1;
// The middle first, then further out on either side.
const PLACES = [0.5, 0.38, 0.62, 0.28, 0.72, 0.2, 0.8];
const CELL = 200;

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

  *#keys({ x, y, width, height }: Rect) {
    for (let column = Math.floor(x / CELL); column <= Math.floor((x + width) / CELL); column++) {
      for (let row = Math.floor(y / CELL); row <= Math.floor((y + height) / CELL); row++) yield `${column} ${row}`;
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

const boxAt = ({ x, y }: Point, width: number): Rect => ({
  x: x - width / 2,
  y: y - LABEL_HEIGHT / 2,
  width,
  height: LABEL_HEIGHT,
});

/** The widest a name can be on a line without hiding where it comes from and goes to. */
function room({ x, y }: Point): number {
  const length = Math.hypot(x, y) || 1;
  const across = Math.abs(x) / length;
  const along = length - SHOWING * 2 - (Math.abs(y) / length) * LABEL_HEIGHT;
  if (along < 0) return 0;
  return Math.min(WIDEST, across > 0 ? Math.floor(along / across) : WIDEST);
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
    const label = { x: loopMiddle(node), y: above, width: Math.min(WIDEST, textWidth(name) + PADDING) };
    labels.set(id, label);
    taken.add(boxAt(label, label.width));
  }

  for (const { id, sourceId, targetId, name, offset } of named) {
    const [source, target] = [nodes.get(sourceId), nodes.get(targetId)];
    if (sourceId === targetId || !source || !target) continue;
    const path = edgePath(source, target, offset);
    const full = textWidth(name) + PADDING;
    const inline = Math.min(room(path.chord), full);
    // A short level line has no room for much on it, but above or below it a name can take its whole length.
    const { x: across, y: down } = path.chord;
    const length = Math.hypot(across, down);
    const level = Math.abs(down) <= length * LEVEL;
    const beside = level ? Math.min(WIDEST, full, Math.floor(length)) : 0;
    const on = inline < NARROWEST ? [] : [{ width: inline, aside: 0 }];
    // A shorter form of a long name may fit where the whole of it does not.
    if (inline > 96) on.push({ width: 96, aside: 0 });
    const off = beside < NARROWEST ? [] : [-BESIDE, BESIDE].map((aside) => ({ width: beside, aside }));
    // On the line, unless that would cut it short and beside it would not. Either is better than on top of something.
    const places = beside > inline && inline < full ? [...off, ...on] : [...on, ...off];
    if (places.length === 0) {
      labels.set(id, { x: path.labelX, y: path.labelY, width: 0 });
      continue;
    }
    let best: Label | undefined;
    let least = Infinity;
    for (const { width, aside } of places) {
      for (const t of PLACES) {
        const point = path.at(t);
        const label = { x: point.x, y: point.y + aside, width };
        const covered = taken.covered(boxAt(label, width));
        if (covered < least) [best, least] = [label, covered];
        if (covered === 0) break;
      }
      if (least === 0) break;
    }
    labels.set(id, best!);
    taken.add(boxAt(best!, best!.width));
  }
  return labels;
}
