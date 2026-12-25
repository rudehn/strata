// The dash array of each pattern: the dashes and the spaces between them, in px.
import type { EdgePattern } from "@strata/core";

export const DASHES: Record<EdgePattern, readonly number[]> = {
  solid: [],
  dashed: [7, 4],
  dotted: [1.5, 4],
  "dash-dot": [10, 3, 2, 3],
  "long-dashed": [14, 4],
};
