// The conversation: what was asked, what led to each answer, the answer, and how it ended.
import { Button } from "@rudehn/ui";
import { Check, CircleAlert, Redo2, Undo2, X } from "lucide-react";
import type { Part } from "@strata/agent/client";
import { Answer } from "./Answer.tsx";
import type { Links } from "./Answer.tsx";
import type { ChatState, Said } from "./chatStore.ts";
import type { Aftermath, Broken } from "./conversations.ts";
import { Work } from "./Work.tsx";
import type { WorkProps } from "./Work.tsx";

export interface Turn {
  asked: Said;
  answer?: Said;
}

export function turnsOf(messages: readonly Said[]): Turn[] {
  const turns: Turn[] = [];
  for (const said of messages) {
    const last = turns.at(-1);
    if (said.message.role === "user") turns.push({ asked: said });
    else if (last) last.answer = said;
  }
  return turns;
}

/** How the latest turn stands. */
export function standing({ asked, answer }: Turn, status: ChatState["status"]) {
  const { broken, startedAt, endedAt } = answer ?? asked;
  const working = !broken && endedAt === undefined && status !== "idle" && status !== "accepting";
  return { working, complete: !working && !broken, broken, startedAt, endedAt };
}

export function brokenText(broken: Broken): string {
  if (broken === "stopped") return "Stopped.";
  if (broken === "cut-off") return "The answer broke off.";
  if (broken === "no-server") return "The server could not be reached.";
  switch (broken.kind) {
    case "unreachable":
      return "The language model could not be reached.";
    case "key":
      return "The language model did not accept the server's key.";
    case "credit":
      return "The key is out of credit or has reached its spending limit.";
    case "busy":
      return "The language model is too busy just now.";
    case "refused":
      return "The language model would not answer this.";
    case "too-long":
      return "This conversation is too long for the language model.";
    case "no-model":
      return "The answer failed. Check the server's AGENT_MODEL, and AGENT_BASE_URL if it is set.";
    case "failed":
      return "The answer failed.";
  }
}

/** What became of a proposal, as the conversation says it. */
export function eventText({ what, reason }: Aftermath): string {
  if (what === "not-made") return reason ? `Not made: ${reason}` : "Not made.";
  return { accepted: "Accepted", discarded: "Discarded", undone: "Undone", redone: "Redone" }[what];
}

const EVENT_SIGNS = { accepted: Check, discarded: X, undone: Undo2, redone: Redo2, "not-made": CircleAlert };

export const LIMIT_REACHED = "The assistant reached the limit of 25 rounds of steps.";

const textOf = (parts: readonly Part[]) =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");

interface MessagesProps extends Links {
  messages: readonly Said[];
  status: ChatState["status"];
  nameOf: WorkProps["nameOf"];
  /** The sections opened or folded by hand, by the id of the message asked. */
  folds: ReadonlyMap<string, boolean>;
  onFold: (id: string, open: boolean) => void;
  onRetry: () => void;
  onGoOn: () => void;
  onStartAnew: () => void;
}

const NOTHING: readonly Part[] = [];

export function Messages(props: MessagesProps) {
  const { messages, status, resolve, onGo, nameOf, folds, onFold, onRetry, onGoOn, onStartAnew } = props;
  const turns = turnsOf(messages);
  return (
    <ol className="flex flex-col gap-4">
      {turns.map((turn, at) => {
        const last = at === turns.length - 1;
        const { working, complete, broken, startedAt, endedAt } = standing(turn, last ? status : "idle");
        const { asked, answer } = turn;
        const parts = answer?.message.parts ?? NOTHING;
        const text = textOf(parts);
        const id = asked.message.id;
        return (
          <li key={id} className="flex flex-col gap-2">
            <div className="ml-8 self-end rounded-lg bg-secondary px-3 py-2 text-secondary-foreground whitespace-pre-wrap wrap-anywhere">
              <span className="sr-only">You: </span>
              {textOf(asked.message.parts)}
            </div>
            <span className="sr-only">Assistant:</span>
            <Work
              parts={parts}
              working={working}
              complete={complete}
              startedAt={startedAt}
              endedAt={endedAt}
              opened={folds.get(id)}
              onOpen={(open) => onFold(id, open)}
              resolve={resolve}
              onGo={onGo}
              nameOf={nameOf}
            />
            {text !== "" && <Answer text={text} resolve={resolve} onGo={onGo} />}
            {broken && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-warning-text">{brokenText(broken)}</p>
                {last && typeof broken === "object" && broken.kind === "too-long" ? (
                  <Button variant="outline" size="sm" onClick={onStartAnew}>
                    New conversation
                  </Button>
                ) : (
                  last &&
                  status === "idle" && (
                    <Button variant="outline" size="sm" onClick={onRetry}>
                      Try again
                    </Button>
                  )
                )}
              </div>
            )}
            {answer?.message.atLimit && !broken && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-muted-foreground">{LIMIT_REACHED}</p>
                {last && status === "idle" && (
                  <Button variant="outline" size="sm" onClick={onGoOn}>
                    Go on
                  </Button>
                )}
              </div>
            )}
            {[...(asked.events ?? []), ...(answer?.events ?? [])].map((event, nth) => {
              const Sign = EVENT_SIGNS[event.what];
              return (
                <p
                  key={nth}
                  className={`flex gap-1.5 text-xs ${event.what === "not-made" ? "text-warning-text" : "text-muted-foreground"}`}
                >
                  <Sign aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0 wrap-anywhere">{eventText(event)}</span>
                </p>
              );
            })}
          </li>
        );
      })}
    </ol>
  );
}
