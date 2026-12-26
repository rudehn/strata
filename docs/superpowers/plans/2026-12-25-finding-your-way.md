# Finding your way: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task by task.

**Goal:** Opening, clicking, going back and following a connection lead where people expect, and outside cards look different from inside ones.

**Architecture:** Web app only (`apps/web/src/editor`). What is looked at is a state of the canvas (`CanvasUi`), beside `listing`, and never part of the store's selection. What a step in the browser's history had is kept in the editor's `Memory`, by the router's location key.

**Tech Stack:** as before. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-25-finding-your-way-design.md`. Where it is silent, `2026-12-23-clear-lines-design.md`, `2026-12-22-layers-design.md`, then `2026-12-21-strata-design.md`.

## Global Constraints

- No change to `packages/core` operations, the API or the database.
- Rules use only what is inside what, the connections, names, where cards are and the room there is. Nothing looks for a particular type, name or subject.
- What Enter does is not changed, except that "Open" on an outside card now opens the card itself.
- Every edit to a model is one undo.
- Say "connection" to people, never "edge", and never "stand-in". Plain, short words, in the voice of the messages that exist.
- Colors come from `@rudehn/tokens`; `@rudehn/eslint-plugin` passes. Text has a contrast of at least 4.5 to 1. Color is never the only sign.
- Both themes work, at 1440 and 390 px. Everything works by keyboard and by touch, and pages pass axe.
- 500 cards still open in under 200 ms, and a drag keeps up.
- Bugs are first shown by a failing browser test that does what a person does.
- A test that expected the old behaviour is changed to the new one, never deleted or loosened.
- The repository is public: no real models, hostnames, addresses or people anywhere, commit messages included.
- Use "-", never the em dash. One sentence per line in Markdown. No agent co-author lines in commits. Do not push.

## Review Focus

1. **The thing goes away:** a node that is looked at, or kept by a step in the history, is deleted, moved into this layer, or undone. Nothing breaks and nothing false is shown (Tasks 1, 2).
2. **Typing when the picture changes:** a half typed name in the panel of an outside card is saved when another card is clicked or Back is pressed (Tasks 1, 2).
3. **Quick or repeated steps:** Back pressed three times at once, a double click whose first click opens the panel under the pointer, the same row chosen twice (Tasks 1, 2, 3).
4. **Fingers:** a tap, double tap and hold on an outside card, and a pinch that starts on one (Task 1).
5. **Same names, long names, no name** in rows, menus and the panel's title (Tasks 3, 4).

---

### Task 1: Outside cards

Spec sections "Outside cards" and "Opening something empty". Not the connecting part of "Dragging", which is Task 4.

**Files:** `canvas/StandIn.tsx`, `canvas/MoreCard.tsx`, `canvas/canvas.css`, `canvas/Canvas.tsx`, `canvas/commands.ts`, `canvas/ui.ts`, `canvas/useShortcuts.ts`, `canvas/elements.ts`, `panel/PropertiesPanel.tsx`, `EditorPage.tsx`; tests `e2e/outside*.spec.ts`, `e2e/opening.spec.ts`, `e2e/layers*.spec.ts`.

**Produces:**
- `CanvasUi.looking: string | null`, the outside node whose details the panel shows. `resting()` has null.
- `commands.openNode(id)`: opens the node's own inside, wherever the node is. `commands.showWhere(id)`: goes to the layer that holds it, with it selected. `commands.look(id)`: looks at an outside card.

- [ ] Write failing browser tests: opening an outside card with children by double click, Enter, O, menu and "N inside" lands in that card; "Show where it is" lands in the layer that holds it with it selected; a click shows its details without Delete, Duplicate or Move, and an edit there is saved and undone in one step; Delete by key says why not and changes nothing; dragging it moves neither card nor view; an empty node opens with its connections in the panel; the same by touch at 390 px.
- [ ] Implement, with "N inside" shared with `NodeCard` rather than copied.
- [ ] Check the look in both themes at 1440 and 390 px in screenshots, with a long name, a type, no name, "N inside", focus, looked at, drop target and proposal marks. Measure the text's contrast.
- [ ] Change the tests that expected the old behaviour, run lint, types, unit tests and the browser tests that touch this, and commit.

### Task 2: Going back and forward

Spec section "Going back and forward". Comes after Task 1, whose `looking` it keeps.

**Files:** `layer.ts` (`createMemory`), `EditorPage.tsx` (`useArrival`), `canvas/commands.ts` (`goTo`), `canvas/Canvas.tsx`, `panel/PropertiesPanel.tsx`; tests `layer.test.ts`, new `e2e/history.spec.ts`, `e2e/search.spec.ts`.

**Produces:** in `Memory`, `keepStep(key: string, step: Step)` and `stepOf(key: string): Step | undefined`, where `Step` is the selection, `looking`, `listing`, `details`, the panel's scroll and the viewport.

- [ ] Write failing browser tests: follow a row to another layer, Back gives the old selection, the panel scrolled as it was, and the view; Forward gives the other again; a search within the layer and Back stays in the layer with the earlier selection and view; a click and then Back leaves the layer in one step; three quick Backs; a selected node deleted since; U still selects the node come up from, Back does not; a name half typed when Back is pressed is saved.
- [ ] Implement. A step is kept on leaving it, so that clicks write nothing. A jump within a layer pushes the same address; `useStandingLayer` and `useArrival` go by the location key as well as the layer.
- [ ] Run lint, types, unit tests and the browser tests that touch this, and commit.

### Task 3: Lists and lines

Spec sections "Lists of connections" and "Lines".

**Files:** `panel/PropertiesPanel.tsx`, moving the lists of connections into a new `panel/ConnectionLists.tsx`; `canvas/Canvas.tsx` (menu), `canvas/commands.ts`; tests `panel/PropertiesPanel.test.tsx`, `e2e/properties*.spec.ts`, `e2e/outside*.spec.ts`, `e2e/plain-sight*.spec.ts`.

- [ ] Move the lists into their own file first, as a commit of its own with no change in behaviour.
- [ ] Write failing tests: rows of "Connections", "From inside", "Not shown here", "N more" and a line of several each go to the node at the other end in one choice, and say where it is; the second button shows the connection; the arrow is the same in the "N more" list and in the line's; two rows with the same names differ by where; the line menu by mouse, keyboard and long press; the panel's title and the ends above the name; at 390 px the ends are in view without scrolling.
- [ ] Implement with one row component for all lists.
- [ ] Run lint, types, unit tests and the browser tests that touch this, and commit.

### Task 4: The rest of the canvas

Spec section "The rest of the canvas", and connecting between outside cards from "Dragging".

**Files:** `canvas/Canvas.tsx` (`onConnectEnd`), `canvas/commands.ts`, the code that brings both ends of a connection into view, `Breadcrumbs.tsx`, `canvas/NodeCard.tsx`, `canvas/canvas.css`; tests `e2e/canvas.spec.ts`, `e2e/outside.spec.ts`, `e2e/layers*.spec.ts`, `e2e/plain-sight.spec.ts`.

- [ ] Write failing browser tests: drawing a connection whose ends are clear of the panel leaves the view as it was, and one under the panel moves it only as far as needed; a drag between two outside cards makes the connection and offers "Go there"; a drop on "N more" says why not and changes nothing; "…" lists every hidden level by mouse and keyboard and goes to the one chosen; "N inside" is not shown when zoomed out past where it can be pressed, and cannot be reached by Tab there.
- [ ] Implement.
- [ ] Run lint, types, unit tests and the browser tests that touch this, and commit.
