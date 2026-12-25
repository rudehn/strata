import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LookSample } from "./LookSample.tsx";

const lines = (element: React.ReactElement) =>
  [...render(element).container.querySelectorAll("path")].map((path) => [
    path.getAttribute("data-color"),
    path.getAttribute("data-pattern"),
  ]);

describe("a sample of a look", () => {
  it("is a line of its color and pattern", () => {
    expect(lines(<LookSample look={{ color: "teal", pattern: "dotted" }} />)).toEqual([["teal", "dotted"]]);
  });

  it("is two plain gray lines where the connections of a line differ", () => {
    expect(lines(<LookSample look="double" />)).toEqual([
      ["gray", "solid"],
      ["gray", "solid"],
    ]);
  });
});
