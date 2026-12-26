// Messages that outlive their layer, the panel's arrival, and how the small parts look.
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { card, deep, edge, ID, node, openRack, RACK } from "./rack.ts";

const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
const nameField = (page: Page) => page.locator(".react-flow").getByRole("textbox", { name: "Name" });
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Breadcrumbs" });
const panel = (page: Page) => page.getByRole("complementary");
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const at = (model: string, node?: string) => new RegExp(`/models/${model}${node ? `/${node}` : ""}$`);
const box = async (locator: ReturnType<typeof card>) => (await locator.boundingBox())!;

/** Renames the Router, and closes the panel, which would otherwise leave the Backup beyond the canvas's edge. */
async function renameRouter(page: Page): Promise<void> {
  await card(page, "Router").click();
  await page.keyboard.press("Enter");
  await nameField(page).fill("Modem");
  await nameField(page).press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary")).toHaveCount(0);
}

test.describe("a message's button, pressed from another layer", () => {
  test("Undo on a deletion acts for the layer on screen", async ({ page, seed }) => {
    // One with nothing connected, so that it is deleted without a question.
    const model = await openRack(page, seed, undefined, [...RACK, node(randomUUID(), "Lamp", 0, 400)]);
    await card(page, "Lamp").click();
    await page.keyboard.press("Delete");
    await card(page, "Rack, 2 inside").dblclick();
    await expect(heading(page)).toHaveText("Rack");

    await page.getByRole("button", { name: "Undo", exact: true }).last().click();

    await expect(page.getByText("Undone: Delete Lamp")).toBeVisible();
    await page.getByRole("button", { name: "Go there" }).click();
    await expect(page).toHaveURL(at(model));
    await expect(card(page, "Lamp")).toHaveClass(/selected/);
  });

  test("Go there, in the layer on screen, selects it as a step of its own", async ({ page, seed }) => {
    const model = await openRack(page, seed);
    await renameRouter(page);
    await card(page, "Backup").dblclick();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByText("Undone: Rename Router to Modem")).toBeVisible();
    await crumbs(page).getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(at(model));

    await page.getByRole("button", { name: "Go there" }).click();

    await expect(card(page, "Router")).toHaveClass(/selected/);
    await expect(card(page, "Router")).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(at(model));
    await expect(card(page, "Router")).not.toHaveClass(/selected/);
    await page.goBack();
    await expect(heading(page)).toHaveText("Backup");
  });
});

test("an undo that is refused says only that", async ({ page, seed, problems }) => {
  // The browser reports the refusal itself.
  problems.allow(/409 \(Conflict\)/);
  const model = await openRack(page, seed);
  await renameRouter(page);
  await card(page, "Backup").dblclick();
  await expect(heading(page)).toHaveText("Backup");
  await seed.change(model, [{ op: "updateNode", id: ID.router, set: { name: "Switchboard" } }]);

  await page.keyboard.press("ControlOrMeta+z");

  await expect(page.getByText("Nothing was undone, because newer changes are in the way.")).toBeVisible();
  // Now, not once it has gone by itself.
  await page.waitForTimeout(500);
  expect(await page.getByText(/^Undone:/).count()).toBe(0);
  expect(await page.getByRole("button", { name: "Go there" }).count()).toBe(0);
});

for (const width of [360, 390, 1440]) {
  for (const name of ["Home server", "Network closet", "NAS"]) {
    test(`at ${width} px the name "${name}" keeps to its own room`, async ({ page, seed }) => {
      await page.setViewportSize({ width, height: 700 });
      const id = randomUUID();
      await openRack(page, seed, id, [node(id, name, 0, 0)]);
      await expect(heading(page)).toHaveText(name);

      const title = await box(heading(page));
      const room = (await box(page.getByText("Saved", { exact: true }))).x - (title.x + title.width);
      expect(room).toBeGreaterThanOrEqual(0);
      // Nothing is held open after a short name.
      if (width >= 640) expect(room).toBeLessThanOrEqual(32);
    });
  }
}

test("at 800 px the model's short name is not cut", async ({ page, seed }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  const { ids, names, operations } = deep();
  await openRack(page, seed, ids[4], operations);
  await expect(heading(page)).toHaveText(names[4]!);

  const home = crumbs(page).getByRole("link", { name: "Home" });
  expect(await home.evaluate((link) => link.scrollWidth - link.clientWidth)).toBeLessThanOrEqual(0);
});

/** Drags the canvas until the middle of the card is `x` from the left of the window. */
async function panTo(page: Page, name: string, x: number): Promise<{ x: number; y: number }> {
  const from = await box(card(page, name));
  const by = x - (from.x + from.width / 2);
  const start = { x: 640, y: 600 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + by, start.y, { steps: 10 });
  await page.mouse.up();
  const to = await box(card(page, name));
  return { x: to.x + to.width / 2, y: to.y + to.height / 2 };
}

test.describe("the panel's arrival", () => {
  // From the edge of where the panel will stand. The last is as slow as a double-click may be where the system allows the
  // usual half a second.
  for (const [offset, gap] of [[-120, 250], [-40, 250], [-8, 250], [8, 250], [60, 250], [60, 490]] as const) {
    test(`a double-click ${gap} ms apart opens a node ${offset} px from the panel's edge`, async ({ page, seed }) => {
      const id = randomUUID();
      // The page's time is the test's to move on: a busy machine can take longer between two clicks than the panel waits
      // for the second one, and it would then be the panel that was clicked.
      await page.clock.install();
      const model = await openRack(page, seed, undefined, [node(id, "Printer", 0, 0)]);
      const point = await panTo(page, "Printer", page.viewportSize()!.width - 320 + offset);

      await page.clock.pauseAt(Date.now() + 60_000);
      await page.mouse.click(point.x, point.y);
      await expect(card(page, "Printer")).toHaveClass(/selected/);
      await page.clock.runFor(gap);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await page.clock.resume();

      await expect(page).toHaveURL(at(model, id));
    });
  }

  test("a click well clear of it brings it at once, fading in", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();

    await expect(panel(page)).toBeVisible({ timeout: 250 });
    await expect(page.locator(".strata-panel")).toHaveCSS("animation-duration", "0.1s");
    await expect(page.locator(".strata-panel")).not.toHaveCSS("animation-name", "none");
  });

  test("it is not to be seen for as long as a second click takes to come", async ({ page, seed }) => {
    await openRack(page, seed);
    await card(page, "Router").click();
    await expect(panel(page)).toBeAttached({ timeout: 250 });

    // Started afresh and held at once: on a busy machine the fade can be over before it is asked for.
    const [at120, at150, at220] = await page.locator(".strata-panel").evaluate((it: HTMLElement) => {
      it.style.animationName = "none";
      void it.getAnimations();
      it.style.animationName = "";
      const [fade] = it.getAnimations();
      fade!.pause();
      return [120, 150, 220].map((ms) => {
        fade!.currentTime = ms;
        return Number(getComputedStyle(it).opacity);
      });
    });
    // Nothing until 120 ms, then only faint for a moment more, and all there 100 ms after that.
    expect(at120).toBeLessThan(0.05);
    expect(at150).toBeLessThan(0.15);
    expect(at220).toBe(1);
  });

  test("it does not fade where motion is not wanted", async ({ page, seed }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openRack(page, seed);
    await card(page, "Router").click();

    await expect(page.locator(".strata-panel")).toHaveCSS("animation-name", "none");
  });
});

test("a stand-in hides the lines behind it", async ({ page, seed }) => {
  await openRack(page, seed, ID.server);

  const background = await card(page, "Laptop, outside Server")
    .locator(".strata-card")
    .evaluate((it) => getComputedStyle(it).backgroundColor);
  // Filled, and solid: a color with any of the ground showing through would be said with its alpha.
  expect(background).toMatch(/^rgb\(/);
});

test("the menu of a stand-in offers Open when several are selected", async ({ page, seed }) => {
  await openRack(page, seed, ID.server);
  await page.keyboard.press("ControlOrMeta+a");

  await card(page, "Laptop, outside Server").click({ button: "right" });

  await expect(page.getByRole("menuitem", { name: "Open" })).toBeVisible();
});

test("an address in capitals names the same node", async ({ page, seed }) => {
  const model = await openRack(page, seed);

  await page.goto(`/models/${model}/${ID.rack.toUpperCase()}`);

  await expect(heading(page)).toHaveText("Rack");
  await expect(page.getByText("There is no such node")).toHaveCount(0);
});

test("the open node's own stand-in is not called outside itself", async ({ page, seed }) => {
  await openRack(page, seed, ID.rack, [...RACK, edge(ID.rack, ID.switch, "powers")]);

  await expect(card(page, "Rack, the open node")).toBeVisible();
});

test("going back through several dead addresses says so once", async ({ page, seed }) => {
  const model = await openRack(page, seed);
  await card(page, "Rack, 2 inside").dblclick();
  await card(page, "Server, 2 inside").dblclick();
  await expect(heading(page)).toHaveText("Server");
  await crumbs(page).getByRole("link", { name: "Home" }).click();
  await seed.change(model, [{ op: "removeNode", id: ID.rack }]);
  await look(page);
  await expect(card(page, "Rack, 2 inside")).toHaveCount(0);

  await page.goBack();
  await expect(page.getByText(/is no longer there/)).toBeVisible();
  await page.goBack();
  await page.waitForTimeout(500);

  // Now, not eventually: messages go by themselves in the end.
  expect(await page.getByText(/is no longer there/).count()).toBe(1);
});
