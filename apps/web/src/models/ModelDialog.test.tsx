import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { ModelDialog } from "./ModelDialog.tsx";

const show = (onSubmit = vi.fn(() => Promise.resolve())) => {
  const onOpenChange = vi.fn();
  render(
    <ModelDialog
      open
      title="New model"
      action="Create"
      onSubmit={onSubmit}
      onLateFailure={vi.fn()}
      onOpenChange={onOpenChange}
    />,
  );
  return { onSubmit, onOpenChange, user: userEvent.setup() };
};

const create = () => screen.getByRole("button", { name: "Create" });
const name = () => screen.getByRole("textbox", { name: "Name" });

describe("ModelDialog", () => {
  it("asks for a name before it sends anything", async () => {
    const { onSubmit, user } = show();
    await user.type(name(), "   ");

    await user.click(create());

    expect(screen.getByRole("alert")).toHaveTextContent("Give the model a name.");
    expect(name()).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends the trimmed name and the description once, and closes", async () => {
    let finish = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { onOpenChange, user } = show(onSubmit);
    await user.type(name(), "  Shop  ");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "Where we sell");

    await user.click(create());
    await user.click(create());
    finish();

    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ name: "Shop", description: "Where we sell" });
  });

  it("stays open and says why when saving fails", async () => {
    const { onOpenChange, user } = show(
      vi.fn(() => Promise.reject(new ApiError(0, "network", "Cannot reach the server."))),
    );
    await user.type(name(), "Shop");

    await user.click(create());

    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot reach the server.");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(name()).toHaveValue("Shop");
  });
});
