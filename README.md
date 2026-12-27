# Strata

Strata is a self-hosted editor for models made of nodes and the connections between them.
Both can carry typed properties, which makes a model a property graph.
You draw it on a canvas, and it saves as you work.

![A made-up home network in the editor: a gateway, three subnets and what is on them, in the light theme.](docs/images/editor-light.png)

![The same model inside the gateway, in the dark theme: its switch and radios, joined to faded stand-ins for what is outside.](docs/images/editor-dark.png)

## Chat

With a language model set up (see [settings](#settings)), the editor has a chat about the model that is open.
It is off until then, and everything else works without it.

![A made-up home network with the chat open: the assistant has proposed a backup disk inside the server, shown dashed on the canvas, with "Accept" and "Discard" below its answer.](docs/images/chat-light.png)

- Ask a question about the model.
  Nodes and connections that an answer names are links that go to them.
- Tell it to add, change, move or remove nodes and connections.
  What it would do is shown on the canvas as a proposal, and nothing changes until you choose "Accept".
  Later messages add to the same proposal, and "Discard" drops it.
  Below the chat's answer, the proposal says what it does in each layer, and what every changed value would become.
- Accepting is one change in the model, recorded as "Assistant", and one undo takes it back.
  If something the proposal sets or removes has changed since it was made, you are told, and can accept it anyway or ask again.
- Follow the work: above each answer are the assistant's steps, and its thinking where the language model gives it.
  "Stop" ends an answer.
- The assistant is told which layer is open and what is selected, so that "this" and "here" work.
  The selection can be left out.
- A conversation belongs to one model and is kept in this browser until "New conversation".
  So is a message that is typed and not yet sent, until it is sent.

It works on the open model only, and has no web, file or terminal access.
One message leads to at most 25 rounds of steps, and a proposal holds at most 500 operations.
The [design](docs/superpowers/specs/2026-12-23-agent-chat-design.md) has the details.

### What is sent to whom

Your browser talks to the Strata server only, and the server talks to the provider you set up.
The key stays on the server.
With each message the provider receives:

- the whole conversation so far, with what the assistant read from the model in it: names, types, descriptions and properties,
- which layer is open and what is selected, by name,
- what became of its proposals, and the open proposal as far as it reads it.

The chat says where this goes the first time it is opened in a browser.
The provider does not receive the whole model unless the assistant reads all of it.
With a language model that runs on your own network, nothing leaves it.

With `anthropic`, what is sent goes to Anthropic.
The default language model, `claude-opus-5-6`, requires that Anthropic keep requests for 30 days, unless your organization has an arrangement that says otherwise; see [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention).

**Anyone who can reach Strata can use the chat, and spend on your key.**
Set a spending limit at the provider before you give it a key.
For Anthropic, do that under [spend limits](https://platform.claude.com/spending/spend-limits) in the Claude Console, for the organization or for a workspace that only Strata's key is in.
Strata shows how many tokens a conversation has used, and keeps no budget of its own.

The key and the conversations are never written to the server's log.

## Layers

Any node can hold other nodes, to any depth: a server holds its disks and a virtual machine, which holds its containers.
Open a node to see what is inside it, with a click on "7 inside" on its card, and follow the breadcrumbs back up.
A layer opens with all of it in view where its names can then be read, and else on what is inside it.
A connection to something deeper is drawn to the node on screen that holds it, so each layer stays small and readable.
Selecting that node lists such connections under "From inside", so no line goes unexplained.
Inside a node, what lies outside it shows as faded stand-ins that you can connect to and open.

## Lines

A line says what its connection is called, or its type, and names an end that is deeper than its card, such as "to Disk 2".
Several connections between the same two cards are one line, counted by type: "wi-fi ×6, cable".
The five most used types each get a color and a pattern of their own, any connection can be given others, and the "Connections" list is the key.
A line bends round a card in its way, or else passes under it with a gap, so that it is not taken to belong to it.

## Arrange

"Arrange" in the toolbar, or `L`, suggests where the cards of the open layer might stand, and nothing is saved until you choose "Keep".

- "Suggested" is columns from left to right, with loose cards in a grid.
  "Left to right", "Radial", "Force" and "Grid" are one press away, each shown on the real cards.
- "Keep" saves the new places as one change, which one undo takes back.
  "Cancel", `Escape` or `L` again puts the cards and the view back.
- A preview is only for looking at: pan, zoom and "Zoom to fit" work, and nothing is edited or selected.
  `U` ends it and goes up a layer.
- A layout that could not be worked out is said on the bar, with "Try again".
  Choosing that layout again tries it again too.
- On a phone the choices are a sheet at the bottom, and the panel is put away until the preview ends.

It works on the open layer only, on all of it, and runs in your browser.
"Suggested", "Left to right" and "Force" use [ELK](https://eclipse.dev/elk/), the Eclipse Layout Kernel, as [elkjs](https://github.com/kieler/elkjs), which is offered under the [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/) or the GPL 3.0 or later.
It is downloaded the first time you press "Arrange".
The names, versions and licenses of the libraries shipped to the browser are in `licenses.txt`, which the server serves at `/licenses.txt`.
It has the license text of each library that publishes one.
The [design](docs/superpowers/specs/2026-12-26-arrange-design.md) has the details.

## What it does

- Create, rename, duplicate and delete models.
  A deleted model stays in the trash for 30 days, where it can be restored.
- Add, connect, move, rename, duplicate and delete on a canvas, with autosave and undo.
- Connect to any node in the model, and move nodes into another node or back out, keeping their connections.
- Edit names, types, descriptions and properties in a side panel.
  A property is text, a number, yes or no, a date or a link.
- Show a node's description on its card, under its name and type.
  A card shows as many whole lines of it as its height holds, and ends in an ellipsis where there is more.
  A card of the default size shows none.
  "Description on the card" in the side panel makes the cards of the selected nodes wide and tall enough, for five lines at most, or gives them the default size again.
- Give a node or a connection a type in your own words, or none.
  Strata has no types of its own, and suggests those the model already uses.
- Search the whole model by name, type, description or property, and go to what is found.
  A word is found written with or without a hyphen, as "wifi" and "wi-fi" are.
- Connect to, delete and swap the ends of what is selected from the side panel.
  A connection just made is selected, so that it can be named at once.
- Hide connections by type, to read one kind of thing at a time.
  The canvas says which types are hidden.
  It is a choice of view, kept in your browser, and changes nothing in the model.
- Light and dark themes, keyboard control, and reading and simple edits on a phone.

## State of the project

The editor exists, with layers, search, hiding connections by type and the chat.
The chat has been tested with a scripted language model only: the [trial](docs/trial.md) with a real one is still to be done.
A history panel is not built.

There is no MCP server for agents outside Strata, and no live updating between windows.
Agents, the chat among them, cannot arrange a layer.
The REST API that the web app uses is the only programmatic way in.

The [design](docs/superpowers/specs/2026-12-21-strata-design.md) describes all of it, [layers](docs/superpowers/specs/2026-12-22-layers-design.md) the second version, [agent chat](docs/superpowers/specs/2026-12-23-agent-chat-design.md) the chat, and [arrange](docs/superpowers/specs/2026-12-26-arrange-design.md) the layouts.

## Security

**Strata has no login.**
Anyone who can reach it can read, change and delete every model, and use the chat if there is one, which spends on your key.
Run it on a private network, such as a VPN, and never expose it to the internet.

The server answers only to the host names in `ALLOWED_HOSTS` and refuses changes sent from other websites.
That stops a web page open in your browser from driving it, and is not a substitute for the private network.

## Run it with Docker Compose

The image is `ghcr.io/rudehn/strata`, for amd64 and arm64.
If pulling it is refused, run `docker login ghcr.io` with a token that can read packages.

Save this as `compose.yaml`:

```yaml
name: strata
services:
  app:
    image: ghcr.io/rudehn/strata:latest
    restart: unless-stopped
    environment:
      DATABASE_URL: postgres://strata:${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}@db:5432/strata
      ALLOWED_HOSTS: ${ALLOWED_HOSTS:-localhost:8080}
      # For the chat, which is off while AGENT_PROVIDER is empty. See "Settings".
      AGENT_PROVIDER: ${AGENT_PROVIDER:-}
      AGENT_MODEL: ${AGENT_MODEL:-}
      AGENT_API_KEY: ${AGENT_API_KEY:-}
      AGENT_BASE_URL: ${AGENT_BASE_URL:-}
    ports:
      - "127.0.0.1:8080:8080"
    depends_on:
      db:
        condition: service_healthy
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
  db:
    image: postgres:16.15-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: strata
      POSTGRES_DB: strata
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}
    volumes:
      - data:/var/lib/postgresql/data
    healthcheck:
      # Over TCP, which the database does not answer while it is still setting itself up.
      test: ["CMD", "pg_isready", "--host=127.0.0.1", "--username=strata", "--dbname=strata"]
      interval: 10s
      start_period: 60s
      start_interval: 1s
volumes:
  data:
```

Then make a database password and start it:

```sh
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env
docker compose up -d
```

Open <http://localhost:8080>.
To reach it from other machines, put a proxy on your private network in front of it, or change the published address under `ports`, and add the name people use to `ALLOWED_HOSTS` in `.env`.
The image checks its own health, and the database is reachable only by the app.

## Settings

The server reads these from the environment.

| Setting | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | The Postgres connection string. |
| `ALLOWED_HOSTS` | yes | Every host name people use to reach the server, comma-separated, with the port where the address has one, such as `strata.example:8080,localhost:8080`. |
| `PORT` | no | The port to listen on, 8080 unless set. |
| `AGENT_PROVIDER` | no | `anthropic`, or `openai-compatible` for a local or other server. Without it there is no chat. |
| `AGENT_MODEL` | for `openai-compatible` | The language model's name. For `anthropic` it is `claude-opus-5-6` unless set. |
| `AGENT_API_KEY` | for `anthropic` | The key. An `openai-compatible` server gets it too, if set. |
| `AGENT_BASE_URL` | for `openai-compatible` | The server's address, with `http` or `https`. For `anthropic` it is Anthropic's own unless set, and one that is set has to end in `/v1`, such as `https://gateway.example/v1`. |

A request under any other host name is refused, except the health check at `/api/health`.
The server does not start with a setting that is missing or wrong, and names it.

### Chat with Claude

Add this to `.env` next to `compose.yaml`, and run `docker compose up -d` again:

```sh
AGENT_PROVIDER=anthropic
AGENT_API_KEY=your-key
```

### Chat with a language model of your own

Any server with an OpenAI-compatible API will do, with a language model that can call tools.
This is for one that listens on port 11434 of the machine that runs Docker:

```sh
AGENT_PROVIDER=openai-compatible
AGENT_MODEL=your-model-name
AGENT_BASE_URL=http://host.docker.internal:11434/v1
```

Inside the container, `localhost` is the container itself.
On Linux, `host.docker.internal` is known only with this under the `app` service, and the language model's server has to listen on an address that containers can reach, not on `127.0.0.1` alone:

```yaml
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

### Notes for whoever runs it

- A very large conversation, with a request near the limit of 32 MB, can take up to about 1.3 GB of memory for a moment.
  Mind that if the container has a memory limit.
- A slow language model that sends nothing for about 300 seconds may be cut off.

## Keyboard shortcuts

`⌘` is for macOS; use `Ctrl` elsewhere.

| Keys | Action |
|---|---|
| `⌘K` or `/` | Search the whole model; `⌘K` also while typing |
| `N` | Add a node in the middle of the view |
| `C` | Connect the selected node to any other |
| `M` | Move the selected nodes into another node, or to the top |
| `⌘D` | Duplicate the selected nodes, with what is inside them |
| `L` | Arrange the layer, or end the preview of an arrangement |
| `E` | Edit details of the selection, or of the open node or the model |
| `A` | Open the chat and ask, where there is a chat |
| `Enter` | Name the selected node or connection, or open a stand-in; keep the arrangement that is previewed |
| `Space` | Select the node or connection that has the focus |
| `Tab`, `Shift+Tab` | Move the focus between nodes and connections |
| Arrow keys | Move the selected nodes; with `Shift`, further |
| `Delete` or `Backspace` | Delete the selection |
| `⌘Z`, `Shift+⌘Z` | Undo, redo |
| `⌘A` | Select everything |
| `Shift+1` | Zoom to fit |
| `O` | Open the selected node |
| `U` | Go up a layer, which ends a preview |
| `Shift+F10` | Open the menu of actions |
| `Escape` | Cancel a drag or what is being typed, then clear the selection |
| `?` | List the shortcuts |

Menus show the key for each thing that has one.

With a mouse, double-click empty space to add a node, a node to open it, or a connection to name it.
A double tap opens and names in the same way.
Right-click opens the menu of actions, as a long press does on a touch screen.
`Shift`, `⌘` or `Ctrl` with a click adds to the selection, and `Shift` with a drag selects an area.

## How data is stored

Everything is in Postgres, in four tables: `models`, `nodes`, `edges` and `changes`.
The app keeps nothing on its own disk.

Every edit is recorded in `changes` with what it did and when, which is what undo works from.
There are no accounts, so every change is recorded as "You", except an accepted proposal of the chat, which is recorded as "Assistant".
Conversations are not in the database: each browser keeps its own, and a backup does not hold them.
Models in the trash for over 30 days are removed for good, with their history, when the server starts and once a day after that.
The server brings the database's tables up to date by itself when it starts.

## Backup and restore

With the Compose file above, this writes the whole database to one file, while Strata keeps running:

```sh
docker compose exec -T db pg_dump --username=strata --format=custom strata > strata.dump.new &&
mv strata.dump.new strata.dump
```

A dump that fails leaves the last good one as it was.
Keep copies somewhere other than the machine that runs Strata.

A dump can be restored by the version of Strata that made it or a newer one, not by an older one.
Everything changed since the dump was made is lost.

To restore, put `strata.dump` next to `compose.yaml`.
On a new machine, make `.env` first, as above; the password need not be the old one.
Then run these as one command.
The dump is read into a second database, which takes the place of the first only once all of it has been read.

```sh
docker compose up -d --wait db &&
docker compose stop app &&
docker compose exec -T db dropdb --username=strata --if-exists --force strata_restore &&
docker compose exec -T db createdb --username=strata strata_restore &&
docker compose exec -T db pg_restore --username=strata --dbname=strata_restore --single-transaction < strata.dump &&
docker compose exec -T db dropdb --username=strata --if-exists --force strata_old &&
docker compose exec -T db psql --username=strata --dbname=postgres --set=ON_ERROR_STOP=1 \
  --command='ALTER DATABASE strata RENAME TO strata_old; ALTER DATABASE strata_restore RENAME TO strata' &&
docker compose up -d --wait app
```

If a step fails, the ones after it do not run.
A failure before the last command leaves your data as it was, with Strata stopped until you run `docker compose up -d`.

**If Strata does not start after the last command, do not run the restore again.**
Your data from before is now only in `strata_old`, which the next restore removes.
Put it back with this, which keeps what was restored in `strata_failed`:

```sh
docker compose stop app &&
docker compose exec -T db psql --username=strata --dbname=postgres --set=ON_ERROR_STOP=1 \
  --command='ALTER DATABASE strata RENAME TO strata_failed; ALTER DATABASE strata_old RENAME TO strata' &&
docker compose up -d --wait app
```

The data from before a restore stays in the database `strata_old` until the next restore.
Once you are happy with the result, this removes it:

```sh
docker compose exec -T db dropdb --username=strata strata_old
```

**After a restore, restart the server and reload every open tab.**
The commands above restart the server, which holds recently used models in memory.
A tab left open still holds the models as they were before the restore, so reload it before editing.

## Development

You need Node 24, or 26 or later, and Docker.
The `@rudehn/*` design system packages come from GitHub Packages and are private, so installing needs a `GITHUB_TOKEN` that can read them.

```sh
GITHUB_TOKEN=$(gh auth token) npm ci
cp .env.example .env
docker compose -f compose.dev.yaml up -d
npm run dev --workspace @strata/server
```

In a second terminal:

```sh
npm run dev --workspace @strata/web
```

Open <http://localhost:5173>.

| Command | What it does |
|---|---|
| `npm run check` | Lint, type checks, tests and the build |
| `npm run e2e` | Browser tests; first run `npx playwright install chromium webkit` |
| `npm run perf` | Speed measurement, as [performance](docs/performance.md) describes |

To build the image and run the browser tests against it, locked down as it is deployed:

```sh
GITHUB_TOKEN=$(gh auth token) docker build --secret id=github_token,env=GITHUB_TOKEN -t strata:local .
STRATA_IMAGE=strata:local npm run e2e --workspace @strata/e2e
```

The chat needs a language model in development too: set it in `.env`, as [`.env.example`](.env.example) shows.
The tests use a scripted one, and need no key.

The code is in `packages/core` (the model, the operations that change it, and where lines and outside cards are drawn), `packages/layout` (arranges the cards of a layer), `packages/agent` (the only part that knows which language model is asked), `apps/server` (the REST API and the chat's tools, which also serves the web app) and `apps/web` (the editor).
