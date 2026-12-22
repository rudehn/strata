import { ToastProvider } from "@rudehn/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findEditor } from "./store.ts";
import { fakeServer, later } from "../fakeServer.ts";
import { EditorPage } from "./EditorPage.tsx";

const MODEL = "10000000-0000-4000-8000-000000000000";
const PATH = `/api/models/${MODEL}`;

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
    expect(await screen.findByRole("group", { name: "New node, service" })).toBeInTheDocument();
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
    expect(screen.getByRole("group", { name: "New node, service" })).toBeInTheDocument();
  });
});
