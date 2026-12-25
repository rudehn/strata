import type { Part } from "@strata/agent/client";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Work } from "./Work.tsx";
import type { WorkProps } from "./Work.tsx";

const thinking: Part = { type: "thinking", text: "I need to look.", done: true };
const step: Part = {
  type: "step",
  id: "one",
  tool: "search",
  input: { text: "disk" },
  state: "done",
  result: { title: 'Searched for "disk": 4 found', text: "four disks", links: [{ kind: "node", id: "n1", name: "Disk" }] },
};

function show(props: Partial<WorkProps>) {
  const shown: WorkProps = {
    parts: [thinking, step],
    working: false,
    complete: true,
    startedAt: 1000,
    endedAt: 32_400,
    opened: undefined,
    onOpen: vi.fn(),
    resolve: (_kind, ref) => ref,
    onGo: vi.fn(),
    ...props,
  };
  return { ...render(<Work {...shown} />), shown };
}

describe("the work that led to an answer", () => {
  it("is folded to one line when the answer is complete", () => {
    show({});

    expect(screen.getByRole("button", { name: "Worked for 31 s, 1 step" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("I need to look.")).not.toBeInTheDocument();
  });

  it("is open while it works, and says so while nothing else is arriving", () => {
    vi.spyOn(Date, "now").mockReturnValue(13_000);
    show({ working: true, complete: false, endedAt: undefined });

    expect(screen.getByRole("button", { name: "Working, 12 s" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("I need to look.")).toBeVisible();
    expect(screen.getByText("Thinking...")).toBeVisible();
  });

  it("says what a running step does", () => {
    show({
      parts: [{ type: "step", id: "two", tool: "search", input: { text: "disk" }, state: "running" }],
      working: true,
      complete: false,
    });

    expect(screen.getByRole("button", { name: 'Searching for "disk"' })).toBeVisible();
    expect(screen.queryByText("Thinking...")).not.toBeInTheDocument();
  });

  it("stays as it was put by hand", async () => {
    const { shown } = show({ working: true, complete: false });

    await userEvent.click(screen.getByRole("button", { name: /^Working/ }));

    expect(shown.onOpen).toHaveBeenCalledWith(false);
    const again = show({ opened: true });
    expect(again.getByRole("button", { name: "Worked for 31 s, 1 step" })).toHaveAttribute("aria-expanded", "true");
  });

  it("has steps that open to what was asked and what came of it, with links", async () => {
    const { shown } = show({ opened: true });

    await userEvent.click(screen.getByRole("button", { name: 'Searched for "disk": 4 found' }));

    expect(screen.getByText("four disks")).toBeVisible();
    expect(screen.getByText(/"text": "disk"/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Disk" }));
    expect(shown.onGo).toHaveBeenCalledWith("node", "n1");
  });

  it("is not there when nothing led to the answer", () => {
    const { container } = show({ parts: [] });

    expect(container).toBeEmptyDOMElement();
  });
});
