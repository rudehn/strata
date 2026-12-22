import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { fakeServer, summary } from "../fakeServer.ts";
import { ModelsPage } from "./ModelsPage.tsx";

const show = () => {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<ModelsPage />} />
        <Route path="/models/:id" element={<p>The model's page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
};

const shop = summary({ name: "Shop", description: "Where we sell", nodeCount: 1, edgeCount: 2 });
const LIST = "GET /api/models";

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
    expect(row).toHaveTextContent("2 edges");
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
      "POST /api/models/m1/changes": { body: { revision: 1 } },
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
});
