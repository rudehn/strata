# Clear Lines Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A canvas whose lines say what they stand for, look like their kind, and never seem to join what they do not.

**Architecture:** `packages/core` decides what is true of a layer: what each line stands for, what is left out, what is folded, and which look a connection has.
The web app turns that into words, paths and places with pure functions, which the canvas draws.
A connection gains two fields, `color` and `pattern`, which travel through the operations, undo and storage that exist.

**Tech Stack:** as before. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-clear-lines-design.md`. Where it is silent, `2026-12-22-layers-design.md`, then `2026-12-21-strata-design.md`.

## Global Constraints

- Rules use only what is inside what, the connections, the types and names people typed, where cards are, and the room there is. No rule, word or style looks for a particular type, name or subject.
- Every edit to a model is one batch of core operations, so that it is one undo. No new operation or API route, and no numbered migration.
- The previous server (`519d339`) must start and work on a database this one has used, and must not lose what this one saved.
- `packages/core` imports no web, React, database or Node-only code.
- Say "connection" to people, never "edge". Code and API keep "edge".
- The same layer always gives the same lines, names and places, also after a reload.
- Targets: 500 cards open in under 200 ms, with smooth panning and a drag that keeps up, in a model of 10,000 nodes and 20,000 edges.
- In a loose layer of 50 cards and 100 random connections, at most 30 in 100 lines pass under a card, as a mean over 20 layers. Loose means cards of 184 by 64 px on random places of a grid of 400 by 256 px, half of them empty. In a tidy tree none does.
- In a tighter layer more lines pass under cards, up to about 80 in 100 when the cards stand side by side with no place empty. There the gaps, not the bends, keep a line from being mistaken for a connection.
- Colors come from `@rudehn/tokens`; `@rudehn/eslint-plugin` passes. A line's color has a contrast of at least 3 to 1 with the canvas. Color is never the only sign.
- Both themes work, at 1440 and 390 px. Everything works by keyboard and by touch, and pages pass axe.
- The repository is public: no real models, hostnames, addresses or people anywhere, commit messages included. Test models are made up.
- Use "-", never the em dash. One sentence per line in Markdown. No agent co-author lines in commits.
- Work on branch `clear-lines`, which starts by merging `small-batch`. Do not push.

## Review Focus

1. **Going back a version** after someone chose colors, and an old tab saving to the new server. Nothing is refused or lost (Task 1).
2. **Text people typed is long, odd or alike:** a type of 60 letters, a name equal to its type, right-to-left text, the same name at both ends. The line stays readable and says nothing false (Task 2).
3. **The person is working while the picture changes:** dragging a card, typing a name, or an edit that makes a card join or leave "17 more". What has the focus or the selection stays, or moves to what now stands for it (Tasks 3, 5).
4. **Small screens and touch:** the panel as a sheet, the "7 inside" button on a card that can also be dragged, notes over the canvas at 390 px (Tasks 5, 6).
5. **Everything at once:** a line that is selected, bent, folded and partly hidden, in the dark theme (Task 4).

---

### Task 1: A connection's color and pattern

**Files:**
- Modify: `packages/core/src/{schema.ts,testFixtures.ts,index.ts}`, `apps/server/src/db/{migrate.ts,schema.ts}`, `apps/server/src/store/modelStore.ts`, and wherever a `GraphEdge` is made
- Create: `packages/core/src/looks.ts`, `apps/server/src/db/addedColumns.ts`, with tests

**Interfaces:**
- Produces:

```ts
export const EDGE_COLORS = ["gray", "teal", "orange", "violet", "pink", "amber", "green", "red"] as const;
export const EDGE_PATTERNS = ["solid", "dashed", "dotted", "dash-dot", "long-dashed"] as const;
export type EdgeColor = (typeof EDGE_COLORS)[number];
export type EdgePattern = (typeof EDGE_PATTERNS)[number];
// GraphEdge gains: color: EdgeColor | null; pattern: EdgePattern | null;  (null is automatic)

export interface Look { color: EdgeColor; pattern: EdgePattern }
export const PLAIN: Look; // gray, solid
export interface TypeRank { type: string; count: number; look: Look }
/** The model's types of connection, the most used first, then by name, "" last. */
export function rankTypes(edges: Iterable<GraphEdge>): TypeRank[];
export function lookOf(edge: GraphEdge, ranks: ReadonlyMap<string, TypeRank>): Look;
/** The look of a line; "double" when its connections differ in type or in look. */
export function lineLook(edges: readonly GraphEdge[], ranks: ReadonlyMap<string, TypeRank>): Look | "double";

// apps/server/src/db/addedColumns.ts, run by migrate() after the migrator:
export async function addColumns(db: Kysely<Database>): Promise<void>;
```

**How:**
- In the request schema both fields are `.nullable().default(null)`, so a request without them is automatic. What the server sends always has them.
- `addColumns` looks first whether `edges.color` and `edges.pattern` exist, and only then alters the table with `add column if not exists ... text`, so an ordinary start takes no lock.
  Unlike the statistics step it is not skipped: the server needs the columns, so it waits for whoever has the table, such as a backup, and says so in the log.
- `saveEdges` also overwrites both on conflict. A value the server does not know, as a later version might save, is read as null.

- [ ] **Step 1: Write failing core tests.** Six types give five looks in the design's order and the sixth `PLAIN`; one type alone gives `PLAIN`; ties go by name; "" never gets a look; a chosen color with an automatic pattern keeps the type's pattern; six of one type with one red are `"double"`; two `PLAIN` types in one line are `"double"`. The property tests of applying and reversing cover both fields.
- [ ] **Step 2: Write failing server tests.** A database of the previous server gets the columns, and its rows are unchanged; two servers starting at once both start; a start behind a running `pg_dump` waits and both succeed; the statement the previous server saves with leaves a color as it was; an `addEdge` without the fields is saved as automatic; duplicating a model keeps both.
- [ ] **Step 3: Implement.** Run `npm run check`. Expected: PASS.
- [ ] **Step 4: Prove the way back.** With the published image of `519d339`, start on a database this server has written colors to, rename a connection, and start this one again. The color is still there. Write what was done in the report.
- [ ] **Step 5: Commit** "Save a color and a pattern with each connection".

### Task 2: What a line says

**Files:**
- Create: `apps/web/src/editor/canvas/lineWords.ts` with tests
- Modify: `apps/web/src/editor/canvas/{elements.ts,labels.ts,useLabels.ts,EdgeLine.tsx,canvas.css}`, `apps/web/src/editor/panel/PropertiesPanel.tsx`

**Interfaces:**
- Produces:

```ts
export interface LineWords {
  /** "Cable", "wi-fi ×6, cable" or "7 connections"; "" when there is nothing to say. */
  main: string;
  /** "to Hue Bridge", "from proxy", "proxy to web", or "". */
  ends: string;
  /** Whether `main` is a name or a count, which get a place before a type does. */
  named: boolean;
  /** What pointing, focus and selecting show, and a screen reader is told. */
  whole: { main: string; ends: string };
}
export function lineWords(graph: Graph, line: LayerLine): LineWords;
// Label gains `ends: boolean`: whether the second row has room.
```

**How:**
- `whole.main` lists every type and, for one connection, its name and type: "Fiber (cable)", or once when they are the same but for case. `whole.ends` gives where a deeper end is within its card, such as "Rack / Switch / Port 1".
- `placeLabels` puts names and counts first, then types. For each it tries both rows, then the first alone, then cuts the text. The second row is 10.5 px, muted, and 31 px high with the first.

- [ ] **Step 1: Write failing unit tests** for each rule of "What a line says" in the design, among them: "calls, loads" for one of each; three types give "a ×3, b ×2 and 4 others"; none typed gives "7 connections"; a shared deeper end is named and one that differs is not; an unnamed end is left out; no name and no type gives nothing.
- [ ] **Step 2: Write failing browser tests** on a made-up model: a port joined to one of a group's things says so; pointing at a line shows its whole text, and so does focus.
- [ ] **Step 3: Implement.** Run `npm run check` and the browser tests of the canvas and layers. Look at both themes.
- [ ] **Step 4: Commit** "Say on every line what it stands for".

### Task 3: Lines and cards

**Files:**
- Create: `apps/web/src/editor/canvas/routes.ts` with unit and property tests
- Modify: `apps/web/src/editor/canvas/{edgePaths.ts,elements.ts,useLabels.ts,EdgeLine.tsx,Canvas.tsx}`, `e2e/perf`

**Interfaces:**
- Produces:

```ts
export interface Route {
  /** How far the middle is pushed aside, on top of what keeps lines between the same cards apart. */
  bend: number;
  /** The parts to leave out, from 0 to 1 along the line, where it passes under a card. */
  gaps: readonly (readonly [number, number])[];
}
/** For each line, by id. Cards are looked up in a grid, so that only those near a line are tried. */
export function routeLines(lines: readonly LineEnds[], cards: ReadonlyMap<string, Rect>, only?: ReadonlySet<string>): Map<string, Route>;
```

**How:**
- A line that comes within 12 px of a card it does not touch tries bends to both sides, 12 px more each time and the smaller first, up to the least of a third of its length and 240 px. The first that is clear is taken.
- Otherwise it is straight, with a gap from 9 px before each card in its way to 9 px after.
- Lines between the same two cards pass their middle far enough apart for two rows of text.
- Worked out for lines in view, and kept until a card near them moves. While a card is dragged its own lines are straight and the rest stay as they were.
- Selected, focused or pointed at, a line is drawn whole and in front of the cards. Its text and arrowhead do not move.
- A gap is made with separate pieces of path, not a mask, so that a pattern of dashes goes on evenly. The part that takes the pointer stays whole.

- [ ] **Step 1: Write failing property tests.** On random layers: no drawn piece comes within 8 px of a card it does not touch; the result does not depend on the order of lines or cards; the same input gives the same output; a tidy tree has no gaps; a loose layer (see Global Constraints) of 50 cards and 100 random connections has gaps in at most 30 in 100 lines, as a mean over 20 seeds; in loose and tight layers alike, bending leaves fewer lines with gaps than straight lines would have.
- [ ] **Step 2: Write failing browser tests.** A line past a card in its way bends; a line that cannot has a gap on both sides, and is whole when focused; dragging a card and letting go settles its lines; the picture is the same after a reload.
- [ ] **Step 3: Implement**, and add routing to the performance run: a layer of 500 cards and 1,000 lines. Run `npm run check`, the browser tests and `npm run perf`. Expected: PASS, but for the known miss on opening a 10,000-node model from its address.
- [ ] **Step 4: Commit** "Keep lines clear of cards they do not join".

### Task 4: Looks on the canvas and in the panel

**Files:**
- Create: `apps/web/src/editor/canvas/looks.css`, `apps/web/src/editor/LookSample.tsx`, `apps/web/src/editor/panel/LookFields.tsx`, with tests
- Modify: `apps/web/src/editor/canvas/{elements.ts,EdgeLine.tsx,canvas.css}`, `apps/web/src/editor/{ConnectionTypes.tsx,actions.ts}`, `apps/web/src/editor/panel/PropertiesPanel.tsx`

**Interfaces:**
- Consumes: `rankTypes`, `lookOf`, `lineLook` (Task 1); `Route` (Task 3).
- Produces: `setLook(store, edgeIds, part: { color?: EdgeColor | null; pattern?: EdgePattern | null })`, one batch; `<LookSample look={Look | "double"} />`.

**How:**
- Colors: teal `--chart-3`, orange `--chart-2`, violet `--chart-7`, pink `--chart-5`, amber `--chart-4`, green `--chart-6`, red `--chart-8`, gray `--gray-9`.
- Patterns as dash arrays: dashed `7 4`, dotted `1.5 4`, dash-dot `10 3 2 3`, long-dashed `14 4`. A line with a look is 1.9 px wide, a plain one 1.25, and a double line two of 1.25 with 2 between.
- Selected is blue and wider, and keeps its pattern. The arrowhead has the line's color.
- "Color" and "Pattern" are choices in the panel, each option with its sample, the first "Automatic" with the look that gives now. They show for one connection and for several, with "Mixed" where they differ. With nodes also selected they are not shown.
- The "Connections" list is in order of use, as `rankTypes` gives it, each with its sample.

- [ ] **Step 1: Write failing tests.** Choosing a color for a line of seven sets all seven and one undo takes it back; "Automatic" makes it null; a chosen look survives a reload and a change of type; every color has a contrast of 3 to 1 in both themes, read from the page; the list shows each type's look.
- [ ] **Step 2: Implement.** Run `npm run check` and the browser tests. Look at all looks, selected and not, in both themes, at 1440 and 390 px.
- [ ] **Step 3: Commit** "Let connections be told apart by color and pattern".

### Task 5: What is outside, and what is left out

**Files:**
- Modify: `packages/core/src/layers.ts`, `apps/web/src/editor/canvas/{standIns.ts,elements.ts,StandIn.tsx,Canvas.tsx,ui.ts,canvas.css}`, `apps/web/src/editor/panel/PropertiesPanel.tsx`
- Create: `apps/web/src/editor/canvas/{MoreCard.tsx,LayerNotes.tsx}`, with tests

**Interfaces:**
- Produces:

```ts
// LayerView gains:
/** Connections of the open node itself to what is outside it, hidden types left out. */
own: readonly GraphEdge[];
/** Cards that stand for the rest of what is outside on one side. Lines may end at their ids. */
more: readonly { id: "more:left" | "more:right"; nodes: readonly GraphNode[] }[];
/** The side each stand-in is on. */
sideOf: ReadonlyMap<string, "left" | "right">;
```

**How:**
- The side: left when more of its connections lead into the layer than out of it, else right. Hidden types do not count, as today.
- Folding happens in `layerView`, so that lines, names, the panel and "From inside" agree. Ids of real nodes are UUIDs, so `more:` clashes with none.
- A folded node behaves as a shown stand-in does: a search result or a row for the node goes to the node's own layer, where it is never folded.
- A connection that the open layer draws into a "more" card is shown there, by selecting that line, and its row in the panel's list is brought into view, marked, and focused where the keyboard led there.
  From the list of that line, a row goes on to where the connection is drawn alone.
  If what has the focus is folded away, the focus goes to the "more" card.
- `LayerNotes` is at the top left of the canvas, over it but never over the breadcrumbs, and opening a layer leaves room for it. It holds "3 connections of Tray itself are not shown here", which lists them in the panel, and "wi-fi hidden" or "a, b and 12 more hidden" with "Show all".

- [ ] **Step 1: Write failing core tests.** One line back does not move a card across; 12 on a side are all shown and 13 give 11 and "2 more"; ties go by name; the open node is never folded; every connection drawn before folding is in exactly one line after it; `own` leaves out hidden types and connections to what is inside.
- [ ] **Step 2: Write failing browser tests.** Opening a node with three connections of its own says so, and the list goes to each; a hidden type is named, and "Show all" brings it back and moves the focus sensibly; "17 more" lists its connections; stand-ins have no grabbing hand.
- [ ] **Step 3: Implement.** Run `npm run check` and the browser tests, axe included, at both sizes.
- [ ] **Step 4: Commit** "Say what a layer leaves out".

### Task 6: Opening a layer, and everything in plain sight

**Files:**
- Modify: `apps/web/src/editor/canvas/{opening.ts,fit.ts,Canvas.tsx,NodeCard.tsx,freeSpot.ts,commands.ts,useShortcuts.ts}`, `apps/web/src/editor/{EditorToolbar.tsx,ConnectionTypes.tsx,actions.ts}`, `apps/web/src/editor/panel/PropertiesPanel.tsx`, `packages/core/src/search.ts`, `README.md`
- Create: `apps/web/src/editor/KeysDialog.tsx`, `apps/web/src/editor/keys.ts`, with tests

**Interfaces:**
- Consumes: `Route` (Task 3); `LayerNotes` (Task 5).
- Produces: `keys.ts` holds every shortcut once, as `{ id, keys, says }`, for menus, tooltips and the dialog; `openingViewport(nodes, size)` as before, with one rule for every screen; `swapEnds(store, id)`.

**How:**
- `READABLE` is 0.5 on every screen. All, else what is inside, else zoom 0.75 on the card nearest the middle of what is inside.
- The room is that after the panel has closed or opened. The bug: a layer opened from a selected node leaves room for the panel that has just gone.
- Everything in "In plain sight" of the design. "7 inside" is a real button with a target of at least 24 px, 44 for touch. A drag that starts on it moves the card.
- `fold` in search matches a word written with or without a hyphen, in the text and in the query, and `matchRanges` marks what was matched.

- [ ] **Step 1: Reproduce the opening bug** in a browser test: open a node with the panel showing, and compare the zoom with that of "Zoom to fit". Expected: FAIL.
- [ ] **Step 2: Write failing tests** for each line of "Opening a layer" and "In plain sight", among them: a new connection is selected and its name has the focus as today's rules allow; swapping the ends of a loop is not offered; a list of 20 types is cut through its last row at 700 px high; `?` in a field is a question mark; "wifi" finds "wi-fi" and the other way around; a new node is not put on a line when there is room beside it.
- [ ] **Step 3: Implement.** Run `npm run check` and the browser tests.
- [ ] **Step 4: Commit** the bug's fix "Open a layer at the size it has room for", and then "Put common actions in plain sight".

### Task 7: The whole of it

**Files:**
- Create: `e2e/clear-lines.review.spec.ts`
- Modify: what the look finds, `README.md`, the design's status

- [ ] **Step 1: Try the general models** the design names: a software system with many types, a tree, a dense graph without layers, one node joined to 200, seven levels, and one without names or types. Keep each as a made-up fixture, with a test that no text overlaps a card or another text, and that no console error appears.
- [ ] **Step 2: Look** at each at 1440 and 390 px in both themes, by mouse, keyboard and touch. Fix what looks off, and say in the report what was found.
- [ ] **Step 3: Run everything:** `npm run check`, `npm run e2e` on the Mac, both shards in a Linux container, and `npm run perf`. Expected: PASS, but for the known miss.
- [ ] **Step 4: Commit** "Hold the clear lines to models of every shape".

## After this

- `clear-lines` is merged into `agent-chat` before that plan's Task 6. Its tools then take `color` and `pattern` for a connection, and a proposed line gets a band and a plus sign rather than dashes.
- Merging to `main` puts it live, which the owner decides.
