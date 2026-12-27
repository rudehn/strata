// ELK, which is large. This alone brings it in, so that only what asks for an engine loads it.
import type { ELK } from "elkjs/lib/elk-api.js";
import bundle from "elkjs/lib/elk.bundled.js";
import type { Engine } from "./arrange.ts";

// The file is a CommonJS module that is its class. Node's rules for types see the class as the default of what is
// imported and a bundler's as what is imported itself, while Node and a bundler both run it as the latter. So the type
// is said here.
const Elk = bundle as unknown as new () => ELK;

export function createEngine(): Engine {
  const elk = new Elk();
  return { layout: (graph) => elk.layout(graph) };
}
