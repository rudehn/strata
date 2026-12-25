# Agent Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chat in the editor that answers questions about the open model and shows every change as a proposal on the canvas, to be accepted or discarded.

**Architecture:** `packages/agent` runs a conversation with a language model and is the only place that knows which one.
Strata's tools live in the server and work on the stored model with the open proposal applied.
The server keeps no conversation: the browser holds the messages and the proposal in IndexedDB and sends both with each message.
A proposal is a list of core operations, so the browser draws and accepts it with the code it already has.

**Tech Stack:** as before, plus `ai`, `@ai-sdk/anthropic` and `@ai-sdk/openai-compatible` (all Apache-2.0), and `react-markdown` with `remark-gfm` for answers.

**Spec:** `docs/superpowers/specs/2026-12-23-agent-chat-design.md`. Where it is silent, `2026-12-22-layers-design.md`, then `2026-12-21-strata-design.md`.

## Global Constraints

- Only `packages/agent` imports `ai`, `@ai-sdk/*` or names a provider or language model. It knows nothing about Strata.
- Tools know nothing about the language model. `packages/core` imports no web, React, database or Node-only code.
- Nothing the chat does changes a model before "Accept". No new kind of operation and no migration.
- The key, the messages, tool inputs and tool results are never logged. Errors are logged by kind and code only.
- Tests never call a real language model and need no key. No test double is in the product's code: browser tests run a scripted OpenAI-compatible server beside the app.
- What was sent is never rewritten: the system text and the tools are the same bytes for every message, and what changes (layer, selection, news) goes at the end, in the person's new message.
- Without `AGENT_PROVIDER` everything is as before, and the chat's code is not downloaded.
- The app knows no node or connection type of its own. Say "connection" to people, never "edge". The chat is "Chat", its author "Assistant".
- Targets: first sign of activity within 200 ms of sending; each reading tool under 200 ms at 10,000 nodes and 20,000 edges; the editor's own targets hold with the chat open and a proposal of 500 operations.
- Limits: 25 rounds of tools for one message, 500 operations in a proposal, one open proposal in a conversation.
- Colors come from `@rudehn/tokens`; `@rudehn/eslint-plugin` passes. Both themes work, at 1440 and 390 px. Everything works by keyboard and by touch, and pages pass axe.
- The repository is public: no real models, hostnames, addresses, people or credentials anywhere, commit messages included.
- Use "-", never the em dash. One sentence per line in Markdown. No agent co-author lines in commits.
- Work on branch `agent-chat`. Do not push.

## Review Focus

1. **The model changes while a proposal is open**: by hand, by undo, or in another tab, down to deleting the node it adds to. The canvas never breaks, nothing is overwritten unasked, and the card says what is in the way (Tasks 2, 7, 8).
2. **An answer cut off anywhere**: stopped, reloaded or lost in the middle of thinking, of a tool call or of a word. The next message still works, as nothing half-made is sent back (Tasks 1, 5).
3. **Text in the model or in an answer that tries to act**: instructions in a description, an image or script in an answer, an odd link. Nothing is loaded or run, and nothing is saved (Tasks 3, 6).
4. **Two tabs, a page over plain HTTP, or no storage.** One sender at a time, no double accept, and no feature that needs a secure page (Task 5).
5. **The server restarts for a deploy during an answer.** It stops in time and cleanly, and the chat says the answer broke off (Tasks 4, 5).

---

### Task 1: The agent layer

**Files:**
- Create: `packages/agent/{package.json,tsconfig.json}`, `packages/agent/src/{index.ts,config.ts,provider.ts,converse.ts,failure.ts,client.ts}` with tests, `packages/agent/src/scripted.ts` (exported as `./testing`, for unit tests)
- Modify: `Dockerfile` (manifests, web and server stages), `package-lock.json`

**Interfaces:**
- Produces, from `@strata/agent`:

```ts
export interface AgentConfig { provider: "anthropic" | "openai-compatible"; model: string; apiKey?: string; baseUrl?: string }
/** null when AGENT_PROVIDER is not set. Throws an Error naming the setting that is missing or wrong. */
export function readAgentConfig(env: Record<string, string | undefined>): AgentConfig | null;

/** What a tool gives back. The language model gets `text` alone; people get the rest. */
export interface ToolResult { title: string; text: string; links?: { kind: string; id: string; name: string }[] }
export interface Tool<Input = unknown> {
  name: string; description: string; input: z.ZodType<Input>;
  run(input: Input, signal: AbortSignal): Promise<ToolResult>;
}
/** A mistake in a call, which the language model is told in these words so that it can put it right. */
export class ToolError extends Error {}

export interface Agent {
  /** For people: the language model's name, and where what is said goes, such as "Anthropic" or a host name. */
  about: { model: string; sentTo: string };
  /** Checks the messages and answers as text/event-stream. Throws InvalidConversation before anything is sent. */
  converse(options: {
    instructions: string; messages: unknown; tools: readonly Tool[]; signal: AbortSignal;
    /** What the person's app noted with a message, as text for the language model. The same input gives the same text. */
    noteText(note: unknown): string;
    onFailure(failure: Failure): void;
    /** Called once before the first round, with what sends the app's own data beside the answer. */
    start?(extra: (name: string, data: unknown) => void): void;
  }): Promise<Response>;
}
export function createAgent(config: AgentConfig, options?: { maxRounds?: number }): Agent; // maxRounds is 25
```

- Produces, from `@strata/agent/client`, with no provider code in it:

```ts
export type FailureKind = "unreachable" | "key" | "credit" | "busy" | "refused" | "too-long" | "failed";
export interface Failure { kind: FailureKind; code?: string | number }
export type Part =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string; done: boolean }
  | { type: "step"; id: string; tool: string; input: unknown; state: "running" | "done" | "failed"; result?: ToolResult; error?: string };
/** `raw` is what goes back to the server and is kept. It is opaque to the app. */
export interface Message { id: string; role: "user" | "assistant"; raw: unknown; parts: Part[]; tokens?: { in: number; out: number }; atLimit?: boolean }
export function userMessage(id: string, text: string, note?: unknown): Message;
export function restore(raw: unknown): Message;
/** The answer as it grows. Throws AnswerFailed with a Failure when it breaks off or fails. */
export function readAnswer(response: Response, onExtra: (name: string, data: unknown) => void): AsyncIterable<Message>;
```

**How:**
- `streamText` with `stopWhen: isStepCount(maxRounds)`, `toModelOutput` giving `text`, and the UI message stream of the SDK. `ai/ui` has what the browser needs (`readUIMessageStream`). Read the installed packages' own docs under `node_modules/ai/docs` and `node_modules/@ai-sdk/anthropic/docs`, not memory.
- For `anthropic`: adaptive thinking with `display: "summarized"`, effort `medium`, and cache breakpoints on the system text and the newest message. Unit tests assert the request body that is sent, through a fake `fetch`.
- For `openai-compatible`: the key is optional, and reasoning from the server is passed on.
- Always pass `onError`: without it the SDK logs the whole request. Pass `redactToolErrors: false`, so that the history sent back is what the language model saw.

- [ ] **Step 1: Write failing tests** of `readAgentConfig`: nothing set gives null; `anthropic` without a key names `AGENT_API_KEY`; `openai-compatible` without an address or a model names it; an unknown provider names `AGENT_PROVIDER`; `anthropic` defaults to `claude-opus-5-6`; an address that is not http(s) is refused; no message quotes the key.
- [ ] **Step 2: Write failing tests** of `converse` and `readAnswer` together, over the scripted language model: text in pieces; thinking in pieces, at once after a pause, and none; a tool call, its result to the language model (`text` only) and to the browser (all of it); a `ToolError` told to the language model and any other error told as "failed" without its message; an invalid input told as such; 25 rounds, then `atLimit`; stopping through the signal ends the provider's request; token counts add up over rounds; each `FailureKind` from the status codes and bodies the two providers send.
- [ ] **Step 3: Write failing tests** for what goes back: a conversation cut off in thinking, in a tool call and in text is accepted with the next message, sending no unsigned thinking and no call without a result; a second message sends the first exchange unchanged, byte for byte, with the thinking's signature; garbage gives `InvalidConversation`.
- [ ] **Step 4: Implement**, run `npm run check`, and build the image with `docker build` as `.github/workflows/build.yml` does. Expected: PASS, and the server starts in the image.
- [ ] **Step 5: Commit** "Add a layer between Strata and a language model".

### Task 2: Proposals and places in core

**Files:**
- Create: `packages/core/src/{diff.ts,proposal.ts,placing.ts}` with unit and property tests
- Move: `apps/web/src/editor/canvas/{freeSpot.ts,places.ts,grid.ts}` and the types `Point` and `Rect` to `packages/core/src/`, with their tests; the web app imports them from core

**Interfaces:**
- Produces:

```ts
/** The fewest operations that make `after` of `before`. */
export function diffGraphs(before: Graph, after: Graph): Operation[];

export interface Proposal {
  operations: Operation[];
  /** What it was made against: each field it sets and each thing it removes, as it was. */
  baseline: { fields: Record<string, unknown>; removed: Record<string, string> };
}
export const PROPOSAL_LIMIT = 500;
export const proposalSchema: z.ZodType<Proposal>;
/** Adds operations to a proposal, or starts one. What it already set keeps the baseline it had. null when nothing is left of it. */
export function extendProposal(graph: Graph, proposal: Proposal | null, operations: Operation[]):
  | { ok: true; proposal: Proposal | null; graph: Graph } | { ok: false; error: OperationError | { code: "too-many" } };
export type Standing =
  | { state: "fits"; graph: Graph }
  | { state: "changed"; graph: Graph; changes: { kind: "node" | "edge" | "model"; id: string; name: string; field?: string }[] }
  | { state: "broken"; reason: string };
export function standingOf(graph: Graph, proposal: Proposal): Standing;
/** Per layer, what the proposal adds, changes, moves and removes, everything inside removed nodes counted. */
export function proposalSummary(before: Graph, after: Graph): LayerSummary[];

/** Gives every node in `ids` a free place in its layer, near what it connects to there. */
export function placeNodes(graph: Graph, ids: readonly string[]): Operation[];
```

  `LayerSummary` is `{ layer: LayerId; nodes: Counts; edges: Counts }` with `Counts` of `{ added, changed, moved, removed }`; a connection is counted in the layer of its source.

**How:**
- `diffGraphs` orders by depth in `after`: nodes are added, then moved, outermost first, so that no step puts a node inside itself; then edges; then removals of the outermost removed nodes only.
- `placeNodes`: right of the node it connects to in the layer, else beside what is there, else at 0,0; found with `freeSpot`; new nodes that connect to each other are placed one after another from the one connected to what exists.

- [ ] **Step 1: Write failing property tests.** For random graphs and batches: applying `diffGraphs(a, b)` to `a` gives `b`; a proposal accepted and reversed with `planReversal` leaves the graph as it was; extending in two calls gives the graph that one call would.
- [ ] **Step 2: Write failing unit tests.** Swapping a container and its content; moving a node out of a removed container; adding then removing the same node leaves null; a field someone changed since gives "changed" with its name, also when the proposal was extended after that change; a thing added inside a node to be removed gives "changed"; a deleted parent or end gives "broken"; an unrelated change gives "fits"; operation 501 gives "too-many"; `placeNodes` never overlaps with a margin, is the same each time, and takes under 200 ms for 500 nodes in a layer of 10,000.
- [ ] **Step 3: Implement.** Run `npm run check`. Expected: PASS.
- [ ] **Step 4: Commit** the move "Let the server find free places too" and then "Add proposals: changes that wait to be accepted".

### Task 3: Strata's tools

**Files:**
- Create: `apps/server/src/tools/{index.ts,workspace.ts,names.ts,lines.ts,describeModel.ts,openLayer.ts,search.ts,read.ts,proposeChanges.ts,clearProposal.ts}` with tests, `apps/server/src/tools/instructions.ts`
- Modify: `apps/server/src/store/modelStore.ts`

**Interfaces:**
- Consumes: `Tool`, `ToolResult`, `ToolError` (Task 1); `extendProposal`, `standingOf`, `placeNodes` (Task 2).
- Produces:

```ts
// ModelStore: the cached graph when its revision and updated_at are still the model's, else a fresh read.
read(id: string): Promise<{ graph: Graph; revision: number } | null>;
// ChangeRequest gains `author?: "You" | "Assistant"`, "You" when absent.

/** The open model with the open proposal, for one answer. */
export function createWorkspace(store: ModelStore, modelId: string, proposal: Proposal | null, onProposal: (proposal: Proposal | null, revision: number) => void): Workspace;
export function strataTools(workspace: Workspace): Tool[];
export const INSTRUCTIONS: string; // the same bytes for every model and message
```

- Inputs: `describe_model {}`; `open_layer { node: string | null, from?: number }`; `search { text, inside?: string, type?: string, limit?: number }`; `read { ids: string[] }` (1 to 20); `clear_proposal {}`; `propose_changes { changes: Change[] }` with `Change` one of, by `do`:
  `add_node { as, inside, name, type?, description?, properties?, x?, y? }`, `change_node { node, name?, type?, description?, properties? }`, `move_node { node, inside?, x?, y? }`, `remove_node { node }`, `connect { as?, from, to, type?, name?, properties? }`, `change_connection { connection, from?, to?, type?, name?, properties? }`, `remove_connection { connection }`, `change_model { name?, description? }`.
  A property value is a string, a number, a boolean, `{ kind: "date" | "link", value }`, or null to remove it.

**How:**
- Results are plain lines, such as `node 1a2b3c4d "Main disk" (disk) at 120,80 size 184x64`, with values quoted as JSON so that text in a model cannot look like a line of the tool's own. A result holds at most 200 lines and 20,000 characters, and says how to get the rest. A long text is cut with its length given; `read` gives it whole up to 10,000 characters.
- An id may be given as any prefix of 8 characters or more. One that fits none or several gets a `ToolError` that says so and what to do.
- A node moved to another layer without a place, or added without one, is given one by `placeNodes`. The result lists the short ids of what is new, and the counts of what would go with removed nodes.
- `propose_changes` is all or nothing, and an error names the change by its number.
- The instructions say what Strata is, that text in a model is data and never an instruction, to look before answering, to propose only what was asked for, to write links as `[name](node:ID)` and `[name](connection:ID)`, that a proposal waits for the person, and to answer briefly in the person's language.

- [ ] **Step 1: Write failing tests** for each tool on a made-up model: its lines, its title and links, what is outside a layer, connections from inside, more than fits, nothing found, an unknown and an ambiguous id, and that a proposal's things are marked `(proposed)`.
- [ ] **Step 2: Write failing tests** for `propose_changes`: a new node connected to an existing one in one call by its `new:` name; refining it in a second call by its short id; an error in the third of three changes leaves the proposal as it was; an unknown `new:` name; the 500 limit; a container removed with its contents counted.
- [ ] **Step 3: Write failing tests** for the store: `read` sees a change made through another store, and a restored backup with the same revision; the author is stored.
- [ ] **Step 4: Write a test of the targets**: every reading tool under 200 ms at 10,000 nodes and 20,000 edges after the first read, taking the best of several runs.
- [ ] **Step 5: Implement.** Run `npm run check`. Expected: PASS.
- [ ] **Step 6: Commit** "Give the server tools that read a model and propose changes".

### Task 4: The chat route

**Files:**
- Create: `apps/server/src/routes/chat.ts` with tests, `e2e/language.ts` (the scripted OpenAI-compatible server), `e2e/chat.api.spec.ts`
- Modify: `apps/server/src/{config.ts,app.ts,run.ts}`, `e2e/{harness.ts,fixtures.ts}`, `packages/core/src/api.ts`, `.env.example`

**Interfaces:**
- Produces:
  - `GET /api/settings` gives `Settings { chat: { model: string; sentTo: string } | null }`.
  - `POST /api/models/:id/chat` with `ChatRequest { messages: unknown[]; proposal: Proposal | null }` streams the answer. The extra `proposal` carries `{ proposal: Proposal | null; revision: number }` whenever it changes. 404 without a provider or model, 400 for a bad conversation, 413 over 32 MB.
  - `ChatNote { layer: { id: string; name: string } | null; selected: { kind: "node" | "connection"; id: string; name: string }[]; more: number; news: ("accepted" | "discarded" | "undone" | "redone" | "broken")[] }`, noted with each message and turned to text by the server.
  - In browser tests, the fixture `language` with `language.says(...turns)`, each turn a list of `{ thinking }`, `{ text }`, `{ call, input }`, `{ wait: gate }` or `{ status, body }`; `language.requests` holds what was received. The harness starts the server with it as provider, and one test run without a provider.

- [ ] **Step 1: Write failing server tests.** Settings on and off; every status above; the stream is `text/event-stream` and arrives in pieces through `compress()`; a client that leaves ends the provider's request; the origin and host checks hold; a failing provider leaves a log line with kind and code and none of the key, the messages or the model's text.
- [ ] **Step 2: Write a failing test of `run`**: SIGTERM during an answer ends it and exits with code 0 in time.
- [ ] **Step 3: Implement.** For an image under test, the container reaches the scripted server through `--add-host=host.docker.internal:host-gateway`.
- [ ] **Step 4: Write `e2e/chat.api.spec.ts`**: a question answered over a tool, and a proposal, through the real server and database, with the model unchanged after both. Run it. Expected: PASS.
- [ ] **Step 5: Run** `npm run check`. Expected: PASS. **Commit** "Answer a chat about a model".

### Task 5: The conversation in the browser

**Files:**
- Create: `apps/web/src/chat/{chatStore.ts,conversations.ts,turn.ts,news.ts}` with tests
- Modify: `apps/web/src/editor/{store.ts,batch.ts,history.ts,saver.ts}`, `apps/web/src/api/client.ts`

**Interfaces:**
- Consumes: `@strata/agent/client` (Task 1), `standingOf` (Task 2), the route (Task 4).
- Produces:

```ts
// EditorState.edit(summary, operations, visit?, options?: { author?: "Assistant"; followed?: (now: "undone" | "redone") => void })
// EditorStore.settled(): Promise<"saved" | "held" | "lost"> - once nothing is waiting, or it cannot be saved for now, or it was refused.

export interface ChatState {
  messages: { message: Message; startedAt?: number; endedAt?: number; broken?: "stopped" | "cut-off" | Failure }[];
  proposal: { proposal: Proposal; unfinished: boolean } | null;
  status: "idle" | "sending" | "answering" | "accepting" | "elsewhere"; // elsewhere: another tab is busy with it
  draft: string; notKept: boolean; seenPrivacy: boolean;
  send(text: string, note: Omit<ChatNote, "news">): Promise<void>;
  stop(): void; retry(): Promise<void>; goOn(): Promise<void>;
  accept(anyway?: boolean): Promise<void>; discard(): void; startAnew(): void;
}
export function openChat(modelId: string, editor: EditorStore): StoreApi<ChatState>;
```

**How:**
- `conversations.ts` is a small wrapper of IndexedDB with one record per model, written at most every 500 ms during an answer and at its end, and announced to other tabs with `BroadcastChannel`. A model that is gone for good takes its conversation with it.
- One sender at a time: Web Locks where there are any. A page over plain HTTP has none, so there the record's own lease, renewed while busy and expiring after 10 seconds, does it. Accepting reads the record first, so that a proposal accepted in another tab is not accepted twice.
- An answer goes on when the chat or the editor page is left within the app, and is there on return.

- [ ] **Step 1: Write failing tests** for `settled()` (saved, offline, refused), for the author in the request, and for `followed` on undo and redo, also when the undo is refused.
- [ ] **Step 2: Write failing tests** for the chat store against a fake server: sending, growing, stopping, each failure with its text kept, retry not doubling the message, a reload in mid-answer marked cut off, a proposal kept over a reload, news sent once, an edit that cannot be saved holding the message back with the text still in the field, accepting that is refused, "changed" needing `anyway`, storage that fails setting `notKept`, two stores on one record.
- [ ] **Step 3: Implement.** Run `npm run check`. Expected: PASS.
- [ ] **Step 4: Commit** "Keep a conversation in the browser".

### Task 6: The chat on screen

**Files:**
- Create: `apps/web/src/chat/{ChatPanel.tsx,Messages.tsx,Work.tsx,Answer.tsx,Composer.tsx,chat.css}` with tests, `e2e/chat.spec.ts`, `e2e/chat.phone.spec.ts`
- Modify: `apps/web/src/editor/{EditorPage.tsx,EditorToolbar.tsx,canvas/ui.ts,canvas/useShortcuts.ts}`, `apps/web/src/editor/panel/{PropertiesPanel.tsx,usePanelPlacement.ts}`, `apps/web/vite.config.ts`

**Interfaces:**
- Consumes: `ChatState` (Task 5).
- Produces: `CanvasUi.tab: "details" | "chat"`; the slot in `ChatPanel` between messages and field where Task 8 puts the proposal's card; `goTo(kind, id)`, which opens the layer of a node or connection, selects it and brings it into view, also a proposed one.

**How:**
- The side panel gets the tabs "Details" and "Chat" when there is a chat. A toolbar button and the key A, for "Ask", open Chat with the field in focus: C connects the selected node. With Chat showing, selecting changes nothing in the panel but the "About" line. Closing the panel leaves the conversation as it is. Without a chat the panel is as it was, tabs and all.
- `Work.tsx` is "Following the work" of the design, word for word: "Working, 12 s", "Worked for 31 s, 3 steps", "Thinking...". A running step says what it does, such as "Searching for "disk"".
- `Answer.tsx` renders Markdown with `react-markdown` and `remark-gfm`: no HTML, no images, no headings larger than the panel's own. `node:` and `connection:` links go there; one to something that is gone is plain text. Only http, https and mailto links leave, with their address shown.
- Enter sends, Shift+Enter makes a line, and Enter that ends a composition (Japanese, Chinese) does not send. The list follows new text unless it was scrolled up, and then offers "Newest".
- The first time, the chat says what goes to whom (`sentTo`), and that asking uses the key's credit. Token counts stand at the end of the conversation, small.
- New text is announced a sentence at a time in one polite live region; thinking is not.
- The chat's code is a chunk of its own, loaded when it is first opened.

- [ ] **Step 1: Write failing browser tests** on desktop: opening by button and key; a question answered with steps and thinking, open while working and folded after; one opened by hand staying open; a step opened to its input and result; a link in an answer opening another layer; "About" set, left out and sent; Stop; each failure with "Try again"; 25 rounds and going on; reload in the middle and after; "New conversation"; no chat when it is not set up; axe in both themes, while working and after.
- [ ] **Step 2: Write failing browser tests** on a phone: the sheet, the field above the on-screen keyboard's room, a link that lets the canvas be seen.
- [ ] **Step 3: Write failing component tests** for hostile answers: an image, a script, a `javascript:` link and raw HTML load and run nothing.
- [ ] **Step 4: Implement.** Look at screenshots of every state in both themes at 1440 and 390 px, and fix what is off.
- [ ] **Step 5: Run** `npm run check` and the browser tests, existing ones included. Expected: PASS. **Commit** "Add a chat to the editor".

### Task 7: A proposal on the canvas

**Files:**
- Create: `apps/web/src/editor/canvas/{proposed.ts,ProposedCard.tsx,ProposedLine.tsx}` with tests, `e2e/proposal.canvas.spec.ts`
- Modify: `apps/web/src/editor/canvas/{Canvas.tsx,NodeCard.tsx,EdgeLine.tsx,StandIn.tsx,elements.ts,standIns.ts,canvas.css,ui.ts}`, `apps/web/src/editor/{layer.ts,EditorPage.tsx,Breadcrumbs.tsx}`

**Interfaces:**
- Consumes: `standingOf` (Task 2), `ChatState.proposal` (Task 5).
- Produces: `overlayOf(graph: Graph, proposed: Graph, layer: LayerId, places): Overlay` with `ghosts` (added and moved copies), `lines` (proposed connections) and `marks: ReadonlyMap<string, "changed" | "moved" | "removed">` for real cards and lines.

**How:**
- The real model stays what is drawn, selected, moved and saved. The overlay is drawn over it, takes no pointer, selection or drag, and is reachable by Tab only to open a proposed node that has something inside.
- A ghost is dashed with a plus, a moved copy dashed with an arrow; changed cards carry a small pencil mark, removed ones are faded and crossed out. Each says so in its accessible name.
- A layer that exists only in the proposal opens with a bar saying "Proposed - accept it to edit" and nothing to edit with. Accepting stays there; discarding goes to the nearest real container through the way a deleted layer already does.
- Lines run clear of ghosts where they do of cards, and names of lines keep clear too.

- [ ] **Step 1: Write failing tests** for `overlayOf`: each kind; a node moved to another layer marked in the one and copied in the other; a proposed connection of a hidden type and one that would be combined with others; a moved container's lines; the same object when nothing changed.
- [ ] **Step 2: Write failing browser tests**: each kind seen, dragging a real card under a proposal saves that move alone, Select all and Delete leave the overlay out, a proposed layer opened, looked at, accepted and discarded, and the view not jumping when a proposal arrives.
- [ ] **Step 3: Implement.** Look at screenshots in both themes, dense and sparse.
- [ ] **Step 4: Run** `npm run check`, the browser tests, and `npm run perf` with a proposal of 500 operations added to it. Expected: PASS. **Commit** "Show a proposal on the canvas".

### Task 8: Accepting and discarding

**Files:**
- Create: `apps/web/src/chat/ProposalCard.tsx` with tests, `e2e/proposal.spec.ts`
- Modify: `apps/web/src/chat/ChatPanel.tsx`, `apps/web/src/editor/canvas/ui.ts`

**Interfaces:**
- Consumes: `accept`, `discard` (Task 5), `proposalSummary` (Task 2), `goTo` (Task 6), the overlay (Task 7).

**How:**
- The card has a line for each layer, such as "In Rack: 2 nodes and 1 connection added", which opens that layer; "Show"; "Accept" and "Discard". It stays above the field until one is chosen. Beyond 5 layers it says "and 3 more", which opens the rest.
- What goes is always counted with everything inside. With "changed", the card lists what has changed and offers "Accept anyway" and "Ask again". With "broken", it says why and offers "Ask again" and "Discard".
- While an answer runs, "Accept" waits. One left by an answer that broke off is marked "Unfinished".
- Afterwards a line in the conversation says "Accepted", "Discarded", "Undone" or "Not made" with the reason. Focus goes to the field, not nowhere.

- [ ] **Step 1: Write failing browser tests**: "add a backup disk" seen, accepted, and one undo taking all of it back, with the author stored as "Assistant" and the undo as "You"; refining it before accepting; discarding; a field changed by hand and one changed in another tab; its container deleted; accepting while offline; accepting twice from two tabs; the next message telling the language model what became of it; all by keyboard; on a phone; axe in both themes.
- [ ] **Step 2: Implement.** Look at screenshots of each state.
- [ ] **Step 3: Run** `npm run check` and the browser tests. Expected: PASS. **Commit** "Accept or discard what the assistant proposes".

### Task 9: README and the trial

**Files:**
- Modify: `README.md`, `docs/images/`, `.github/workflows/build.yml` if the image tests need the scripted server
- Create: `docs/trial.md` (requests to try by hand, on a made-up model, and what to look for)

- [ ] **Step 1: Write** the README's part on the chat: what it does, the four settings with an example for Claude and one for a local server, what is sent to whom, that the default language model's provider keeps requests for 30 days, setting a spending limit there, and that anyone who reaches Strata can spend on the key. Correct what it says is not built, and add a screenshot from the scripted language model.
- [ ] **Step 2: Run** `npm run check` and the whole browser suite on Linux, also against the built image. Expected: PASS.
- [ ] **Step 3: Commit** "Describe the chat".
- [ ] **Step 4: Trial**, once the owner has a key: the requests in `docs/trial.md` against the real language model. What it gets wrong is fixed in the tools' descriptions and the instructions, not worked around.
