// One property's value: how it is typed, read and shown, by kind.
import { Input, Textarea, ToggleGroup } from "@rudehn/ui";
import { propertyValueSchema } from "@strata/core";
import type { PropertyValue } from "@strata/core";
import { ExternalLink } from "lucide-react";
import { useId } from "react";
import { Refusal } from "./Refusal.tsx";
import type { Draft } from "./useDraft.ts";

export type PropertyKind = PropertyValue["kind"];

export const KINDS: Record<PropertyKind, string> = {
  text: "text",
  number: "number",
  boolean: "yes/no",
  date: "date",
  link: "link",
};

type Read = { value: PropertyValue } | { error: string };

const NUMBER = /^([+-])?(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i;
// Spaces between threes, as many people write large numbers.
const GROUPED = /^[+-]?\d{1,3}(?: \d{3})+(?:\.\d*)?$/;

/** The digits that matter and where the point goes, which is the same for two spellings of one number. */
function exactly(text: string): string | null {
  const match = NUMBER.exec(text);
  const [, sign = "", whole = "", fraction = "", power = "0"] = match ?? [];
  if (!match || whole + fraction === "") return null;
  const digits = (whole + fraction).replace(/^0+/, "");
  const point = digits.length - fraction.length + Number(power);
  const meaning = digits.replace(/0+$/, "");
  return meaning === "" ? "0" : `${sign === "-" ? "-" : ""}${meaning}e${point}`;
}

function readNumber(text: string): Read {
  let plain = text.trim().replaceAll("−", "-").replace(/^([+-])\s+/, "$1").replace(/\s/g, " ");
  if (plain === "") return { error: "Enter a number." };
  if (plain.includes(",")) return { error: "Write decimals with a point, and no commas." };
  if (GROUPED.test(plain)) plain = plain.replaceAll(" ", "");
  const typed = exactly(plain);
  if (typed === null) return { error: `“${text.trim()}” is not a number.` };
  const value = Number(plain);
  if (!Number.isFinite(value)) return { error: "That number is too large." };
  // Rather than keep a number other than the one typed.
  if (exactly(String(value)) !== typed) {
    return { error: "That has more digits than a number can hold. Keep it as text." };
  }
  // -0 does not survive being sent.
  return { value: { kind: "number", value: value || 0 } };
}

const YES_OR_NO: Record<string, boolean | undefined> = { yes: true, true: true, no: false, false: false };

export function parseValue(kind: PropertyKind, text: string): Read {
  if (kind === "number") return readNumber(text);
  if (kind === "boolean") {
    const value = YES_OR_NO[text.trim().toLowerCase()];
    return value === undefined ? { error: "Choose yes or no." } : { value: { kind, value } };
  }
  const parsed = propertyValueSchema.safeParse({ kind, value: kind === "text" ? text : text.trim() });
  if (parsed.success) return { value: parsed.data };
  return { error: parsed.error.issues[0]?.message ?? "That cannot be saved." };
}

export function asText({ kind, value }: PropertyValue): string {
  if (kind === "boolean") return value ? "yes" : "no";
  return String(value);
}

/**
 * The text as another kind, only where that is no guess and loses nothing: a number must be written back as it was,
 * which "02134" and "1.10" are not.
 */
export function convertText(text: string, kind: PropertyKind): Read {
  const read = parseValue(kind, text);
  if (kind !== "number" || "error" in read || asText(read.value) === text.trim()) return read;
  return { error: `As a number “${text.trim()}” would read ${asText(read.value)}. Type the number, or keep it as text.` };
}

/** The most lines a field grows to: all of them, as the panel is what scrolls. */
export const GROWS = 1000;

const PLACEHOLDERS: Partial<Record<PropertyKind, string>> = {
  number: "A number",
  date: "YYYY-MM-DD",
  link: "https://",
};

interface Props {
  /** The property's name. */
  name: string;
  kind: PropertyKind;
  value: PropertyValue | undefined;
  /** The text of the field, which outlives a change of kind. */
  draft: Draft;
  /** A yes or no that was picked. */
  onPick: (value: boolean) => void;
}

function YesOrNo({ name, value, draft, onPick }: Props) {
  const picked = value?.kind === "boolean" ? asText(value) : "";
  return (
    <div className="flex flex-col items-start gap-1">
      <ToggleGroup
        size="sm"
        label={name}
        value={picked}
        onValueChange={(next) => onPick(next === "yes")}
        options={[
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]}
      />
      {draft.error !== null && <Refusal>{draft.error}</Refusal>}
    </div>
  );
}

function Typed({ name, kind, value, draft }: Props) {
  const errorId = useId();
  const props = {
    ...draft.props,
    "aria-label": name,
    "aria-describedby": draft.error === null ? undefined : errorId,
    placeholder: PLACEHOLDERS[kind],
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-1">
        {kind === "number" || kind === "date" ? (
          <Input
            {...props}
            size="sm"
            className="px-3"
            inputMode={kind === "number" ? "decimal" : undefined}
            autoComplete="off"
          />
        ) : (
          <Textarea {...props} autoGrow rows={1} maxRows={GROWS} className="strata-small min-w-0 wrap-anywhere" />
        )}
        {value?.kind === "link" && kind === "link" && (
          <a
            href={value.value}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${name}`}
            title="Open in a new tab"
            // Under the remove button, which sits as far out.
            className="mr-[calc(0.875rem-var(--control-height-compact)/2)] flex size-(--control-height-compact) shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        )}
      </div>
      {draft.error !== null && <Refusal id={errorId}>{draft.error}</Refusal>}
    </div>
  );
}

export function PropertyValueInput(props: Props) {
  return props.kind === "boolean" ? <YesOrNo {...props} /> : <Typed {...props} />;
}
