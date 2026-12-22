import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { fakeServer, later, summary } from "../fakeServer.ts";
import { ModelsPage } from "./ModelsPage.tsx";

const show = (options?: Parameters<typeof userEvent.setup>[0]) => {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<ModelsPage />} />
        <Route path="/models/:id" element={<p>The model's page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup(options);
};

const shop = summary({ name: "Shop", description: "Where we sell", nodeCount: 1, edgeCount: 2 });
const LIST = "GET /api/models";
/** Lets what an answer sets off run its course. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

async function choose(user: ReturnType<typeof userEvent.setup>, model: string, action: string) {
  await user.click(await screen.findByRole("button", { name: `Actions for ${model}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("ModelsPage", () => {
  it("shows each model's size, with the right plurals", async () => {
    fakeServer({ [LIST]: { body: [shop] } });
    show();

    const row = await screen.findByRole("listitem");
    expect(row).toHaveTextContent("Where we sell");
    expect(row).toHaveTextContent("1 node");
    expect(row).toHaveTextContent("2 connections");
  });

  it("creates a model and opens it", async () => {
    const sent = fakeServer({ [LIST]: { body: [] }, "POST /api/models": { status: 201, body: shop } });
    const user = show();

    await user.click(await screen.findByRole("button", { name: "New model" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Shop");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByText("The model's page")).toBeInTheDocument();
    expect(sent.at(-1)?.body).toEqual({ name: "Shop", description: "" });
  });

  it("renames with a batch that holds only what changed", async () => {
    const sent = fakeServer({
      [LIST]: [{ body: [shop] }, { body: [{ ...shop, name: "Store" }] }],
      "POST /api/models/m1/changes": { body: { revision: 1, effects: [] } },
    });
    const user = show();

    await choose(user, "Shop", "Rename");
    const dialog = await screen.findByRole("dialog", { name: "Rename model" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Store");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("link", { name: "Store" })).toBeInTheDocument();
    const change = sent.find(({ method }) => method === "POST")?.body;
    expect(change).toMatchObject({ summary: "Rename model" });
    expect(change).toHaveProperty("operations", [{ op: "updateModel", set: { name: "Store" } }]);
  });

  it("sends nothing when the rename changes nothing", async () => {
    const sent = fakeServer({ [LIST]: { body: [shop] } });
    const user = show();

    await choose(user, "Shop", "Rename");
    await user.click(await screen.findByRole("button", { name: "Save" }));

    expect(sent.filter(({ method }) => method === "POST")).toEqual([]);
  });

  it("names a copy after the model, within the length a name may have", async () => {
    // The 195th and 196th code units are the two halves of one character, which must not be split.
    const long = `${"a".repeat(194)}🛒${"b".repeat(4)}`;
    const sent = fakeServer({
      [LIST]: { body: [{ ...shop, name: long }] },
      "POST /api/models/m1/duplicate": { status: 201, body: shop },
    });
    const user = show();

    await choose(user, long, "Duplicate");

    await expect.poll(() => sent.find(({ method }) => method === "POST")?.body).toEqual({
      name: `${"a".repeat(194)} copy`,
    });
  });

  it("says when an action fails, and reads the list again", async () => {
    const sent = fakeServer({
      [LIST]: [{ body: [shop] }, { body: [] }],
      "POST /api/models/m1/duplicate": {
        status: 404,
        body: { error: { code: "not-found", message: "There is no such model." } },
      },
    });
    const user = show();

    await choose(user, "Shop", "Duplicate");

    expect(await screen.findByRole("alert")).toHaveTextContent("There is no such model.");
    expect(await screen.findByRole("heading", { name: "No models yet" })).toBeInTheDocument();
    expect(sent.filter(({ path, method }) => path === "/api/models" && method === "GET")).toHaveLength(2);
  });

  it("offers to try again when the list cannot be read", async () => {
    fakeServer({ [LIST]: ["offline", { body: [shop] }] });
    const user = show();

    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server");
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("link", { name: "Shop" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["Description", "Rename model", "Edit model description"],
    ["both", "", "Rename model and edit its description"],
  ])("records an edit of %s by what it changed", async (field, _, recorded) => {
    const sent = fakeServer({ [LIST]: { body: [shop] }, "POST /api/models/m1/changes": { body: { revision: 1, effects: [] } } });
    const user = show();

    await choose(user, "Shop", "Rename");
    if (field === "both") await user.type(screen.getByRole("textbox", { name: "Name" }), "Store");
    await user.type(screen.getByRole("textbox", { name: "Description" }), " online");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await expect.poll(() => sent.find(({ method }) => method === "POST")?.body).toMatchObject({ summary: recorded });
  });

  it("asks about the model last chosen, even while an earlier dialog is still closing", async () => {
    // An animation that never ends keeps a closing dialog from finishing. Menus close as usual.
    Element.prototype.getAnimations = function () {
      const endless = { finished: new Promise(() => {}) } as unknown as Animation;
      return this.getAttribute("role") === "dialog" ? [endless] : [];
    };
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, "getAnimations"));
    fakeServer({ [LIST]: { body: [shop, summary({ id: "m2", name: "Payroll" })] } });
    // Nor does the closing dialog give the page back to the pointer, which jsdom would hold against the test.
    const user = show({ pointerEventsCheck: 0 });

    await choose(user, "Shop", "Rename");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await choose(user, "Payroll", "Rename");

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Payroll");
  });

  it("makes one copy however often it is asked while the first is on its way", async () => {
    const sent = fakeServer({ [LIST]: { body: [shop] }, "POST /api/models/m1/duplicate": "silent" });
    const user = show();

    await choose(user, "Shop", "Duplicate");
    await user.click(screen.getByRole("button", { name: "Actions for Shop" }));
    const again = await screen.findByRole("menuitem", { name: "Duplicate" });
    expect(again).toHaveAttribute("aria-disabled", "true");
    await user.click(again);

    expect(sent.filter(({ method }) => method === "POST")).toHaveLength(1);
  });

  it("keeps the delete dialog open with the reason, and says it once", async () => {
    const sent = fakeServer({ [LIST]: [{ body: [shop] }, "offline"], "DELETE /api/models/m1": "offline" });
    const user = show();

    await choose(user, "Shop", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server");
    expect(screen.getByRole("dialog")).toContainElement(screen.getByRole("alert"));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    // There is no point in reading the list from a server that did not answer.
    expect(sent.filter(({ method }) => method === "GET")).toHaveLength(1);
  });

  it("says once that the server cannot be reached", async () => {
    fakeServer({ [LIST]: [{ body: [shop] }, "offline"], "POST /api/models/m1/duplicate": "offline" });
    const user = show();

    await choose(user, "Shop", "Duplicate");

    await screen.findByRole("alert");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("drops an action's failure once the list is read again", async () => {
    fakeServer({
      [LIST]: [{ body: [shop] }, "offline", { body: [shop] }],
      "POST /api/models/m1/duplicate": {
        status: 404,
        body: { error: { code: "not-found", message: "There is no such model." } },
      },
    });
    const user = show();

    await choose(user, "Shop", "Duplicate");
    await user.click(await screen.findByRole("button", { name: "Retry" }));

    await expect.poll(() => screen.queryAllByRole("alert")).toHaveLength(0);
  });

  it("says it is loading only when that takes a while", async () => {
    fakeServer({ [LIST]: "silent" });
    show();

    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(await screen.findByText("Loading…")).toBeInTheDocument();
  });

  it("reports on the page a deletion that fails after its dialog was dismissed", async () => {
    const deletion = later();
    fakeServer({ [LIST]: { body: [shop] }, "DELETE /api/models/m1": deletion.answer });
    const user = show();

    await choose(user, "Shop", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.keyboard("{Escape}");
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    deletion.give("offline");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete “Shop”. Cannot reach the server.");
  });

  it("leaves a later dialog alone when an earlier deletion finishes", async () => {
    const deletion = later();
    const payroll = summary({ id: "m2", name: "Payroll" });
    const sent = fakeServer({
      [LIST]: [{ body: [shop, payroll] }, { body: [payroll] }],
      "DELETE /api/models/m1": deletion.answer,
    });
    const user = show();

    await choose(user, "Shop", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await choose(user, "Payroll", "Rename");
    await user.type(await screen.findByRole("textbox", { name: "Description" }), "Half written");
    deletion.give({ status: 204 });
    await expect.poll(() => sent.filter(({ method }) => method === "GET")).toHaveLength(2);
    await settle();

    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Half written");
  });

  it("stays put when a model is made after its dialog was dismissed", async () => {
    const creation = later();
    const sent = fakeServer({ [LIST]: [{ body: [] }, { body: [shop] }], "POST /api/models": creation.answer });
    const user = show();

    await user.click(await screen.findByRole("button", { name: "New model" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Shop");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await user.keyboard("{Escape}");
    creation.give({ status: 201, body: shop });

    expect(await screen.findByRole("link", { name: "Shop" })).toBeInTheDocument();
    expect(screen.queryByText("The model's page")).not.toBeInTheDocument();
    expect(sent.filter(({ method }) => method === "POST")).toHaveLength(1);
  });

  it("reports on the page a rename that fails after its dialog was dismissed", async () => {
    const change = later();
    fakeServer({ [LIST]: { body: [shop] }, "POST /api/models/m1/changes": change.answer });
    const user = show();

    await choose(user, "Shop", "Rename");
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Store");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.keyboard("{Escape}");
    change.give("offline");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save “Shop”. Cannot reach the server.");
  });

  it("brings the load error into view again when another action fails under it", async () => {
    const sent = fakeServer({
      [LIST]: [{ body: [shop] }, "offline"],
      "POST /api/models/m1/duplicate": [{ status: 201, body: shop }, "offline"],
    });
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const user = show();
    await choose(user, "Shop", "Duplicate");
    const alert = await screen.findByRole("alert");
    scroll.mockClear();

    await choose(user, "Shop", "Duplicate");

    await expect.poll(() => scroll.mock.contexts).toContain(alert);
    expect(sent.filter(({ method }) => method === "POST")).toHaveLength(2);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
