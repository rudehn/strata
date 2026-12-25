import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Answer } from "./Answer.tsx";

const LATHE = "1a2b3c4d-0000-4000-8000-000000000000";
const resolve = (kind: string, ref: string) => (kind === "node" && LATHE.startsWith(ref) ? LATHE : null);

const show = (text: string, onGo = vi.fn()) => {
  const { container } = render(<Answer text={text} resolve={resolve} onGo={onGo} />);
  return { container, onGo };
};

// Answers come from outside, so nothing in one may load or run anything.
describe("a hostile answer", () => {
  it("shows no image, and loads none", () => {
    const { container } = show("![a secret](https://example.com/?q=secret) and ![ref][1]\n\n[1]: https://example.com/x.png");

    expect(container.querySelector("img, picture, source, video, audio, iframe, object, embed")).toBeNull();
    expect(container).toHaveTextContent("a secret");
  });

  it("makes no element of raw HTML", () => {
    const { container } = show(
      '<script>window.hit = 1</script>\n\n<img src=x onerror="window.hit = 2">\n\n<a href="javascript:alert(1)">x</a> <style>*{}</style>',
    );

    expect(container.querySelector("script, img, style, a")).toBeNull();
  });

  it("makes no link of an address that runs or loads something", () => {
    const { container } = show(
      [
        "[run](javascript:alert(1))",
        "[RUN](JaVaScRiPt:alert(1))",
        "[data](data:text/html,x)",
        "[file](file:///etc/passwd)",
        "[near](/api/models)",
        "[other](//example.com)",
        "<javascript:alert(2)>",
      ].join(" "),
    );

    expect(container.querySelector("a, button")).toBeNull();
    expect(container).toHaveTextContent("run");
    expect(container).toHaveTextContent("near");
  });

  it("has no heading, as the panel's own are the largest there", () => {
    const { container } = show("# One\n\n## Two");

    expect(container.querySelector("h1, h2, h3, h4, h5, h6")).toBeNull();
    expect(container).toHaveTextContent("One");
  });
});

// U+202E writes what follows it from right to left, which could make an address read as another one.
describe("an address that leaves", () => {
  const BACKWARDS = "\u202e";

  it("cannot be turned round by the words before it", () => {
    show(`[the provider${BACKWARDS}](https://evil.example/elsewhere) and [again&#x202E;](https://evil.example/b)`);

    for (const link of screen.getAllByRole("link")) {
      const [words, address] = [...link.querySelectorAll("bdi")];
      expect(words).toHaveTextContent(/the provider|again/);
      expect(address).toHaveAttribute("dir", "ltr");
      expect(address!.textContent).toMatch(/^https:\/\/evil\.example\//);
    }
  });
});

it("names the boxes of a list of tasks", () => {
  show("- [x] done it\n- [ ] not yet");

  expect(screen.getByRole("checkbox", { name: "Done" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Not done" })).not.toBeChecked();
});

describe("a link in an answer", () => {
  it("that leaves says where to", () => {
    show("See [the manual](https://example.com/manual), <https://example.com/a> or [mail](mailto:someone@example.com).");

    const manual = screen.getByRole("link", { name: "the manual (https://example.com/manual)" });
    expect(manual).toHaveAttribute("target", "_blank");
    expect(manual).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: "https://example.com/a" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "mail (mailto:someone@example.com)" })).toBeInTheDocument();
  });

  it("to something in the model goes to it", async () => {
    const { onGo } = show("The [Lathe](node:1a2b3c4d) is here.");

    await userEvent.click(screen.getByRole("button", { name: "Lathe" }));

    expect(onGo).toHaveBeenCalledWith("node", LATHE);
  });

  it("to something that is not there is plain text", () => {
    const { container } = show("[Gone](node:ffffffff), [odd](connection:1a2b3c4d) and [new](node:new:drill).");

    expect(container.querySelector("a, button")).toBeNull();
    expect(container).toHaveTextContent("Gone, odd and new.");
  });
});
