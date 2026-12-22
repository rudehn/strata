import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError } from "../api/client.ts";
import { LoadError } from "./LoadError.tsx";

it("comes into view when it appears and at each nudge, and not when a nudge is taken away", () => {
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  const error = new ApiError(0, "network", "Cannot reach the server.");
  const show = (nudge?: number) => <LoadError error={error} retrying={false} onRetry={() => {}} nudge={nudge} />;
  const { rerender } = render(show());
  expect(scroll.mock.contexts).toEqual([screen.getByRole("alert")]);

  for (const [nudge, times] of [[1, 2], [undefined, 2], [2, 3], [3, 4]] as const) {
    rerender(show(nudge));
    expect(scroll).toHaveBeenCalledTimes(times);
  }
});
