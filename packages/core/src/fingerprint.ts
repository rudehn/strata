// A short mark of what some nodes and connections hold, to tell later whether any of it has changed.
import type { GraphEdge, GraphNode } from "./schema.ts";

const byKey = <T>(record: Record<string, T>): [string, T][] =>
  Object.keys(record)
    .sort()
    .map((key) => [key, record[key]!]);

// A database or another browser may list records, fields and properties in another order.
function written({ properties, ...fields }: GraphNode | GraphEdge): string {
  const values = byKey(properties).map(([key, { kind, value }]) => [key, kind, value]);
  return JSON.stringify([byKey<unknown>(fields), values]);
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

export const fingerprint = (records: readonly (GraphNode | GraphEdge)[]): string =>
  hash([...records].sort((a, b) => (a.id < b.id ? -1 : 1)).map(written).join("\n"));
