# Performance

## Targets

The design asks for models of 10,000 nodes and 20,000 edges, 500 visible nodes that pan and zoom smoothly on a laptop, and a 500-node view that opens in under 200 ms.
The [layers design](superpowers/specs/2026-12-22-layers-design.md) asks the same of each layer, and that search answers within 100 ms.

## Running the measurement

`npm run perf` builds the app and measures it on seeded, made-up models, against the real server and a Postgres container.
It is not part of `npm run e2e`, because timings depend on the machine and on what else it is doing.
Run it on a quiet machine, and check the load with `uptime` first.
The machine has to stay awake throughout: on a Mac, `caffeinate -di npm run perf` with the lid open.
Each line it prints gives the median and the range of the repeated runs.

`npm run perf` fails for now: opening a layer of 500 from its address takes longer than its limit, and on some runs two more cases do.
[Targets that are missed](#targets-that-are-missed) says by how much.

## Limits

The test fails when a median misses a target:

- 500 nodes and 1,000 edges open, from the start of the server's answer to the frame that shows them all, in under 200 ms.
- Their 95th percentile frame while panning, and while zooming, is under 20 ms, both with all of them in view and in close with edge names showing.
- A one-node edit of 10,000 nodes and 20,000 edges is accepted by the API in under 100 ms.
- In a model of that size with 500 nodes in every layer, the top and a layer inside it open in under 200 ms, from their addresses (from the start of the server's answer) and, for a layer, from the key that opens it or goes back up.
  Panning at the top and inside a layer has a 95th percentile frame under 20 ms.
- Search in that model shows its results in under 100 ms.
- "Suggested" arranges a layer of 20 cards, 30 connections and 6 outside cards in under 1 s, from the key to the cards at rest, with the layout engine loaded.

The limits on opening from an address cover only what comes after the server begins to answer: receiving the answer, parsing it, and working out and drawing what it shows.
The design asks for both together, server time and drawing, in under 200 ms.
The server's part is not under any limit here.
It is recorded, with the whole time from the start of the request, for every opening from an address, so that the two can be set against the design.
The limits are on first visits, each in a new browser context, which has no copy of the model and none of the app's scripts, compiled or not.
Each address is then opened again in the same context, where the server only answers that the model has not changed and the browser reads its own copy.
Those visits are recorded apart, under "visited again", and have no limit.
Opening a layer by key and going back up ask nothing of the server, so their limit covers all of it.

The other numbers are recorded but have no limit, so that a busy moment does not fail the test over something that was never promised.
The limits are those of the machine below.
On a slower one, set `PERF_SLACK` to multiply them, for example `PERF_SLACK=2 npm run perf`.

## How it measures

Panning is a real mouse drag and zooming a real wheel, one event per frame.
The models' connections have several types, and one in ten has none, so that lines of every pattern are among those drawn.

Edge names show only from a zoom of 0.5, below which they are too small to read.
All 500 nodes fit the screen only further out than that, so the panning and zooming with all of them in view draw no names.
Panning and zooming are therefore also measured in close, at a zoom of 0.5, with names showing.
A layer too large to be read whole opens in close, on the card in its middle, and so its opening draws names; the measurements with everything in view zoom out to it first.
The results below were taken before this, when such a layer opened with all of it in view and no names.
A frame time is the time between two animation frames, so 17 ms means no frame was missed on a 60 Hz screen.
An edit's time runs from the key going down, or the button lifting, to the first frame that shows the result.
It does not include saving, which happens after and does not hold the screen up.
The browser is Chromium's full headless build at 1440 by 900 with a device pixel ratio of 2, drawing with the graphics processor (ANGLE Metal).

The layered model has 20 layers of 500 nodes: the top, and one inside each of its first 19 nodes.
Most connections stay in their layer, and about one in twenty leads to another, so the top also draws combined connections and the layers inside it draw stand-ins, and each has more than 1,000 lines.
Opening a layer and going up are timed from the key going down to the first frame that shows all of the layer it leads to.

## Results

Measured on 2026-12-23 at commit 270017a, on a quiet Apple M1 (8 cores, 16 GB), with a load average between 3 and 5.
The whole measurement was run twice, and each figure is the higher of the two runs' medians.
An opening is timed to the frame that shows all that was asked for.

### 500 nodes and 1,000 edges, all in view, no edge names at this distance

| What | First visit | Visited again |
| --- | --- | --- |
| Open, response start to painted | 168 ms | 167 ms |
| Of the server, before that | 13 ms | 12 ms |
| Open, request start to painted | 180 ms | 176 ms |

| What | Time |
| --- | --- |
| Panning, 95th percentile frame | 17 ms |
| Zooming, 95th percentile frame | 17 ms |
| A drop to screen | 20 ms |
| Undo to screen | 32 ms |
| An arrow key to screen | 26 ms |
| Adding a node to screen | 38 ms |
| Naming it to screen | 16 ms |
| Deleting it to screen | 53 ms |
| JavaScript heap | 33 MB |

### The same model in close, with edge names

| What | Time |
| --- | --- |
| Panning, 95th percentile frame | 17 ms |
| Zooming, 95th percentile frame | 17 ms |

### 10,000 nodes and 20,000 edges, all in one layer

| What | First visit | Visited again |
| --- | --- | --- |
| Open, response start to painted | 3.3 s | 3.2 s |
| Of the server, before that | 85 ms | 79 ms |
| Open, request start to painted | 3.3 s | 3.2 s |

| What | Time |
| --- | --- |
| One-node edit accepted by the API | 8 ms |
| Panning with everything in view, 95th percentile frame | 300 ms |
| Zooming from everything, 95th percentile frame | 433 ms |
| Panning close in, 95th percentile frame | 17 ms |
| A drop to screen | 39 ms |
| Undo to screen | 66 ms |
| An arrow key to screen | 59 ms |
| Adding a node to screen | 75 ms |
| Naming it to screen | 37 ms |
| Deleting it to screen | 88 ms |
| JavaScript heap, everything in view | 517 MB |
| JavaScript heap, close in | 66 MB |

### 10,000 nodes and 20,000 edges, in layers of 500

| What | First visit | Visited again |
| --- | --- | --- |
| Open the top, response start to painted | 253 ms | 216 ms |
| Of the server, before that | 76 ms | 64 ms |
| Open the top, request start to painted | 331 ms | 280 ms |
| Open a layer, response start to painted | 237 ms | 202 ms |
| Of the server, before that | 79 ms | 79 ms |
| Open a layer, request start to painted | 316 ms | 277 ms |

| What | Time |
| --- | --- |
| Opening a layer by key to screen | 170 ms |
| Going up to screen | 178 ms |
| Panning at the top, 95th percentile frame | 17 ms |
| Dragging a node at the top, 95th percentile frame | 17 ms |
| Panning inside a layer, 95th percentile frame | 17 ms |
| Dragging a node inside a layer, 95th percentile frame | 17 ms |

### Search in that model

| What | Time |
| --- | --- |
| The first search to screen | 34 ms |
| A one-letter search to screen | 20 ms |

### Arrange

Measured on 2026-12-27 on the same machine, with a load average between 1 and 4, the layout engine loaded.
The time runs from the key `L`, or the click on "Force", to the cards and the view at rest, and so includes the slide of 250 ms.
Each layer has 6 outside cards, and its connections include one to each.

| Layer | Suggested | Force |
| --- | --- | --- |
| 20 cards, 30 connections | 0.38 s | |
| 100 cards, 150 connections | 1.1 s | |
| 150 cards, 225 connections | 1.6 s | 6.9 s |
| 150 cards, 300 connections | 2.9 s | |
| 300 cards, 450 connections | 0.46 s | |

Only the first row has a limit.
The figures in this table were taken before the arrangement judged the names on lines, and have not been taken again in a browser since.
A layout of named lines takes longer: in Node, with other work loading the machine, "Suggested" took 0.35 s for 20 cards with 30 named lines, 3.0 s for 100 cards with 200, and 3.4 s for 150 cards with 300.
Beyond 100 cards or 200 lines it is not laid out again with wider columns.
Up to 150 cards and 300 connections every variation of a layout is tried, and beyond that only the plain one, which is why 300 cards are quicker than 150.
"Force" at 150 cards is the slowest choice, and the bar says that it is working meanwhile.

## Targets that are missed

A model of 10,000 nodes in layers of 500, opened from an address on a first visit, takes about 253 ms (the top) and 237 ms (a layer) after the server's answer begins, against 200 ms.
With the server's part it takes about 330 and 315 ms.
Moving between layers, by key or going back up, was within the target when this was measured.

About 194 ms is drawing a layer of 500 cards and over 1,000 lines.
About 74 ms grows with the whole model, as measured by comparing with a cut-down model.
The two were measured apart from the tables above, and do not add up to their figures exactly.
The way under the target would be to send the open layer first.

The limits are unchanged, so `npm run perf` fails on these cases.

On 2026-12-27, on the same machine with a load average between 3 and 5, two more limits were missed, by the version before "Arrange" (commit a2db7c3) as much as with it.
Opening 500 nodes took 205 to 208 ms, and going up to a layer of 500 took 220 to 232 ms, both against 200 ms.

## What limits a model of 10,000 nodes

These are about 10,000 nodes in one layer, which the canvas then has all of.

The aim is for an edit to show within 50 ms.
Some edits are over it, by up to about 40 ms, because a few steps of each one still grow with the model.
Core copies the maps of all nodes and edges to apply a batch.
The store compares every record to keep the unchanged ones identical.
The canvas lists every node and edge again.
React Flow then takes in every node and edge again, which is its own work and not ours to shorten.
Layers take away the canvas's part: it is given only the open layer, so a model this size that is divided into layers keeps each view small.
Copying the maps and comparing every record still grow with the whole model, however it is divided.

With all 10,000 nodes in view, panning and zooming stall, because nodes enter and leave the drawn set as the view moves.
Nothing can be read at that distance, and the targets ask for 500 visible nodes.
Close in, where work is done, frames are as quick as in a small model.

## What keeps it fast

- The view a model opens with is worked out before it is drawn, so that it is drawn once.
- Edge names are placed only for lines in view, and only where they are big enough to read.
- After a change, only the names near it are placed again.
- Up to 600 nodes, all are drawn and a pan only moves them; beyond that, only those in view are drawn.
