import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { fakeServer, summary } from "../fakeServer.ts";
import { TrashPage } from "./TrashPage.tsx";

it("gives the date each model is removed for good, and restores one", async () => {
  const deletedAt = new Date(2026, 11, 21, 12).toISOString();
  const sent = fakeServer({
    "GET /api/trash": [{ body: [summary({ deletedAt })] }, { body: [] }],
    "POST /api/trash/m1/restore": { status: 204 },
  });
  render(
    <MemoryRouter>
      <TrashPage />
    </MemoryRouter>,
  );

  expect(await screen.findByRole("listitem")).toHaveTextContent("Removed for good on January 20, 2027");
  await userEvent.click(screen.getByRole("button", { name: "Restore Shop" }));

  expect(await screen.findByRole("heading", { name: "The trash is empty" })).toBeInTheDocument();
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "GET /api/trash",
    "POST /api/trash/m1/restore",
    "GET /api/trash",
  ]);
});

it("restores once however often the button is pressed, before and after the answer", async () => {
  const sent = fakeServer({
    "GET /api/trash": [{ body: [summary({ deletedAt: "2026-12-21T12:00:00.000Z" })] }, "silent"],
    "POST /api/trash/m1/restore": { status: 204 },
  });
  render(
    <MemoryRouter>
      <TrashPage />
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  const restore = await screen.findByRole("button", { name: "Restore Shop" });

  await user.dblClick(restore);
  await expect.poll(() => sent.filter(({ method }) => method === "GET")).toHaveLength(2);
  await user.click(restore);

  expect(restore).toHaveAttribute("aria-disabled", "true");
  expect(sent.filter(({ method }) => method === "POST")).toHaveLength(1);
});

it("can try again when restoring fails", async () => {
  const sent = fakeServer({
    "GET /api/trash": { body: [summary({ deletedAt: "2026-12-21T12:00:00.000Z" })] },
    "POST /api/trash/m1/restore": "offline",
  });
  render(
    <MemoryRouter>
      <TrashPage />
    </MemoryRouter>,
  );
  const user = userEvent.setup();

  await user.click(await screen.findByRole("button", { name: "Restore Shop" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server");
  await user.click(screen.getByRole("button", { name: "Restore Shop" }));

  await expect.poll(() => sent.filter(({ method }) => method === "POST")).toHaveLength(2);
});
