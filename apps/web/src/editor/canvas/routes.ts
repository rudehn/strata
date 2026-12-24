// How each line gets past the cards it does not touch: bent round them where a gentle bend is enough, and else passing
// under them with a gap on both sides. Only where cards are and what is connected matter.
import { curveOf, FAN, fanOut } from "./edgePaths.ts";
import type { Point, Rect, Span } from "./edgePaths.ts";
import { Grid, overlaps } from "./grid.ts";

export interface LineEnds {
  id: string;
  sourceId: string;
  targetId: string;
}

export interface Route {
  /** How far the middle is pushed aside, on top of what keeps lines between the same cards apart. */
  bend: number;
  /** The parts to leave out, from 0 to 1 along the line, where it passes under a card. */
  gaps: readonly (readonly [number, number])[];
}

/** A line as it is: straight, or fanned beside others, and whole. */
export const STRAIGHT: Route = { bend: 0, gaps: [] };

// How near a line may come to a card it does not touch before it is bent round it.
const CLEAR = 12;
// How far before and after a card a line that passes under it stops.
const SHORT = 9;
// Bends are tried this much further apart each time.
const STEP = 12;
const MOST = 240;
// The side of the squares cards are looked up by, and of those the corridors of worked out lines are.
const CARD_CELL = 256;
const LINE_CELL = 512;
// A line longer than this, across a vast model, is not walked square by square: all is looked at for it.
const FAR = CARD_CELL * 1024;

const inflated = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x - by,
  y: y - by,
  width: width + by * 2,
  height: height + by * 2,
});

/** Where the lines of a group can be: within `reach` of the line between the middles of its two cards. */
interface Corridor {
  from: Point;
  to: Point;
  reach: number;
}

const middle = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

/** Whether any of the box may be in the corridor. */
function enters({ from, to, reach }: Corridor, box: Rect): boolean {
  const { x, y } = middle(box);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const t = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1)));
  const far = reach + Math.hypot(box.width, box.height) / 2;
  return (x - from.x - dx * t) ** 2 + (y - from.y - dy * t) ** 2 < far * far;
}

const isFar = ({ from, to }: Corridor) => Math.abs(to.x - from.x) + Math.abs(to.y - from.y) > FAR;

const NOWHERE: Span[] = [];

/** Whether all of the box is on one side of the line through a and b, and `c` on the other or on the line. */
function beyond({ x, y, width, height }: Rect, a: Point, b: Point, c: Point): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const left = (x - a.x) * dy;
  const right = left + width * dy;
  const top = (y - a.y) * dx;
  const bottom = top + height * dx;
  // The least and the most of the box's corners.
  const least = Math.min(left, right) - Math.max(top, bottom);
  const most = Math.max(left, right) - Math.min(top, bottom);
  const side = (c.x - a.x) * dy - (c.y - a.y) * dx;
  if (side > 1e-6) return most < 0;
  if (side < -1e-6) return least > 0;
  return most < 0 || least > 0;
}

/** The stretches of the curve that are inside the box, from 0 at its start to 1 at its end. */
function inside(box: Rect, start: Point, control: Point, end: Point): Span[] {
  const [left, top, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height];
  // The curve keeps to the triangle of its three points.
  if (
    Math.max(start.x, control.x, end.x) <= left ||
    Math.min(start.x, control.x, end.x) >= right ||
    Math.max(start.y, control.y, end.y) <= top ||
    Math.min(start.y, control.y, end.y) >= bottom ||
    beyond(box, start, end, control) ||
    beyond(box, start, control, end) ||
    beyond(box, control, end, start)
  ) {
    return NOWHERE;
  }
  const cuts = [0, 1];
  const cross = (p: number, q: number, r: number, side: number) => {
    const a = p - 2 * q + r;
    const b = 2 * (q - p);
    const c = p - side;
    const add = (t: number) => {
      if (t > 0 && t < 1) cuts.push(t);
    };
    if (Math.abs(a) < 1e-9) {
      if (b !== 0) add(-c / b);
      return;
    }
    const root = b * b - 4 * a * c;
    if (root <= 0) return;
    add((-b - Math.sqrt(root)) / (2 * a));
    add((-b + Math.sqrt(root)) / (2 * a));
  };
  for (const side of [left, right]) cross(start.x, control.x, end.x, side);
  for (const side of [top, bottom]) cross(start.y, control.y, end.y, side);
  cuts.sort((a, b) => a - b);
  const found: Span[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const [from, to] = [cuts[i - 1]!, cuts[i]!];
    const t = (from + to) / 2;
    const x = (1 - t) ** 2 * start.x + 2 * t * (1 - t) * control.x + t ** 2 * end.x;
    const y = (1 - t) ** 2 * start.y + 2 * t * (1 - t) * control.y + t ** 2 * end.y;
    if (to > from && x > left && x < right && y > top && y < bottom) found.push([from, to]);
  }
  return found;
}

/** The stretches in order, those that touch made one. */
function merged(spans: Span[]): Span[] {
  spans.sort((a, b) => a[0] - b[0]);
  const all: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = all.at(-1);
    if (last && from <= last[1] + 1e-9) last[1] = Math.max(last[1], to);
    else all.push([from, to]);
  }
  return all;
}

const same = (a: Route, b: Route) =>
  a.bend === b.bend &&
  a.gaps.length === b.gaps.length &&
  a.gaps.every(([from, to], i) => from === b.gaps[i]![0] && to === b.gaps[i]![1]);

interface Member {
  id: string;
  /** Its place beside the others, seen from the group's first card to its second. */
  offset: number;
  /** Whether it runs that way. */
  forward: boolean;
}

/** The lines between two cards, which are bent alike so as to stay side by side. */
interface Group {
  ends: readonly [string, string];
  members: Member[];
  /** The ends and members, by which it is seen to be as before. */
  signature: string;
  /** Where a card could bear on its routes, once worked out. */
  corridor?: Corridor;
  cells?: number[];
  /** Absent until they are worked out. */
  routes?: Route[];
  /** Those worked out before a change, kept for when they come out the same. */
  last?: Route[];
}

/** Every line's group, by the cards it joins. Loops pass under nothing. */
function groupsOf(lines: readonly LineEnds[]): Map<string, Group> {
  const offsets = fanOut(lines);
  const groups = new Map<string, Group>();
  for (const { id, sourceId, targetId } of lines) {
    if (sourceId === targetId) continue;
    const forward = sourceId < targetId;
    const ends = forward ? ([sourceId, targetId] as const) : ([targetId, sourceId] as const);
    const key = ends.join(" ");
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { ends, members: [], signature: "" }));
    group.members.push({ id, offset: offsets.get(id)! * (forward ? 1 : -1), forward });
  }
  for (const group of groups.values()) {
    group.members.sort((a, b) => (a.id < b.id ? -1 : 1));
    group.signature = group.members.map(({ id, forward }) => `${id}${forward ? ">" : "<"}`).join();
  }
  return groups;
}

/**
 * Works out routes as their lines come into view, and keeps each until a card near its line moves, so that a change
 * costs no more than what is near it.
 */
export class Router {
  readonly #boxes = new Map<string, Rect>();
  readonly #cards = new Grid<string>(CARD_CELL);
  #lines?: readonly LineEnds[];
  #groups = new Map<string, Group>();
  /** The groups that end on each card. */
  #ends = new Map<string, Group[]>();
  readonly #corridors = new Grid<Group>(LINE_CELL);
  readonly #wide = new Set<Group>();
  readonly #pending = new Set<Group>();
  #routes: ReadonlyMap<string, Route> = new Map();
  #held = "";
  #changed = false;

  /**
   * @param lines The same array as last time where no line has come, gone or changed its cards.
   * @param view What is on screen, or near it, in the model's coordinates.
   * @param held Cards being moved, whose lines are straight until they are let go.
   * @returns the routes of the lines worked out so far, the same map as last time if none has changed.
   */
  update(
    lines: readonly LineEnds[],
    cards: ReadonlyMap<string, Rect>,
    view: Rect,
    held: ReadonlySet<string> = new Set(),
    only?: ReadonlySet<string>,
  ): ReadonlyMap<string, Route> {
    const moved = this.#takeCards(cards);
    if (lines !== this.#lines) this.#takeLines(lines);
    this.#disturb(moved);
    for (const group of this.#pending) {
      if (only && !group.members.some(({ id }) => only.has(id))) continue;
      this.#workOut(group, view);
    }
    const holding = [...held].sort().join(" ");
    if (this.#changed || holding !== this.#held) {
      const routes = new Map<string, Route>();
      for (const { ends, members, routes: worked } of this.#groups.values()) {
        if (!worked || held.has(ends[0]) || held.has(ends[1])) continue;
        members.forEach(({ id }, i) => {
          if (!only || only.has(id)) routes.set(id, worked[i]!);
        });
      }
      this.#routes = routes;
      this.#held = holding;
      this.#changed = false;
    }
    return this.#routes;
  }

  /** @returns the cards that have come, gone or changed, each with every box it had or has. */
  #takeCards(cards: ReadonlyMap<string, Rect>): { id: string; box: Rect }[] {
    const moved: { id: string; box: Rect }[] = [];
    const drop = (id: string, box: Rect) => {
      this.#cards.remove(this.#cards.cells(box), id);
      this.#boxes.delete(id);
      moved.push({ id, box });
    };
    for (const [id, box] of cards) {
      const last = this.#boxes.get(id);
      if (last && last.x === box.x && last.y === box.y && last.width === box.width && last.height === box.height) continue;
      if (last) drop(id, last);
      this.#boxes.set(id, box);
      this.#cards.add(this.#cards.cells(box), id);
      moved.push({ id, box });
    }
    for (const [id, box] of this.#boxes) if (!cards.has(id)) drop(id, box);
    return moved;
  }

  #takeLines(lines: readonly LineEnds[]): void {
    this.#lines = lines;
    const groups = groupsOf(lines);
    for (const [key, group] of groups) {
      const last = this.#groups.get(key);
      if (last?.signature === group.signature) groups.set(key, last);
      else this.#pending.add(group);
    }
    for (const [key, group] of this.#groups) {
      if (groups.get(key) !== group) {
        this.#forget(group);
        this.#pending.delete(group);
      }
    }
    this.#groups = groups;
    this.#ends = new Map();
    for (const group of groups.values()) {
      for (const end of group.ends) {
        const there = this.#ends.get(end);
        if (there) there.push(group);
        else this.#ends.set(end, [group]);
      }
    }
    this.#changed = true;
  }

  /** Puts a group among those to be worked out again. */
  #forget(group: Group): void {
    this.#pending.add(group);
    if (!group.routes) return;
    if (group.cells) this.#corridors.remove(group.cells, group);
    this.#wide.delete(group);
    group.last = group.routes;
    group.routes = group.cells = group.corridor = undefined;
    this.#changed = true;
  }

  /** Forgets the routes that a card which has come or gone bears on. */
  #disturb(moved: readonly { id: string; box: Rect }[]): void {
    for (const { id, box } of moved) {
      for (const group of this.#ends.get(id) ?? []) this.#forget(group);
      for (const group of [...this.#corridors.near(box), ...this.#wide]) {
        if (group.corridor && enters(group.corridor, box)) this.#forget(group);
      }
    }
  }

  /** Works out the routes of a group, if its lines could be in view. */
  #workOut(group: Group, view: Rect): void {
    const [a, b] = [this.#boxes.get(group.ends[0]), this.#boxes.get(group.ends[1])];
    if (!a || !b) return;
    const { start, end } = curveOf(a, b, 0);
    const most = Math.min(MOST, Math.hypot(end.x - start.x, end.y - start.y) / 3);
    const fan = Math.max(...group.members.map(({ offset }) => Math.abs(offset))) * FAN;
    // A curve leaves the line between the middles by its push, and by no more than an end card is wide besides.
    const spare = CLEAR + Math.max(Math.hypot(a.width, a.height), Math.hypot(b.width, b.height)) / 2;
    const [from, to] = [middle(a), middle(b)];
    const aside = fan + most + CLEAR;
    const left = Math.min(a.x, b.x) - aside;
    const top = Math.min(a.y, b.y) - aside;
    const region = {
      x: left,
      y: top,
      width: Math.max(a.x + a.width, b.x + b.width) + aside - left,
      height: Math.max(a.y + a.height, b.y + b.height) + aside - top,
    };
    if (!overlaps(region, view)) return;

    /** The cards that a line pushed no further than this could come near. */
    const cardsWithin = (push: number) => {
      const corridor = { from, to, reach: push + spare };
      const found = isFar(corridor) ? this.#boxes.keys() : this.#cards.within(this.#cards.strip(from, to, corridor.reach));
      const boxes: Rect[] = [];
      for (const id of found) {
        const box = this.#boxes.get(id)!;
        if (id !== group.ends[0] && id !== group.ends[1] && enters(corridor, box)) boxes.push(box);
      }
      return { corridor, boxes };
    };
    const curve = ({ offset, forward }: Member, bend: number) => {
      const push = offset * FAN + bend;
      return forward ? curveOf(a, b, push) : curveOf(b, a, -push);
    };
    // The card that was last in the way is in the way of most other bends too, so is tried first.
    let blocker: Rect | undefined;
    const clear = (bend: number, near: readonly Rect[]) =>
      group.members.every((member) => {
        const { start, control, end } = curve(member, bend);
        const hits = (box: Rect) => inside(box, start, control, end).length > 0;
        if (blocker && hits(blocker)) return false;
        const found = near.find(hits);
        blocker = found ?? blocker;
        return !found;
      });

    // Lines that are clear as they are depend on nothing further off, so only the rest look wider.
    let { corridor, boxes } = cardsWithin(fan);
    let bend: number | undefined = clear(0, boxes.map((box) => inflated(box, CLEAR))) ? 0 : undefined;
    if (bend === undefined) {
      ({ corridor, boxes } = cardsWithin(fan + most));
      const near = boxes.map((box) => inflated(box, CLEAR));
      for (let size = STEP; bend === undefined && size <= most; size += STEP) {
        bend = clear(size, near) ? size : clear(-size, near) ? -size : undefined;
      }
    }

    const passes = bend === undefined ? boxes.map((box) => inflated(box, SHORT)) : [];
    group.routes = group.members.map((member, i) => {
      const { start, control, end } = curve(member, bend ?? 0);
      const gaps = merged(passes.flatMap((box) => inside(box, start, control, end)));
      // As the line's own left has it, which is the group's right when it runs the other way.
      const own = !bend ? 0 : member.forward ? bend : -bend;
      const route = own === 0 && gaps.length === 0 ? STRAIGHT : { bend: own, gaps };
      const last = group.last?.[i];
      return last && same(last, route) ? last : route;
    });
    group.last = undefined;
    group.corridor = corridor;
    if (isFar(corridor)) this.#wide.add(group);
    else this.#corridors.add((group.cells = this.#corridors.strip(from, to, corridor.reach)), group);
    this.#pending.delete(group);
    this.#changed = true;
  }
}

const EVERYWHERE: Rect = { x: -1e12, y: -1e12, width: 2e12, height: 2e12 };

/** For each line, by id. Cards are looked up in a grid, so that only those near a line are tried. */
export function routeLines(
  lines: readonly LineEnds[],
  cards: ReadonlyMap<string, Rect>,
  only?: ReadonlySet<string>,
): Map<string, Route> {
  const routes = new Map(new Router().update(lines, cards, EVERYWHERE, new Set(), only));
  // Loops are not among them: they pass under nothing.
  for (const { id, sourceId, targetId } of lines) if (sourceId === targetId && (!only || only.has(id))) routes.set(id, STRAIGHT);
  return routes;
}
