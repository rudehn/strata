import { Button, EmptyState } from "@rudehn/ui";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTitle } from "./useTitle.ts";

/** An address that leads nowhere. `action` is a likelier way on than the list of models, which is offered anyway. */
export function Missing({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  useTitle(undefined);
  return (
    <EmptyState
      as="h2"
      title={title}
      description={description}
      actions={
        <>
          {action}
          <Button variant={action ? "outline" : undefined} render={<Link to="/" />}>
            All models
          </Button>
        </>
      }
    />
  );
}
