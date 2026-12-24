// The short ids by which the language model names nodes and connections.
import type { Graph } from "@strata/core";
import { ToolError } from "@strata/agent";
import { quoted } from "./lines.ts";

export type Kind = "node" | "connection";

const SHORTEST = 8;

export interface Names {
  /** The first 8 characters of an id, or more where another node or connection starts with the same. */
  short(id: string): string;
  /** The node or connection whose id starts with what was given. Throws a ToolError that says what to do. */
  find(given: string, needed?: Kind): { kind: Kind; id: string };
}

export function namesOf(graph: Graph): Names {
  const ids = [...graph.nodes.keys(), ...graph.edges.keys()].sort();

  /** Where the first id that is not before this text is. */
  const firstFrom = (text: string): number => {
    let low = 0;
    let high = ids.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ids[middle]! < text) low = middle + 1;
      else high = middle;
    }
    return low;
  };

  const shared = (a: string, b: string): number => {
    let length = 0;
    while (length < a.length && a[length] === b[length]) length += 1;
    return length;
  };

  return {
    short(id) {
      const at = firstFrom(id);
      // In order, so the ids that start most alike are beside it.
      const beside = [ids[at - 1], ids[at + 1]].map((other) => (other === undefined ? 0 : shared(id, other)));
      return id.slice(0, Math.max(SHORTEST, Math.max(...beside) + 1));
    },
    find(given, needed) {
      const prefix = given.toLowerCase();
      const shown = quoted(given, 60);
      if (prefix.length < SHORTEST) {
        throw new ToolError(
          `${shown} is too short for an id. Give at least ${SHORTEST} characters of it, as search and open_layer show it.`,
        );
      }
      const at = firstFrom(prefix);
      const [id, next] = [ids[at], ids[at + 1]];
      if (!id?.startsWith(prefix)) {
        throw new ToolError(`No node or connection has an id starting ${shown}. Use an id as search and open_layer show it.`);
      }
      if (next?.startsWith(prefix)) {
        throw new ToolError(`Several ids start ${shown}. Give more characters of it, as search and open_layer show it.`);
      }
      const kind: Kind = graph.nodes.has(id) ? "node" : "connection";
      if (needed && kind !== needed) throw new ToolError(`${shown} is a ${kind}, where a ${needed} is needed.`);
      return { kind, id };
    },
  };
}
