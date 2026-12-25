import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFollowing } from "./following.ts";

function List() {
  const { list, atEnd, onScroll, follow } = useFollowing([], null);
  return (
    <>
      <div ref={list} onScroll={onScroll} data-testid="list" />
      <button onClick={follow}>Newest</button>
      <p>{atEnd ? "at the end" : "away"}</p>
    </>
  );
}

// jsdom lays nothing out, so the list's size is given.
const size = { scrollHeight: 1000, clientHeight: 400 };

beforeEach(() => {
  size.clientHeight = 400;
  size.scrollHeight = 1000;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
});

function shown() {
  render(<List />);
  const list = screen.getByTestId("list");
  // Stopped at the end, as a browser stops it.
  let top = 0;
  Object.defineProperties(list, {
    scrollTop: { get: () => top, set: (to: number) => void (top = Math.min(to, size.scrollHeight - size.clientHeight)) },
    scrollHeight: { get: () => size.scrollHeight },
    clientHeight: { get: () => size.clientHeight },
  });
  const scrollTo = (top: number) => {
    list.scrollTop = top;
    fireEvent.scroll(list);
  };
  return { list, scrollTo };
}

describe("following the conversation", () => {
  it("stops at any way up, and takes up again near the end", () => {
    const { scrollTo } = shown();
    scrollTo(600);
    scrollTo(592);
    expect(screen.getByText("away")).toBeDefined();
    scrollTo(590);
    scrollTo(595);
    expect(screen.getByText("at the end")).toBeDefined();
  });

  it("goes on when the list has lost room by the time it tells of being sent to its end", () => {
    const { list, scrollTo } = shown();
    scrollTo(600);
    scrollTo(300);
    fireEvent.click(screen.getByRole("button", { name: "Newest" }));
    // Sent as far as it goes, as a browser would have it; then the field grows, before the scroll is told of.
    list.scrollTop = 600;
    size.clientHeight = 320;
    fireEvent.scroll(list);
    expect(screen.getByText("at the end")).toBeDefined();
  });

  it("takes a way up that comes before it has told of being sent further down", () => {
    const { list, scrollTo } = shown();
    scrollTo(600);
    // More has arrived and it is sent to the new end. The wheel goes up before either scroll is told of.
    size.scrollHeight = 1100;
    fireEvent.click(screen.getByRole("button", { name: "Newest" }));
    list.scrollTop = 692;
    fireEvent.scroll(list);
    expect(screen.getByText("away")).toBeDefined();
  });

  it("does not take up again on a way down that ends far from the end", () => {
    const { scrollTo } = shown();
    scrollTo(600);
    scrollTo(100);
    scrollTo(300);
    expect(screen.getByText("away")).toBeDefined();
  });
});
