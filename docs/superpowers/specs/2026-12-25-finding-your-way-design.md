# Finding your way: design

A review of how people move through a model found that some actions lead somewhere unexpected, some say nothing, and that cards outside a layer look much like those in it.
This design settles both.
It changes the web app only: nothing about what a model holds, the API or the database.

"Outside card" here is what the earlier designs and the code call a stand-in.
Where this design differs from `2026-12-22-layers-design.md` or `2026-12-23-clear-lines-design.md`, this one holds.

## Goals

- "Open" does the same thing everywhere: it shows the inside of the thing that was opened.
- Nothing that looks as if it can be clicked does nothing, or takes away what was being read.
- Going back brings back what one had.
- What is in a layer and what is outside it can be told apart at a glance, wherever cards have been moved.

## Not now

- What Enter does. It renames an inside card and opens an outside one, as today, and is to be looked at again.
- Putting cards into a new node in one step, and dropping a card onto another to move it inside.
- Moving outside cards. Where they are is still worked out and not saved.
- A sign at the edge of a phone's screen for outside cards out of view.

## Approaches to the look

- **Rounded, filled outside cards (chosen).** The difference is in the card itself, so it holds in any layout.
- **A frame around the layer, with plain cards outside it.** Clear, but it depends on where cards are, and grows and moves while one is dragged.
- **Plain text with a rule at the side.** Quiet, but no longer looks like something to click.

## Outside cards

**Look**
- Ends fully round, filled with gray 5, no border and no shadow. Text in gray 11.
- An arrow pointing up and to the right, 14 px, at the right middle, says that it is somewhere else.
- Text is at least 4.5 to 1 against the card in both themes. If gray 11 is not, use gray 12.
- An "N more" card has the same shape and fill, and its list sign in place of the arrow.
- Selected, looked at, focused, pointed at, a drop target or changed by a proposal: each still shows, and follows the round shape.
- An inside card stays as it is.

**Open**
- Double click, double tap, Enter, O and "Open" in the menu open the node itself: its own inside, whether or not it has anything in it.
- It shows "N inside" as an inside card does, which opens it too.
- "Show where it is", in its menu and in the panel, goes to the layer that holds it, with it selected. This is what "Open" did before.

**One click or tap** looks at it: the panel shows its details.
- It is marked as looked at. It is not part of the selection, and what was selected is let go.
- The panel is the one an inside card has, with fields that can be edited. It has "Open" and "Show where it is", and not Delete, Duplicate or Move.
- A click elsewhere, Escape or a selection ends it. So does the node being deleted, or no longer being drawn as an outside card.
- Delete, Duplicate and Move by key say that it is outside this layer, and offer "Show where it is".
- Space on a focused outside card does what a click does.

**Dragging**
- A drag that starts on an outside or "N more" card moves nothing, neither the card nor the view. Two fingers still zoom and pan from anywhere.
- The pointer over them is a hand.
- A connection dragged from one outside card to another is made, as with the C key, and offers "Go there" as that does.
- Let go on an "N more" card, it says that it stands for several nodes, with a button "Connect to…" that opens the picker for the card the drag started from, by mouse, keyboard and finger alike.

## Opening something empty

- A node with nothing inside opens with its details and connections in the panel. The canvas says that nothing is inside yet, and how to add a node.
- The keyboard is on the canvas, not in the panel. Closing the panel works as ever.
- It is not done where the panel cannot show it, which is a layer that is only proposed.

## Going back and forward

- Each step in the browser's history keeps its selection or what was looked at, the list or details that were open, how far the panel was scrolled, and the view.
- Back and Forward bring these back. What has been deleted since is left out, without a word.
- Going to another place in the same layer is a step of its own: a search, a row of a list, or "Go to" in a menu. A plain click is not: it changes the step one is on.
- Going to where one already is adds no step.
- "Select the node that was come up from" is for U, "Up" and the breadcrumbs only.
- It lasts as long as the page is open. After a reload the address still gives the layer.

## Lists of connections

- Every row goes to the node at the other end, selected in the layer that holds it, and says where that is: "in Rack / Server", or "at the top".
- "The other end" is the one that is not what the list is about. In a list of a line, or of an "N more" card, it is the one outside the layer. With both or neither in the layer it is the one the connection leads to.
- A small second button on the row shows the connection itself, as choosing the row did before. It has a name of its own for a screen reader, and is at least 44 px high and wide for a finger.
- An arrow to the right means "leads out" and one to the left "leads in", as seen from the node the list is about, or from the layer. A list shows the same arrow for the same connection however it was reached.

## Lines

- The menu of a line has "Go to" for each end, then Rename, then Delete, apart from the rest. A line of several has "Go to" for each card and "List connections" in place of Rename.
- An end that is an outside card is gone to where it is.
- The panel calls a line by its ends, "Router to Printer", in place of "Connection" or "Selection", and has the ends above the name.

## The rest of the canvas

- Making a connection moves the view only as far as is needed for both ends to be clear of the panel, and not at all if they are. It never zooms in, and zooms out only if both do not fit.
- A line picked on a phone that the panel would hide moves the view up, just enough to bring the line clear of it. It does not move sideways or zoom, and not at all where the line is clear already, or on coming back to a step.
- The "…" in the breadcrumbs opens a menu of all the levels left out, from the top down.
- "N inside" is not shown at the zoom where it cannot be pressed.
