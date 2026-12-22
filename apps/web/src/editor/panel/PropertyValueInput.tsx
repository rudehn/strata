// One property's value: how it is typed, read and shown, by kind.
import { Input, Textarea, ToggleGroup } from "@rudehn/ui";
import { propertyValueSchema } from "@strata/core";
import type { PropertyValue } from "@strata/core";
import { ExternalLink } from "lucide-react";
import { useId } from "react";
import { useDraft } from "./useDraft.ts";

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

/** The same value as another kind, only where it reads as one without guessing. */
export const convert = (value: PropertyValue, kind: PropertyKind): Read => parseValue(kind, asText(value));

const PLACEHOLDERS: Partial<Record<PropertyKind, string>> = {
  number: "A number",
  date: "YYYY-MM-DD",
  link: "https://",
};

export const ERROR = "text-sm text-destructive-text wrap-anywhere";

interface Props {
  /** The property's name. */
  name: string;
  /** Of the thing that has it. */
  of: string;
  kind: PropertyKind;
  /** Absent for a property that has none yet, and of another kind while a new one is asked for. */
  value: PropertyValue | undefined;
  /** Why the value there is cannot be this kind. */
  asked: string | undefined;
  onSave: (value: PropertyValue, visit: object) => string | null;
}

function YesOrNo({ name, value, asked, onSave }: Props) {
  const picked = value?.kind === "boolean" ? asText(value) : "";
  return (
    <div className="flex flex-col items-start gap-1">
      <ToggleGroup
        size="sm"
        label={name}
        value={picked}
        onValueChange={(next) => onSave({ kind: "boolean", value: next === "yes" }, {})}
        options={[
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]}
      />
      {asked && (
        <p role="alert" className={ERROR}>
          {asked}
        </p>
      )}
    </div>
  );
}

function Typed({ name, of, kind, value, asked, onSave }: Props) {
  const errorId = useId();
  const own = value?.kind === kind ? asText(value) : "";
  const draft = useDraft({
    stored: own,
    what: `${name} of ${of}`,
    initial: asked && value ? { text: asText(value), error: asked } : undefined,
    oneLine: kind !== "text",
    parse: (text) => {
      const read = parseValue(kind, text);
      return "error" in read ? read : { save: (visit) => onSave(read.value, visit) };
    },
  });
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
          <Input {...props} size="sm" inputMode={kind === "number" ? "decimal" : undefined} autoComplete="off" />
        ) : (
          <Textarea {...props} autoGrow rows={1} maxRows={8} className="strata-small min-w-0 wrap-anywhere" />
        )}
        {value?.kind === "link" && kind === "link" && (
          <a
            href={value.value}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${name}`}
            title="Open in a new tab"
            className="flex size-(--control-height-compact) shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        )}
      </div>
      {draft.error !== null && (
        <p id={errorId} role="alert" className={ERROR}>
          {draft.error}
        </p>
      )}
    </div>
  );
}

export function PropertyValueInput(props: Props) {
  return props.kind === "boolean" ? <YesOrNo {...props} /> : <Typed {...props} />;
}
