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

const idsOf = (graph: Graph) => [...graph.nodes.keys(), ...graph.edges.keys()].sort();

/** Where the first id that is not before this text is. */
function firstFrom(ids: readonly string[], text: string): number {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ids[middle]! < text) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** @param base the model as stored, which holds what a proposal removes and `graph` no longer has. */
export function namesOf(graph: Graph, base: Graph = graph): Names {
  const ids = idsOf(graph);
  // Needed only for an id that fits nothing.
  let stored: string[] | undefined;

  /** The first node or connection the proposal removes whose id starts so. */
  const removed = (prefix: string): string | undefined => {
    stored ??= idsOf(base);
    for (let at = firstFrom(stored, prefix); stored[at]?.startsWith(prefix); at += 1) {
      const id = stored[at]!;
      if (!graph.nodes.has(id) && !graph.edges.has(id)) return id;
    }
    return undefined;
  };

  const shared = (a: string, b: string): number => {
    let length = 0;
    while (length < a.length && a[length] === b[length]) length += 1;
    return length;
  };

  return {
    short(id) {
      const at = firstFrom(ids, id);
      // In order, so the ids that start most alike are beside it.
      const beside = [ids[at - 1], ids[at + 1]].map((other) => (other === undefined ? 0 : shared(id, other)));
      return id.slice(0, Math.max(SHORTEST, Math.max(...beside) + 1));
    },
    find(given, needed) {
      // As a link in an answer writes it, with what it is before it.
      const [, said, rest] = /^(node|connection):(.*)$/is.exec(given) ?? [];
      const written = rest ?? given;
      const prefix = written.toLowerCase();
      const wanted = needed ?? (said?.toLowerCase() as Kind | undefined);
      const shown = quoted(written, 60);
      if (prefix.length < SHORTEST) {
        throw new ToolError(
          `${shown} is too short for an id. Give at least ${SHORTEST} characters of it, as search and open_layer show it.`,
        );
      }
      const at = firstFrom(ids, prefix);
      const [id, next] = [ids[at], ids[at + 1]];
      if (!id?.startsWith(prefix)) {
        const gone = removed(prefix);
        if (gone) {
          throw new ToolError(
            `${shown} is a ${base.nodes.has(gone) ? "node" : "connection"} that the open proposal removes, so it is ` +
              "not shown. To keep it, call clear_proposal and propose the rest again.",
          );
        }
        throw new ToolError(`No node or connection has an id starting ${shown}. Use an id as search and open_layer show it.`);
      }
      if (next?.startsWith(prefix)) {
        throw new ToolError(`Several ids start ${shown}. Give more characters of it, as search and open_layer show it.`);
      }
      const kind: Kind = graph.nodes.has(id) ? "node" : "connection";
      if (wanted && kind !== wanted) throw new ToolError(`${shown} is a ${kind}, where a ${wanted} is needed.`);
      return { kind, id };
    },
  };
}
