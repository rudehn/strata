// The layouts as people read them, in the order they are offered.
import type { LayoutKind } from "@strata/layout";

export const LAYOUTS: readonly { kind: LayoutKind; name: string }[] = [
  { kind: "suggested", name: "Suggested" },
  { kind: "right", name: "Left to right" },
  { kind: "radial", name: "Radial" },
  { kind: "force", name: "Force" },
  { kind: "grid", name: "Grid" },
];
