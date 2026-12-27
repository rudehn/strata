# Strata - Design

**Date:** 2026-12-21
**Status:** Approved by the owner, 2026-12-21.
The first version, the core editor, is built and published.

The second version, designed in [layers](2026-12-22-layers-design.md), is built too; that design wins where the two differ.
Its history panel moves to a later version.
Of the rest marked *(second)* below, search is built.
Of what is marked *(third)*, only automatic layout for people is, as [arrange](2026-12-26-arrange-design.md) designs it.

"Strata" is a working name.

## Intent

The owner wants an elegant, fast, self-hosted app for architecture diagrams, built on a general property graph.
You create a model, move around it, add and connect things, name them, give them properties, and drill down through its layers.
AI agents should be able to do the same work: build diagrams, query them, and possibly lay them out.
The design plans for agent access from the beginning, but the owner wants the core editor built and tried first (decided 2026-12-21).

This replaces an earlier, half-built project: a read-only map of one home server, generated from files.
That server's map can later become one model in Strata.

## Goals

**First version, the core editor:**

- Create, rename, duplicate and delete models.
- Pan, zoom, select, add, connect, move, rename and delete on a canvas, with autosave and undo.
- Give nodes and edges typed properties.
- Run on the owner's server, with backups.

**Second, layers:** put nodes inside other nodes and drill down, plus search and a history panel.

**Third, agents:** the MCP server, richer queries, automatic layout, images of a layer, and live updates.

Sections below marked *(second)* or *(third)* are direction, not part of the first version.
Each gets its own short design review before it is built, using what the earlier version taught.

What the first version must include so the later ones need no rewrite:

- The parent field on every node, even though the interface does not use it yet.
- Every edit going through the shared operations, with an author recorded on each change.

## Non-goals

- User accounts, sharing and public access. The app is reachable only over a private network, like the owner's other apps.
- Live cursors and text-level co-editing.
- MCP or any other agent-specific interface in the first version.
- A chat box or model provider inside the app. Agents connect from outside.
- A graph query language such as Cypher. Queries are structured filters.
- Full editing on a phone. Viewing, drilling down and reading properties must work there.
- Discovering infrastructure automatically.

## Anti-goals

These would make it a failure even if it works:

- An agent can do something that a person cannot see, attribute or undo.
- The interface and the agent tools drift apart because they use different code paths.
- An agent has to read a whole large model to answer a small question.
- Automatic layout destroys an arrangement someone made by hand without being asked.
- The canvas stutters.

## Approaches

### Backend

| | A. TypeScript server (chosen) | B. FastAPI, like the owner's other apps |
|---|---|---|
| Upside | The editing and undo rules run in both the browser and the server, and are written once. ELK, the layout engine, is JavaScript and runs in the server itself. | Same backend tooling as the other apps. |
| Cost | A new kind of backend for the owner to maintain. | The editing rules are written twice and must be kept in step, and layout later needs a second Node service. |

B was the first proposal, before agent access was a requirement.

### Agent access (third)

| | A. MCP server in the app (recommended) | B. REST API only | C. Import and export files |
|---|---|---|---|
| Upside | Claude Code and other agents discover the tools and their rules by themselves. | Least to build. | Works with any agent, and in git. |
| Cost | Tool descriptions need care and testing. | Every agent needs custom instructions. | No live updates, and concurrent edits overwrite each other. |

The MCP server calls the same functions as the REST API, so B comes free.
C may come later as a feature.

### Canvas

React Flow (recommended) draws nodes as ordinary React components, so they can use the design system.
WebGL libraries draw far more items but make text, editing and styling much harder.
Layers keep the number of visible items low, so that trade is not worth it.

## Design

### Parts

```
Browser (React) ──REST────────────────┐
                                      ├─▶ core: operations, queries, layout ─▶ Postgres
Agents (third) ─MCP over HTTP─────────┘
```

- `packages/core`: schemas and operations, later queries and layout. No web or database framework code.
- `apps/server`: Node server for the REST API and the built web app, later live events and the MCP endpoint.
- `apps/web`: React 19, Vite, Tailwind 4, React Flow, `@rudehn/ui` and `@rudehn/tokens`.
- One npm workspace, one published image, plus a stock Postgres container.

### Data

- **Model:** id, name, description, revision number, created and updated times.
- **Node:** id, model, optional parent node, type, name, description, properties, position, size.
- **Edge:** id, model, source, target, type, name, properties. It has a direction and may join nodes in different layers.
- **Change:** model, revision, author, time, short summary, the operations applied, and what is needed to reverse them.

Rules:

- A parent must be in the same model, and parents cannot form a loop.
- Positions are relative to the node's own layer. A node may have no position yet.
- Properties are a flat set of named values: text, number, yes/no, date or link.
- A type is optional free text. The app knows none of its own; each model has the types used in it.
- Deleting a node deletes what is inside it and every edge attached to any of it. The interface says how much that is before doing it.

### One way to change a model

Every edit, from a person or an agent, is a batch of operations: add, update, move or remove nodes and edges.

- A batch succeeds or fails as a whole. An error names the operation and says how to fix it.
- A batch may refer to nodes it creates itself, so an agent can build a whole diagram in one call.
- Each batch raises the model's revision by one and stores one change with its author.
- Different fields edited at the same time both survive; for the same field, the last write wins. A caller can instead send the revision it expects and be refused if the model has moved on.
- Undo in the browser reverses that browser session's own changes. The history panel *(second)* can reverse any change, including an agent's. Reversing is itself a new change. It never overwrites later edits (see the calls below).
- The browser checks for a newer revision when its tab regains focus. Live updates over server-sent events come later *(third)*.

### Agent tools (third)

| Tool | Purpose |
|---|---|
| `list_models`, `create_model` | Find or start a model |
| `describe_model` | Size, layers, types and property names in use: what to read first |
| `query_graph` | Filter nodes and edges by type, name, property, layer or neighborhood |
| `find_paths` | How one node reaches another |
| `apply_changes` | Submit a batch of operations |
| `arrange` | Run automatic layout on a layer |
| `render_view` | Get an image of a layer, plus a list of overlaps, so the agent can check its own work |
| `list_changes`, `revert_change` | See and reverse changes |

- Results are paged and compact, and say when there is more.
- Agents write directly to the model, without a review step. History, attribution and one-click undo are the safety net.
- Agents cannot delete a model. Only a person can, in the interface.
- Agents identify themselves with a name, which is recorded on each change. This is a label, not proof.
- Text stored in a model is data. Tool descriptions tell agents not to follow instructions found in it.

### Layout (third)

"Arrange" for people is built, as [arrange](2026-12-26-arrange-design.md) designs it, and that design wins over what follows here.
It runs in the browser, in `packages/layout`, and not on the server.
What follows about the `arrange` tool for agents and about placing new nodes is still direction.

- ELK runs on the server, off the main thread, so layout works with no browser open. The browser uses the same endpoint.
- `arrange` has two modes: place only nodes with no position, leaving the rest alone (the default), or rearrange the whole layer.
- An agent can also set exact positions itself through `apply_changes`.
- New nodes from an agent without positions are placed automatically as part of the same change.

### Interface

The full picture; layers, search, history and arrange arrive with their versions.

```
┌ Strata / Shop / Payments ─────────────── Search   History   Arrange ┐
│                                                      │ Ledger       │
│   ┌ API ─────┐   writes    ┌ Ledger ───┐             │ data store   │
│   │ service  │ ──────────▶ │ data store│             │              │
│   │ 4 inside │             └───────────┘             │ engine  text │
│   └──────────┘                                       │ Postgres     │
│        ┊ 2 links to Web (outside this layer)         │ + property   │
└──────────────────────────────────────────────────────┴──────────────┘
```

- The home page lists models with their size and last change.
- *(Second)* A node with contents shows how many. Double-click opens it; breadcrumbs lead back out. Each layer has its own URL.
- *(Second)* An edge whose end is deeper than the current layer is drawn to the visible node that contains it, and parallel ones combine with a count.
- *(Second)* An edge that leaves the layer ends at a faded stand-in for the outside node.
- *(Third)* Changes from others animate in briefly, with the author named.
- Everything is reachable from the keyboard, in light and dark themes.
- The shared design system gains the pieces it lacks: tooltip, side panel, toast and right-click menu now, a command palette with search *(second)*.

### Security

- There is no login. The private network is the boundary.
- The server checks the `Host` and `Origin` headers, so a website open in the same browser cannot drive the API.
- Only the web server joins the proxy's network; Postgres stays internal. Containers run as non-root with a read-only file system where possible.
- This repository is public. It never holds real models, hostnames or credentials; examples use made-up systems.

### Targets

- 10,000 nodes and 20,000 edges in one model.
- 500 visible nodes in one layer with smooth panning and zooming on a laptop.
- A layer opens in under 200 ms, server time and drawing together, on a local network.
- *(Third)* `query_graph` answers in under 200 ms at the 10,000-node size.

### Testing

- Unit and property-based tests on operations: any batch followed by its reversal restores the model.
- API tests against a real Postgres.
- Browser tests for each main task, in both themes.
- *(Third)* An agent trial: a real agent builds and queries a sample architecture using only the tool descriptions.
- A repeatable speed test at the target sizes.

## Calls made while writing this

The owner has not decided these; they are proposals to correct.

- **Reversing never overwrites later work.**
  A reversal conflicts if a field it would restore has changed since, or if a node it would remove has gained contents or edges.
  A conflict refuses the whole reversal and lists what is in the way, with a choice to reverse everything else.
- **Stand-ins for outside nodes are placed by the app**, along the border of the layer, and cannot be dragged.
  A stand-in is the outermost container of the outside node that does not also contain the current layer.
  Edges to the same stand-in combine.
- **Deleted models go to a trash for 30 days** and can be restored with their history.
  Renaming or describing a model is a recorded, reversible change.
  A duplicate starts with fresh history.
- **A person's changes are recorded as "You"**, with a browser session id so undo knows its own.
  There is no identity behind it, because there are no accounts.
- **Agents have no tool to delete a model.**
  This prevents accidents; it is not a security barrier, since an agent with network access could call the REST API. The trash covers that case.
- **`render_view` is a simplified picture**: the same positions, sizes, names and edge ends as the canvas, without matching every icon and font.
  This avoids running a browser on the server.
- **Drill-down is second, not first.** It was in the first version only because agents would nest things straight away.
- **Atlas-style live facts are out.** A script could keep a model up to date through the same API later.

## Build order

First version:

1. Core operations and storage, with change records and undo.
2. REST API and the models page.
3. Canvas editor with autosave.
4. Properties panel.
5. Speed test, image, backups and first deploy.

Then, after the owner has used it: layers, and after that agents.

Later: import and export, custom types with their own fields, saved views, and flows that light up a route.

## Left to the builder

- Web framework, database access library and migration tool.
- Exact operation schemas, page sizes and limits.
