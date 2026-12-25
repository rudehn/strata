# Agent chat: asking about a model, and proposed changes

**Status:** approved by the owner on 2026-12-23; built on 2026-12-24.
The [trial](../../trial.md) with a real language model is open.
It extends the [main design](2026-12-21-strata-design.md) and [layers](2026-12-22-layers-design.md), and wins where they differ.
It replaces two statements of the main design: that a chat box and a model provider stay outside the app, and that agents write directly without a review step.

"Model" means a Strata model in this document. What answers in the chat is called the language model.

## Why

The owner wants to say "add this thing to my model" in the browser and see a proposed addition.
They also want to ask questions about a model, and to have things changed and moved around for them.
Automatic layout, path finding and graph analytics are to follow, and must fit in without a redesign.
Claude is the language model to start with. Another one, possibly run at home, must be able to take its place.

## Goals

1. A chat in the editor, about the model that is open.
2. Answers that come from the model, with links to the nodes and connections they mention.
3. Every change shown as a proposal on the canvas before it is made. Accepting it is one change and one undo.
4. One replaceable layer between Strata and the language model. Nothing else knows which one it is.
5. The work can be followed while it happens: what is looked up, and the thinking behind it.
6. Abilities kept as separate tools, so that layout, paths, analytics and outside agents can be added later.

## Not now

- Automatic layout, path finding and analytics. Each becomes one more tool, with its own short design.
- The MCP endpoint for outside agents. It is the next step after this, over the same tools.
- Creating, deleting or comparing whole models from the chat.
- Accepting part of a proposal. The chat can be asked to leave something out.
- Conversations shared between browsers, web access, reading files or images, and voice.
- A set of test requests to compare language models.

## Anti-goals

- A change is made that nobody accepted.
- Strata stops working as an editor when the language model is unavailable, slow or not set up.
- A question about one node sends the whole model to the language model.
- Changing the language model means changing code outside its own layer.

## Approaches

| | A. An agent inside Strata (chosen) | B. Claude Code or Hermes behind the chat | C. MCP only, no chat |
|---|---|---|---|
| Upside | Fits the editor closely, has only Strata's own tools, and is small. | The agent loop is ready made. | Least to build. |
| Cost | We own the chat and the proposals. | A whole second agent to run, with file and terminal tools that must be shut off, and proposals bent to fit it. | No chat in the browser. |

For the layer to the language model, the choice is the AI SDK (`ai`, Apache-2.0).
It is TypeScript, runs in the server that exists, and puts Claude, OpenAI-compatible servers and local runners behind one interface.
The alternatives were our own interface over each provider's library, which is more to maintain for the same result, and a separate gateway service, which is one more thing to run for one app.

## Parts

```
 Browser: chat, proposal on the canvas
    │  POST /api/models/:id/chat   (streamed answer)
    ▼
 apps/server: the chat route ──▶ packages/agent: the loop ──▶ language model
                    │
                    ▼
              Strata's tools ──▶ packages/core
```

- **`packages/agent`** runs a conversation: it takes instructions, messages and tools, and streams what happens. It is the only place that imports a provider or names a language model. It knows nothing about Strata, so another app could use it.
- **Strata's tools** live in the server, one file each, with a name, a description, a schema for the input and a function. They know nothing about the language model. MCP will offer the same list later.
- **`packages/core`** does the graph work that the tools need, as for the rest of the app. Finding a free place for a node moves there from the web app, so that the server can use it.
  Where a node is only proposed to be removed or moved, its old place counts as taken, as it is still drawn there.
- The browser never talks to the language model, and never sees the key.

## Settings

| Setting | Meaning |
|---|---|
| `AGENT_PROVIDER` | `anthropic`, or `openai-compatible` for a local or other server. Without it there is no chat. |
| `AGENT_MODEL` | The language model's name. For `anthropic` it defaults to `claude-opus-5-6`. |
| `AGENT_API_KEY` | The key. Needed for `anthropic`. |
| `AGENT_BASE_URL` | The address. Needed for `openai-compatible`. For `anthropic` it has to end in `/v1`. |

- The server checks them at start and names the one that is wrong, as it does for the others.
- Without `AGENT_PROVIDER`, the chat's button is not shown and its route answers 404. Everything else is as before.
- What only one provider has, such as caching or how hard to think, is set inside `packages/agent`.

## The tools

All work on the model that is open. The server sets which one that is, and the language model cannot name another.

| Tool | What it does |
|---|---|
| `describe_model` | Size, the types and property names in use, and the outline of the top layers. |
| `open_layer` | What one layer shows: its nodes with places and sizes, its connections, and what is outside. |
| `search` | Finds by text, type or property, anywhere or inside one node. |
| `read` | Everything about some nodes or connections, with what they connect to, also from inside. |
| `propose_changes` | Adds to the open proposal: add, change, move or remove nodes and connections. |
| `clear_proposal` | Empties the open proposal, to start it again. |

- Results are compact and limited. When there is more, they say so and how to get it.
- A node or connection is named to the language model by the first 8 characters of its id, or more where two would be the same. A full id costs several times as much and is easily copied wrong.
- In a proposal, something new gets a name of the language model's own, such as `new:backup`, which other parts of the same call can use. The answer gives its real short id.
- A wrong call gets an error that says how to put it right.
- When a proposal is open, the reading tools show the model as it would be with it, and mark what is proposed.

## Proposals

- There is at most one open proposal in a conversation. Later requests such as "call it Vault instead" add to it.
- A proposal is a list of the same operations the editor uses, checked by the same code. It is not saved in the model until it is accepted.
- It holds at most 500 operations.
- A new node without a place gets a free one, near what it connects to. Nothing that is already there moves unless the proposal says so.
- A proposal is never lost without a word when an answer breaks off, by "Stop", a failure, a reload or a closed tab.
  What the answer had proposed stays, marked as unfinished.
  If it had only cleared the proposal, the one that stood when the message was sent comes back as it was.
  Only an answer that ends properly leaves it cleared.
  The next message tells the language model that the answer broke off.

**On the canvas**

- The model as it is stays what is drawn and edited: every real card keeps its place and its values, and can be used as usual. The proposal lies over it, and cannot be selected, moved or edited. Otherwise nudging a card that a proposal moves would save most of that move without anyone accepting it.
- What would be added is dashed with a plus sign. What would move has a dashed copy in its new place. What would change is marked. What would go is faded and crossed out. Color is never the only sign.
- Something that would move to another layer is marked as moving out in the one, and has its copy in the other.
- Proposed connections are drawn on their own, not combined with others, and also when their type is hidden.
- A proposed node with something inside it can be opened to see it. That layer is marked as proposed and is only for looking. Accepting leaves you there, able to edit. Discarding goes to the nearest container that is real.
- The view does not jump. "Show" on the proposal goes to it.

**In the chat**

- A card says what the proposal does, in a line for each layer it touches, such as "In Rack: 2 nodes and 1 connection added". A line opens that layer.
- What would go is always counted, with everything inside it, as when deleting by hand.
- Under a layer's line stands each changed value with what it would become, such as `Router: name becomes "Gateway"`, and each value that would be taken away.
  A long one is cut short until the whole is asked for, and more than a few are folded away.
  These texts come from outside, so they are plain text, and marks that would turn the order of a sentence round are shown instead of obeyed.
- The card has "Accept" and "Discard". It stays at the bottom of the chat until one is chosen.
  Neither is inside anything that scrolls.
  Where not every layer's line is in view, the card says how many layers it touches.

**Accepting**

- It is one change in the model and one undo, made through the same path as any edit, which learns to carry an author. This change's author is recorded as "Assistant". Undoing it is the person's own change, recorded as "You" like any other.
- A proposal remembers what it was made against: the value of each field it sets as it was then, and a fingerprint of each thing it removes with everything in and on it. Anyone's change since then counts, also your own.
- If something it sets or removes has changed since, the card says what, and offers "Accept anyway" or "Ask again".
- "Accept anyway" agrees to what the card showed. If what the proposal sets or removes has changed again since, it asks again, and the card says that it has changed again.
- If it no longer fits at all, such as when the node it adds to has gone, it leaves the canvas. The card says why, and offers "Ask again" or "Discard". The reading tools then show the model without it.
- "Ask again" drops the proposal and sends a message that asks for it once more.
  The proposal stays if that message cannot be sent, and comes back if its answer breaks off.
- Accepting that was cut short after the server had saved it, as by a reload, leaves the proposal open although the model has all of it.
  The card then says so, and offers only "Mark as accepted".
- It counts as accepted once the server has saved it. If the server refuses it, the chat says that it was not made.
- If the model cannot be read when "Accept" is chosen, nothing changes and the chat says that the server cannot be reached.
- Accepting, discarding and undoing are told to the language model with the next message, so that it knows what became of its proposal.

## The chat

```
┌ Home / Rack ─────────────────────────────┬ Details │ Chat ───────┐
│  [ Main disk ]                           │ You: add a second     │
│        ┊ backs up to                     │ disk for backups      │
│  ┌┄┄┄┄┄▼┄┄┄┄┐                            │                       │
│  ┊ + Backup ┊                            │ I put Backup in Rack, │
│  └┄┄┄┄┄┄┄┄┄┄┘                            │ next to Main disk.    │
│                                          │ ┌ Proposal ─────────┐ │
│                                          │ │ In Rack: 1 node,  │ │
│                                          │ │ 1 connection added│ │
│                                          │ │ [Accept] [Discard]│ │
│                                          │ └───────────────────┘ │
│                                          │ About: Main disk   ×  │
│                                          │ [ Ask or tell...    ] │
└──────────────────────────────────────────┴───────────────────────┘
```

- The chat shares the side panel with the details, as two tabs. While the chat is showing, selecting something keeps it showing.
- A button in the toolbar opens it. On a phone it is the same sheet as the details.
- On a phone the sheet is taller while a proposal is open.
  There the field is one row while empty, what is selected stands beside the buttons, and sending puts the on-screen keyboard away.
  Where there is not room for everything, the buttons come first, then what would be removed, then what the proposal does, then the answer.
- Before the first message the chat says that it shows what it would do, and that nothing changes until it is accepted.
- While a proposal is open the button carries a mark and says that one is waiting.
- The language model is told with each message which layer is open and what is selected, so that "this" and "here" work. The selection is shown above the text field, and can be left out.
- The answer appears as it is written, below what led to it (see "Following the work"). "Stop" ends it at once, and keeps what has arrived.
- Nodes and connections in an answer are links that go to them.
- A conversation belongs to one model and is kept in this browser, in IndexedDB, until "New conversation". Reloading the page keeps it, and its open proposal. An answer that a reload cut off is marked as broken off.
- What is typed and not yet sent is kept for each model too, in `localStorage`, which is written at once.
- If it cannot be kept, as when the browser's storage is full, the chat says that it will not survive a reload.
- Two tabs on the same model show the same conversation. Only one at a time can send or accept, and undo stays with the tab that accepted.
- Unsaved edits are saved before a message is sent, so that both sides see the same model. If they cannot be saved yet, the message is not sent: it stays in the text field, and the chat says why. If one was lost, the usual alert says so first.
- The chat can be used by keyboard alone, and new text is announced to screen readers without repeating it all.

### Following the work

```
 ▾ Working, 12 s                      ▸ Worked for 31 s, 3 steps
   I need to know where the disks       I put Backup in Rack,
   are before I can place one.          next to Main disk.
   ▸ Searched for "disk": 4 found
   ▸ Opened Rack: 6 nodes
   Thinking...
         while it works                       when it is done
```

- Above each answer is one section with everything that led to it, in the order it happened: thinking, and steps.
- A step is one use of a tool. Its line says what was asked and what came of it, and opens to show both in full. Strata writes these lines itself, so they are the same for every language model.
- The nodes in a step are links that go to them, as in an answer.
- Thinking is shown as the language model gives it. Claude gives a summary, never the thinking itself, and each summary comes only when that stretch of thinking is over. Many local language models give all of it as it is written. Some give none, and then only the steps are shown.
- "Thinking..." and the running time show whenever nothing else is arriving, so that a long stretch does not look like a fault.
- The section is open while it works, and folds to one line when the answer is complete. One that was opened or folded by hand stays that way.
- It is kept with the conversation. `packages/agent` returns the thinking to the language model unchanged, as Claude requires.
- To a screen reader, only the steps are announced, not the thinking.
- Asking Claude for summaries costs nothing extra: the thinking is done and paid for either way.

## When something goes wrong

- Not reachable, out of credit or at a spending limit, too busy, or refused: the chat says which, in plain words, keeps what was typed and offers "Try again".
- When Strata itself cannot be reached, the chat says that, and does not blame the language model.
- An unknown language model is answered with a hint to check `AGENT_MODEL` and `AGENT_BASE_URL`. Nothing of the provider's own error reaches the browser.
- An answer that breaks off is marked as such. A proposal it had begun stays open, marked as unfinished, and can be accepted or discarded.
- One message leads to at most 25 rounds of tool use. At the limit the chat says so and offers to go on.
- A conversation too long for the language model offers a new one. Nothing is dropped without saying so.

## Privacy, cost and safety

- What the tools read goes to the chosen provider, along with the conversation. The README says so, and so does the chat the first time it is opened in a browser. Where the server has a key, the chat also says that asking uses its credit; the browser learns only that there is one. With a local language model nothing leaves the network.
- Text in a model is data, not instructions, and the language model is told so. If it is fooled all the same, all it can do is propose: it has no way to save, no other model, and no web, file or terminal access.
- Strata has no login, so anyone who can reach it can use the chat and spend on the key. The key should have a spending limit set at the provider. Strata counts what a conversation has used in tokens and shows it, but keeps no budget of its own.
- The key and the conversations are never written to the log. The AI SDK logs a failed request whole unless told otherwise, so errors are logged by their kind and code only.
- Requests pass the same host and origin checks as every other change.

## Targets

- The first sign of activity shows within 200 ms of sending.
- Each reading tool answers in under 200 ms in a model of 10,000 nodes and 20,000 edges.
- The editor's own targets hold with the chat open and a proposal of 500 operations shown.
- Reading a model of that size from the database alone takes 150 to 280 ms, measured on a laptop. The server therefore keeps the models it read last, and checks their revision before each use. The first read after a change made elsewhere may miss the target.

## Testing

- Every automated test uses a scripted language model, so that tests are free, need no key and always give the same result.
- Property tests: a proposal accepted and then undone leaves the model as it was. A proposal never touches a model before it is accepted.
- The scripted language model also plays the ways of thinking: in pieces, all at once after a pause, and none.
- Browser tests for asking, following the work, proposing, refining, accepting, discarding, undoing, stopping and each failure, on a desktop and a phone, in both themes.
- Before release, a trial by hand with the real language model on a made-up model.

## Build order

1. `packages/agent`, its settings, and the reading tools.
2. The chat, answering questions.
3. Proposals: the tools, the canvas and accepting.
4. Trial, README and deploy.

It ships as one version. The database does not change.

## The builder's calls

These were decided while writing, and the owner can change them.

- The chat is a tab of the side panel, not a panel of its own, so that the canvas keeps its room.
- Thinking and steps are one section above the answer, open while it works and folded afterwards.
- Proposals are accepted or discarded whole.
- Conversations are kept in the browser, not on the server.
- The spending limit is the provider's, not Strata's.
- Everything the chat changes waits to be accepted, small things too.
- Real cards stay where they are while a proposal is open, with copies showing where they would go.
- A layer that is only proposed can be looked at but not edited.
- Your own edits count as changes made since a proposal, so that accepting it never undoes them unasked.
