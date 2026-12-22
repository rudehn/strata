import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { DeleteModelDialog } from "./DeleteModelDialog.tsx";

it("says how long the model can be restored, and deletes only when told to", async () => {
  const onDelete = vi.fn(() => Promise.resolve());
  const onOpenChange = vi.fn();
  render(<DeleteModelDialog open name="Shop" onDelete={onDelete} onOpenChange={onOpenChange} onLateFailure={vi.fn()} />);
  const user = userEvent.setup();

  expect(screen.getByRole("dialog", { name: "Delete model?" })).toHaveTextContent(
    "“Shop” moves to the trash for 30 days, where you can restore it.",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onDelete).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(onDelete).toHaveBeenCalledOnce();
});

it("stays open and says why when deleting fails, and can be tried again", async () => {
  const onDelete = vi
    .fn(() => Promise.resolve())
    .mockRejectedValueOnce(new ApiError(0, "network", "Cannot reach the server."));
  const onOpenChange = vi.fn();
  render(<DeleteModelDialog open name="Shop" onDelete={onDelete} onOpenChange={onOpenChange} onLateFailure={vi.fn()} />);
  const user = userEvent.setup();

  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server.");
  expect(onOpenChange).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
