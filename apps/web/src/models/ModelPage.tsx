import { PageHeader } from "@rudehn/ui";
import { useCallback } from "react";
import { useParams } from "react-router";
import { api } from "../api/client.ts";
import { LoadError } from "../lib/LoadError.tsx";
import { Missing } from "../lib/Missing.tsx";
import { useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";

/** Stands where the canvas will: a model's name and description. */
export function ModelPage() {
  const { id = "" } = useParams();
  const model = useLoad(useCallback(() => api.getModel(id), [id]));
  useTitle(model.data?.name);

  if (model.error?.status === 404) return <Missing title="There is no such model" />;
  if (model.error) return <LoadError error={model.error} retrying={model.loading} onRetry={model.reload} />;
  if (!model.data) return null;
  return <PageHeader title={model.data.name} description={model.data.description || undefined} />;
}
