# Arrange: design

Status: approved by the owner on 2026-12-26.

A button that arranges the open layer.
It suggests an arrangement, lets a person try other layouts, and saves nothing until they keep one.

"Outside card" is what the code calls a stand-in, and "loose" means without any line.
Where this differs from the "Layout (third)" part of `2026-12-21-strata-design.md`, this one holds.

## Why

A person who draws or imports a model has to place every card by hand, and does not know which layout algorithm suits it.
Strata can look at the layer's structure and suggest a good start, while the choice stays with the person.

## Goals

- One press gives a readable arrangement, without knowing anything about layout algorithms.
- Other layouts are one press away, seen on the real cards before anything is saved.
- An arrangement made by hand is never lost: keeping a new one is a single undo step.
- The same layer always gives the same result, whatever order its nodes and connections are read in.
- The layout code does not depend on the web app, so that an agent can use it later.

## Not now

- Arranging only the selected cards, or all layers at once.
- Top to bottom. Outside cards always stand to the left and right, so it would work against them.
- Arranging by itself, on import or as nodes are added.
- Remembering which layout a layer was given.
- Showing scores, or settings for spacing and direction.
- An `arrange` tool for agents, and moving or saving the places of outside cards.

## Anti-goals

- A small edit makes Suggested jump to a wholly different style.
- A preview is mistaken for a saved change, or is saved by accident.
- Opening Strata gets slower for those who never press Arrange.

## Approaches

- **One recipe with small variations, scored (chosen for Suggested).** Layered columns from left to right, and a grid for loose cards. Predictable, and scoring settles what a fixed recipe gets wrong.
- **Run every kind of layout and keep the best score.** Adapts more, but the style could change after a small edit, and a score cannot tell what a layer means.
- **Only a menu.** Simple, but leaves a person with the question of which one to use. The other layouts are offered beside Suggested instead.

A throwaway trial compared these on a real model of 22 layers, none with a loop.
Layouts that ignored outside cards ran lines under inside ones up to 13 times in a layer, and counting them brought that to 0.
Radial was no better for hubs than putting some of a hub's cards on its left.
On 15 layers of three or more cards, the scored recipe was never worse than plain layered or radial, and better than the arrangement made by hand on 7.
The hand-made one scored better on the other 8, which is why nothing is arranged unasked.

## What a person sees

**Starting**
- "Arrange" is an icon button in the toolbar, between Redo and "Connections", with the key L.
- It is off, and its tooltip says why, when the layer has fewer than two cards, while a chat proposal is open, and in a layer that is only proposed.
- Pressing it starts the preview with Suggested.

**The preview**
- Cards move to their new places in about 250 ms, and at once where reduced motion is asked for. Outside cards move with them, and lines are drawn again once they rest, by the rules they always follow.
- The view zooms to fit, clear of the bar and the panel.
- A note at the top left says "Preview - nothing is saved yet", in the look of the note for a proposed layer.
- A bar at the bottom middle holds Suggested, Left to right, Radial, Force and Grid, then Cancel and Keep. The one shown is marked.
- Panning, zooming and "Zoom to fit" work. Nothing can be selected, dragged, opened, edited, undone or redone, and those buttons are off.
- The note of the open node's own connections is off too.
- The selection is kept as it was. The panel stays as it was, but its details take no edits.
- On a phone the panel is put away while the preview lasts, as both are at the bottom, and is back as it was afterwards.
- The chat still works, except on a phone, where there is no room for it. If it makes a proposal, or one arrives from another tab, the preview ends as by Cancel and a message says why.

**Which layouts are offered**

| Layout | What it does | Needs |
|---|---|---|
| Suggested | Layered columns, where some lines may run to the left if that is clearer | Always there |
| Left to right | Layered columns, with arrows pointing right wherever there is no loop | A connection in the layer or to an outside card |
| Radial | Rings around the card with the most connections | A connection between two cards of the layer |
| Force | Connected cards pull together, others keep apart | A connection between two cards of the layer |
| Grid | Rows, by type and then name | Always there |

- One that is not to be had is off, and says why.
- If the layout shown is no longer to be had, Suggested takes its place, and the view is fitted to it as when a layout is chosen.
- Suggested and Left to right may come out the same. That is not hidden.

**Ending**
- Keep saves the new places as one change, "Arrange <layer name>", with a short message. Undo takes all of it back.
- Keep changes only cards whose place differs. With none, it saves nothing and says "Already arranged this way".
- Cancel, Escape or pressing Arrange again puts the cards and the view back.
- Going to another layer or to something found in this one, or closing the page, cancels.
  `U` ends the preview and goes up.
- If the layer changes meanwhile, from another tab or because a save was refused, the layout shown is worked out again. If too few cards are left, the preview ends.

**Keyboard and screen readers**
- The layouts are a radio group: arrow keys move and choose. Starting puts the focus on it, and ending puts it back where it was.
- Enter keeps from the radio group or the canvas. On Cancel it cancels.
- The note is announced on starting, and the name of the layout as it changes.
- L is in the list of keys that "?" opens.

**On a phone**
- The bar is a sheet at the bottom: the layouts in two rows, then Cancel and Keep. Each is at least 44 px high.
- The button joins the toolbar's one row.
- The panel is made unseen rather than closed, so that its scroll and tab are as they were, and the chat's button is off meanwhile.

**Waiting and failing**
- The layout engine loads the first time Arrange is pressed. If a layout takes over 200 ms, the bar shows that it is working, and Cancel still works.
- A choice made while another is being worked out replaces it.
- If the engine cannot be loaded or fails, the cards stay as they are, and the bar says so for as long as that holds, with "Try again".
  Choosing the failed layout again tries it again too.
  After a second failure of the engine in a row, the bar also says to reload the page if this keeps happening, as a page left open over a deploy asks for an engine that is gone.
  Grid does not need the engine.

## How a layout is worked out

**Input:** what the canvas draws: the layer's cards with their real sizes, its lines and its outside cards with their sides. Hidden types of connection are left out, as is a card's connection to itself.
Each line carries what it says on the canvas, built by the same function as the canvas builds it, so that a changed name works the layout out again.

**Common to all**
- Cards never overlap, and keep at least 24 px between them. Places are on the 8 px grid.
- The arrangement keeps the top left corner of the one before it, so that the layer does not drift.
- A card is loose only if it has no line at all.
  One with lines only to outside cards is placed by them in the variations that count outside cards.
  In the others, and in Radial and Force, it goes in the grid with the loose cards, in the column at the side of its outside card, so that no loose card stands between the two.
  One with lines to outside cards on both sides has a row of that grid to itself, at the top.
  Loose cards fill the rest, and the grid has as many rows as this takes.
- Two cards that share only an outside card are one group where outside cards are counted, and otherwise not.
- Groups that are not connected are packed towards a screen's shape, the largest first. Loose cards go in a grid by type and name, below or beside.
- Each layout tries a few variations, and the one with the lowest score is shown.

**Suggested** tries these variations of ELK's layered layout, combined:
- Outside cards counted, held in the first or last column by their side, or not counted.
- All lines to the right; half of a hub's single-connection cards on its left, from six such cards up; cards to the left of one that also connects to the right outside; or both of the last two.
- Three ways of placing cards within a column, and two gaps between them.

Where lines have names, the four variations that score best are laid out twice more, with 200 and 264 px between the columns where the plain ones have 136 px.
The score settles whether the room is worth the longer lines and the smaller zoom.

**Left to right** is the same with all lines to the right.
**Radial** gives each branch a slice as wide as its number of end cards, on rings that are wider than high, as cards are.
**Force** is ELK's stress layout at a few line lengths, then overlaps are pushed apart.
**Grid** tries a few numbers of columns.

**The score** is measured on the lines as Strata draws them, outside cards included. Lower is better:

| Counted | Weight |
|---|---|
| Each crossing of two lines that share no card | 2 |
| Each time a line passes under a card | 3 |
| Average line length | 1 for each 50 px |
| Zoom needed to fit 1100 by 750 px | 1 for each 5 points below 100% |
| Each line of the layer turned to run left | 0.5 |
| Each name there is no room for at all | 4 |
| Each name cut short | 2 |
| Each line whose second row, where it really ends, is left out | 0.5 |
| Each card that a name covers | 3 |
| Each two names that cover one another | 3 |
| Each arrowhead under a name | 1 |
| Each other line that runs through a name | 1 |
| Each other line within 6 px of a name | 0.5 |

The names are placed by the same code as the canvas places them by, so what is counted is what will be drawn.
Text is measured by a table of the widths of IBM Plex Sans at 12 px, not by the font, which the worker does not have: the result is the same in Node, Chromium and WebKit.
Nothing that is counted depends on how far in the view is.
A line without a name costs nothing here, and a layer without names is scored by the first six rows alone.

The weights are a start, set by eye on the trial.
They are kept in one place, and may be tuned while building as long as the checks below hold.

## How it is built

- **`packages/layout`** is new. It takes cards, lines and sides, and gives places. It holds the layouts, the score and ELK (`elkjs`), and knows nothing of React or the page.
- **The placing of names on lines** (`labels.ts`) is in `packages/core` too, and takes the function that measures a text.
  The canvas measures with the real font, and the score by the table of widths.
- **The geometry of lines and outside cards** (`edgePaths.ts`, `routes.ts`, `standIns.ts`) moves from the web app to `packages/core` with its tests. It does the same as before, except that equal outside cards are ordered by core's own rule for names and not by the browser's language. The score and the canvas must use the same code.
- **It runs in the browser, in a web worker.** This replaces the plan to run it on the server: the layers are small, the preview needs quick answers, and it adds no endpoint. The package itself also runs in Node.
- **The worker and ELK load on the first press.** ELK is about 1.6 MB, or 480 KB compressed, so it must not be in the app's first download. The security policy allows workers from the app's own address, so ELK is not to be started from a blob or need `eval`.
- **The preview is a set of places laid over the saved ones,** and the canvas treats them as the settled ones, so that outside cards and lines follow. The state of a drag does not do for this, as outside cards stand still during one. The preview is not in the model, the undo history or the queue of changes until Keep.
- **Keep** sends `updateNode` operations through the same path as any edit. Nothing changes in the API or the database.
- **Work is limited by size, not by the clock,** or a slow phone would give another result than a fast computer. A layer of up to 150 cards gets every variation, and a larger one only the plain one of each layout.
  A layer with more than 300 lines counts as large too.
  Where lines have names, the best are laid out with wider columns only up to 100 cards and 200 lines, as judging the names of more takes too long for eight layouts more.

## Checks

- Property tests on random layers, with loops, loose cards and cards of many sizes: no overlaps, no card lost, places on the grid, and the same result for any order of input.
- Suggested never scores worse than plain layered on the same layer.
- An invented set of layers shaped like those of the trial, a hub, a chain, loose cards and one with many outside cards, with its expected scores, so that a change of weights or of ELK's version is noticed. No real model goes into the repository.
- In a browser, on desktop and phone: start, switch, keep, undo, cancel, leave the layer, a change from another tab, and an engine that cannot be loaded.
- In a browser, after Keep of Suggested every name on a hub with many named lines shows whole, clear of the cards and of the other names.
- The app's first download does not contain ELK.
- Suggested answers within a second for a layer of 20 cards on the owner's Mac, once the engine is loaded. A layer of 150 cards and 300 named lines is answered within 5 seconds, and larger ones have no target.
- Screenshots of the owner's real layers are looked at by eye before it is merged. They stay out of the repository.

## Calls made while writing

The owner has seen these and left them as they are:
- The key L, the button's place in the toolbar, and the note at the top left.
- No editing during the preview, and an incoming chat proposal ends it.
- The panel is put away on a phone.
- Large layers get fewer variations, from 150 cards.
- ELK runs in the browser rather than on the server, in a new package.

## Left to the builder

- The icon, the exact look of the working state, and the names of functions and files.
- How cards are packed, and how radial finds its ring sizes, within the rules above.
