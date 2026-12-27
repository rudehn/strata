// A router is kept for each layer visited, so that coming back to one works out only what has changed since. It compares
// every card and line it is given with those it had, so a layer changed from elsewhere meanwhile is put right.
import type { LayerId } from "@strata/core";
import { Router } from "@strata/core/drawing";

// The layers gone to and fro between. One left longer ago than these is worked out anew, which also lets go of the
// routers of layers that are no more.
const KEPT = 8;

// By what lasts as long as the model is open, so that they go with it.
const routers = new WeakMap<object, Map<LayerId, Router>>();

export function routerOf(model: object, layer: LayerId): Router {
  let all = routers.get(model);
  if (!all) routers.set(model, (all = new Map<LayerId, Router>()));
  const router = all.get(layer) ?? new Router();
  // The last asked for goes to the end, and the first is the one to go.
  all.delete(layer);
  all.set(layer, router);
  if (all.size > KEPT) all.delete(all.keys().next().value!);
  return router;
}
