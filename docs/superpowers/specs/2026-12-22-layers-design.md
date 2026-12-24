# Layers: opening nodes, finding things, and types that belong to the model

**Status:** approved by the owner on 2026-12-22, and built.
It extends the [main design](2026-12-21-strata-design.md), and wins where the two differ.

## Why

A real model was tried on version 1: a home network with 30 nodes and 47 edges.
It fitted, but was a tangle.
Fifteen edges only said "this is inside that", and eighteen more only said "this is a member of that network" and buried the links worth seeing.
There was no way to find a node by its address, and every similar device had to be typed again.
Six built-in node types also presumed what a model is about.

## Goals

1. Open a node to see and edit what is inside it, to any depth.
2. Connect and move things across layers.
3. Find anything by its name or a property.
4. Hide edges by type.
5. Duplicate nodes.
6. No type is known to the app itself.

## Not now

- Two-way edges, a connect button, and any change to how an edge is drawn or made within one layer.
- Icons or colors for types, properties shown on cards, the history panel, agents, import, live facts.
- Dropping a node on another to put it inside: too easy to do by accident.

## Approaches

- **One layer at a time, with stand-ins for the outside (chosen).** It keeps each view small, which is the point, and is what the main design describes.
- **Boxes in boxes, expanded in place.** Everything is visible in context, but cards must grow and push others aside, which needs automatic layout, and it is slow at the target size.
- **Collapsible groups only.** Simple, but limited to two levels in practice.

## Types

- A type is optional free text on a node or an edge. The app has no list of its own.
- A type field suggests only types in use in the same model, for the same kind of thing.
- A new node has no type. A card shows its name, and its type in small text when it has one. There is no icon or type color.
- Types already stored stay as they are.

## A layer

A layer is what is directly inside one node, or the top of the model.

**What is drawn**

- The nodes directly inside. One with contents says how many are directly in it, such as "4 inside".
- Each edge with at least one end in the layer. An end that is deeper is drawn to the visible node that contains it.
- An edge with both ends in the same visible node is not drawn, except one from a visible node to itself.
- An edge with no end in the layer is not drawn. This includes edges of the open node itself to other outside nodes.
- The panel lists under "From inside" what is drawn on a node's card but belongs to something inside it: each edge with one end inside the node, at any depth, and the other outside, but none that touches the node itself.
  Each says where its inside end is below the node, and choosing one goes to it.
  Hidden ones are listed too, 50 at first with a button for the rest.

**Stand-ins**

- An end outside the layer is drawn as a stand-in: a faded, dashed card with the outside node's name.
- The stand-in for an outside node is its outermost container that does not also contain the layer, or the node itself if it has none.
- The open node, or a node that contains it, stands in for itself.
- A stand-in cannot be selected, moved, renamed or deleted. A connection can be drawn to or from it, and goes to the node it stands for.
- Opening one goes to the layer the node is in, with that node selected.
- Stand-ins stand in a column left of the contents if all their edges lead into the layer, and otherwise in a column on the right. Each column is ordered by the middle height of what its edges reach.
  Where many reach the same place, the column bows out in an arc about it, which keeps their lines clear of the other stand-ins.
  Lines can still cross a neighbour where three or more separate connections join the same two cards.
  They can also cross one where a stand-in is joined to two nodes far apart.
  They hold still while a node is dragged.

**Combined edges**

- An edge drawn between its own two ends is always drawn on its own, as in version 1.
- Edges with an end moved to a container or stand-in combine when they join the same two cards in the same direction. One alone keeps its name; several say "3 connections".
- Selecting a combined edge lists its connections in the panel. Each can be gone to. Deleting it asks first.

## Moving around

- Double-click or double-tap opens a node, also an empty one. `O` opens the selected node, `U` goes up a layer. The menu and the panel have "Open" as well.
- A double click on a connection still names it. A double click on empty canvas still adds a node, in this layer.
- Renaming a node is `Enter`, "Rename" in the menu, or the panel.
- Breadcrumbs start with the model's name. On a phone they shrink to the way up and the current layer.
- Each layer has an address, `/models/:id/:node`, so the browser's back button and links work.
- Coming back to a layer shows it as it was left. The first time, all of it is shown.
- Opening clears the selection. Going up selects the node that was left.
- If the open node goes away, by undo or by someone else, the nearest container that is left opens, with a message.
- An undo or redo that changes nothing in view says what it did, and offers to go there.
- With nothing selected, "Details" shows the open node, or the model at the top.

## Changing things across layers

- "Connect to..." offers every node in the model, with where each one is.
- "Move into..." (`M`) puts the selected nodes in another node or at the top of the model. "Move out" puts them one layer up. They get a free place in the new layer, keep their arrangement, and keep all their edges.
- A node cannot be moved into itself or anything inside it, and those are not offered.
- "Duplicate" (`Cmd+D` or `Ctrl+D`) copies the selected nodes with everything inside them, and the edges between things that are copied. Edges to anything else are not copied. Copies keep their names, are placed in free space nearby and are selected.
- Each is one change, and one undo.

## Finding things

- Search opens with `Cmd+K`, `Ctrl+K`, `/` or its button. It covers the whole model: names, types, descriptions, and property names and values, of nodes and edges.
- A result says what it is, where it is, and what matched if that is not its name.
- Names that start with the text come first, then names that contain it, then the rest. At most 50 are listed, with how many more there are.
- Choosing one opens its layer, selects it and brings it into view.

## Hiding connections

- A "Connections" button lists the edge types in the model with how many of each, and "No type". Each can be hidden, and "Show all" brings all back.
- Hidden edges are not drawn in any layer, do not make stand-ins and cannot be selected on the canvas. Everything else still counts them, and the question before a deletion says so.
- The button shows that something is hidden.
- It is a choice of view, kept in this browser for each model. It is not part of the model.
- Making an edge of a hidden type, or changing the selected edge to one, shows that type again, so that nothing vanishes as it is made.

## Targets

The main design's targets hold for each layer: 500 visible nodes open in under 200 ms and pan smoothly, in a model of 10,000 nodes and 20,000 edges.
Search answers within 100 ms at that size.

## The builder's calls

- `layerView` lives in `packages/core`, because agents will need the same picture.
- Keys other than those above, wording, and exact spacing.
