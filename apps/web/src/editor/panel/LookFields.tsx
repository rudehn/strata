// The color and pattern of one connection, or of several chosen together.
import { Button, Menu, MenuRadioGroup, MenuRadioItem } from "@rudehn/ui";
import { EDGE_COLORS, EDGE_PATTERNS, lookOf, PLAIN } from "@strata/core";
import type { GraphEdge, Look, TypeRank } from "@strata/core";
import { ChevronsUpDown } from "lucide-react";
import { useId } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { setLook } from "../actions.ts";
import { LookSample } from "../LookSample.tsx";
import { useRefuse } from "../notices.ts";
import { ranksOf } from "../ranks.ts";
import type { EditorState } from "../store.ts";

const AUTOMATIC = "automatic";

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The one value they all have, or undefined where they differ. */
function common<T>(values: readonly T[]): T | undefined {
  const [first] = values;
  return values.every((value) => value === first) ? first : undefined;
}

interface ChoiceProps<V extends string> {
  label: string;
  values: readonly V[];
  /** What was chosen for them: null for automatic, undefined where they differ. */
  chosen: V | null | undefined;
  /** What automatic gives them now, undefined where that differs. */
  automatic: V | undefined;
  /** How a line with this would look. */
  lookWith: (value: V) => Look;
  onChoose: (value: V | null) => void;
}

function Choice<V extends string>({ label, values, chosen, automatic, lookWith, onChoose }: ChoiceProps<V>) {
  const labelled = useId();
  const said = useId();
  const options = [
    {
      value: AUTOMATIC,
      text: automatic ? `Automatic (${automatic})` : "Automatic",
      look: automatic && lookWith(automatic),
    },
    ...values.map((value) => ({ value, text: capitalized(value), look: lookWith(value) })),
  ];
  const value = chosen === null ? AUTOMATIC : (chosen ?? "");
  const now = options.find((option) => option.value === value);
  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelled} className="text-sm font-medium text-foreground">
        {label}
      </span>
      <Menu
        className="min-w-(--anchor-width)"
        trigger={
          // Padded at the sides as the fields above are.
          <Button variant="outline" aria-labelledby={`${labelled} ${said}`} className="w-full justify-start px-3 pointer-coarse:min-h-11">
            {now?.look && <LookSample look={now.look} />}
            <span id={said} className="min-w-0 truncate font-normal">
              {now?.text ?? "Mixed"}
            </span>
            <ChevronsUpDown aria-hidden="true" className="ml-auto text-muted-foreground" />
          </Button>
        }
      >
        <MenuRadioGroup value={value} onValueChange={(next) => onChoose(next === AUTOMATIC ? null : (next as V))}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} className="pointer-coarse:min-h-11">
              <span className="flex items-center gap-2">
                {/* The room of one where there is no one look to show, so that the words stay in line. */}
                {option.look ? <LookSample look={option.look} /> : <span className="w-8 shrink-0" />}
                {option.text}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </Menu>
    </div>
  );
}

/** What automatic gives a connection, whatever was chosen for it. */
const automaticOf = (edge: GraphEdge, ranks: ReadonlyMap<string, TypeRank>) => ranks.get(edge.type)?.look ?? PLAIN;

export function LookFields({ store, ids }: { store: StoreApi<EditorState>; ids: readonly string[] }) {
  const edges = useStore(store, (state) => state.graph.edges);
  const refuse = useRefuse();
  const chosen = ids.flatMap((id) => edges.get(id) ?? []);
  if (chosen.length === 0) return null;
  const ranks = ranksOf(edges);
  // A sample of one of the two is drawn with what the lines have of the other.
  const color = common(chosen.map((edge) => lookOf(edge, ranks).color)) ?? PLAIN.color;
  const pattern = common(chosen.map((edge) => lookOf(edge, ranks).pattern)) ?? PLAIN.pattern;

  function choose(what: string, part: Parameters<typeof setLook>[2]): void {
    const error = setLook(store, ids, part);
    if (error !== null) refuse(`The ${what} was not changed`, error);
  }

  return (
    <>
      <Choice
        label="Color"
        values={EDGE_COLORS}
        chosen={common(chosen.map((edge) => edge.color))}
        automatic={common(chosen.map((edge) => automaticOf(edge, ranks).color))}
        lookWith={(color) => ({ color, pattern })}
        onChoose={(value) => choose("color", { color: value })}
      />
      <Choice
        label="Pattern"
        values={EDGE_PATTERNS}
        chosen={common(chosen.map((edge) => edge.pattern))}
        automatic={common(chosen.map((edge) => automaticOf(edge, ranks).pattern))}
        lookWith={(pattern) => ({ color, pattern })}
        onChoose={(value) => choose("pattern", { pattern: value })}
      />
    </>
  );
}
