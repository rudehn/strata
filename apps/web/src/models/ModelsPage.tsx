import { Button, cn, EmptyState, Menu, MenuItem, MenuSeparator, PageHeader } from "@rudehn/ui";
import { LIMITS } from "@strata/core";
import type { ModelSummary } from "@strata/core";
import { Copy, Ellipsis, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, sessionId } from "../api/client.ts";
import type { ApiError } from "../api/client.ts";
import { Loading } from "../lib/Loading.tsx";
import { PageAlerts } from "../lib/PageAlerts.tsx";
import { randomId } from "../lib/randomId.ts";
import { RelativeTime } from "../lib/RelativeTime.tsx";
import { useFailure } from "../lib/useFailure.ts";
import { useFocusAfterRemoval } from "../lib/useFocusAfterRemoval.ts";
import type { Removal } from "../lib/useFocusAfterRemoval.ts";
import { asApiError, useLoad } from "../lib/useLoad.ts";
import { useTitle } from "../lib/useTitle.ts";
import { DeleteModelDialog } from "./DeleteModelDialog.tsx";
import { ModelDialog } from "./ModelDialog.tsx";
import type { ModelFields } from "./ModelDialog.tsx";
import { ModelList } from "./ModelList.tsx";

type Question =
  | { kind: "create" }
  | { kind: "rename"; model: ModelSummary }
  // Where the focus is to go is noted when asking, and so belongs to this dialog alone.
  | { kind: "delete"; model: ModelSummary; removal: Removal };
/** A question, numbered so that each time of asking gets a dialog of its own. */
type Asking = Question & { key: number };

const COPY = " copy";

/** A copy's name, cutting the original's short if need be, though never through the middle of a character. */
const copyName = (name: string) =>
  `${name.slice(0, LIMITS.name - COPY.length).replace(/[\uD800-\uDBFF]$/, "")}${COPY}`;

/** What an edit of a model's name or description is recorded as. */
function summaryOf({ name, description }: Partial<ModelFields>): string {
  if (name === undefined) return "Edit model description";
  return description === undefined ? "Rename model" : "Rename model and edit its description";
}

export function ModelsPage() {
  useTitle(undefined);
  const navigate = useNavigate();
  const models = useLoad(api.listModels);
  // The dialog stays while it closes, so what it asks about is cleared only once it has.
  const [asking, setAsking] = useState<Asking>();
  const [open, setOpen] = useState(false);
  const { failure, clear, report } = useFailure();
  const { fallbackRef, removalOf, inPlaceOf, leaving } = useFocusAfterRemoval(models.data);
  const asked = useRef(0);
  // The models being copied. The ref answers at once, the state draws.
  const copying = useRef(new Set<string>());
  const [beingCopied, setBeingCopied] = useState<ReadonlySet<string>>(new Set());

  function ask(question: Question) {
    clear();
    setAsking({ ...question, key: (asked.current += 1) });
    setOpen(true);
  }

  const dialog = {
    open,
    onOpenChange: setOpen,
    onOpenChangeComplete: (isOpen: boolean) => {
      if (!isOpen) setAsking(undefined);
    },
  };

  /** For a dialog's request that failed after the dialog was dismissed. */
  function reportLate(what: string) {
    return (error: ApiError) => {
      report(error, what);
      if (error.status !== 0) void models.reload();
    };
  }

  /** Reads the list again, dropping what was said about an earlier action. */
  function retry() {
    clear();
    void models.reload();
  }

  async function duplicate(model: ModelSummary) {
    if (copying.current.has(model.id)) return;
    copying.current.add(model.id);
    setBeingCopied(new Set(copying.current));
    clear();
    try {
      await api.duplicateModel(model.id, { name: copyName(model.name) });
      await models.reload();
    } catch (error) {
      const reason = asApiError(error);
      // A server that answered may mean the list is out of date. One that did not has nothing to give.
      if (reason.status !== 0) await models.reload();
      report(reason);
    }
    copying.current.delete(model.id);
    setBeingCopied(new Set(copying.current));
  }

  async function remove(model: ModelSummary) {
    leaving(model.id);
    try {
      await api.deleteModel(model.id);
    } catch (error) {
      if (asApiError(error).status !== 0) await models.reload();
      throw error;
    }
    await models.reload();
  }

  async function create(fields: ModelFields) {
    const { id } = await api.createModel(fields);
    // Someone who has dismissed the dialog stays where they are, and sees the new model in the list.
    return (stillOpen: boolean) => (stillOpen ? navigate(`/models/${id}`) : models.reload());
  }

  async function rename(model: ModelSummary, fields: ModelFields) {
    const set: Partial<ModelFields> = {};
    if (fields.name !== model.name) set.name = fields.name;
    if (fields.description !== model.description) set.description = fields.description;
    if (Object.keys(set).length === 0) return;
    await api.changeModel(model.id, {
      batchId: randomId(),
      sessionId,
      summary: summaryOf(set),
      operations: [{ op: "updateModel", set }],
    });
    await models.reload();
  }

  const newModel = (
    <Button ref={fallbackRef} variant="primary" onClick={() => ask({ kind: "create" })}>
      <Plus aria-hidden="true" />
      New model
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Models" className="items-center" actions={models.data?.length ? newModel : undefined} />
      <PageAlerts load={models} failure={failure} onRetry={retry} />
      {!models.data && !models.error && <Loading />}
      {models.data?.length === 0 && (
        <EmptyState
          icon={<Layers aria-hidden="true" />}
          title="No models yet"
          description="A model is a map of anything made of parts: a node for each one, and the connections between them."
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
                <Button variant="ghost" size="icon" aria-label={`Actions for ${model.name}`} data-row={model.id}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              }
            >
              <MenuItem icon={Pencil} onClick={() => ask({ kind: "rename", model })}>
                Rename
              </MenuItem>
              <MenuItem icon={Copy} disabled={beingCopied.has(model.id)} onClick={() => void duplicate(model)}>
                Duplicate
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} variant="destructive" onClick={() => ask({ kind: "delete", model, removal: removalOf(model.id) })}>
                Delete
              </MenuItem>
            </Menu>
          )}
        />
      )}
      {asking?.kind === "create" && (
        <ModelDialog
          key={asking.key}
          {...dialog}
          title="New model"
          action="Create"
          onSubmit={create}
          onLateFailure={reportLate("Could not create the model.")}
        />
      )}
      {asking?.kind === "rename" && (
        <ModelDialog
          key={asking.key}
          {...dialog}
          title="Rename model"
          action="Save"
          initial={asking.model}
          onSubmit={(fields) => rename(asking.model, fields)}
          onLateFailure={reportLate(`Could not save “${asking.model.name}”.`)}
        />
      )}
      {asking?.kind === "delete" && (
        <DeleteModelDialog
          key={asking.key}
          {...dialog}
          name={asking.model.name}
          onDelete={() => remove(asking.model)}
          onLateFailure={reportLate(`Could not delete “${asking.model.name}”.`)}
          finalFocus={() => inPlaceOf(asking.removal)}
        />
      )}
    </div>
  );
}
