// How each line gets past the cards it does not touch: bent round them where a gentle bend is enough, and else passing
// under them with a gap on both sides. Only where cards are and what is connected matter.
import { Grid, overlaps } from "@strata/core";
import type { Point, Rect } from "@strata/core";
import { curveOf, edgePath, FAN, loopBox } from "./edgePaths.ts";
import type { Box } from "./edgePaths.ts";
import type { Span } from "./edgePaths.ts";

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
export const CLEAR = 12;
// How far before and after a card a line that passes under it stops.
const SHORT = 9;
// Bends are tried this much further apart each time.
const STEP = 12;
const MOST = 240;
// The side of the squares cards are looked up by.
const CARD_CELL = 256;
// More cards than this moved at once, and all is worked out again.
const MANY = 64;
// A loop is taken to be as many straight steps, each far shorter than what a line stops short of a card by.
const LOOP_STEPS = 128;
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

/** How far lines between the same two cards stand from the line between them. */
const fanOf = ({ members }: Group) => Math.max(...members.map(({ offset }) => Math.abs(offset))) * FAN;

/** The most a line between these cards is bent. */
function mostBend(a: Rect, b: Rect): number {
  const { start, end } = curveOf(a, b, 0);
  return Math.min(MOST, Math.hypot(end.x - start.x, end.y - start.y) / 3);
}

const isFar = ({ from, to }: Corridor) => Math.abs(to.x - from.x) + Math.abs(to.y - from.y) > FAR;

const NOWHERE: Span[] = [];
// Where between two cuts of a curve it is looked at, to tell whether that stretch is inside.
const OFF_CENTRE = 0.4321;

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

// How a curve crosses a side of a box: not, well within it, or at or all but at a corner, where rounding would have to
// say whether it went in.
const NONE = 0;
const SIDE = 1;
const CORNER = 2;

// How near a corner a curve has to cross for it to be in doubt.
const NICETY = 1e-6;

/**
 * Whether any of the curve is within `by` of the box: what `inside` says of the box made that much bigger, without the
 * arrays, as it is asked of every bend of every line.
 */
export function hits(box: Rect, by: number, start: Point, control: Point, end: Point): boolean {
  const [left, top, right, bottom] = [box.x - by, box.y - by, box.x + box.width + by, box.y + box.height + by];
  // The curve keeps to the triangle of its three points.
  if (
    (start.x <= left && control.x <= left && end.x <= left) ||
    (start.x >= right && control.x >= right && end.x >= right) ||
    (start.y <= top && control.y <= top && end.y <= top) ||
    (start.y >= bottom && control.y >= bottom && end.y >= bottom)
  ) {
    return false;
  }
  const within = ({ x, y }: Point) => x > left && x < right && y > top && y < bottom;
  if (within(start) || within(end)) return true;
  // With both ends outside, it gets in only over a side. An end right on one, as the grid cards stand on often has it,
  // is a doubt like a corner: looked at in full.
  const on = ({ x, y }: Point) => x === left || x === right || y === top || y === bottom;
  let doubt = on(start) || on(end);
  for (const [side, across] of [[left, true], [right, true], [top, false], [bottom, false]] as const) {
    const crossing = across
      ? crosses(start.x, control.x, end.x, side, start.y, control.y, end.y, top, bottom)
      : crosses(start.y, control.y, end.y, side, start.x, control.x, end.x, left, right);
    if (crossing === SIDE) return true;
    doubt ||= crossing === CORNER;
  }
  return doubt && inside(inflated(box, by), start, control, end).length > 0;
}

/** How the curve crosses a side: where its one coordinate (p, q, r) is `side`, the other (u, v, w) is between. */
function crosses(p: number, q: number, r: number, side: number, u: number, v: number, w: number, least: number, most: number): number {
  const a = p - 2 * q + r;
  const b = 2 * (q - p);
  const c = p - side;
  const at = (t: number) => {
    if (!(t > 0 && t < 1)) return NONE;
    const other = (1 - t) * (1 - t) * u + 2 * t * (1 - t) * v + t * t * w;
    if (other < least - NICETY || other > most + NICETY) return NONE;
    return other > least + NICETY && other < most - NICETY ? SIDE : CORNER;
  };
  if (Math.abs(a) < 1e-9) return b === 0 ? NONE : at(-c / b);
  const root = b * b - 4 * a * c;
  if (root <= 0) return NONE;
  const far = Math.sqrt(root);
  const first = at((-b - far) / (2 * a));
  return first === SIDE ? first : Math.max(first, at((-b + far) / (2 * a)));
}

/** The stretches of the curve that are inside the box, from 0 at its start to 1 at its end. */
export function inside(box: Rect, start: Point, control: Point, end: Point): Span[] {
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
    // Not halfway: cuts even about the curve's furthest point would put that one there, and where it only touches a
    // side from within, it would be taken to be outside.
    const t = from + (to - from) * OFF_CENTRE;
    const x = (1 - t) ** 2 * start.x + 2 * t * (1 - t) * control.x + t ** 2 * end.x;
    const y = (1 - t) ** 2 * start.y + 2 * t * (1 - t) * control.y + t ** 2 * end.y;
    if (to > from && x > left && x < right && y > top && y < bottom) found.push([from, to]);
  }
  return found;
}

/** The stretches of a loop that are inside the box, which is found by walking along it. */
function insideLoop(box: Rect, at: (t: number) => Point): Span[] {
  const within = (t: number) => {
    const { x, y } = at(t);
    return x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height;
  };
  /** Where between two steps, one inside and one not, the box's side is. */
  const side = (from: number, to: number) => {
    const was = within(from);
    for (let i = 0; i < 12; i++) {
      const half = (from + to) / 2;
      if (within(half) === was) from = half;
      else to = half;
    }
    return (from + to) / 2;
  };
  const found: Span[] = [];
  let entered = within(0) ? 0 : undefined;
  for (let step = 1; step <= LOOP_STEPS; step++) {
    const [last, t] = [(step - 1) / LOOP_STEPS, step / LOOP_STEPS];
    if (within(t) === (entered !== undefined)) continue;
    if (entered === undefined) entered = side(last, t);
    else {
      found.push([entered, side(last, t)]);
      entered = undefined;
    }
  }
  if (entered !== undefined) found.push([entered, 1]);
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

/** The routes worked out so far, by line. */
export class Routes {
  readonly #all: ReadonlyMap<string, Route>;

  /** @param all Shared with the router, which gives a new one of these whenever it has changed it: none is copied. */
  constructor(all: ReadonlyMap<string, Route>) {
    this.#all = all;
  }

  get(id: string): Route | undefined {
    return this.#all.get(id);
  }

  keys(): IterableIterator<string> {
    return this.#all.keys();
  }

  [Symbol.iterator](): IterableIterator<[string, Route]> {
    return this.#all[Symbol.iterator]();
  }
}

/** The lines between two cards, which are bent alike so as to stay side by side, or the loops of one. */
interface Group {
  ends: readonly [string, string];
  members: Member[];
  /** Where its lines could be, however they are bent. Absent until it is asked for, or while a card is missing. */
  region?: Rect;
  /** Where a card could bear on its routes, once worked out. */
  corridor?: Corridor;
  /** Absent until they are worked out. */
  routes?: Route[];
  /** Those worked out before a change, kept for when they come out the same. */
  last?: Route[];
}

const isLoop = ({ ends }: Group) => ends[0] === ends[1];

const keyOf = ({ sourceId, targetId }: LineEnds) =>
  sourceId <= targetId ? `${sourceId} ${targetId}` : `${targetId} ${sourceId}`;

/** A card, with when it was last looked at, so that one in several squares is looked at once. */
interface Placed {
  id: string;
  box: Rect;
  seen: number;
}

/** A line, with when it was last among those given. */
interface Known {
  line: LineEnds;
  key: string;
  seen: number;
}

/**
 * Works out routes as their lines come into view, and keeps each until a card near its line moves, so that a change
 * costs no more than what is near it.
 */
export class Router {
  readonly #boxes = new Map<string, Placed>();
  readonly #cards = new Grid<Placed>(CARD_CELL);
  #lines?: readonly LineEnds[];
  readonly #known = new Map<string, Known>();
  readonly #groups = new Map<string, Group>();
  /** The groups that end on each card. */
  readonly #ends = new Map<string, Set<Group>>();
  readonly #pending = new Set<Group>();
  #turn = 0;
  readonly #all = new Map<string, Route>();
  #routes = new Routes(this.#all);
  #held: ReadonlySet<string> = new Set();
  #changed = false;

  /**
   * @param lines The same array as last time where no line has come, gone or changed its cards.
   * @param view What is on screen, or near it, in the model's coordinates.
   * @param held Cards being moved, whose lines are straight until they are let go.
   * @param only The lines to work out, where not all in view are wanted.
   * @returns the routes of the lines worked out so far, the same as last time if none has changed.
   */
  update(
    lines: readonly LineEnds[],
    cards: ReadonlyMap<string, Rect>,
    view: Rect,
    held: ReadonlySet<string> = new Set(),
    only?: ReadonlySet<string>,
  ): Routes {
    this.#disturb(this.#takeCards(cards));
    if (lines !== this.#lines) this.#takeLines(lines);
    this.#hold(held);
    for (const group of this.#pending) {
      if (only && !group.members.some(({ id }) => only.has(id))) continue;
      const region = this.#regionOf(group);
      if (region && overlaps(region, view)) this.#workOut(group);
    }
    if (this.#changed) this.#routes = new Routes(this.#all);
    this.#changed = false;
    return this.#routes;
  }

  /** Whether there are lines in the view that have yet to be worked out. */
  wants(view: Rect): boolean {
    for (const group of this.#pending) {
      const region = this.#regionOf(group);
      if (region && overlaps(region, view)) return true;
    }
    return false;
  }

  /** The routes worked out so far. */
  get routes(): Routes {
    return this.#routes;
  }

  #isHeld({ ends }: Group): boolean {
    return this.#held.has(ends[0]) || this.#held.has(ends[1]);
  }

  #publish(group: Group): void {
    if (!group.routes || this.#isHeld(group)) return;
    group.members.forEach(({ id }, i) => this.#all.set(id, group.routes![i]!));
    this.#changed = true;
  }

  #withdraw(group: Group): void {
    for (const { id } of group.members) this.#changed = this.#all.delete(id) || this.#changed;
  }

  /** Takes away the routes of the lines of cards now held, and gives back those of cards let go. */
  #hold(held: ReadonlySet<string>): void {
    const was = this.#held;
    if (held.size === was.size && [...held].every((id) => was.has(id))) return;
    this.#held = held;
    for (const id of new Set([...was, ...held])) {
      for (const group of this.#ends.get(id) ?? []) {
        if (this.#isHeld(group)) this.#withdraw(group);
        else this.#publish(group);
      }
    }
  }

  /** @returns the cards that have come, gone or changed, each with every box it had or has. */
  #takeCards(cards: ReadonlyMap<string, Rect>): { id: string; box: Rect }[] {
    const moved: { id: string; box: Rect }[] = [];
    const drop = (card: Placed) => {
      this.#cards.remove(this.#cards.cells(card.box), card);
      this.#boxes.delete(card.id);
      moved.push(card);
    };
    for (const [id, box] of cards) {
      const last = this.#boxes.get(id);
      const was = last?.box;
      if (was === box || (was && was.x === box.x && was.y === box.y && was.width === box.width && was.height === box.height && (was as Box).round === (box as Box).round)) continue;
      if (last) drop(last);
      const card = { id, box, seen: 0 };
      this.#boxes.set(id, card);
      this.#cards.add(this.#cards.cells(box), card);
      moved.push(card);
    }
    if (this.#boxes.size > cards.size) for (const [id, card] of this.#boxes) if (!cards.has(id)) drop(card);
    return moved;
  }

  /** Only the groups with a line that has come, gone or changed its cards are made anew. */
  #takeLines(lines: readonly LineEnds[]): void {
    this.#lines = lines;
    const turn = ++this.#turn;
    const touched = new Map<string, { come: LineEnds[]; gone: Set<string> }>();
    const at = (key: string) => {
      let it = touched.get(key);
      if (!it) touched.set(key, (it = { come: [], gone: new Set() }));
      return it;
    };
    for (const line of lines) {
      const known = this.#known.get(line.id);
      if (known && known.line.sourceId === line.sourceId && known.line.targetId === line.targetId) {
        known.seen = turn;
        continue;
      }
      if (known) at(known.key).gone.add(line.id);
      const key = keyOf(line);
      at(key).come.push(line);
      this.#known.set(line.id, { line, key, seen: turn });
    }
    if (this.#known.size > lines.length) {
      for (const [id, { key, seen }] of this.#known) {
        if (seen === turn) continue;
        at(key).gone.add(id);
        this.#known.delete(id);
      }
    }
    for (const [key, { come, gone }] of touched) this.#regroup(key, come, gone);
  }

  #regroup(key: string, come: readonly LineEnds[], gone: ReadonlySet<string>): void {
    const last = this.#groups.get(key);
    const members = (last?.members ?? []).filter(({ id }) => !gone.has(id));
    for (const { id, sourceId, targetId } of come) members.push({ id, offset: 0, forward: sourceId <= targetId });
    if (last) {
      this.#drop(last);
      this.#pending.delete(last);
      this.#groups.delete(key);
      for (const end of last.ends) {
        const there = this.#ends.get(end);
        there?.delete(last);
        if (there?.size === 0) this.#ends.delete(end);
      }
    }
    if (members.length === 0) return;
    const [a, b] = key.split(" ") as [string, string];
    // As fanOut has it, seen from the first card.
    members.sort((one, other) => (one.id < other.id ? -1 : 1));
    const group: Group = {
      ends: [a, b],
      members: members.map((member, i) => ({ ...member, offset: a === b ? i : i - (members.length - 1) / 2 })),
    };
    this.#groups.set(key, group);
    for (const end of group.ends) {
      const there = this.#ends.get(end);
      if (there) there.add(group);
      else this.#ends.set(end, new Set([group]));
    }
    this.#pending.add(group);
  }

  /** Where the lines of a group could be, if its cards are there. */
  #regionOf(group: Group): Rect | undefined {
    if (group.region) return group.region;
    const [a, b] = [this.#boxes.get(group.ends[0])?.box, this.#boxes.get(group.ends[1])?.box];
    if (!a || !b) return undefined;
    // The outer loop takes up all that the others do.
    if (isLoop(group)) return (group.region = inflated(loopBox(a, group.members.length - 1), SHORT));
    // No less than the most it is bent, which goes by the line from border to border.
    const most = Math.min(MOST, Math.hypot(b.x + b.width / 2 - a.x - a.width / 2, b.y + b.height / 2 - a.y - a.height / 2) / 3);
    const aside = fanOf(group) + most + CLEAR;
    const left = Math.min(a.x, b.x) - aside;
    const top = Math.min(a.y, b.y) - aside;
    return (group.region = {
      x: left,
      y: top,
      width: Math.max(a.x + a.width, b.x + b.width) + aside - left,
      height: Math.max(a.y + a.height, b.y + b.height) + aside - top,
    });
  }

  /** Takes a group's routes out. */
  #drop(group: Group): void {
    if (!group.routes) return;
    this.#withdraw(group);
    group.routes = group.corridor = undefined;
  }

  /** Puts a group among those to be worked out again. */
  #forget(group: Group): void {
    group.last = group.routes ?? group.last;
    group.region = undefined;
    this.#drop(group);
    this.#pending.add(group);
  }

  /** Forgets the routes that a card which has come or gone bears on. */
  #disturb(moved: readonly { id: string; box: Rect }[]): void {
    if (moved.length === 0) return;
    for (const { id } of moved) for (const group of this.#ends.get(id) ?? []) this.#forget(group);
    const all = moved.length > MANY;
    for (const group of this.#groups.values()) {
      const { corridor } = group;
      if (corridor && (all || moved.some(({ box }) => enters(corridor, box)))) this.#forget(group);
    }
  }

  /** The cards, but its own two, that may be in a corridor of a group. */
  #cardsIn(group: Group, corridor: Corridor): Rect[] {
    const { from, to, reach } = corridor;
    const turn = ++this.#turn;
    const boxes: Rect[] = [];
    const look = (card: Placed) => {
      if (card.seen === turn) return;
      card.seen = turn;
      if (card.id !== group.ends[0] && card.id !== group.ends[1] && enters(corridor, card.box)) boxes.push(card.box);
    };
    if (isFar(corridor)) for (const card of this.#boxes.values()) look(card);
    else for (const key of this.#cards.strip(from, to, reach)) for (const card of this.#cards.at(key)) look(card);
    return boxes;
  }

  /** Loops keep their shape and place, and are left out where they pass under another card. */
  #workOutLoops(group: Group, card: Rect): { corridor: Corridor; routes: Route[] } {
    const outer = loopBox(card, group.members.length - 1);
    const at = middle(outer);
    const corridor = { from: at, to: at, reach: Math.hypot(outer.width, outer.height) / 2 + CLEAR };
    const passes = this.#cardsIn(group, corridor).map((box) => inflated(box, SHORT));
    const routes = group.members.map(({ offset }) => {
      const path = edgePath(card, card, offset, true);
      const gaps = merged(passes.flatMap((box) => insideLoop(box, path.at)));
      return gaps.length === 0 ? STRAIGHT : { bend: 0, gaps };
    });
    return { corridor, routes };
  }

  /** Lines between two cards are bent alike, as little as keeps all of them clear, or else not at all. */
  #workOutLines(group: Group, a: Rect, b: Rect): { corridor: Corridor; routes: Route[] } {
    const most = mostBend(a, b);
    const fan = fanOf(group);
    // A curve leaves the line between the middles by its push, and by no more than an end card is wide besides.
    const spare = CLEAR + Math.max(Math.hypot(a.width, a.height), Math.hypot(b.width, b.height)) / 2;
    const [from, to] = [middle(a), middle(b)];
    /** The cards that a line pushed no further than this could come near. */
    const cardsWithin = (push: number) => {
      const corridor = { from, to, reach: push + spare };
      return { corridor, boxes: this.#cardsIn(group, corridor) };
    };
    const curve = ({ offset, forward }: Member, bend: number) => {
      const push = offset * FAN + bend;
      return forward ? curveOf(a, b, push) : curveOf(b, a, -push);
    };
    // The card that was last in the way is in the way of most other bends too, so is tried first.
    let blocker: Rect | undefined;
    const clear = (bend: number, near: readonly Rect[]) => {
      for (const member of group.members) {
        const { start, control, end } = curve(member, bend);
        if (blocker && hits(blocker, CLEAR, start, control, end)) return false;
        for (const box of near) {
          if (!hits(box, CLEAR, start, control, end)) continue;
          blocker = box;
          return false;
        }
      }
      return true;
    };

    // Lines that are clear as they are depend on nothing further off, so only the rest look wider.
    let { corridor, boxes } = cardsWithin(fan);
    let bend: number | undefined = clear(0, boxes) ? 0 : undefined;
    if (bend === undefined) {
      ({ corridor, boxes } = cardsWithin(fan + most));
      for (let size = STEP; bend === undefined && size <= most; size += STEP) {
        bend = clear(size, boxes) ? size : clear(-size, boxes) ? -size : undefined;
      }
    }

    const passes = bend === undefined ? boxes.map((box) => inflated(box, SHORT)) : [];
    const routes = group.members.map((member) => {
      const { start, control, end } = curve(member, bend ?? 0);
      const gaps = merged(passes.flatMap((box) => inside(box, start, control, end)));
      // As the line's own left has it, which is the group's right when it runs the other way.
      const own = !bend ? 0 : member.forward ? bend : -bend;
      return own === 0 && gaps.length === 0 ? STRAIGHT : { bend: own, gaps };
    });
    return { corridor, routes };
  }

  #workOut(group: Group): void {
    const [a, b] = [this.#boxes.get(group.ends[0])!.box, this.#boxes.get(group.ends[1])!.box];
    const { corridor, routes } = isLoop(group) ? this.#workOutLoops(group, a) : this.#workOutLines(group, a, b);
    this.#pending.delete(group);
    // The same objects for routes that came out as before, so that their lines are left alone.
    group.routes = routes.map((route, i) => (group.last?.[i] && same(group.last[i], route) ? group.last[i] : route));
    group.last = undefined;
    group.corridor = corridor;
    this.#publish(group);
  }
}

const EVERYWHERE: Rect = { x: -1e12, y: -1e12, width: 2e12, height: 2e12 };

/** For each line, by id. Cards are looked up in a grid, so that only those near a line are tried. */
export function routeLines(
  lines: readonly LineEnds[],
  cards: ReadonlyMap<string, Rect>,
  only?: ReadonlySet<string>,
): Map<string, Route> {
  const routes = new Router().update(lines, cards, EVERYWHERE, new Set(), only);
  // Those beside one that was asked for were worked out with it.
  return new Map([...routes].filter(([id]) => !only || only.has(id)));
}
