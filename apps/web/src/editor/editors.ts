// The models opened in this tab, the latest last. A store outlives its page, so that leaving it neither loses nor
// repeats an edit, and the history is still there on the way back.
import type { ModelDocument } from "@strata/core";
import { createEditorStore } from "./store.ts";
import type { EditorApi, EditorStore, Keeper, Notify } from "./store.ts";

// How many editors that nothing shows are kept, for their history.
const KEPT = 3;

const editors = new Map<string, EditorStore>();

/** Lets go of all but the last few of the editors that nothing needs. */
function trim(): void {
  const idle = [...editors.values()].filter((editor) => editor.idle());
  for (const editor of idle.slice(0, -KEPT)) editor.dispose();
}

function latest(modelId: string, editor: EditorStore): EditorStore {
  editors.delete(modelId);
  editors.set(modelId, editor);
  return editor;
}

const keeper = (modelId: string): Keeper => ({
  letGo(editor) {
    // The one just left is the one most likely to be returned to.
    if (editors.get(modelId) === editor) latest(modelId, editor);
    trim();
  },
  disposed(editor) {
    if (editors.get(modelId) === editor) editors.delete(modelId);
  },
});

export function findEditor(modelId: string): EditorStore | undefined {
  const editor = editors.get(modelId);
  return editor && latest(modelId, editor);
}

/** The tab's store for a model, made from the document if it has none yet. */
export function openEditor(document: ModelDocument, api: EditorApi, notify: Notify): EditorStore {
  const { id } = document;
  const editor = latest(id, editors.get(id) ?? createEditorStore(document, api, notify, keeper(id)));
  trim();
  return editor;
}
