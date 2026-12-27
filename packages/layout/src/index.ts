// Gives places for the cards of a layer. It knows nothing of the page, and runs in Node as much as in a browser.
export { arrange, needsEngine } from "./arrange.ts";
export type { Engine } from "./arrange.ts";
export { layoutInput, unavailable } from "./input.ts";
export type { Card, LayoutInput, LayoutKind, Places } from "./input.ts";
export { scoreOf } from "./score.ts";
