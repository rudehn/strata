// A short mark of what some nodes and connections hold, to tell later whether any of it has changed.
import { EDGE_FIELDS, NODE_FIELDS } from "./schema.ts";
import type { GraphEdge, GraphNode } from "./schema.ts";

// Fields are written in an order of their own, as a database or another browser may list them in another.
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
  // Two characters at a step, which halves the work. Past the end there is no character, which counts as none.
  for (let i = 0; i < text.length; i += 2) {
    const pair = text.charCodeAt(i) | (text.charCodeAt(i + 1) << 16);
    a = Math.imul(a ^ pair, 2654435761);
    b = Math.imul(b ^ pair, 1597334677);
    // Multiplying carries a difference upwards only, so it is brought back down.
    a ^= a >>> 15;
    b ^= b >>> 13;
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export const recordMark = (record: GraphNode | GraphEdge): string => hash(written(record));

/** One mark for a node from its own and those of its connections and its contents, in whatever order they come. */
export const nodeMark = (own: string, connections: string[], contents: string[]): string =>
  hash(`${own}|${connections.sort().join(" ")}|${contents.sort().join(" ")}`);
