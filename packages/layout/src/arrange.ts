// The layouts: each tries a few variations, and gives the one with the best score.
import { snap } from "@strata/core";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import { columns } from "./columns.ts";
import { force } from "./force.ts";
import type { LayoutInput, LayoutKind, Places } from "./input.ts";
import { byTypeAndName, gridOf } from "./pack.ts";
import { radial } from "./radial.ts";
import { scoreOf } from "./score.ts";

// How many of the variations that score best are laid out again with wider columns, where lines have names.
const WIDENED = 4;
// The most cards and lines for which every variation is tried. Work is limited by size alone, as a limit by the clock
// would give a slow computer another result than a fast one.
const MANY = { cards: 150, lines: 300 };
// The most for which the best are laid out again with wider columns. Judging names takes long where there are many, and
// eight layouts more would leave too little of the 5 seconds that the largest layer tried in full may take.
const ROOMY = { cards: 100, lines: 200 };

// In Node as in a browser. Declared here, as the package asks for the types of neither.
declare const MessageChannel: new () => {
  port1: { onmessage: (() => void) | null; close(): void };
  port2: { postMessage(message: null): void };
};

/** What ELK does. */
export interface Engine {
  layout(graph: ElkNode): Promise<ElkNode>;
}

export const needsEngine = (input: LayoutInput, kind: LayoutKind): boolean =>
  kind !== "grid" && kind !== "radial" && input.lines.length > 0;

/** One way of laying out a layer. */
export interface Variation {
  /** Places from anywhere, and not yet on the grid. */
  lay: () => Places | Promise<Places>;
  /** How many lines of the layer it turns to run left. */
  turned?: number;
  /** The same with more room between its columns, for names to go in. */
  wider?: () => Variation[];
}

/** Grids of as many columns as rows, more or less. The first is the plain one. */
function grids({ cards }: LayoutInput): Variation[] {
  const sorted = [...cards].sort(byTypeAndName);
  const square = Math.ceil(Math.sqrt(cards.length));
  return [square, square - 1, square + 1, square + 2]
    .filter((columns) => columns > 0)
    .map((columns) => ({ lay: () => gridOf(sorted, columns) }));
}

/** The variations of a layout, the plain one first. */
export function variationsOf(input: LayoutInput, kind: LayoutKind, engine: Engine | null): Variation[] {
  // Without lines there is nothing for a layout to go by but the cards themselves, which the grid does.
  if (kind === "grid" || input.lines.length === 0) return grids(input);
  if (kind === "radial") return radial(input);
  if (!engine) throw new Error(`The ${kind} layout needs the engine`);
  return kind === "force" ? force(input, engine) : columns(input, engine, kind === "suggested");
}

/** The places on the grid, moved to where the arrangement there is starts. */
export const atCorner = ({ corner }: LayoutInput, places: Places): Places =>
  new Map([...places].map(([id, { x, y }]) => [id, { x: snap(x) + corner.x, y: snap(y) + corner.y }]));

/**
 * Lets what waits be heard: a message to the worker this runs in is only taken between tasks, and not every variation
 * has an engine to wait for. A message of its own is a task, and unlike a timer is not held back.
 */
const turn = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** @returns null once `stale` says that the answer is no longer wanted. Asked between variations. */
export async function arrange(
  input: LayoutInput,
  kind: LayoutKind,
  engine: Engine | null,
  stale?: () => boolean,
): Promise<Places | null> {
  const all = variationsOf(input, kind, engine);
  const large = input.cards.length > MANY.cards || input.lines.length > MANY.lines;
  const variations = large ? all.slice(0, 1) : all;

  const tried: { places: Places; score: number; wider: Variation["wider"] }[] = [];
  /** @returns false once the answer is no longer wanted. */
  async function tryAll(some: readonly Variation[]): Promise<boolean> {
    for (const { lay, turned, wider } of some) {
      if (stale) {
        await turn();
        if (stale()) return false;
      }
      const places = atCorner(input, await lay());
      // With nothing to choose between, nothing needs judging.
      const score = variations.length > 1 ? scoreOf(input, places, turned) : 0;
      tried.push({ places, score, wider });
    }
    return true;
  }
  // A tie is won by the one tried first, as sorting keeps their order.
  const byScore = () => tried.toSorted((a, b) => a.score - b.score);

  if (!(await tryAll(variations))) return null;
  // Room between the columns is only wanted for names. Not every variation again, which would double the work.
  const roomy = input.cards.length <= ROOMY.cards && input.lines.length <= ROOMY.lines;
  if (roomy && input.lines.some(({ says }) => says)) {
    const best = byScore().slice(0, WIDENED);
    if (!(await tryAll(best.flatMap(({ wider }) => wider?.() ?? [])))) return null;
  }
  return byScore()[0]!.places;
}
