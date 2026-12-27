// Arranging a layer on a wide screen: the preview of a layout, and keeping it or not.
import type { Locator, Page } from "@playwright/test";
import type { Operation } from "@strata/core";
import { arrange, bar, button, cancel, canvasCard, ID, INSIDE, keep, LAYER, layout, note, OFFICE, open, panel, places, saved, shown, still, view } from "./arranging.ts";
import { expect, expectAccessible, test } from "./fixtures.ts";
import { finger } from "./finger.ts";
import { edge, node } from "./rack.ts";

const nameOnCard = (page: Page) => page.locator(".react-flow__node input");

test("L shows a preview that saves nothing until it is kept, and one undo takes all of it back", async ({ page, seed }) => {
  const model = await open(page, seed);
  const before = await saved(seed, model);
  const drawn = await places(page);

  await arrange(page);

  await expect(note(page)).toHaveText("Preview - nothing is saved yet: Suggested");
  await expect(layout(page, "Suggested")).toBeChecked();
  await expect(layout(page, "Suggested")).toBeFocused();
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  const previewed = await places(page);
  expect(previewed).not.toEqual(drawn);
  expect(await saved(seed, model)).toEqual(before);

  await keep(page).click();

  await expect(page.getByText("Arranged Office")).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(note(page)).toBeHidden();
  expect(await places(page)).toEqual(previewed);
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(before.revision + 1);
  const kept = await saved(seed, model);
  expect(kept.places).not.toEqual(before.places);
  // What is not in the layer stays where it was.
  expect(kept.places.Cloud).toEqual(before.places.Cloud);

  const undo = page.getByRole("button", { name: "Undo", exact: true }).first();
  await undo.click();
  await expect.poll(async () => (await saved(seed, model)).places).toEqual(before.places);
  await expect(undo).toHaveAttribute("aria-disabled", "true");

  await arrange(page);
  await keep(page).click();
  await expect.poll(async () => (await saved(seed, model)).places).toEqual(kept.places);
  await page.reload();
  await expect.poll(() => places(page)).toEqual(previewed);
});

test("each layout shows the cards in other places", async ({ page, seed }) => {
  await open(page, seed);
  await arrange(page);
  const seen = new Map([["Suggested", await places(page)]]);

  for (const name of ["Left to right", "Radial", "Force", "Grid"]) {
    await layout(page, name).click();
    await expect(layout(page, name)).toBeChecked();
    await expect(note(page)).toHaveText(`Preview - nothing is saved yet: ${name}`);
    await shown(page);
    seen.set(name, await places(page));
  }

  for (const name of ["Radial", "Force", "Grid"]) expect(seen.get(name), name).not.toEqual(seen.get("Suggested"));
  expect(seen.get("Radial")).not.toEqual(seen.get("Force"));
});

for (const [way, end] of [
  ["Cancel", (page: Page) => cancel(page).click()],
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["L", (page: Page) => page.keyboard.press("l")],
  ["the button", (page: Page) => button(page).click()],
] as const) {
  test(`${way} puts back the cards, the view and the focus`, async ({ page, seed }) => {
    const model = await open(page, seed);
    const before = await saved(seed, model);
    await canvasCard(page, "Mail").focus();
    await still(page);
    const [drawn, looked] = [await places(page), await view(page)];
    await arrange(page);
    expect(await view(page)).not.toBe(looked);

    await end(page);

    await expect(bar(page)).toBeHidden();
    await expect(note(page)).toBeHidden();
    await expect.poll(() => places(page)).toEqual(drawn);
    await expect.poll(() => view(page)).toBe(looked);
    await expect(canvasCard(page, "Mail")).toBeFocused();
    await expect(button(page)).toHaveAttribute("aria-pressed", "false");
    expect(await saved(seed, model)).toEqual(before);
  });
}

test("pressed with the pointer, ending gives the button the focus back", async ({ page, seed }) => {
  await open(page, seed);
  await button(page).click();
  await shown(page);
  await expect(layout(page, "Suggested")).toBeFocused();

  await cancel(page).click();

  await expect(button(page)).toBeFocused();
});

test("the arrows go through the layouts that can be had, and Enter keeps from them", async ({ page, seed }) => {
  // No connection between two cards of the layer, so Radial and Force are not to be had.
  const model = await open(page, seed, [
    node(OFFICE, "Office", 0, 0),
    node(ID.cloud, "Cloud", 400, 0),
    node(INSIDE.files, "Files", 0, 0, OFFICE),
    node(INSIDE.mail, "Mail", 240, 160, OFFICE),
    edge(ID.cloud, INSIDE.mail),
  ]);
  await arrange(page);
  for (const name of ["Radial", "Force"]) {
    await expect(layout(page, name)).toBeDisabled();
    await expect(layout(page, name)).toHaveAttribute("title", "There are no connections between the cards of this layer");
    await expect(layout(page, name)).toHaveAccessibleDescription("There are no connections between the cards of this layer");
  }

  // It is the one stop of the group for Tab, which the keyboard comes back to from the buttons after it.
  await expect(layout(page, "Suggested")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(layout(page, "Suggested")).toBeFocused();

  await page.keyboard.press("ArrowRight");
  await expect(layout(page, "Left to right")).toBeChecked();
  await expect(layout(page, "Left to right")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(layout(page, "Grid")).toBeChecked();
  await expect(layout(page, "Grid")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(layout(page, "Suggested")).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(layout(page, "Grid")).toBeChecked();
  await shown(page);
  const grid = await places(page);

  await page.keyboard.press("Enter");

  await expect(bar(page)).toBeHidden();
  await expect(page.getByText("Arranged Office")).toBeVisible();
  expect(await places(page)).toEqual(grid);
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
});

test("Enter keeps from the canvas, and on Cancel it cancels", async ({ page, seed }) => {
  const model = await open(page, seed);
  await arrange(page);
  await cancel(page).focus();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toBeHidden();
  expect((await saved(seed, model)).revision).toBe(1);

  await arrange(page);
  await page.locator("[data-canvas]").focus();
  await page.keyboard.press("Enter");

  await expect(page.getByText("Arranged Office")).toBeVisible();
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
});

test("an arrangement that is there already is not saved again", async ({ page, seed }) => {
  const model = await open(page, seed);
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);
  await keep(page).click();
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);

  await keep(page).click();

  await expect(page.getByText("Already arranged this way")).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect((await saved(seed, model)).revision).toBe(2);
});

test("during a preview a drag pans, and nothing is edited, selected, opened or listed", async ({ page, seed }) => {
  const model = await open(page, seed);
  // Something to undo, and something selected.
  await canvasCard(page, "Mail").click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
  const before = await saved(seed, model);
  await arrange(page);
  const previewed = await places(page);
  const address = page.url();

  for (const name of ["Undo", "Redo", "Details"]) {
    await expect(page.getByRole("button", { name, exact: true }).first()).toHaveAttribute("aria-disabled", "true");
  }
  await expect(page.getByRole("button", { name: "Add node" })).toHaveAttribute("aria-disabled", "true");
  // The panel stays as it was, and its details take nothing.
  await expect(panel(page)).toContainText("Mail");
  await expect(panel(page).locator("[inert]")).toHaveCount(1);

  const looked = await view(page);
  const box = (await canvasCard(page, "Files").boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 4 });
  await page.mouse.up();
  expect(await view(page)).not.toBe(looked);
  expect(await places(page)).toEqual(previewed);

  const moved = (await canvasCard(page, "Files").boundingBox())!;
  await page.mouse.dblclick(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await expect(nameOnCard(page)).toHaveCount(0);
  await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2, { button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
  // An empty place, where a double click would add a node, and a box would be drawn with Shift.
  const canvas = (await page.locator(".react-flow__pane").boundingBox())!;
  await page.mouse.dblclick(canvas.x + 20, canvas.y + canvas.height - 20);
  await page.keyboard.down("Shift");
  await page.mouse.move(canvas.x + 10, canvas.y + 60);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 40, canvas.y + canvas.height - 40, { steps: 4 });
  await expect(page.locator(".react-flow__selection")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Shift");

  await page.locator("[data-canvas]").focus();
  for (const key of ["Delete", "Backspace", "n", "e", "m", "c", "o", "ArrowRight", "ControlOrMeta+z", "ControlOrMeta+d", "ControlOrMeta+a", " ", "Shift+F10"]) {
    await page.keyboard.press(key);
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(bar(page)).toBeVisible();
  expect(page.url()).toBe(address);

  await page.keyboard.press("Escape");

  await expect(bar(page)).toBeHidden();
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  await expect(canvasCard(page, "Mail")).toHaveClass(/selected/);
  await expect(panel(page).locator("[inert]")).toHaveCount(0);
  expect(await saved(seed, model)).toEqual(before);
});

test("Escape in the panel cancels and keeps the selection, and closing the panel cancels too", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await arrange(page);
  await panel(page).getByRole("button", { name: "Close" }).focus();

  await page.keyboard.press("Escape");

  await expect(bar(page)).toBeHidden();
  await expect(canvasCard(page, "Mail")).toHaveClass(/selected/);

  await arrange(page);
  await panel(page).getByRole("button", { name: "Close" }).click();

  await expect(bar(page)).toBeHidden();
  await expect(panel(page)).toBeHidden();
});

test("what was being typed is saved before the preview, and undone apart from it", async ({ page, seed }) => {
  const model = await open(page, seed);
  await canvasCard(page, "Mail").click();
  const name = panel(page).getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Post");

  await button(page).click();
  await shown(page);
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
  expect(Object.keys((await saved(seed, model)).places)).toContain("Post");
  await keep(page).click();
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(3);

  await page.getByRole("button", { name: "Undo", exact: true }).first().click();

  await expect.poll(async () => (await saved(seed, model)).revision).toBe(4);
  expect(Object.keys((await saved(seed, model)).places)).toContain("Post");
});

test("while the engine is on its way Keep is off and the bar says it is working, and Grid can be had", async ({ page, seed }) => {
  const model = await open(page, seed);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.context().route("**/layoutWorker-*.js", async (route) => {
    await held;
    await route.continue();
  });
  const drawn = await places(page);

  await page.keyboard.press("l");

  await expect(bar(page).getByRole("status")).toHaveText("Working");
  await expect(keep(page)).toBeDisabled();
  await expect(note(page)).toBeVisible();
  expect(await places(page)).toEqual(drawn);
  await page.keyboard.press("Enter");
  await expect(bar(page)).toBeVisible();

  await layout(page, "Grid").click();
  await shown(page);
  await expect(bar(page).getByRole("status")).toHaveText("");
  await keep(page).click();
  await expect.poll(async () => (await saved(seed, model)).revision).toBe(2);
  release();
});

test("the engine is fetched when first asked for, and works as the server serves it", async ({ page, seed }) => {
  const fetched: string[] = [];
  page.context().on("request", (request) => {
    if (/layoutWorker-.*\.js$/.test(request.url())) fetched.push(request.url());
  });
  // The fixtures do not hear what the policy blocks inside a worker, so this one is listened to here.
  const violations: string[] = [];
  page.on("worker", (worker) => {
    worker.on("console", (message) => violations.push(message.text()));
    void worker.evaluate(() =>
      addEventListener("securitypolicyviolation", (event) =>
        console.error(`The policy (${event.violatedDirective}) blocked something`),
      ),
    );
  });
  await open(page, seed);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(fetched).toEqual([]);

  await arrange(page);
  for (const name of ["Left to right", "Force"]) {
    await layout(page, name).click();
    await shown(page);
  }
  await cancel(page).click();
  await arrange(page);

  expect(fetched).toHaveLength(1);
  expect(violations).toEqual([]);
});

test("a layer with one card has the button off, and says why", async ({ page, seed }) => {
  await open(page, seed, [node(OFFICE, "Office", 0, 0), node(INSIDE.files, "Files", 0, 0, OFFICE)]);
  await expect(button(page)).toHaveAttribute("aria-disabled", "true");

  await button(page).hover();
  await expect(page.getByRole("tooltip")).toContainText("This layer has fewer than two cards");
  await button(page).click({ force: true });
  await page.keyboard.press("l");

  await expect(bar(page)).toHaveCount(0);
});

test("loose cards alone can be had as Suggested and Grid", async ({ page, seed }) => {
  await open(page, seed, [
    node(OFFICE, "Office", 0, 0),
    node(INSIDE.files, "Files", 0, 0, OFFICE),
    node(INSIDE.mail, "Mail", 400, 320, OFFICE),
    node(INSIDE.printer, "Printer", 40, 480, OFFICE),
  ]);
  await arrange(page);

  for (const name of ["Suggested", "Grid"]) await expect(layout(page, name)).toBeEnabled();
  for (const name of ["Left to right", "Radial", "Force"]) await expect(layout(page, name)).toBeDisabled();
  await expect(layout(page, "Left to right")).toHaveAttribute("title", "There are no connections in this layer");
});

test("a card without a place of its own is arranged, and Keep gives it one", async ({ page, seed }) => {
  const model = await open(page, seed, [
    node(OFFICE, "Office", 0, 0),
    node(INSIDE.files, "Files", 0, 0, OFFICE),
    node(INSIDE.mail, "Mail", null, null, OFFICE),
    edge(INSIDE.files, INSIDE.mail),
  ]);
  expect((await saved(seed, model)).places.Mail).toEqual([null, null]);

  await arrange(page);
  await keep(page).click();

  await expect.poll(async () => (await saved(seed, model)).places.Mail).toEqual([expect.any(Number), expect.any(Number)]);
});

test("cards of many sizes are kept apart in every layout", async ({ page, seed }) => {
  const sizes = [
    [184, 64],
    [232, 100],
    [232, 160],
    [232, 120],
    [184, 64],
    [232, 140],
  ];
  const resize = Object.values(INSIDE).map((id, index): Operation => {
    const [width, height] = sizes[index]!;
    return { op: "updateNode", id, set: { width: width!, height: height! } };
  });
  await open(page, seed, [...LAYER, ...resize]);
  await arrange(page);

  for (const name of ["Suggested", "Left to right", "Radial", "Force", "Grid"]) {
    await layout(page, name).click();
    await shown(page);
    const boxes = await page.locator(".react-flow__node").evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect));
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(apart, `${name}: ${JSON.stringify([a, b])}`).toBe(true);
      }
    }
  }
});

test("the bar is kept clear of when the view is fitted, by the preview and by Zoom to fit", async ({ page, seed }) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await open(page, seed);
  await arrange(page);
  await layout(page, "Grid").click();
  await shown(page);
  const clear = async () => {
    const top = (await bar(page).boundingBox())!.y;
    for (const each of await page.locator(".react-flow__node").all()) {
      const box = (await each.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(top);
    }
  };
  await clear();

  await page.mouse.move(100, 200);
  await page.mouse.down();
  await page.mouse.move(100, 350);
  await page.mouse.up();
  await page.keyboard.press("Shift+Digit1");
  await still(page);

  await clear();
});

test("a message stands clear of the bar", async ({ page, seed }) => {
  await open(page, seed);
  // With the panel open there is no room beside the bar for one.
  await canvasCard(page, "Mail").click();
  // Keeping says so, in a message that is still there when the next preview starts.
  await arrange(page);
  await keep(page).click();
  const message = page.locator("[data-toast]").filter({ hasText: "Arranged Office" });
  await expect(message).toBeVisible();
  const bottom = async () => {
    const box = (await message.boundingBox())!;
    return box.y + box.height;
  };
  await arrange(page);

  await expect.poll(async () => (await bottom()) <= (await bar(page).boundingBox())!.y).toBe(true);

  // And where it was before, once the bar has gone.
  await cancel(page).click();
  await expect.poll(bottom).toBeGreaterThan(page.viewportSize()!.height - 24);
});

test("cards slide to their places, with lines out of sight meanwhile, and not where less motion is asked for", async ({ page, seed }) => {
  await open(page, seed);
  const sliding = page.locator("[data-sliding]");
  const lines = () => page.locator(".react-flow__edges").evaluate((each) => getComputedStyle(each).opacity);
  await arrange(page);
  await expect(sliding).toHaveCount(0);
  await layout(page, "Grid").click();
  await shown(page);

  // Both asked of the page in one go, as what slides is over in a moment.
  const watch = () =>
    page.evaluate(
      () =>
        new Promise<{ sliding: number; lines: string }>((resolve) => {
          const canvas = document.querySelector("[data-canvas]")!;
          new MutationObserver((_, observer) => {
            if (!canvas.querySelector("[data-sliding]")) return;
            const sliding = document.getAnimations().filter((each) => (each as CSSTransition).transitionProperty === "transform");
            if (sliding.length === 0) return;
            observer.disconnect();
            resolve({ sliding: sliding.length, lines: getComputedStyle(canvas.querySelector(".react-flow__edges")!).opacity });
          }).observe(canvas, { subtree: true, attributes: true });
          setTimeout(() => resolve({ sliding: 0, lines: "" }), 3000);
        }),
    );
  const before = await places(page);
  const watched = watch();
  await page.keyboard.press("ArrowLeft");
  const seen = await watched;
  await shown(page);
  const after = await places(page);
  const changed = Object.keys(after).filter((name) => after[name] !== before[name]);
  expect(changed.length).toBeGreaterThan(2);
  expect(seen.sliding).toBe(changed.length);
  expect(seen.lines).toBe("0");
  await expect(sliding).toHaveCount(0);
  expect(await lines()).toBe("1");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await shown(page);
  const still = watch();
  await page.keyboard.press("ArrowRight");
  expect((await still).sliding).toBe(0);
});

test("a drag begun right after Cancel is not slowed by the slide back", async ({ page, seed }) => {
  // The cards and the view go back at once, so that the card is where it will be taken hold of.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, seed);
  const box = (await canvasCard(page, "Mail").boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await arrange(page);
  await page.mouse.move(at.x, at.y);

  await page.keyboard.press("Escape");
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 24, { steps: 2 });

  // Asked at once, as the mark goes by itself in time.
  expect(await page.locator("[data-sliding]").count()).toBe(0);
  await page.mouse.up();
});

test("the panel is as it was after going from the chat to the details in a preview with nothing selected", async ({ page, seed }) => {
  await open(page, seed);
  await arrange(page);
  await page.keyboard.press("a");
  await expect(panel(page).getByRole("textbox", { name: "Message" })).toBeFocused();

  await panel(page).getByRole("tab", { name: "Details" }).click();

  await expect(panel(page)).toBeHidden();
  await expect(page.locator("[data-canvas]")).toBeFocused();
  await cancel(page).click();
  await expect(bar(page)).toBeHidden();
  await expect(panel(page)).toBeHidden();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme}, what the panel shows looks off during a preview, and what still works does not`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, seed);
    const details = panel(page);
    const working = [
      page.getByRole("tab", { name: "Details" }),
      page.getByRole("tab", { name: "Chat" }),
      details.getByRole("button", { name: "Close" }),
    ];
    /** That these are faded during a preview and not before or after it, and the panel's own never. */
    async function off(...controls: Locator[]): Promise<void> {
      for (const each of [...controls, ...working]) await expect(each).toHaveCSS("opacity", "1");
      // Not from a field, in which L is a letter.
      await page.locator("[data-canvas]").focus();
      await arrange(page);
      for (const each of controls) await expect(each).toHaveCSS("opacity", "0.5");
      for (const each of working) await expect(each).toHaveCSS("opacity", "1");
      await expectAccessible(page);
      await page.keyboard.press("Escape");
      await expect(bar(page)).toBeHidden();
      for (const each of controls) await expect(each).toHaveCSS("opacity", "1");
    }

    // A node.
    await canvasCard(page, "Switch").click();
    await off(
      details.getByRole("textbox", { name: "Name" }),
      // The whole of the field, whose border is around what is typed in.
      details.getByRole("combobox", { name: "Type" }).locator(".."),
      details.getByRole("button", { name: "Delete" }),
      details.getByRole("button", { name: "Duplicate" }),
      details.getByRole("button", { name: /^From Gateway/ }),
    );

    // A connection.
    await page.getByRole("group", { name: "Connection from Gateway to Switch" }).focus();
    await page.keyboard.press("Space");
    await off(
      details.getByRole("textbox", { name: "Name" }),
      details.getByRole("button", { name: "Delete" }),
      details.getByRole("button", { name: "Swap ends" }),
    );

    // Nothing selected, which shows the open node.
    await page.locator("[data-canvas]").focus();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Details", exact: true }).click();
    await off(details.getByRole("textbox", { name: "Name" }), details.getByRole("button", { name: "Add property" }));
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the bar is accessible in the ${colorScheme} theme`, async ({ page, seed }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, seed);
    await arrange(page);
    await expectAccessible(page);
  });
}

const selected = (page: Page) => page.locator(".react-flow__node.selected");

/** Clicks two cards in turn, which selects each. */
async function expectClickable(page: Page): Promise<void> {
  for (const name of ["Files", "Mail"]) {
    await canvasCard(page, name).click();
    await expect(selected(page)).toHaveCount(1);
    await expect(selected(page)).toContainText(name);
  }
}

for (const [held, dragged] of [["pressed", 0], ["being drawn", 40]] as const) {
  test(`L does nothing while a selection box is ${held}`, async ({ page, seed }) => {
    await open(page, seed);
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    const from = { x: pane.x + 20, y: pane.y + 60 };
    await page.keyboard.down("Shift");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dragged, from.y + dragged, { steps: 3 });

    await page.keyboard.press("l");

    await expect(bar(page)).toHaveCount(0);
    await page.mouse.move(pane.x + pane.width - 40, pane.y + pane.height - 100, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect(bar(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(selected(page)).toHaveCount(0);
    await expectClickable(page);
    await arrange(page);
  });
}

test("L does nothing while a connection is being drawn", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Files").hover();
  const dot = (await canvasCard(page, "Files").locator(".react-flow__handle").last().boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(dot.x + 80, dot.y + 80, { steps: 4 });
  await expect(page.locator(".react-flow__connection")).toHaveCount(1);

  await page.keyboard.press("l");

  await expect(bar(page)).toHaveCount(0);
  // Let go on nothing, which makes no connection.
  await page.mouse.up();
  await expect(page.locator(".react-flow__connection")).toHaveCount(0);
  await expectClickable(page);
  await arrange(page);
});

/**
 * Holds a key down long enough for it to repeat once, and lets go. More repeats than one could undo what the first did,
 * as a third Enter closes the name field that the second opened.
 */
async function hold(page: Page, key: string): Promise<void> {
  for (let each = 0; each < 2; each++) await page.keyboard.down(key);
  await page.keyboard.up(key);
}

test("Enter held on after keeping does not press the button that started the preview", async ({ page, seed }) => {
  await open(page, seed);
  await button(page).click();
  await shown(page);

  await hold(page, "Enter");

  await expect(page.getByText("Arranged Office")).toBeVisible();
  await expect(button(page)).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  // Pressed anew it does what it always does.
  await page.keyboard.press("Enter");
  await expect(bar(page)).toBeVisible();
});

test("Enter held on after keeping does not open the card for outside that had the keyboard", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Cloud").focus();
  await arrange(page);
  const url = page.url();

  await hold(page, "Enter");

  await expect(page.getByText("Arranged Office")).toBeVisible();
  await expect(canvasCard(page, "Cloud")).toBeFocused();
  expect(page.url()).toBe(url);
});

test("Enter held on after keeping does not name the selected card, until it is pressed anew", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await arrange(page);
  await hold(page, "Enter");

  await expect(page.getByText("Arranged Office")).toBeVisible();
  await expect(canvasCard(page, "Mail")).toBeFocused();
  await expect(nameOnCard(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(nameOnCard(page)).toBeFocused();
});

test("Enter held on the Cancel button does nothing to what gets the keyboard back", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await arrange(page);
  await cancel(page).focus();

  await hold(page, "Enter");

  await expect(bar(page)).toHaveCount(0);
  await expect(canvasCard(page, "Mail")).toBeFocused();
  await expect(nameOnCard(page)).toHaveCount(0);
});

test("Escape held on after cancelling leaves the selection, until it is pressed anew", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await arrange(page);

  await hold(page, "Escape");

  await expect(bar(page)).toHaveCount(0);
  await expect(selected(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(selected(page)).toHaveCount(0);
});

test("a press whose release was never seen does not keep the next press from working", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Mail").click();
  await arrange(page);
  await page.keyboard.down("Escape");
  await expect(bar(page)).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));

  // A fresh press, which the page is told of without any release of the one before.
  await canvasCard(page, "Mail").dispatchEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });

  await expect(selected(page)).toHaveCount(0);
});

/** A spot on the canvas with nothing on it, and one on a card. */
const SPOTS = {
  "empty canvas": async (page: Page) => {
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    return { x: pane.x + 20, y: pane.y + 60 };
  },
  "a card": async (page: Page) => {
    const card = (await canvasCard(page, "Files").boundingBox())!;
    return { x: card.x + 40, y: card.y + 20 };
  },
};

/** A Shift+click of which Shift is let go of first, after which React Flow still holds on to the start of a box. */
async function shiftClick(page: Page, at: { x: number; y: number }): Promise<void> {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.keyboard.up("Shift");
  await page.mouse.up();
}

for (const [where, spot] of Object.entries(SPOTS)) {
  for (const by of ["L", "the button"]) {
    test(`${by} still works after a Shift+click on ${where} that let go of Shift first`, async ({ page, seed }) => {
      await open(page, seed);
      await shiftClick(page, await spot(page));

      if (by === "L") await page.keyboard.press("l");
      else await button(page).click();

      await shown(page);
    });
  }
}

test("no box follows the mouse after a Shift+click that let go of Shift first", async ({ page, seed }) => {
  await open(page, seed);
  const at = await SPOTS["empty canvas"](page);
  await shiftClick(page, at);

  await page.keyboard.down("Shift");
  await page.mouse.move(at.x + 80, at.y + 80, { steps: 4 });

  await expect(page.locator(".react-flow__selection")).toHaveCount(0);
  await page.keyboard.up("Shift");
});

test("L does nothing while the mouse is held still on a connection dot", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Files").hover();
  const dot = (await canvasCard(page, "Files").locator(".react-flow__handle").last().boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();

  await page.keyboard.press("l");

  await expect(bar(page)).toHaveCount(0);
  await page.mouse.up();
  await arrange(page);
});

/** A press on the canvas of which the page is told, and never of the release. */
const press = (page: Page, pointerType = "mouse", pointerId = 1) =>
  page
    .locator(".react-flow__pane")
    .dispatchEvent("pointerdown", { pointerId, pointerType, isPrimary: true, bubbles: true });

for (const [seen, after] of [
  ["the window loses the keyboard", (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("blur")))],
  ["the mouse moves with no button down", (page: Page) => page.mouse.move(300, 300)],
] as const) {
  test(`a press whose release was never seen is let go of once ${seen}`, async ({ page, seed }) => {
    await open(page, seed);
    await press(page);

    await after(page);

    await arrange(page);
  });
}

test.describe("with a finger", () => {
  test.use({ hasTouch: true });

  test("a tap on the button opens a preview, also after a tap on a card", async ({ page, seed }) => {
    await open(page, seed);
    const touch = await finger(page);
    for (const each of [canvasCard(page, "Files"), button(page)]) {
      const box = (await each.boundingBox())!;
      await touch.down({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await touch.up();
    }

    await shown(page);
  });

  test("a tap on the button opens a preview after a finger whose release was never seen", async ({ page, seed }) => {
    await open(page, seed);
    // A new touch has an id of its own, so nothing of it lifts this one.
    await press(page, "touch", 90);
    const touch = await finger(page);
    for (const each of [canvasCard(page, "Files"), button(page)]) {
      const box = (await each.boundingBox())!;
      await touch.down({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await touch.up();
    }

    await shown(page);
  });

  test("a long press on the canvas opens no menu during a preview", async ({ page, seed }) => {
    await page.clock.install();
    await open(page, seed);
    await arrange(page);
    const touch = await finger(page);
    const box = (await canvasCard(page, "Files").boundingBox())!;

    await touch.down({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.clock.runFor(900);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await touch.up();

    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(bar(page)).toBeVisible();
  });
});

test("the line beside Cancel is drawn only where there is something beside it", async ({ page, seed }) => {
  await open(page, seed);
  await canvasCard(page, "Switch").click();
  await arrange(page);
  const ends = page.locator("[data-arrange-ends]");
  const line = () => ends.evaluate((it) => getComputedStyle(it).borderLeftColor);
  const top = async (locator: Locator) => (await locator.boundingBox())!.y;
  const onOneRow = async () => Math.abs((await top(ends)) - (await top(layout(page, "Suggested")))) < 16;
  expect(await onOneRow()).toBe(true);
  expect(await line()).not.toBe("rgba(0, 0, 0, 0)");

  // A phone held sideways: too narrow beside the panel for the bar to be one row.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(onOneRow).toBe(false);
  await expect.poll(line).toBe("rgba(0, 0, 0, 0)");
  const [bars, group] = [(await bar(page).boundingBox())!, (await ends.boundingBox())!];
  expect(Math.abs(group.x + group.width / 2 - bars.x - bars.width / 2)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(onOneRow).toBe(true);
  await expect.poll(line).not.toBe("rgba(0, 0, 0, 0)");
});

test("the note of the node's own connections is off during a preview, and keeps the keyboard", async ({ page, seed }) => {
  await open(page, seed, [...LAYER, edge(OFFICE, ID.cloud, "power")]);
  const own = page.getByRole("button", { name: "1 connection of Office itself is not shown here" });
  const list = panel(page).getByText(/which belong to the layer above/);
  await expect(own).not.toHaveAttribute("aria-disabled");
  await arrange(page);

  await expect(own).toHaveAttribute("aria-disabled", "true");
  await expect(own).toHaveCSS("opacity", "0.5");
  await own.focus();
  await own.hover({ force: true });
  await expect(own).toHaveCSS("cursor", "default");
  await expect(own).toHaveCSS("text-decoration-line", "none");
  await own.click({ force: true });
  await page.keyboard.press("Enter");
  await expect(own).toBeFocused();
  await expect(bar(page)).toBeVisible();
  await expect(list).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
  await expect(own).not.toHaveAttribute("aria-disabled");
  await expect(own).toHaveCSS("opacity", "1");
  await expect(own).toHaveCSS("cursor", "pointer");
});
