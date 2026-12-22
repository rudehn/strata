# Performance

## Targets

The design asks for models of 10,000 nodes and 20,000 edges, 500 visible nodes that pan and zoom smoothly on a laptop, and a 500-node view that opens in under 200 ms.

## Running the measurement

`npm run perf` builds the app and measures it on seeded, made-up models, against the real server and a Postgres container.
It is not part of `npm run e2e`, because timings depend on the machine and on what else it is doing.
Run it on a quiet machine, and check the load with `uptime` first.
Each line it prints gives the median and the range of the repeated runs.

## Limits

The test fails when a median misses a target:

- 500 nodes and 1,000 edges open, from the start of the server's answer to the frame that shows them all, in under 200 ms.
- Their 95th percentile frame while panning, and while zooming, is under 20 ms.
- A one-node edit of 10,000 nodes and 20,000 edges is accepted by the API in under 100 ms.

The other numbers are recorded but have no limit, so that a busy moment does not fail the test over something that was never promised.
The limits are those of the machine below.
On a slower one, set `PERF_SLACK` to multiply them, for example `PERF_SLACK=2 npm run perf`.

## How it measures

Panning is a real mouse drag and zooming a real wheel, one event per frame.
A frame time is the time between two animation frames, so 17 ms means no frame was missed on a 60 Hz screen.
An edit's time runs from the key going down, or the button lifting, to the first frame that shows the result.
It does not include saving, which happens after and does not hold the screen up.
The browser is Chromium's full headless build at 1440 by 900 with a device pixel ratio of 2, drawing with the graphics processor (ANGLE Metal).

## Results

Measured on 2026-12-22 on an Apple M1 (8 cores, 16 GB), with a load average around 4.

### 500 nodes and 1,000 edges, all in view

| What | Median | Range |
| --- | --- | --- |
| Open, response start to painted | 177 ms | 174 to 178 ms |
| Panning, 95th percentile frame | 17 ms | 17 ms |
| Zooming, 95th percentile frame | 17 ms | 17 ms |
| A drop to screen | 16 ms | 15 to 20 ms |
| Undo to screen | 22 ms | 21 to 29 ms |
| An arrow key to screen | 23 ms | 19 to 27 ms |
| Adding a node to screen | 31 ms | 24 to 42 ms |
| Naming it to screen | 20 ms | 16 to 25 ms |
| Deleting it to screen | 20 ms | 18 to 33 ms |
| JavaScript heap | 33 MB | |

### 10,000 nodes and 20,000 edges

| What | Median | Range |
| --- | --- | --- |
| One-node edit accepted by the API | 7 ms | 7 to 15 ms |
| Open, response start to painted | 4.0 s | 3.9 to 4.0 s |
| Panning with everything in view, 95th percentile frame | 350 ms | 250 to 350 ms |
| Zooming from everything, 95th percentile frame | 167 ms | 100 to 250 ms |
| Panning close in, 95th percentile frame | 17 ms | 17 ms |
| A drop to screen | 35 ms | 32 to 44 ms |
| Undo to screen | 43 ms | 41 to 63 ms |
| An arrow key to screen | 51 ms | 46 to 57 ms |
| Adding a node to screen | 54 ms | 50 to 142 ms |
| Naming it to screen | 34 ms | 32 to 40 ms |
| Deleting it to screen | 61 ms | 58 to 79 ms |
| JavaScript heap, everything in view | 524 MB | |
| JavaScript heap, close in | 64 MB | |

## What limits a model of 10,000 nodes

The aim is for an edit to show within 50 ms.
Some edits are a little over it, because a few steps of each one still grow with the model.
Core copies the maps of all nodes and edges to apply a batch.
The store compares every record to keep the unchanged ones identical.
The canvas lists every node and edge again.
React Flow then takes in every node and edge again, which is its own work and not ours to shorten.
Getting well under 50 ms would mean a canvas that is given only what is in view, which belongs with the layers that will let a model this size be read at all.

With all 10,000 nodes in view, panning and zooming stall, because nodes enter and leave the drawn set as the view moves.
Nothing can be read at that distance, and the targets ask for 500 visible nodes.
Close in, where work is done, frames are as quick as in a small model.

## What keeps it fast

- The view a model opens with is worked out before it is drawn, so that it is drawn once.
- Edge names are placed only for lines in view, and only where they are big enough to read.
- After a change, only the names near it are placed again.
- Up to 600 nodes, all are drawn and a pan only moves them; beyond that, only those in view are drawn.
