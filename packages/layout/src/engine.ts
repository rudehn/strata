// ELK, which is large. This alone brings it in, so that only what asks for an engine loads it.
import bundle from "elkjs/lib/elk.bundled.js";
import type { Engine } from "./arrange.ts";

export function createEngine(): Engine {
  // The file is a CommonJS module that is its class, with that class also as its `default`: the types know of the
  // latter only, and Node and a bundler both have it.
  const elk = new bundle.default();
  return { layout: (graph) => elk.layout(graph) };
}
