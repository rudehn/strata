import { Button, EmptyState } from "@rudehn/ui";
import { Link } from "react-router";

/** An address that leads nowhere. */
export function Missing({ title, description }: { title: string; description: string }) {
  return (
    <EmptyState
      as="h2"
      title={title}
      description={description}
      actions={<Button render={<Link to="/" />}>All models</Button>}
    />
  );
}
