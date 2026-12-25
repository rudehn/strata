// What a proposal draws of connections. Dashes and dots are the ordinary look of a type, so they say nothing here: a
// line that would be added has a soft band behind it, and every marked one a sign of the shape that says what.
import type { Point } from "@strata/core";
import type { LineData } from "./elements.ts";
import { SIGNS } from "./ProposedCard.tsx";

export const Band = ({ path }: { path: string }) => <path className="strata-proposed-band" d={path} />;

/** Before the words of a line's name. */
export function LabelSign({ mark }: { mark: NonNullable<LineData["mark"]> }) {
  const Icon = SIGNS[mark];
  return <Icon className="strata-edge-sign" data-sign={mark} strokeWidth={2.5} />;
}

/** On the line itself, where there is no room for its name, or the view is too far out for any. */
export function LineSign({ mark, at }: { mark: NonNullable<LineData["mark"]>; at: Point }) {
  const Icon = SIGNS[mark];
  return (
    <g className="strata-line-sign" data-sign={mark} transform={`translate(${at.x} ${at.y})`}>
      <circle r="8" />
      <Icon x={-5} y={-5} width={10} height={10} strokeWidth={3} />
    </g>
  );
}
