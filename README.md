# Strata

Strata is a self-hosted editor for models made of nodes and the connections between them.
Both can carry typed properties, which makes a model a property graph.
You draw it on a canvas, and it saves as you work.

![A made-up home network in the editor: a gateway, three subnets and what is on them, in the light theme.](docs/images/editor-light.png)

![The same model inside the gateway, in the dark theme: its switch and radios, joined to faded stand-ins for what is outside.](docs/images/editor-dark.png)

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

## What it does

- Create, rename, duplicate and delete models.
  A deleted model stays in the trash for 30 days, where it can be restored.
- Add, connect, move, rename, duplicate and delete on a canvas, with autosave and undo.
- Connect to any node in the model, and move nodes into another node or back out, keeping their connections.
- Edit names, types, descriptions and properties in a side panel.
  A property is text, a number, yes or no, a date or a link.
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

The editor exists, with layers, search and hiding connections by type.
A history panel is not built.

Agent access is not built either: there is no MCP server, automatic layout or live updating between windows.
The REST API that the web app uses is the only programmatic way in.

The [design](docs/superpowers/specs/2026-12-21-strata-design.md) describes all of it, and [layers](docs/superpowers/specs/2026-12-22-layers-design.md) the second version.

## Security

**Strata has no login.**
Anyone who can reach it can read, change and delete every model.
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

A request under any other host name is refused, except the health check at `/api/health`.

## Keyboard shortcuts

`⌘` is for macOS; use `Ctrl` elsewhere.

| Keys | Action |
|---|---|
| `⌘K` or `/` | Search the whole model; `⌘K` also while typing |
| `N` | Add a node in the middle of the view |
| `C` | Connect the selected node to any other |
| `M` | Move the selected nodes into another node, or to the top |
| `⌘D` | Duplicate the selected nodes, with what is inside them |
| `E` | Edit details of the selection, or of the open node or the model |
| `Enter` | Name the selected node or connection, or open a stand-in |
| `Space` | Select the node or connection that has the focus |
| `Tab`, `Shift+Tab` | Move the focus between nodes and connections |
| Arrow keys | Move the selected nodes; with `Shift`, further |
| `Delete` or `Backspace` | Delete the selection |
| `⌘Z`, `Shift+⌘Z` | Undo, redo |
| `⌘A` | Select everything |
| `Shift+1` | Zoom to fit |
| `O` | Open the selected node |
| `U` | Go up a layer |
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
There are no accounts, so every change is recorded as "You".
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

The code is in `packages/core` (the model and the operations that change it, used by both sides), `apps/server` (the REST API, which also serves the web app) and `apps/web` (the editor).
