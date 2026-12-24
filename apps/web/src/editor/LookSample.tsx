// A short stretch of a line in a look, shown beside the words for it.
import { PLAIN } from "@strata/core";
import type { Look } from "@strata/core";
import { DASHES } from "./canvas/dashes.ts";

// Two lines of 1.25 with 2 between, as the canvas draws a line that stands for unlike connections.
const DOUBLE = [4.375, 7.625];

/** Decoration: whatever it stands beside says in words what it shows. */
export function LookSample({ look }: { look: Look | "double" }) {
  const [rows, { color, pattern }]: [number[], Look] = look === "double" ? [DOUBLE, PLAIN] : [[6], look];
  return (
    // Its size holds in a button too, which would make an icon of it.
    <svg aria-hidden="true" viewBox="0 0 32 12" className="strata-sample h-3! w-8! shrink-0">
      {rows.map((y) => (
        <path
          key={y}
          className="strata-line"
          data-color={color}
          data-pattern={pattern}
          strokeDasharray={DASHES[pattern].join(" ") || undefined}
          d={`M 0 ${y} H 32`}
        />
      ))}
    </svg>
  );
}
