// How fast the editor is, on seeded models, against the built app. Run with `npm run perf`, on a quiet machine.
import { randomUUID } from "node:crypto";
import os from "node:os";
import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode, LayerId, Operation } from "@strata/core";
import type { Browser, CDPSession, Page } from "@playwright/test";
import { expect, test, zoomToFit } from "../fixtures.ts";
import { idOf, layerToArrange, seeded } from "./seed.ts";

// For a machine slower than the one the limits were set on.
const SLACK = Number(process.env.PERF_SLACK ?? 1);
const RUNS = 5;

const results: string[] = [];
const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const median = (values: number[]) => sorted(values)[Math.floor(values.length / 2)]!;
const percentile = (values: number[], p: number) => sorted(values)[Math.ceil(values.length * p) - 1]!;
const ms = (value: number) => `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`;

function record(what: string, values: number[], unit: (value: number) => string = ms): void {
  const line = `${what}: median ${unit(median(values))}, ${unit(sorted(values)[0]!)} to ${unit(sorted(values).at(-1)!)} (${values.length} runs)`;
  results.push(line);
  console.log(line);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown";
  });
  await page.close();
  console.log(`${os.cpus()[0]!.model}, ${os.cpus().length} cores, load ${os.loadavg()[0]!.toFixed(1)}; ${renderer}`);
});

/** Parts of opening a model from an address, to the first frame that shows the whole of what was asked for. */
interface Opening {
  /** From the request for the model. */
  whole: number;
  /** Of that, until the server began to answer. */
  server: number;
  /** And the rest, which is what the limit is on. */
  after: number;
  /** Whether the model was sent, not only said by the server to be unchanged from what the browser had. */
  sent: boolean;
}

function recordOpening(what: string, openings: Opening[]): void {
  record(`${what}, request start to painted`, openings.map(({ whole }) => whole));
  record(`${what}, of that the server's part`, openings.map(({ server }) => server));
  record(`${what}, response start to painted`, openings.map(({ after }) => after));
}

async function open(page: Page, id: string, nodes: number, edges: number, layer?: string): Promise<Opening> {
  await page.addInitScript(
    ({ nodes, edges }) => {
      const drawn = () =>
        document.getElementsByClassName("react-flow__node").length >= nodes &&
        document.getElementsByClassName("react-flow__edge").length >= edges;
      const look = () => {
        if (!drawn()) return requestAnimationFrame(look);
        // The frame after the one they were found in has them on the screen.
        requestAnimationFrame(() => setTimeout(() => ((window as { painted?: number }).painted = performance.now())));
      };
      requestAnimationFrame(look);
    },
    { nodes, edges },
  );
  await page.goto(layer ? `/models/${id}/${layer}` : `/models/${id}`);
  await page.waitForFunction(() => (window as { painted?: number }).painted !== undefined, null, { timeout: 120_000 });
  return page.evaluate((id) => {
    const [answer] = performance.getEntriesByType("resource").filter(({ name }) => name.endsWith(`/api/models/${id}`));
    const { requestStart, responseStart } = answer as PerformanceResourceTiming;
    const { transferSize, encodedBodySize } = answer as PerformanceResourceTiming;
    const { painted } = window as unknown as { painted: number };
    return {
      whole: painted - requestStart,
      server: responseStart - requestStart,
      after: painted - responseStart,
      // What came over is the body and its headers, or headers alone, which are far smaller than any model here.
      sent: transferSize > encodedBodySize,
    };
  }, id);
}

/**
 * Opens an address as someone who has never been here, in a browser context of its own with no copy of the model or of
 * the app, and then once more in the same one. A context that has been there is only told that nothing changed and reads
 * its own copy, which is quicker and not what the limit is about. Both are recorded.
 * @returns the first visits.
 */
async function visits(
  browser: Browser,
  what: string,
  runs: number,
  ...address: [id: string, nodes: number, edges: number, layer?: string]
): Promise<Opening[]> {
  const first: Opening[] = [];
  const again: Opening[] = [];
  for (let run = 0; run < runs; run++) {
    // With the screen and server of the run's own settings.
    const context = await browser.newContext();
    for (const openings of [first, again]) {
      const tab = await context.newPage();
      openings.push(await open(tab, ...address));
      await tab.close();
    }
    await context.close();
  }
  expect(first.map(({ sent }) => sent), `${what}: the model was sent to each first visit`).not.toContain(false);
  recordOpening(what, first);
  recordOpening(`${what}, visited again`, again);
  return first;
}

// What has to move for a pan or a drag to have happened.
const VIEW = ".react-flow__viewport";
const cardOf = (id: string) => `.react-flow__node[data-id="${id}"]`;

/** The time between frames while something is done to the page, and in how many places `moves` was seen meanwhile. */
async function framesDuring(page: Page, moves: string, act: () => Promise<void>) {
  await page.evaluate((moves) => {
    const state = window as unknown as { frames?: number[]; places?: Set<string> };
    const frames: number[] = [];
    state.frames = frames;
    const places = new Set<string>();
    state.places = places;
    const moved = document.querySelector<HTMLElement>(moves)!;
    let last: number | undefined;
    const count = (now: number) => {
      // Another count, or none, has taken over.
      if (state.frames !== frames) return;
      if (last !== undefined) frames.push(now - last);
      last = now;
      // As written on it, which takes no layout to read.
      places.add(moved.style.transform);
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
  }, moves);
  await act();
  return page.evaluate(() => {
    const state = window as unknown as { frames?: number[]; places?: Set<string> };
    const { frames, places } = state;
    delete state.frames;
    return { frames: frames!, places: places!.size };
  });
}


/** Drags from one point to another and back, a move to a frame. */
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= 60; step++) {
    const part = step <= 30 ? step / 30 : (60 - step) / 30;
    await page.mouse.move(from.x + by.x * part, from.y + by.y * part);
  }
  await page.mouse.up();
}

/** A point of the canvas with nothing on it. */
async function emptyPoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const box = document.querySelector(".react-flow")!.getBoundingClientRect();
    for (let y = box.top + 8; y < box.bottom; y += 8) {
      for (let x = box.left + 8; x < box.right; x += 8) {
        const under = document.elementFromPoint(x, y)!;
        if (under.classList.contains("react-flow__pane")) return { x, y };
      }
    }
    throw new Error("The canvas is covered everywhere.");
  });
}

const zoomOf = (page: Page) =>
  page.locator(".react-flow__viewport").evaluate((viewport) => new DOMMatrix(getComputedStyle(viewport).transform).a);

async function wheel(page: Page, steps: number, delta: number): Promise<void> {
  const box = (await page.locator(".react-flow").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const sent: Promise<void>[] = [];
  for (let step = 0; step < steps; step++) {
    // The browser answers for a wheel event only a frame after taking it, so the next is not held back for that.
    sent.push(page.mouse.wheel(0, delta));
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await Promise.all(sent);
}

async function frames(page: Page, what: string, moves: string, act: () => Promise<void>): Promise<number> {
  const p95: number[] = [];
  const medians: number[] = [];
  const slow: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const { frames: taken, places } = await framesDuring(page, moves, act);
    // Else the frames are those of a page at rest.
    expect(places, `${what}: places ${moves} was seen in`).toBeGreaterThan(5);
    p95.push(percentile(taken, 0.95));
    medians.push(median(taken));
    slow.push((taken.filter((frame) => frame > 20).length / taken.length) * 100);
  }
  record(`${what}, median frame`, medians);
  record(`${what}, 95th percentile frame`, p95);
  record(`${what}, frames over 20 ms`, slow, (value) => `${value.toFixed(1)}%`);
  return median(p95);
}

/**
 * From a key going down, or a button lifting, to the frame that shows what it did.
 * @param shows What must be there in that very frame.
 */
async function toScreen(page: Page, type: "keydown" | "pointerup", act: () => Promise<void>, shows?: string): Promise<number> {
  await page.evaluate(({ type, shows }) => {
    const state = window as unknown as { shown?: number; there?: boolean };
    delete state.shown;
    const timed = (event: Event) => {
      // A shortcut's modifier goes down first, and does nothing by itself.
      if (event instanceof KeyboardEvent && (event.key === "Meta" || event.key === "Control")) return;
      window.removeEventListener(type, timed, { capture: true });
      requestAnimationFrame(() =>
        setTimeout(() => {
          state.shown = performance.now() - event.timeStamp;
          state.there = !shows || document.querySelector(shows) !== null;
        }),
      );
    };
    window.addEventListener(type, timed, { capture: true });
  }, { type, shows });
  await act();
  await page.waitForFunction(() => (window as { shown?: number }).shown !== undefined, null, { timeout: 60_000 });
  expect(await page.evaluate(() => (window as unknown as { there: boolean }).there), `${shows} in the timed frame`).toBe(true);
  return page.evaluate(() => (window as unknown as { shown: number }).shown);
}

const saved = (page: Page) => expect(page.getByRole("main").getByRole("status")).toHaveText("Saved", { timeout: 60_000 });

async function heap(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
  return usedSize / 1024 / 1024;
}

/** Keys and drops, each timed to the screen. */
async function edits(page: Page, what: string): Promise<void> {
  const times: Record<string, number[]> = {};
  const note = (name: string, value: number) => (times[name] ??= []).push(value);
  // A node near the middle of what is in view, which is picked first.
  const middle = await page.evaluate(() => {
    const view = document.querySelector(".react-flow")!.getBoundingClientRect();
    const off = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return Math.hypot(x + width / 2 - view.x - view.width / 2, y + height / 2 - view.y - view.height / 2);
    };
    return [...document.querySelectorAll<HTMLElement>(".react-flow__node")].sort((a, b) => off(a) - off(b))[0]!.dataset.id;
  });
  const target = page.locator(`.react-flow__node[data-id="${middle}"]`);
  await target.click();
  // The panel has opened, and moved the view if it had to.
  await page.waitForTimeout(1000);
  for (let run = 0; run < RUNS; run++) {
    const box = (await target.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 24, from.y + 24, { steps: 5 });
    note("a drop", await toScreen(page, "pointerup", () => page.mouse.up()));
    await saved(page);
    note("Cmd+Z, undoing it", await toScreen(page, "keydown", () => page.keyboard.press("ControlOrMeta+z")));
    await saved(page);
    note("an arrow key", await toScreen(page, "keydown", () => page.keyboard.press("ArrowRight")));
    // A held arrow is one change, made after a pause.
    await page.waitForTimeout(800);
    await saved(page);
  }
  // Last, as a new node may be put far off, where there is room, and the view goes with it.
  for (let run = 0; run < RUNS; run++) {
    note("N, adding a node", await toScreen(page, "keydown", () => page.keyboard.press("n")));
    await page.keyboard.type("Added");
    note("Enter, naming it", await toScreen(page, "keydown", () => page.keyboard.press("Enter")));
    await saved(page);
    note("Delete, removing it", await toScreen(page, "keydown", () => page.keyboard.press("Delete")));
    await saved(page);
  }
  for (const [name, values] of Object.entries(times)) record(`${what}, ${name} to screen`, values);
}

test("500 nodes and 1,000 edges, all in view", async ({ page, browser, seed }) => {
  const { id } = await seed.model("Five hundred");
  await seed.change(id, seeded(500, 1000));

  const opened = await visits(browser, "500 nodes", RUNS, id, 500, 1000);
  await open(page, id, 500, 1000);
  // A layer too large to be read opens in close. What follows is with all of it in view.
  await zoomToFit(page);

  const pane = await emptyPoint(page);
  const panned = await frames(page, "500 nodes, panning", VIEW, () => drag(page, pane, { x: 400, y: 200 }));
  const zoomed = await frames(page, "500 nodes, zooming", VIEW, async () => {
    await wheel(page, 30, -40);
    await wheel(page, 30, 40);
  });
  const cdp = await page.context().newCDPSession(page);
  record("500 nodes, JavaScript heap", [await heap(cdp)], (value) => `${value.toFixed(0)} MB`);
  await edits(page, "500 nodes");

  // The layer's 1,000 lines are routed round its 500 cards: some pass under one, and so are drawn in pieces.
  await open(page, id, 500, 1000);
  await zoomToFit(page);
  // Told by the solid ones: a pattern is cut into more parts than there are gaps.
  const cut = await page
    .locator('.react-flow__edge-path[data-pattern="solid"]')
    .evaluateAll((paths) => paths.filter((path) => path.getAttribute("d")!.split("M").length > 2).length);
  record("500 nodes, solid lines in pieces", [cut], String);
  expect(cut, "lines in pieces, as they pass under a card").toBeGreaterThan(0);
  const dragged = idOf("node", 250);
  const draggedFrames = await frames(page, "500 nodes, dragging a node", cardOf(dragged), async () =>
    drag(page, await middleOf(page, dragged), { x: 120, y: 80 }),
  );
  await saved(page);

  // All 500 are too far off for any edge name, which show from a zoom of 0.5. So also in closer, with names.
  const near = await page.context().newPage();
  await open(near, id, 500, 1000);
  // From all of it, so that the way in is the same whatever the model opened with.
  await zoomToFit(near);
  while ((await zoomOf(near)) < 0.5) await wheel(near, 1, -40);
  const names = near.locator(".strata-edge-name");
  await expect(names.first()).toBeVisible();
  record("500 nodes, edge names drawn when in close", [await names.count()], String);
  const beside = await emptyPoint(near);
  const pannedNear = await frames(near, "500 nodes, panning with names", VIEW, () => drag(near, beside, { x: 400, y: 200 }));
  const zoomedNear = await frames(near, "500 nodes, zooming with names", VIEW, async () => {
    await wheel(near, 10, -40);
    await wheel(near, 10, 40);
  });

  expect.soft(median(opened.map(({ after }) => after)), "opening, ms").toBeLessThan(200 * SLACK);
  expect.soft(panned, "panning, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
  expect.soft(zoomed, "zooming, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
  expect.soft(draggedFrames, "dragging a node, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
  expect.soft(pannedNear, "panning with names, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
  expect.soft(zoomedNear, "zooming with names, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
});

test("10,000 nodes and 20,000 edges", async ({ page, browser, request, seed }) => {
  const { id } = await seed.model("Ten thousand");
  await seed.change(id, seeded(10_000, 20_000));

  const accepted: number[] = [];
  for (let run = 0; run < 20; run++) {
    const operations: Operation[] = [{ op: "updateNode", id: idOf("node", run), set: { name: `Renamed ${run}` } }];
    const data = { batchId: randomUUID(), sessionId: randomUUID(), summary: "Rename", operations };
    const start = performance.now();
    const response = await request.post(`/api/models/${id}/changes`, { data });
    accepted.push(performance.now() - start);
    expect(response.status()).toBe(200);
  }
  record("10,000 nodes, one-node edit accepted by the API", accepted);

  await visits(browser, "10,000 nodes", 3, id, 1, 1);
  await open(page, id, 1, 1);
  // Not zoomToFit, which gives the view a few seconds to come to rest: drawing this much takes longer.
  await page.keyboard.press("Shift+Digit1");
  await expect(page.locator(".react-flow__node").nth(9999)).toBeAttached({ timeout: 120_000 });
  const cdp = await page.context().newCDPSession(page);
  record("10,000 nodes, JavaScript heap with everything drawn", [await heap(cdp)], (value) => `${value.toFixed(0)} MB`);

  const pane = await emptyPoint(page);
  await frames(page, "10,000 nodes, panning with everything in view", VIEW, () => drag(page, pane, { x: 200, y: 100 }));
  await frames(page, "10,000 nodes, zooming from everything", VIEW, async () => {
    await wheel(page, 15, -40);
    await wheel(page, 15, 40);
  });
  // In close, where work is done: a few dozen cards.
  await wheel(page, 120, -40);
  await frames(page, "10,000 nodes, panning close in", VIEW, async () => drag(page, await emptyPoint(page), { x: 400, y: 200 }));
  record("10,000 nodes, JavaScript heap close in", [await heap(cdp)], (value) => `${value.toFixed(0)} MB`);
  await edits(page, "10,000 nodes");

  expect.soft(median(accepted), "a one-node edit, ms").toBeLessThan(100 * SLACK);
});

const LAYER = 500;

/** What each layer of a model made by these operations draws, by the rules the app itself uses. */
function drawn(operations: Operation[]): (layer: LayerId) => { cards: number; lines: number } {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  for (const operation of operations) {
    if (operation.op === "addNode") nodes.set(operation.node.id, operation.node);
    if (operation.op === "addEdge") edges.set(operation.edge.id, operation.edge);
  }
  const graph: Graph = { name: "", description: "", nodes, edges };
  return (layer) => {
    const view = layerView(graph, layer);
    return { cards: view.nodes.length + view.standIns.length, lines: view.lines.length };
  };
}

/** From the key going down to the first frame that shows the whole of the layer it leads to. */
async function toLayer(page: Page, key: "o" | "u", inside: string, { cards, lines }: { cards: number; lines: number }) {
  await page.evaluate(
    ({ inside, cards, lines }) => {
      const state = window as unknown as { shown?: number };
      delete state.shown;
      const timed = (event: KeyboardEvent) => {
        window.removeEventListener("keydown", timed, { capture: true });
        const look = () => {
          const whole =
            document.querySelector(`.react-flow__node[data-id="${inside}"]`) &&
            document.getElementsByClassName("react-flow__node").length >= cards &&
            document.getElementsByClassName("react-flow__edge").length >= lines;
          if (!whole) return requestAnimationFrame(look);
          requestAnimationFrame(() => setTimeout(() => (state.shown = performance.now() - event.timeStamp)));
        };
        requestAnimationFrame(look);
      };
      window.addEventListener("keydown", timed, { capture: true });
    },
    { inside, cards, lines },
  );
  await page.keyboard.press(key);
  await page.waitForFunction(() => (window as { shown?: number }).shown !== undefined, null, { timeout: 60_000 });
  return page.evaluate(() => (window as unknown as { shown: number }).shown);
}

/** The middle of a card. */
async function middleOf(page: Page, id: string): Promise<{ x: number; y: number }> {
  const box = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("layers of 500 in a model of 10,000 nodes and 20,000 edges", async ({ page, browser, seed }) => {
  const { id } = await seed.model("Layered");
  const operations = seeded(10_000, 20_000, LAYER);
  await seed.change(id, operations);
  const view = drawn(operations);
  // The second layer is inside the first node of the top.
  const holder = idOf("node", 0);
  const [top, within] = [view(null), view(holder)];
  const [atTop, inHolder] = [idOf("node", 1), idOf("node", LAYER)];
  console.log(`top: ${top.cards} cards, ${top.lines} lines; inside: ${within.cards} cards, ${within.lines} lines`);

  const opened = await visits(browser, "layers, the top", RUNS, id, top.cards, top.lines);
  const direct = await visits(browser, "layers, a layer of 500 from its address", RUNS, id, within.cards, within.lines, holder);

  await open(page, id, top.cards, top.lines);
  await zoomToFit(page);
  const pannedTop = await frames(page, "layers, the top, panning", VIEW, async () => drag(page, await emptyPoint(page), { x: 400, y: 200 }));
  await frames(page, "layers, the top, dragging a node", cardOf(atTop), async () => drag(page, await middleOf(page, atTop), { x: 300, y: 150 }));
  const down: number[] = [];
  const up: number[] = [];
  await page.locator(`.react-flow__node[data-id="${holder}"]`).click();
  // The panel has opened, and moved the view if it had to.
  await page.waitForTimeout(1000);
  for (let run = 0; run < RUNS; run++) {
    down.push(await toLayer(page, "o", inHolder, within));
    await page.waitForTimeout(500);
    // Going up selects the node that was left, ready to be opened again.
    up.push(await toLayer(page, "u", atTop, top));
    await page.waitForTimeout(500);
  }
  record("layers, opening a layer of 500 to screen", down);
  record("layers, going up to a layer of 500 to screen", up);

  await toLayer(page, "o", inHolder, within);
  await page.waitForTimeout(1000);
  await zoomToFit(page);
  const panned = await frames(page, "layers, inside, panning", VIEW, async () => drag(page, await emptyPoint(page), { x: 400, y: 200 }));
  await frames(page, "layers, inside, dragging a node", cardOf(inHolder), async () => drag(page, await middleOf(page, inHolder), { x: 300, y: 150 }));

  expect.soft(median(opened.map(({ after }) => after)), "opening the top, ms").toBeLessThan(200 * SLACK);
  expect.soft(median(direct.map(({ after }) => after)), "opening a layer from its address, ms").toBeLessThan(200 * SLACK);
  expect.soft(median(down), "opening a layer, ms").toBeLessThan(200 * SLACK);
  expect.soft(median(up), "going up, ms").toBeLessThan(200 * SLACK);
  expect.soft(pannedTop, "panning the top, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
  expect.soft(panned, "panning inside, 95th percentile frame in ms").toBeLessThan(20 * SLACK);
});

test("search in 10,000 nodes and 20,000 edges", async ({ page, seed }) => {
  const { id } = await seed.model("Searched");
  // In layers, with accented names, which take the longest to fold.
  const accented = (name: string) => name.replaceAll("e", "é").replaceAll("a", "à");
  const operations = seeded(10_000, 20_000, LAYER).map((operation): Operation => {
    if (operation.op === "addEdge") return { ...operation, edge: { ...operation.edge, name: accented(operation.edge.name) } };
    if (operation.op !== "addNode") return operation;
    return { ...operation, node: { ...operation.node, name: accented(operation.node.name) } };
  });
  await seed.change(id, operations);

  const first: number[] = [];
  const letter: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    // A new tab has folded nothing.
    const tab = await page.context().newPage();
    await open(tab, id, 500, 1);
    await tab.keyboard.press("ControlOrMeta+k");
    const field = tab.getByRole("combobox");
    await expect(field).toBeFocused();
    first.push(await toScreen(tab, "keydown", () => tab.keyboard.press("o"), '[role="option"]'));
    await field.fill("");
    // One letter is in nearly everything, which is the most there is to put in order.
    letter.push(await toScreen(tab, "keydown", () => tab.keyboard.press("e"), '[role="option"]'));
    await tab.close();
  }
  record("10,000 nodes, the first search to screen", first);
  record("10,000 nodes, a one-letter search to screen", letter);

  expect.soft(median(first), "the first search, ms").toBeLessThan(100 * SLACK);
  expect.soft(median(letter), "a one-letter search, ms").toBeLessThan(100 * SLACK);
});

/**
 * From a key going down, or a button lifting, to where the preview of an arrangement has come to rest: the chosen layout
 * shown, the cards there and the view still.
 */
async function toRest(page: Page, type: "keydown" | "pointerup", act: () => Promise<void>): Promise<number> {
  await page.evaluate((type) => {
    const state = window as unknown as { rested?: number };
    delete state.rested;
    const timed = (event: Event) => {
      window.removeEventListener(type, timed, { capture: true });
      let since = 0;
      let still = 0;
      let last: string | undefined;
      const look = (now: number) => {
        const view = document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform;
        // Keep is the one button that says whether it is off, and it is on once what is shown is what was chosen.
        const shown = document.querySelector('[data-arrange-bar] button[aria-disabled="false"]');
        if (shown && !document.querySelector("[data-sliding]") && view === last) still += 1;
        else [since, still] = [now, 0];
        last = view;
        // Long enough for the view to have started to move, if it was going to.
        if (still < 10) return void requestAnimationFrame(look);
        state.rested = since - event.timeStamp;
      };
      requestAnimationFrame(look);
    };
    window.addEventListener(type, timed, { capture: true });
  }, type);
  await act();
  await page.waitForFunction(() => (window as { rested?: number }).rested !== undefined, null, { timeout: 120_000 });
  return page.evaluate(() => (window as unknown as { rested: number }).rested);
}

/** Times Suggested on a layer, and Force too where asked, with the engine loaded before the first of the runs. */
async function arranging(page: Page, seed: Parameters<Parameters<typeof test>[2]>[0]["seed"], cards: number, connections: number, force = false) {
  const { layer, operations } = layerToArrange(cards, connections);
  const { id } = await seed.model(`Arranging ${cards}`);
  await seed.change(id, operations);
  await page.goto(`/models/${id}/${layer}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
  await zoomToFit(page);
  const bar = page.locator("[data-arrange-bar]");
  async function ended(): Promise<void> {
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
    // The view is on its way back.
    await page.waitForTimeout(600);
  }
  await toRest(page, "keydown", () => page.keyboard.press("l"));
  await ended();

  const suggested: number[] = [];
  const forced: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    suggested.push(await toRest(page, "keydown", () => page.keyboard.press("l")));
    if (force) forced.push(await toRest(page, "pointerup", () => page.getByRole("radio", { name: "Force" }).click()));
    await ended();
  }
  const what = `arranging ${cards} cards and ${connections} connections`;
  record(`${what}, Suggested to cards at rest`, suggested);
  if (force) record(`${what}, Force to cards at rest`, forced);
  return median(suggested);
}

test("Arrange, on a layer of 20 cards, 30 connections and 6 outside cards", async ({ page, seed }) => {
  const took = await arranging(page, seed, 20, 30);

  expect.soft(took, "Suggested on 20 cards, ms").toBeLessThan(1000 * SLACK);
});

// Recorded, with no limit. From more than 150 cards, or 300 connections, only the plain variation is tried.
for (const [cards, connections, force] of [
  [100, 150, false],
  [150, 225, true],
  [150, 300, false],
  [300, 450, false],
] as const) {
  test(`Arrange, on a layer of ${cards} cards and ${connections} connections`, async ({ page, seed }) => {
    await arranging(page, seed, cards, connections, force);
  });
}
