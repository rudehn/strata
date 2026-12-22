import { Button, EmptyState, PageHeader } from "@rudehn/ui";
import { TRASH_DAYS } from "@strata/core";
import type { ModelSummary } from "@strata/core";
import { RotateCcw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../api/client.ts";
import { Loading } from "../lib/Loading.tsx";
import { PageAlerts } from "../lib/PageAlerts.tsx";
import { RelativeTime } from "../lib/RelativeTime.tsx";
import { fullDate } from "../lib/time.ts";
import { useFailure } from "../lib/useFailure.ts";
import { useFocusAfterRemoval } from "../lib/useFocusAfterRemoval.ts";
import { asApiError, useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";
import { ModelList } from "./ModelList.tsx";

const removedOn = ({ deletedAt }: ModelSummary) =>
  fullDate(new Date(Date.parse(deletedAt ?? "") + TRASH_DAYS * 24 * 60 * 60 * 1000).toISOString());

export function TrashPage() {
  useTitle("Trash");
  const trash = useLoad(api.listTrash);
  const { failure, clear, report } = useFailure();
  const { fallbackRef, leaving } = useFocusAfterRemoval(trash.data);

  // The deletions being undone, or undone already: a row stays until the list is read again. Deleting a model
  // again makes a new deletion, which can be undone in turn. The ref answers at once, the state draws.
  const restoring = useRef(new Set<string>());
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set());
  const deletion = ({ id, deletedAt }: ModelSummary) => `${id} ${deletedAt}`;

  async function restore(model: ModelSummary) {
    if (restoring.current.has(deletion(model))) return;
    restoring.current.add(deletion(model));
    setRestored(new Set(restoring.current));
    clear();
    leaving(model.id);
    try {
      await api.restoreModel(model.id);
      await trash.reload();
    } catch (error) {
      const reason = asApiError(error);
      if (reason.status !== 0) await trash.reload();
      report(reason);
      restoring.current.delete(deletion(model));
      setRestored(new Set(restoring.current));
    }
  }

  function retry() {
    clear();
    void trash.reload();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Trash" description={`Deleted models are kept for ${TRASH_DAYS} days, then removed for good.`} />
      <PageAlerts load={trash} failure={failure} onRetry={retry} />
      {!trash.data && !trash.error && <Loading />}
      {trash.data?.length === 0 && (
        <EmptyState
          icon={<Trash2 aria-hidden="true" />}
          title="The trash is empty"
          description="A model you delete waits here, and can be restored with its history."
          actions={
            <Button ref={fallbackRef} render={<Link to="/" />}>
              All models
            </Button>
          }
        />
      )}
      {!!trash.data?.length && (
        <ModelList
          models={trash.data}
          stackAction
          title={(model) => <span title={model.name}>{model.name}</span>}
          detail={(model) => (
            <>
              Deleted <RelativeTime iso={model.deletedAt ?? model.updatedAt} />.{" "}
              {/* On a phone on a line of its own, which keeps the date in one piece. */}
              <span className="max-sm:block">Removed for good on {removedOn(model)}</span>
            </>
          )}
          action={(model) => (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Restore ${model.name}`}
              aria-disabled={restored.has(deletion(model))}
              data-row={model.id}
              onClick={() => void restore(model)}
            >
              <RotateCcw aria-hidden="true" />
              Restore
            </Button>
          )}
        />
      )}
    </div>
  );
}
