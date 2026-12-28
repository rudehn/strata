// Made-up models of a given size, the same every time.
import type { Operation, Properties } from "@strata/core";

// Some have none, as in a real model.
const TYPES = ["", "app", "device", "team", "feed", "store", "cache"];
const PARTS = ["Order", "Billing", "Search", "Catalog", "Session", "Report", "Mail", "Stock", "Price", "Audit"];
const KINDS = ["API", "worker", "store", "queue", "gateway", "job", "index", "feed"];
const VERBS = ["calls", "reads", "writes to", "publishes to", "follows", "asks"];
// Of connections, some used more than others and some without one, so that every look is on the canvas. Dealt out in
// turn rather than drawn, which leaves the rest of the model as it is.
const LINKS = ["http", "http", "http", "sql", "sql", "queue", "file", "mail", "other", ""];

/** A repeatable stream of numbers from 0 up to 1. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const idOf = (kind: "node" | "edge", index: number): string =>
  `00000000-0000-4000-${kind === "node" ? "8000" : "9000"}-${index.toString(16).padStart(12, "0")}`;

const COLUMN = 256;
const ROW = 128;

/**
 * Nodes in a grid about as wide as a screen is, joined mostly to their neighbours as a real architecture is, with now
 * and then a connection across it. Two connections in three are named.
 *
 * With a `layer` size the nodes are dealt into layers of that many, each a grid of its own with most of its connections
 * inside it: the first at the top, the next inside node 0, the one after inside node 1, and so on.
 */
export function seeded(nodes: number, edges: number, layer = nodes): Operation[] {
  const next = random(nodes * 31 + edges);
  const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)]!;
  const columns = Math.ceil(Math.sqrt(layer * 0.8));
  const operations: Operation[] = [];
  for (let i = 0; i < nodes; i++) {
    const properties: Properties = {
      team: { kind: "text", value: pick(PARTS).toLowerCase() },
      replicas: { kind: "number", value: 1 + Math.floor(next() * 4) },
    };
    operations.push({
      op: "addNode",
      node: {
        id: idOf("node", i),
        parentId: i < layer ? null : idOf("node", Math.floor(i / layer) - 1),
        type: pick(TYPES),
        name: `${pick(PARTS)} ${pick(KINDS)} ${i}`,
        description: "",
        properties,
        x: ((i % layer) % columns) * COLUMN,
        y: Math.floor((i % layer) / columns) * ROW,
        width: 184,
        height: 64,
      },
    });
  }
  for (let i = 0; i < edges; i++) {
    const source = i % nodes;
    const near = [1, -1, columns, -columns, columns + 1, columns - 1, 2, 2 * columns];
    let target = source + pick(near);
    // Off the edge of its grid, or now and then anyway, it goes to anywhere in the model.
    const first = source - (source % layer);
    if (target < first || target >= Math.min(first + layer, nodes) || next() < 0.02) target = Math.floor(next() * nodes);
    operations.push({
      op: "addEdge",
      edge: {
        id: idOf("edge", i),
        sourceId: idOf("node", source),
        targetId: idOf("node", target),
        type: LINKS[i % LINKS.length]!,
        name: next() < 2 / 3 ? pick(VERBS) : "",
        color: null,
        pattern: null,
        properties: {},
      },
    });
  }
  return operations;
}

/**
 * One layer to arrange, inside a node of its own: `cards` of them, and `connections` of which one goes to each of
 * `outside` nodes beside it. Every card is joined to an earlier one, and the rest of the connections are between any two,
 * so that there are loops.
 */
export function layerToArrange(cards: number, connections: number, outside = 6): { layer: string; operations: Operation[] } {
  const next = random(cards * 31 + connections);
  const below = (count: number) => Math.floor(next() * count);
  const layer = idOf("node", 100_000);
  const columns = Math.ceil(Math.sqrt(cards * 0.8));
  const node = (id: string, name: string, parentId: string | null, x: number, y: number): Operation => ({
    op: "addNode",
    node: { id, parentId, type: TYPES[below(TYPES.length)]!, name, description: "", properties: {}, x, y, width: 184, height: 64 },
  });
  const operations: Operation[] = [node(layer, "The layer", null, 0, 0)];
  for (let i = 0; i < cards; i++) {
    operations.push(node(idOf("node", i), `${PARTS[below(PARTS.length)]!} ${KINDS[below(KINDS.length)]!} ${i}`, layer, (i % columns) * COLUMN, Math.floor(i / columns) * ROW));
  }
  for (let i = 0; i < outside; i++) operations.push(node(idOf("node", 200_000 + i), `Outside ${i}`, null, 400, i * ROW));
  const edge = (index: number, sourceId: string, targetId: string): Operation => ({
    op: "addEdge",
    edge: { id: idOf("edge", index), sourceId, targetId, type: LINKS[index % LINKS.length]!, name: `${VERBS[index % VERBS.length]!} ${KINDS[index % KINDS.length]!}`, color: null, pattern: null, properties: {} },
  });
  const pairs = new Set<string>();
  const ends: [number, number][] = [];
  const join = (a: number, b: number) => {
    const pair = `${Math.min(a, b)} ${Math.max(a, b)}`;
    if (a === b || pairs.has(pair)) return;
    pairs.add(pair);
    ends.push([a, b]);
  };
  for (let i = 1; i < cards && ends.length < connections - outside; i++) join(below(i), i);
  while (ends.length < connections - outside) join(below(cards), below(cards));
  operations.push(...ends.map(([a, b], i) => edge(i, idOf("node", a), idOf("node", b))));
  for (let i = 0; i < outside; i++) operations.push(edge(ends.length + i, idOf("node", 200_000 + i), idOf("node", below(cards))));
  return { layer, operations };
}
