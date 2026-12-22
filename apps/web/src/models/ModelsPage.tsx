import { Alert, Button, cn, EmptyState, Menu, MenuItem, MenuSeparator, PageHeader } from "@rudehn/ui";
import { LIMITS } from "@strata/core";
import type { ModelSummary } from "@strata/core";
import { Copy, Ellipsis, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, sessionId } from "../api/client.ts";
import { LoadError } from "../lib/LoadError.tsx";
import { RelativeTime } from "../lib/RelativeTime.tsx";
import { asApiError, useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";
import { DeleteModelDialog } from "./DeleteModelDialog.tsx";
import { ModelDialog } from "./ModelDialog.tsx";
import type { ModelFields } from "./ModelDialog.tsx";
import { ModelList } from "./ModelList.tsx";

type Asking = { kind: "create" } | { kind: "rename" | "delete"; model: ModelSummary };

const COPY = " copy";

/** A copy's name, cutting the original's short if need be, though never through the middle of a character. */
const copyName = (name: string) =>
  `${name.slice(0, LIMITS.name - COPY.length).replace(/[\uD800-\uDBFF]$/, "")}${COPY}`;

export function ModelsPage() {
  useTitle(undefined);
  const navigate = useNavigate();
  const models = useLoad(api.listModels);
  // The dialog stays while it closes, so what it asks about is cleared only once it has.
  const [asking, setAsking] = useState<Asking>();
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string>();

  function ask(next: Asking) {
    setFailure(undefined);
    setAsking(next);
    setOpen(true);
  }

  const dialog = {
    open,
    onOpenChange: setOpen,
    onOpenChangeComplete: (isOpen: boolean) => {
      if (!isOpen) setAsking(undefined);
    },
  };

  /** Runs an action from a row. The list is read again either way, since a failure may mean it is out of date. */
  async function act(action: () => Promise<unknown>) {
    setFailure(undefined);
    try {
      await action();
    } catch (error) {
      setFailure(asApiError(error).message);
    }
    models.reload();
  }

  async function create(fields: ModelFields) {
    const { id } = await api.createModel(fields);
    await navigate(`/models/${id}`);
  }

  async function rename(model: ModelSummary, fields: ModelFields) {
    const set: Partial<ModelFields> = {};
    if (fields.name !== model.name) set.name = fields.name;
    if (fields.description !== model.description) set.description = fields.description;
    if (Object.keys(set).length === 0) return;
    await api.changeModel(model.id, {
      batchId: crypto.randomUUID(),
      sessionId,
      summary: "Rename model",
      operations: [{ op: "updateModel", set }],
    });
    models.reload();
  }

  const newModel = (
    <Button variant="primary" onClick={() => ask({ kind: "create" })}>
      <Plus aria-hidden="true" />
      New model
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Models" actions={models.data?.length ? newModel : undefined} />
      {models.error && <LoadError error={models.error} retrying={models.loading} onRetry={models.reload} />}
      {failure !== undefined && (
        <Alert variant="destructive" className="max-w-none">
          {failure}
        </Alert>
      )}
      {models.data?.length === 0 && (
        <EmptyState
          icon={<Layers aria-hidden="true" />}
          title="No models yet"
          description="A model is a map of a system: the people, services and data stores in it, and how they connect."
          actions={newModel}
        />
      )}
      {!!models.data?.length && (
        <ModelList
          models={models.data}
          title={(model, className) => (
            // The link covers the whole row.
            <Link
              to={`/models/${model.id}`}
              title={model.name}
              className={cn(
                className,
                "after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
                // The ring follows the card's corners in the first and last rows, which would otherwise cut it off.
                "in-[li:first-child]:after:rounded-t-lg in-[li:last-child]:after:rounded-b-lg",
              )}
            >
              {model.name}
            </Link>
          )}
          detail={(model) => (
            <>
              Changed <RelativeTime iso={model.updatedAt} />
            </>
          )}
          action={(model) => (
            <Menu
              align="end"
              trigger={
                <Button variant="ghost" size="icon" aria-label={`Actions for ${model.name}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              }
            >
              <MenuItem icon={Pencil} onClick={() => ask({ kind: "rename", model })}>
                Rename
              </MenuItem>
              <MenuItem
                icon={Copy}
                onClick={() => void act(() => api.duplicateModel(model.id, { name: copyName(model.name) }))}
              >
                Duplicate
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} variant="destructive" onClick={() => ask({ kind: "delete", model })}>
                Delete
              </MenuItem>
            </Menu>
          )}
        />
      )}
      {asking?.kind === "create" && (
        <ModelDialog {...dialog} title="New model" action="Create" onSubmit={create} />
      )}
      {asking?.kind === "rename" && (
        <ModelDialog
          {...dialog}
          title="Rename model"
          action="Save"
          initial={asking.model}
          onSubmit={(fields) => rename(asking.model, fields)}
        />
      )}
      {asking?.kind === "delete" && (
        <DeleteModelDialog
          {...dialog}
          name={asking.model.name}
          onDelete={() => act(() => api.deleteModel(asking.model.id))}
        />
      )}
    </div>
  );
}
