import { Alert, Button, EmptyState, PageHeader } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import type { ModelSummary } from "@strata/core";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../api/client.ts";
import { LoadError } from "../lib/LoadError.tsx";
import { RelativeTime } from "../lib/RelativeTime.tsx";
import { fullDate } from "../lib/time.ts";
import { asApiError, useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";
import { ModelList } from "./ModelList.tsx";

const removedOn = ({ deletedAt }: ModelSummary) =>
  fullDate(new Date(Date.parse(deletedAt ?? "") + TRASH_DAYS * 24 * 60 * 60 * 1000).toISOString());

export function TrashPage() {
  useTitle("Trash");
  const trash = useLoad(api.listTrash);
  const [failure, setFailure] = useState<string>();

  async function restore(id: string) {
    setFailure(undefined);
    try {
      await api.restoreModel(id);
    } catch (error) {
      setFailure(asApiError(error).message);
    }
    trash.reload();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Trash" description={`Deleted models are kept for ${TRASH_DAYS} days, then removed for good.`} />
      {trash.error && <LoadError error={trash.error} retrying={trash.loading} onRetry={trash.reload} />}
      {failure !== undefined && (
        <Alert variant="destructive" className="max-w-none">
          {failure}
        </Alert>
      )}
      {trash.data?.length === 0 && (
        <EmptyState
          icon={<Trash2 aria-hidden="true" />}
          title="The trash is empty"
          description="A model you delete waits here, and can be restored with its history."
          actions={<Button render={<Link to="/" />}>All models</Button>}
        />
      )}
      {!!trash.data?.length && (
        <ModelList
          models={trash.data}
          title={(model) => <span title={model.name}>{model.name}</span>}
          detail={(model) => (
            <>
              Deleted <RelativeTime iso={model.deletedAt ?? model.updatedAt} />. Removed for good on{" "}
              {removedOn(model)}
            </>
          )}
          action={(model) => (
            <Button variant="outline" size="sm" aria-label={`Restore ${model.name}`} onClick={() => void restore(model.id)}>
              <RotateCcw aria-hidden="true" />
              Restore
            </Button>
          )}
        />
      )}
    </div>
  );
}
