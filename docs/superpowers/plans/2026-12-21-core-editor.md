# Strata Core Editor Implementation Plan

**Status:** Tasks 1 to 10 are done, and `@rudehn/ui` 0.10.0 is published.
In Task 11 the image and the workflow are written; pushing, merging and deploying remain.
The batch and request limits were raised from 5,000 operations and 10 MB to 50,000 and 32 MB, because undoing the deletion of a model at the target size takes about 30,000 operations.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy version 1 of Strata: create models, and edit their nodes, edges and properties on a fast canvas with autosave and undo.

**Architecture:** All editing rules live in `packages/core` as pure functions over an immutable graph.
The browser applies a batch of operations at once and queues it; the server applies the same batch with the same code inside a transaction and stores what changed.
One Node process serves the API and the built web app, with Postgres behind it.

**Tech Stack:** Node 24, TypeScript, npm workspaces, Zod, Hono, Kysely with `pg`, Postgres 16, React 19, Vite, Tailwind 4, React Flow, Zustand, TanStack Query, React Router, Vitest, fast-check, Testcontainers, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-strata-design.md`

## Global Constraints

- Version 1 only. Nothing marked *(second)* or *(third)* in the spec: no MCP, drill-down interface, search, history panel, automatic layout or live events.
- Every edit to a model's contents, name or description is a batch of core operations. No route or component changes them any other way.
- `packages/core` imports no web, React, database or Node-only code.
- Property kinds are exactly: text, number, yes/no, date, link.
- Built-in types are exactly: person, system, service, data store, queue, external. Any other text is allowed and looks neutral.
- Deleted models are kept 30 days.
- Targets: 10,000 nodes and 20,000 edges in a model; 500 visible nodes pan and zoom smoothly on a laptop; a 500-node view opens in under 200 ms.
- Colors come from `@rudehn/tokens`; `@rudehn/eslint-plugin` must pass. Light and dark themes both work.
- The repository is public: no real models, hostnames, tailnet names or credentials, in code, tests, docs or commit messages.
- Use "-", never the em dash. One sentence per line in Markdown. No agent co-author lines in commits.
- Use TypeScript 6.0 and otherwise the newest stable releases that work together; commit `package-lock.json`.
- Work on branch `core-editor`. Verify locally and push once, in Task 11.

## Review Focus

1. **The connection drops mid-save.** The edit stays on screen, is retried, and is never applied twice (Tasks 3 and 7).
2. **The same model is open in two tabs.** Edits to different fields both survive, and undo never removes the other tab's work (Tasks 2 and 7).
3. **Closing the tab straight after typing.** The text is saved, or the browser warns first (Task 7).
4. **Two edges between the same nodes, or an edge from a node to itself.** Each is visible and can be selected (Task 8).
5. **Awkward text:** very long names, emoji, HTML, NUL characters, a property named `__proto__`, a `javascript:` link. It is stored and shown safely or refused with a clear message (Tasks 1, 8 and 9).

## Files

```
packages/core/src/
  schema.ts        Zod schemas, types and limits
  apply.ts         applyBatch
  reverse.ts       planReversal
  impact.ts        what a deletion would take with it
apps/server/src/
  config.ts  main.ts  app.ts        settings, startup, HTTP app
  security.ts                       Host, Origin and response headers
  routes/models.ts                  API routes
  db/schema.ts  db/migrations/      tables
  store/modelStore.ts               all reads and writes of models
apps/web/src/
  api/client.ts                     typed fetch calls
  models/                           home page, trash, dialogs
  editor/store.ts  editor/saver.ts  editor state and undo, save queue
  editor/canvas/                    React Flow canvas, node, edge, types
  editor/panel/                     properties panel
e2e/                                Playwright tests and the speed test
Dockerfile  compose.dev.yaml  .github/workflows/build.yml
```

---

### Task 1: Workspace, schemas and operations

**Files:**
- Create: root `package.json`, `tsconfig.base.json`, `eslint.config.js`, `.npmrc`, `packages/core/package.json`
- Create: `packages/core/src/{schema,apply,impact,index}.ts`
- Test: `packages/core/src/{schema,apply,impact}.test.ts`

**Interfaces:**
- Produces: package `@strata/core`, exporting everything below. Root scripts `npm run lint`, `typecheck`, `test`, `build`, and `check` (all four).

```ts
type PropertyValue =
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "date"; value: string }   // YYYY-MM-DD, a real date
  | { kind: "link"; value: string };  // http, https or mailto only
type Properties = Record<string, PropertyValue>;

interface GraphNode {
  id: string; parentId: string | null; type: string; name: string; description: string;
  properties: Properties; x: number | null; y: number | null; width: number; height: number;
}
interface GraphEdge {
  id: string; sourceId: string; targetId: string; type: string; name: string; properties: Properties;
}
interface Graph {
  readonly name: string; readonly description: string;
  readonly nodes: ReadonlyMap<string, GraphNode>; readonly edges: ReadonlyMap<string, GraphEdge>;
}

type PropertyPatch = Record<string, PropertyValue | null>; // null removes it
type Operation =
  | { op: "updateModel"; set: { name?: string; description?: string } }
  | { op: "addNode"; node: GraphNode }
  | { op: "updateNode"; id: string; set?: Partial<Omit<GraphNode, "id" | "properties">>; properties?: PropertyPatch }
  | { op: "removeNode"; id: string }
  | { op: "addEdge"; edge: GraphEdge }
  | { op: "updateEdge"; id: string; set?: Partial<Omit<GraphEdge, "id" | "properties">>; properties?: PropertyPatch }
  | { op: "removeEdge"; id: string };

type Effect =
  | { entity: "node"; id: string; before: GraphNode | null; after: GraphNode | null } // added or removed
  | { entity: "edge"; id: string; before: GraphEdge | null; after: GraphEdge | null }
  | { entity: "node" | "edge" | "model"; id: string; field: string; before: unknown; after: unknown };
  // field is a plain name, or ["properties", key] encoded as `properties.${key}`

interface OperationError { index: number; code: string; message: string }
type ApplyResult =
  | { ok: true; graph: Graph; effects: Effect[] }
  | { ok: false; error: OperationError };

const operationSchema, batchSchema; // Zod; batchSchema holds 1 to 50,000 operations
const LIMITS = { name: 200, description: 10_000, type: 60, propertyKey: 100, propertyText: 10_000, properties: 100 };
const DEFAULT_NODE_SIZE = { width: 184, height: 64 };
const BUILT_IN_TYPES = ["person", "system", "service", "data store", "queue", "external"] as const;
function emptyGraph(name: string, description?: string): Graph;
function applyBatch(graph: Graph, operations: Operation[]): ApplyResult; // never mutates graph
function deletionImpact(graph: Graph, nodeIds: string[]): { containedNodes: number; edges: number };
```

- [ ] **Step 1: Set up the workspace.** npm workspaces `packages/*`, `apps/*`, `e2e`; strict TypeScript with `noUncheckedIndexedAccess`; Vitest. `.npmrc` holds only `@rudehn:registry=https://npm.pkg.github.com` and `//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}`.
- [ ] **Step 2: Write failing schema tests.**
  - Accepts one value of each property kind.
  - Refuses `NaN`, `Infinity`, the date `2026-02-30`, the link `javascript:alert(1)`, an empty property key, an id that is not a UUID, and text over each limit.
  - Refuses a NUL character in any text, because Postgres cannot store it.
  - Accepts names holding emoji and `<b>x</b>` unchanged.
  - Keeps or refuses the property key `__proto__`, and never changes an object's prototype.
  - Allows an empty node or edge name; refuses an empty model name.
- [ ] **Step 3: Write failing `applyBatch` tests.**
  - One batch adds two nodes and an edge between them.
  - The third operation failing returns `{ ok: false, error: { index: 2 } }`, and the input graph is unchanged.
  - Errors, with these codes: `duplicate-id`, `not-found`, `parent-loop`. The message names the operation and the id.
  - Removing a node removes everything inside it at any depth and every edge touching any of it, with one effect each.
  - Updating one property leaves the others alone and yields one effect with field `properties.engine`.
  - Setting a field to its current value yields no effect.
  - An edge from a node to itself, and two edges between the same nodes, are allowed.
- [ ] **Step 4: Write failing `deletionImpact` tests.** A selected node's own contents and attached edges are counted once each, and other selected nodes are not counted as contained.
- [ ] **Step 5: Run** `npm test -w @strata/core`. Expected: failures for missing exports.
- [ ] **Step 6: Implement** the four files. Build an index of children and edges by node only when a batch removes a node.
- [ ] **Step 7: Run** `npm run check`. Expected: all pass.
- [ ] **Step 8: Commit** "Add the graph model and its operations".

### Task 2: Reversing a change

**Files:**
- Create: `packages/core/src/reverse.ts`
- Test: `packages/core/src/reverse.test.ts`, `packages/core/src/reverse.property.test.ts`

**Interfaces:**
- Consumes: Task 1's types and `applyBatch`.
- Produces:

```ts
interface Conflict { entity: "node" | "edge" | "model"; id: string; reason: "changed" | "has-contents" | "has-edges" | "missing" }
function planReversal(graph: Graph, effects: Effect[]): { operations: Operation[]; conflicts: Conflict[] };
// operations covers only what does not conflict, ordered so applyBatch accepts it
```

- [ ] **Step 1: Write failing tests.**
  - Reversing a removed node restores its contents, its edges, and the same ids and positions.
  - A field changed since gives `changed`, and the plan leaves the newer value alone.
  - An added node that has since gained a child gives `has-contents`; a new edge gives `has-edges`. Edges added by the same change do not count.
  - An added node edited since gives `changed`, so the edit is not lost.
  - An edge whose end no longer exists gives `missing`.
  - Reversing a reversal gives back the original graph (redo).
- [ ] **Step 2: Write a failing property test** with fast-check: for any valid graph and any batch that applies, applying the planned reversal gives a graph equal to the original, with no conflicts. At least 500 runs.
- [ ] **Step 3: Run** the tests. Expected: FAIL, `planReversal` is not defined.
- [ ] **Step 4: Implement** `planReversal`. Restore parents before children and nodes before edges; remove edges before nodes.
- [ ] **Step 5: Run** `npm run check`. Expected: all pass.
- [ ] **Step 6: Commit** "Plan the reversal of a change without losing later edits".

### Task 3: Storage

**Files:**
- Create: `apps/server/package.json`, `apps/server/src/config.ts`, `apps/server/src/db/{schema,connect,migrate}.ts`, `apps/server/src/db/migrations/001_initial.ts`, `apps/server/src/store/modelStore.ts`
- Test: `apps/server/src/store/modelStore.test.ts`

**Interfaces:**
- Consumes: `@strata/core`.
- Produces:

```ts
interface ModelSummary { id: string; name: string; description: string; revision: number; nodeCount: number; edgeCount: number; createdAt: string; updatedAt: string; deletedAt: string | null }
interface ModelDocument { id: string; name: string; description: string; revision: number; nodes: GraphNode[]; edges: GraphEdge[] }
interface ChangeRequest { batchId: string; sessionId: string; summary: string; operations: Operation[]; expectedRevision?: number }
type ChangeResult =
  | { status: "applied"; revision: number }
  | { status: "invalid"; error: OperationError }
  | { status: "stale"; revision: number }
  | { status: "not-found" };
class ModelStore {
  constructor(db: Kysely<Database>);
  list(): Promise<ModelSummary[]>;      // newest change first
  listTrash(): Promise<ModelSummary[]>;
  create(input: { name: string; description: string }): Promise<ModelSummary>;
  get(id: string): Promise<ModelDocument | null>;
  change(id: string, request: ChangeRequest): Promise<ChangeResult>;
  duplicate(id: string, name: string): Promise<ModelSummary | null>;
  trash(id: string): Promise<boolean>;
  restore(id: string): Promise<boolean>;
  purge(now: Date): Promise<number>;    // trashed over 30 days ago
}
```

**Tables:** `models`; `nodes` and `edges` with primary key (`model_id`, `id`) and `jsonb` properties; `changes` with primary key (`model_id`, `revision`), `batch_id` unique per model, `author` ("You"), `session_id`, `summary`, `operations`, `effects`, `created_at`.
Foreign keys keep edges and parents inside their own model, checked at the end of the transaction. Index edges by source and by target.

- [ ] **Step 1: Write failing tests** against a real Postgres from Testcontainers (`postgres:16.15-alpine`).
  - A batch written and read back equals the graph core produced, including emoji and every property kind.
  - A failed batch writes nothing and leaves the revision alone.
  - Sending the same `batchId` twice applies once and returns the same revision both times.
  - Twenty concurrent changes give revisions 1 to 20 and lose nothing.
  - An old `expectedRevision` returns `stale` and writes nothing.
  - A duplicate has new ids throughout, the same shape, and no change history.
  - A trashed model is missing from `list` and `get`, and `restore` brings it back with its history.
  - `purge` removes a model trashed 31 days ago and keeps one trashed 29 days ago.
  - Migrating twice is harmless.
- [ ] **Step 2: Run** `npm test -w @strata/server`. Expected: FAIL.
- [ ] **Step 3: Implement.** `change` locks the model row, applies the batch with core, and writes only the effects. Keep the 8 most recently used graphs in memory, used only when their revision matches the locked row, and updated only after commit.
- [ ] **Step 4: Run** `npm run check`. Expected: all pass.
- [ ] **Step 5: Commit** "Store models and their changes in Postgres".

### Task 4: HTTP server

**Files:**
- Create: `apps/server/src/{app,main,security}.ts`, `apps/server/src/routes/models.ts`, `compose.dev.yaml`, `.env.example`
- Test: `apps/server/src/{app,security}.test.ts`

**Interfaces:**
- Consumes: `ModelStore`.
- Produces: `createApp(options: { store: ModelStore; allowedHosts: string[]; webRoot?: string }): Hono`, and:

| Request | Success | Other |
|---|---|---|
| `GET /api/health` | 200 after a database query | 503 |
| `GET /api/models`, `GET /api/trash` | 200 `ModelSummary[]` | |
| `POST /api/models` `{ name, description }` | 201 `ModelSummary` | 400 |
| `GET /api/models/:id` | 200 `ModelDocument`, revision as `ETag`; 304 if it matches | 404 |
| `POST /api/models/:id/changes` `ChangeRequest` | 200 `{ revision, effects }` | 400 malformed, 404, 409 stale, 422 `OperationError` |
| `POST /api/models/:id/duplicate` `{ name }` | 201 `ModelSummary` | 404 |
| `DELETE /api/models/:id` | 204, moved to trash | 404 |
| `POST /api/trash/:id/restore` | 204 | 404 |

Every error body is `{ error: { code, message } }`, plus `index` for 422.
Settings: `DATABASE_URL`, `ALLOWED_HOSTS` (comma-separated, required), `PORT` (default 8080).

- [ ] **Step 1: Write failing tests** for each row of the table, plus:
  - A `Host` not on the list gets 403; `/api/health` is exempt so the container can check itself.
  - A write with an `Origin` whose host is not on the list, or with `Origin: null`, gets 403. A write with no `Origin` is allowed, because browsers always send one.
  - A body over 32 MB gets 413. A write that is not `application/json` gets 415.
  - An unknown `/api` path gets a JSON 404; any other unknown path gets the web app's `index.html`.
  - Hashed assets are cached forever, `index.html` is not cached, and responses are compressed.
  - Responses carry a content security policy with a hash for the inline theme script and no `unsafe-inline` scripts, `frame-ancestors 'none'`, and `nosniff`.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** `main.ts` migrates, purges at startup and daily, and finishes open requests on SIGTERM.
- [ ] **Step 4: Run** `npm run check`, then `docker compose -f compose.dev.yaml up -d`, start the server, and create and read a model with `curl`. Expected: 201, then 200 with the same name.
- [ ] **Step 5: Commit** "Serve models over a REST API".

### Task 5: Design system additions

This task is in the `design-system` repository, on its own branch, following that repository's conventions, stories, tests and changesets.

**Files:**
- Create: `packages/ui/src/{tooltip,toast,context-menu,side-panel}/` with a component and test each, and stories in `apps/docs/stories`
- Modify: `packages/ui/src/index.ts`, `README.md`

**Interfaces:**
- Produces, exported from `@rudehn/ui` 0.10.0:

```tsx
<Tooltip content={ReactNode} shortcut?={string}>{trigger}</Tooltip>
<ToastProvider>{app}</ToastProvider>
useToast(): { show(toast: { title: string; description?: string; variant?: "default" | "destructive"; action?: { label: string; onClick(): void } }): void }
<ContextMenu items={ReactNode /* the existing MenuItem, MenuGroup, MenuSeparator */}>{target}</ContextMenu>
<SidePanel open title onClose>{children}</SidePanel>
// docked at the right, not modal; below 40rem a bottom sheet that leaves the canvas visible
```

- [ ] **Step 1: Write failing tests:** tooltip on hover and on keyboard focus, closed by Escape; toast announced politely, its action reachable by keyboard, and not dismissed while focused; context menu by right-click, Shift+F10 and long press; side panel labelled by its title, and not trapping focus.
- [ ] **Step 2: Implement** on Base UI's Tooltip, Toast and Context Menu parts, with existing tokens and popup styles.
- [ ] **Step 3: Add stories and visual baselines** in both themes with `pnpm --filter docs test:visual:docker:update`, and look at each image.
- [ ] **Step 4: Run** `pnpm test && pnpm lint && pnpm typecheck && pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit, with a changeset.** Tasks 6 to 10 use a local link to this checkout. Publishing happens in Task 11.

### Task 6: Web app shell and the models page

**Files:**
- Create: `apps/web/` (Vite app), `apps/web/src/api/client.ts`, `apps/web/src/models/{ModelsPage,TrashPage,ModelDialog,DeleteModelDialog}.tsx`
- Create: `e2e/playwright.config.ts`, `e2e/models.spec.ts`
- Test: component tests beside the files

**Interfaces:**
- Consumes: Task 4's API, Task 5's components.
- Produces: routes `/`, `/trash`, `/models/:id`; `api` with one typed function per route, throwing `ApiError { status: number; code: string; message: string; index?: number }`, with status 0 for a network failure.

- [ ] **Step 1: Write failing browser tests** that run against the built app with its own Postgres.
  - With no models, the page explains what a model is and offers "New model". Creating one opens it.
  - The list shows name, description, node and edge counts and last change, newest first.
  - Rename, duplicate ("Shop copy") and delete work from each row's menu. Delete says the model stays in the trash for 30 days.
  - The trash lists deleted models with the date each is removed for good, and restores one.
  - When the server is unreachable, the page says so and offers "Retry".
  - The page passes an axe check in both themes and works at 390 px wide.
- [ ] **Step 2: Run** `npm run e2e`. Expected: FAIL.
- [ ] **Step 3: Implement.** Rename sends an `updateModel` batch.
- [ ] **Step 4: Run** `npm run check && npm run e2e`. Expected: all pass. Look at both themes at 1440 and 390 px.
- [ ] **Step 5: Commit** "Add the models page and trash".

### Task 7: Editor state, saving and undo

**Files:**
- Create: `apps/web/src/editor/{store,saver}.ts`
- Test: `apps/web/src/editor/{store,saver}.test.ts`

**Interfaces:**
- Consumes: `applyBatch`, `planReversal`, `api`.
- Produces:

```ts
type SaveState = "saved" | "saving" | "offline";
interface EditorState {
  graph: Graph; revision: number; saveState: SaveState; canUndo: boolean; canRedo: boolean;
  selection: { nodes: ReadonlySet<string>; edges: ReadonlySet<string> };
  edit(summary: string, operations: Operation[]): OperationError | null; // null when applied
  undo(): Promise<Conflict[]>; // empty when fully undone
  redo(): Promise<Conflict[]>;
  select(selection: EditorState["selection"]): void;
  refresh(): Promise<void>;
}
function createEditorStore(document: ModelDocument, api: Api, notify: (message: string) => void): StoreApi<EditorState>;
```

**Rules:**
- An edit shows at once and joins a queue sent one batch at a time, in order.
- Network failures and 5xx retry the same `batchId` after 1, 2, 4, 8, then every 15 seconds, and at once when the browser comes back online.
- A 4xx drops the queue, reloads the model and says in plain words what was lost.
- A returned revision more than one ahead means someone else edited: refresh once the queue is empty.
- Undo waits for the queue, then sends the planned reversal with `expectedRevision`. On 409 it refreshes and plans again. If anything conflicts it changes nothing and reports the conflicts.
- Undo remembers 100 edits from this tab. A new edit clears redo.

- [ ] **Step 1: Write failing tests** with a fake server that runs `applyBatch`.
  - The reply to a save is lost: the retry reuses the `batchId`, and the edit exists once.
  - Two stores edit different fields of one node: after both refresh, both edits are present.
  - Store A adds a node, store B connects to it, A undoes: nothing is removed, and the conflict is `has-edges`.
  - Undo then redo of a delete restores the node, its edges and its position.
  - Three edits made offline arrive in order once online, and `saveState` goes offline, saving, saved.
  - A 422 reloads the model and calls `notify`.
  - A refresh never discards an edit that is still queued.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** On `pagehide`, send the queue with `keepalive` when it is small enough. On `beforeunload`, warn while anything is unsaved. Refresh when the tab regains focus, using the `ETag`.
- [ ] **Step 4: Run** `npm run check`. Expected: all pass.
- [ ] **Step 5: Commit** "Save edits in the background, with undo and redo".

### Task 8: Canvas

**Files:**
- Create: `apps/web/src/editor/EditorPage.tsx`, `apps/web/src/editor/canvas/{Canvas,NodeCard,EdgeLine,edgePaths,typeStyles,ConnectDialog}.tsx`
- Test: `edgePaths.test.ts`, `e2e/canvas.spec.ts`

**Interfaces:**
- Consumes: `EditorState`, `deletionImpact`, `BUILT_IN_TYPES`.
- Produces: `/models/:id` with the canvas; `EditorPage` renders `<PropertiesPanel store />` from Task 9, a placeholder until then.

**Behavior:**

| Action | Mouse | Keyboard |
|---|---|---|
| Add a node | Double-click empty canvas, or the Add button | `N`, in the middle of the view |
| Name | Double-click the name; a new node starts in naming | `Enter` on a selected node |
| Connect | Drag from a node's edge to another node | `C` opens "Connect to..." with a node picker |
| Move | Drag, snapping to 8 px | Arrow keys |
| Select several | Shift-drag, Shift-click | `Cmd/Ctrl+A` |
| Delete | Right-click menu | `Delete` or `Backspace` |
| Undo, redo | Toolbar | `Cmd/Ctrl+Z`, with Shift for redo |
| Zoom to fit | Toolbar | `Shift+1` |

- Moving several nodes is one change. Dragging sends nothing until it ends.
- Deleting asks first only when it would take something not selected, and says what: "Delete API? 3 connections go with it."
- Edges run border to border with an arrowhead and their name. Parallel edges fan out; a self-edge is a visible loop.
- Shortcuts do nothing while a text field has focus.
- The toolbar shows Saved, Saving or "Offline - changes will be saved when you reconnect".

- [ ] **Step 1: Write failing `edgePaths` tests:** three parallel edges have three distinct paths and label positions; a self-edge has a box larger than zero outside its node; overlapping nodes give finite numbers.
- [ ] **Step 2: Write failing browser tests** for every row of the table, by mouse and by keyboard, each checking the result after a page reload. Also:
  - A 200-character name, one long unbroken word, and `<b>x</b>` stay inside the node, shown as text.
  - Undo after deleting a connected node restores the node and its connections.
  - With the network off, an edit stays on screen, and it is saved after the network returns.
  - On an iPhone profile in WebKit, pinch and drag move the view and a tap selects.
  - Both themes pass an axe check.
- [ ] **Step 3: Run** both. Expected: FAIL.
- [ ] **Step 4: Implement** with React Flow, controlled from the store, drawing only what is visible. Give each node its own store selector so editing one does not redraw the rest.
- [ ] **Step 5: Run** `npm run check && npm run e2e`. Expected: all pass.
- [ ] **Step 6: Commit** "Add the canvas editor".

### Task 9: Properties panel

**Files:**
- Create: `apps/web/src/editor/panel/{PropertiesPanel,PropertyRow,PropertyValueInput}.tsx`
- Test: component tests beside them, `e2e/properties.spec.ts`

**Interfaces:**
- Consumes: `EditorState`, `SidePanel`, `LIMITS`, the core schemas.
- Produces: `PropertiesPanel({ store }: { store: StoreApi<EditorState> })`.

**Behavior:**
- One node: name, type (a Combobox that accepts new text), description, properties, and its connections as links that select the other end.
- One edge: name, type, its two ends, properties.
- Several things: how many, and Delete. Nothing: the model's name and description.
- Text saves on blur, `Enter`, or a one-second pause. A pause saves without moving the cursor.
- An invalid value stays in its field with the reason beneath it, and is not saved.
- "Add property" offers names already used on things of the same type. Renaming a property keeps its value and is one change.

- [ ] **Step 1: Write failing tests.**
  - Add, edit, rename and remove a property of each kind, checked after a reload.
  - `javascript:alert(1)` as a link shows a reason and is not saved. A saved link opens in a new tab with `rel="noopener noreferrer"`.
  - A duplicate property name is refused beside the field.
  - Changing a number to text converts it; text that is not a number asks for a new value instead of guessing.
  - Selecting another node while a field is being edited saves to the first node, not the second.
  - Typing a description and closing the tab at once saves it or warns.
  - At 390 px the panel is a bottom sheet and all properties can be read.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run check && npm run e2e`. Expected: all pass.
- [ ] **Step 5: Commit** "Edit names, types and properties in a side panel".

### Task 10: Speed and finish

**Files:**
- Create: `e2e/perf/{seed.ts,perf.spec.ts}`, `docs/performance.md`

- [ ] **Step 1: Write the speed test** on seeded, made-up models, against the production build.
  - 500 nodes and 1,000 edges, all visible: from response start to painted in under 200 ms; the 95th percentile frame while panning and zooming is under 20 ms.
  - 10,000 nodes and 20,000 edges: a one-node edit is accepted by the API in under 100 ms, and the model opens and pans. Record the opening time; there is no limit on it until layers arrive.
- [ ] **Step 2: Run** `npm run perf`, fix what misses, and record the numbers and the machine in `docs/performance.md`.
- [ ] **Step 3: Build a realistic 30-node made-up architecture by hand** in the running app, in both themes, at laptop and phone size. Fix everything that looks or feels off, with a test for each bug.
- [ ] **Step 4: Run** `npm run check && npm run e2e && npm run perf`. Expected: all pass.
- [ ] **Step 5: Commit** "Meet the speed targets".

### Task 11: Publish and deploy

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `.github/workflows/build.yml`, full `README.md`
- In `home-server`, on its own branch: `stacks/strata/compose.yaml` with its encrypted settings file, a Homepage card, and `docs/backups.md` plus whatever the backup script needs to dump the database

- [ ] **Step 1: Write the image.** Multi-stage on Node 24, passing `GITHUB_TOKEN` only as a build secret; runs as a non-root user. Run it locally with `--read-only --cap-drop ALL` and run the browser tests against it. Expected: all pass.
- [ ] **Step 2: Write the workflow** from `recipes/.github/workflows/build-images.yml`, for one image `ghcr.io/rudehn/strata`: lint, tests and browser tests, then amd64 and arm64 builds and the merge step. Leave out `trigger-deploy`; the server finds new builds itself.
- [ ] **Step 3: Release the design system.** Merge Task 5 and publish `@rudehn/ui` 0.10.0. That repository is private and its Actions are blocked by billing, so publish from the Mac. Confirm with the owner first. Then replace the local link with the published version and run every check again.
- [ ] **Step 4: Owner action.** Give the `strata` repository Actions read access on the settings page of each of the three `@rudehn` packages.
- [ ] **Step 5: Review the whole branch, then push and merge.** Expected: the workflow passes and `ghcr.io/rudehn/strata:sha-<7 hex>` exists.
- [ ] **Step 6: Write the stack**, modelled on `stacks/wine`: the app on the `tsdproxy` and default networks, Postgres on the default network only, health checks, read-only root, all capabilities dropped. The real hostname goes only in that private repository.
- [ ] **Step 7: Prove the backup.** Dump the database, restore it into an empty Postgres, and compare the counts.
- [ ] **Step 8: Merge the stack after the owner agrees**, because merging deploys it. Expected: both containers healthy, and the app opens over the private network from the Mac and an iPhone. If the proxy changes the `Host` header, fix the setting, not the check.
- [ ] **Step 9: Clean up.** Remove merged branches and worktrees in all three repositories.
