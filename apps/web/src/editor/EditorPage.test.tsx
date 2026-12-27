import { ToastProvider } from "@rudehn/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findEditor } from "./editors.ts";
import { fakeServer, later, summary } from "../fakeServer.ts";
import { extendProposal } from "@strata/core";
import { act } from "@testing-library/react";
import { proposals } from "./proposals.ts";
import { App } from "../App.tsx";
import { EditorPage } from "./EditorPage.tsx";

const MODEL = "10000000-0000-4000-8000-000000000000";
const PATH = `/api/models/${MODEL}`;

const notFound = { status: 404, body: { error: { code: "not-found", message: "There is no such model." } } };
const inTrash = summary({ id: MODEL, deletedAt: "2026-12-20T12:00:00.000Z" });

const show = (path: string) => {
  document.title = "Previous - Strata";
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
};

const model = { id: MODEL, name: "Shop", description: "", revision: 0, nodes: [], edges: [] };

// jsdom lays nothing out, and has none of what measures it.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("DOMMatrixReadOnly", class { m22 = 1; });
});
afterEach(() => findEditor(MODEL)?.dispose());

describe("EditorPage", () => {
  it("saves an edit once, in strict mode, though the page is left before the answer", async () => {
    const user = userEvent.setup();
    const answer = later();
    const sent = fakeServer({ [`GET ${PATH}`]: { body: model }, [`POST ${PATH}/changes`]: answer.answer });
    render(
      <StrictMode>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/models/${MODEL}`]}>
            <Link to="/">Away</Link>
            <Link to={`/models/${MODEL}`}>Back</Link>
            <Routes>
              <Route path="/" element={<p>Elsewhere</p>} />
              <Route path="/models/:id" element={<EditorPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </StrictMode>,
    );

    await user.click(await screen.findByRole("button", { name: "Add node" }));
    await user.click(screen.getByRole("link", { name: "Away" }));

    expect(screen.getByText("Elsewhere")).toBeVisible();
    expect(findEditor(MODEL)?.getState().saveState).toBe("saving");
    await user.click(screen.getByRole("link", { name: "Back" }));
    expect(await screen.findByRole("group", { name: "New node" })).toBeInTheDocument();
    expect(screen.getByText("Saving")).toBeVisible();
    answer.give({ body: { revision: 1, effects: [] } });
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent.filter(({ method }) => method === "POST")).toHaveLength(1);
  });

  it("keeps an edit that the server forbids, and says so", async () => {
    const user = userEvent.setup();
    const error = { code: "forbidden-host", message: "This server is not set up to answer under that host name." };
    fakeServer({ [`GET ${PATH}`]: { body: model }, [`POST ${PATH}/changes`]: { status: 403, body: { error } } });
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={[`/models/${MODEL}`]}>
          <Routes>
            <Route path="/models/:id" element={<EditorPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Add node" }));

    expect(await screen.findByText("Not saved")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Not saved - the server is refusing changes. Keep this tab open so that they are not lost",
    );
    expect(screen.getByRole("group", { name: "New node" })).toBeInTheDocument();
  });

  it("says that there is no such model, under a title of its own", async () => {
    fakeServer({ [`GET ${PATH}`]: notFound, "GET /api/trash": { body: [] } });
    show(`/models/${MODEL}`);

    expect(await screen.findByRole("heading", { name: "There is no such model" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open the trash" })).not.toBeInTheDocument();
    await vi.waitFor(() => expect(document.title).toBe("Strata"));
  });

  it("says that a model in the trash can be restored from there", async () => {
    fakeServer({ [`GET ${PATH}`]: notFound, "GET /api/trash": { body: [inTrash] } });
    show(`/models/${MODEL}`);

    expect(await screen.findByRole("heading", { name: "This model is in the trash" })).toBeVisible();
    expect(screen.getByText(/A deleted model can be restored for 30 days/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open the trash" })).toHaveAttribute("href", "/trash");
  });

  it("says the same of a model deleted while it is open, and gives up its title", async () => {
    fakeServer({ [`GET ${PATH}`]: [{ body: model }, notFound], "GET /api/trash": { body: [inTrash] } });
    show(`/models/${MODEL}`);
    await screen.findByRole("button", { name: "Add node" });
    await vi.waitFor(() => expect(document.title).toBe("Shop - Strata"));

    window.dispatchEvent(new Event("focus"));

    expect(await screen.findByRole("heading", { name: "This model is in the trash" })).toBeVisible();
    await vi.waitFor(() => expect(document.title).toBe("Strata"));
  });

  describe("the choice of hidden connection types", () => {
    const KEY = `strata:hidden-types:${MODEL}`;
    afterEach(() => localStorage.removeItem(KEY));

    /** Opens a model, hides a type, and has the model go. */
    async function goneWhileOpen(trash: Parameters<typeof fakeServer>[0][string]) {
      fakeServer({ [`GET ${PATH}`]: [{ body: model }, notFound], "GET /api/trash": trash });
      show(`/models/${MODEL}`);
      await screen.findByRole("button", { name: "Add node" });
      localStorage.setItem(KEY, '["power"]');
      window.dispatchEvent(new Event("focus"));
    }

    it("is kept while the model is in the trash, to be there once it is restored", async () => {
      await goneWhileOpen({ body: [inTrash] });

      await screen.findByRole("heading", { name: "This model is in the trash" });

      expect(localStorage.getItem(KEY)).toBe('["power"]');
    });

    it("is kept when the trash cannot be read, as the model may be in it", async () => {
      await goneWhileOpen({ status: 500, body: { error: { code: "internal", message: "It broke." } } });

      await screen.findByRole("heading", { name: "There is no such model" });

      expect(localStorage.getItem(KEY)).toBe('["power"]');
    });

    it("is cleared once the trash says that it does not have the model", async () => {
      await goneWhileOpen({ body: [] });

      await screen.findByRole("heading", { name: "There is no such model" });

      await vi.waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    });
  });

  it("gives a page that does not exist a title of its own", async () => {
    show("/nowhere");

    expect(await screen.findByRole("heading", { name: "There is no such page" })).toBeVisible();
    await vi.waitFor(() => expect(document.title).toBe("Strata"));
  });
});

describe("a layer that only a proposal has", () => {
  const NEW = "20000000-0000-4000-8000-000000000000";
  const node = { id: NEW, parentId: null, type: "", name: "Shed", description: "", properties: {}, x: 0, y: 0, width: 184, height: 64 };
  const made = extendProposal({ name: "Shop", description: "", nodes: new Map(), edges: new Map() }, null, [{ op: "addNode", node }]);
  if (!made.ok || !made.proposal) throw new Error("No proposal was made.");
  const { proposal } = made;

  afterEach(() => proposals.setState({}, true));

  async function openShed() {
    fakeServer({ [`GET ${PATH}`]: { body: model }, [`POST ${PATH}/changes`]: { body: { revision: 1, effects: [] } } });
    proposals.setState({ [MODEL]: proposal });
    show(`/models/${MODEL}/${NEW}`);
    await screen.findByText("Proposed - accept it to edit");
    expect(screen.getByRole("button", { name: "Add node" })).toHaveAttribute("aria-disabled", "true");
  }

  it("is stayed in when the proposal is accepted, and can then be edited", async () => {
    await openShed();

    // As accepting does: the change shows, and only then is the proposal gone.
    act(() => {
      findEditor(MODEL)!.getState().edit("Accept proposal", proposal.operations);
      proposals.setState({ [MODEL]: null });
    });

    expect(screen.getByRole("heading", { name: "Shed" })).toBeVisible();
    expect(screen.queryByText("Proposed - accept it to edit")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add node" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("is left for the nearest node that there is when the proposal is discarded", async () => {
    await openShed();

    act(() => proposals.setState({ [MODEL]: null }));

    expect(await screen.findByText("“Shed” is no longer there")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Shop" })).toBeVisible();
  });
});
