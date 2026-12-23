// A short mark of what some nodes and connections hold, to tell later whether any of it has changed.
import type { GraphEdge, GraphNode } from "./schema.ts";

// What a mark is made of, in an order of its own, as a database or another browser may list fields in another.
// The types make sure that a field added to a node or a connection is added here.
const NODE_FIELDS = Object.keys({
  id: 0,
  parentId: 0,
  type: 0,
  name: 0,
  description: 0,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
} satisfies Record<Exclude<keyof GraphNode, "properties">, 0>) as (keyof GraphNode)[];
const EDGE_FIELDS = Object.keys({
  id: 0,
  sourceId: 0,
  targetId: 0,
  type: 0,
  name: 0,
} satisfies Record<Exclude<keyof GraphEdge, "properties">, 0>) as (keyof GraphEdge)[];

function written(record: GraphNode | GraphEdge): string {
  const fields =
    "sourceId" in record ? EDGE_FIELDS.map((field) => record[field]) : NODE_FIELDS.map((field) => record[field]);
  const properties = Object.keys(record.properties)
    .sort()
    .map((key) => [key, record.properties[key]!.kind, record.properties[key]!.value]);
  return JSON.stringify([fields, properties]);
}

// Not for secrets: 53 bits that the browser and the server work out alike, without waiting.
function hash(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Marks of single records, for one that is part of several fingerprints to be written out only once. */
export type Marks = Map<GraphNode | GraphEdge, string>;

export function fingerprint(records: readonly (GraphNode | GraphEdge)[], marks: Marks): string {
  const each = [...records]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((record) => {
      let mark = marks.get(record);
      if (mark === undefined) marks.set(record, (mark = hash(written(record))));
      return mark;
    });
  return hash(each.join(" "));
}
