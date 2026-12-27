// Asking ELK for places. Only its types are named here, as what loads it is in engine.ts.
import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { Engine } from "./arrange.ts";
import type { Link } from "./groups.ts";
import type { Places } from "./input.ts";

/** A node of ELK's graph. */
export type Child = NonNullable<ElkNode["children"]>[number];

/** Runs ELK on these nodes and links, and gives where it put each node. */
export async function askEngine(
  engine: Engine,
  children: Child[],
  links: readonly Link[],
  layoutOptions: Record<string, string>,
): Promise<Places> {
  const edges = links.map(({ from, to }, at) => ({ id: `e${at}`, sources: [from], targets: [to] }));
  const found = await engine.layout({ id: "root", layoutOptions, children, edges });
  return new Map(found.children!.map(({ id, x, y }) => [id, { x: x!, y: y! }]));
}

export const childOf = ({ id, width, height }: { id: string; width: number; height: number }): Child => ({ id, width, height });
