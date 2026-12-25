// What led to an answer, the thinking and the steps in the order they happened: open while it goes on, and folded to one
// line once the answer is complete.
import type { Part } from "@strata/agent/client";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { GoLink } from "./Answer.tsx";
import type { Links } from "./Answer.tsx";
import { runningLine } from "./stepLines.ts";
import type { Step } from "./stepLines.ts";

// How long after the last of it nothing counts as arriving, in milliseconds.
const QUIET = 2000;

export interface WorkProps extends Links {
  /** All of the answer's, its text too, which says whether anything is arriving. */
  parts: readonly Part[];
  working: boolean;
  /** Over, and not broken off. */
  complete: boolean;
  startedAt?: number;
  endedAt?: number;
  /** As it was put by hand, if it was. */
  opened: boolean | undefined;
  onOpen: (open: boolean) => void;
  /** The name of the node with this id, for a step that is still running. */
  nameOf?: (id: string) => string | undefined;
}

function Fold({ open, onClick, children, controls }: { open: boolean; onClick: () => void; children: ReactNode; controls: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onClick}
      className="flex min-h-7 w-full cursor-pointer items-start gap-1 rounded-sm py-1 text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 pointer-coarse:items-center"
    >
      <ChevronRight aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${open ? "rotate-90" : ""} pointer-coarse:mt-0`} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </button>
  );
}

const Block = ({ label, children }: { label: string; children: string }) => (
  <div>
    <p className="font-semibold">{label}</p>
    <pre tabIndex={0} aria-label={label} role="region" className="chat-full">
      {children}
    </pre>
  </div>
);

function StepLine({ step, resolve, onGo, nameOf }: { step: Step } & Links & Pick<WorkProps, "nameOf">) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const running = runningLine(step, nameOf);
  const links = step.result?.links ?? [];
  return (
    <li>
      <Fold open={open} onClick={() => setOpen(!open)} controls={id}>
        {step.state === "done" ? step.result!.title : step.state === "failed" ? `${running} failed` : running}
      </Fold>
      {open && (
        <div id={id} className="mb-1 ml-5 flex flex-col gap-2">
          <Block label="Asked">{JSON.stringify(step.input, null, 2) ?? ""}</Block>
          {step.state === "done" && <Block label="Came of it">{step.result!.text}</Block>}
          {step.state === "failed" && <Block label="What went wrong">{step.error ?? ""}</Block>}
          {links.length > 0 && (
            <ul aria-label="Mentioned" className="flex flex-wrap gap-x-3 gap-y-1">
              {links.map((link) => {
                const kind = link.kind === "node" ? "node" : "connection";
                const found = resolve(kind, link.id);
                return <li key={link.id}>{found === null ? link.name : <GoLink onClick={() => onGo(kind, found)}>{link.name}</GoLink>}</li>;
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** The time, again every second while it matters. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

/** Whether nothing is being written, thought aloud or run just now. */
function useIsQuiet(parts: readonly Part[]): boolean {
  const [quietSince, setQuiet] = useState<readonly Part[]>();
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(parts), QUIET);
    return () => clearTimeout(timer);
  }, [parts]);
  const last = parts.at(-1);
  if (!last || quietSince === parts) return last?.type !== "step" || last.state !== "running";
  if (last.type === "text") return false;
  return last.type === "thinking" ? last.done : last.state !== "running";
}

const seconds = (from: number, to: number) => Math.max(0, Math.floor((to - from) / 1000));

export function Work(props: WorkProps) {
  const { parts, working, complete, startedAt, endedAt, opened, onOpen, resolve, onGo, nameOf } = props;
  const now = useNow(working);
  const quiet = useIsQuiet(parts);
  const id = useId();
  const led = parts.filter((part) => part.type !== "text");
  if (!working && led.length === 0) return null;

  const steps = led.filter((part) => part.type === "step").length;
  const open = opened ?? !complete;
  const took = startedAt !== undefined && endedAt !== undefined ? ` for ${seconds(startedAt, endedAt)} s` : "";
  const title = working
    ? `Working, ${seconds(startedAt ?? now, now)} s`
    : [`Worked${took}`, ...(steps > 0 ? [`${steps} step${steps === 1 ? "" : "s"}`] : [])].join(", ");

  return (
    <div className="text-muted-foreground">
      <Fold open={open} onClick={() => onOpen(!open)} controls={id}>
        {title}
      </Fold>
      {open && (
        <ul id={id} className="ml-2 flex flex-col gap-1 border-l border-border pl-3">
          {led.map((part, at) =>
            part.type === "step" ? (
              <StepLine key={part.id} step={part} resolve={resolve} onGo={onGo} nameOf={nameOf} />
            ) : (
              <li key={at} className="whitespace-pre-wrap wrap-anywhere">
                {part.text}
              </li>
            ),
          )}
          {working && quiet && (
            <li className="animate-pulse motion-reduce:animate-none">Thinking...</li>
          )}
        </ul>
      )}
    </div>
  );
}
