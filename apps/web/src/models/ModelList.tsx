import { Card, cn } from "@rudehn/ui";
import type { ModelSummary } from "@strata/core";
import type { ReactNode } from "react";

const count = (n: number, noun: string) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

interface Props {
  models: ModelSummary[];
  /** What a model's name is shown as, given the classes that fit it to the row. */
  title: (model: ModelSummary, className: string) => ReactNode;
  /** What is said after the model's size. */
  detail: (model: ModelSummary) => ReactNode;
  action: (model: ModelSummary) => ReactNode;
  /** Puts the action on a line of its own on a phone, for one too wide to sit beside the name. */
  stackAction?: boolean;
}

/** Models as rows of one card: the name, two lines of description at most, and a line of facts. */
export function ModelList({ models, title, detail, action, stackAction = false }: Props) {
  return (
    <Card className="overflow-hidden p-0">
      <ul className="divide-y divide-border">
        {models.map((model) => (
          <li
            key={model.id}
            className={cn(
              "relative flex items-start gap-3 py-4 pr-3 pl-4 has-[a:hover]:bg-accent sm:pl-5",
              stackAction && "max-sm:flex-col",
            )}
          >
            <div className={cn("flex min-w-0 flex-1 flex-col gap-1", stackAction && "max-sm:w-full")}>
              <h2 className="line-clamp-2 font-semibold wrap-anywhere">{title(model, "outline-none")}</h2>
              {model.description !== "" && (
                <p className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere">{model.description}</p>
              )}
              <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground tabular-nums">
                <span className="whitespace-nowrap">{count(model.nodeCount, "node")}</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">{count(model.edgeCount, "connection")}</span>
                {/* On a phone the rest has a line to itself, so that no dot is left at the end of one. */}
                <span aria-hidden="true" className="max-sm:hidden">
                  ·
                </span>
                {/* Above the row's link, so that hovering shows the full date. */}
                <span className="relative z-1 max-sm:w-full">{detail(model)}</span>
              </p>
            </div>
            {/* As tall as the name's first line, so that a button of any height is centred on it. */}
            <div className={cn("relative z-1 flex h-6 shrink-0 items-center", stackAction && "max-sm:h-auto")}>{action(model)}</div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
