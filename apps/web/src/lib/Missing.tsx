import { Button, EmptyState } from "@rudehn/ui";
import { Link } from "react-router";

/** An address that leads nowhere. */
export function Missing({ title }: { title: string }) {
  return (
    <EmptyState
      as="h2"
      title={title}
      description="It may have been deleted, or the address may be wrong."
      actions={<Button render={<Link to="/" />}>All models</Button>}
    />
  );
}
