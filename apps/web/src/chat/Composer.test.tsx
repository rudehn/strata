import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "./Composer.tsx";

function show() {
  const onSend = vi.fn();
  function Field() {
    const [draft, setDraft] = useState("");
    return <Composer draft={draft} busy={false} blocked={false} onDraft={setDraft} onSend={onSend} onStop={vi.fn()} />;
  }
  render(<Field />);
  return { onSend, field: screen.getByRole("textbox", { name: "Message" }) };
}

describe("the field of the chat", () => {
  it("sends on Enter, and makes a line with Shift", async () => {
    const { onSend, field } = show();

    await userEvent.type(field, "one{Shift>}{Enter}{/Shift}two");
    expect(onSend).not.toHaveBeenCalled();
    expect(field).toHaveValue("one\ntwo");
    await userEvent.keyboard("{Enter}");

    expect(onSend).toHaveBeenCalledOnce();
  });

  // Japanese and Chinese are typed by composing, and Enter chooses what was meant.
  it("does not send on the Enter that ends a composition", () => {
    const { onSend, field } = show();
    fireEvent.change(field, { target: { value: "にほん" } });

    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    // As Safari has it, which ends the composition before the key arrives.
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });

    expect(onSend).not.toHaveBeenCalled();
  });
});
