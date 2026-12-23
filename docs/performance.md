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

## Limits

The test fails when a median misses a target:

- 500 nodes and 1,000 edges open, from the start of the server's answer to the frame that shows them all, in under 200 ms.
- Their 95th percentile frame while panning, and while zooming, is under 20 ms, both with all of them in view and in close with edge names showing.
- A one-node edit of 10,000 nodes and 20,000 edges is accepted by the API in under 100 ms.
- In a model of that size with 500 nodes in every layer, the top and a layer inside it open in under 200 ms, from their addresses (from the start of the server's answer) and, for a layer, from the key that opens it or goes back up.
  Panning at the top and inside a layer has a 95th percentile frame under 20 ms.
- Search in that model shows its results in under 100 ms.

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

Edge names show only from a zoom of 0.35, below which they are too small to read.
All 500 nodes fit the screen only further out than that, so their opening, and the panning and zooming with all of them in view, draw no names.
Panning and zooming are therefore also measured in close, at a zoom of 0.5, with names showing.
No opening with names is measured here, since this model does not open close enough to have any.
A frame time is the time between two animation frames, so 17 ms means no frame was missed on a 60 Hz screen.
An edit's time runs from the key going down, or the button lifting, to the first frame that shows the result.
It does not include saving, which happens after and does not hold the screen up.
The browser is Chromium's full headless build at 1440 by 900 with a device pixel ratio of 2, drawing with the graphics processor (ANGLE Metal).

The layered model has 20 layers of 500 nodes: the top, and one inside each of its first 19 nodes.
Most connections stay in their layer, and about one in twenty leads to another, so the top also draws combined connections and the layers inside it draw stand-ins, and each has more than 1,000 lines.
Opening a layer and going up are timed from the key going down to the first frame that shows all of the layer it leads to.

## Results

Measured on 2026-12-22 on an Apple M1 (8 cores, 16 GB), with a load average between 5 and 7, which is not a quiet machine.
The first three tables are from before layers, and all their nodes are at the top.

### 500 nodes and 1,000 edges, all in view, no edge names at this distance

| What | Median | Range |
| --- | --- | --- |
| Open, response start to painted | 188 ms | 173 to 195 ms |
| Panning, 95th percentile frame | 17 ms | 17 ms |
| Zooming, 95th percentile frame | 17 ms | 17 ms |
| A drop to screen | 16 ms | 16 to 28 ms |
| Undo to screen | 25 ms | 21 to 34 ms |
| An arrow key to screen | 26 ms | 18 to 33 ms |
| Adding a node to screen | 26 ms | 25 to 43 ms |
| Naming it to screen | 16 ms | 14 to 19 ms |
| Deleting it to screen | 24 ms | 18 to 30 ms |
| JavaScript heap | 33 MB | |

### The same model in close, with edge names

| What | Median | Range |
| --- | --- | --- |
| Panning, 95th percentile frame | 17 ms | 17 ms |
| Zooming, 95th percentile frame | 17 ms | 17 ms |

### 10,000 nodes and 20,000 edges

| What | Median | Range |
| --- | --- | --- |
| One-node edit accepted by the API | 7 ms | 7 to 15 ms |
| Open, response start to painted | 4.0 s | 3.9 to 4.0 s |
| Panning with everything in view, 95th percentile frame | 350 ms | 350 to 383 ms |
| Zooming from everything, 95th percentile frame | 467 ms | 383 to 500 ms |
| Panning close in, 95th percentile frame | 17 ms | 17 ms |
| A drop to screen | 36 ms | 32 to 44 ms |
| Undo to screen | 49 ms | 39 to 59 ms |
| An arrow key to screen | 52 ms | 45 to 54 ms |
| Adding a node to screen | 51 ms | 49 to 133 ms |
| Naming it to screen | 32 ms | 29 to 35 ms |
| Deleting it to screen | 61 ms | 57 to 74 ms |
| JavaScript heap, everything in view | 524 MB | |
| JavaScript heap, close in | 64 MB | |

### 10,000 nodes in layers of 500, and search

Not yet measured on a quiet machine.

## What limits a model of 10,000 nodes

These are about 10,000 nodes in one layer, which the canvas then has all of.

The aim is for an edit to show within 50 ms.
Some edits are a little over it, because a few steps of each one still grow with the model.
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
