// Keeps the conversation at its end while the person is there.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Said } from "./chatStore.ts";

// Nearer the end than this counts as at it.
const AT_END = 24;

/** Keeps the end in view as more arrives, unless the person has scrolled up to read. */
export function useFollowing(messages: readonly Said[], extra: unknown) {
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  // Where it stood when last seen to scroll.
  const scrolled = useRef(0);

  const toEnd = () => {
    const element = list.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    // Noted at once, so that a way up which comes before this scroll is told of is still seen to be one.
    scrolled.current = element.scrollTop;
  };
  useLayoutEffect(() => {
    if (following.current) toEnd();
  }, [messages, extra]);
  // The list itself changes too: the field under it grows, or a phone's keyboard opens.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (following.current) toEnd();
    });
    observer.observe(list.current!);
    return () => observer.disconnect();
  }, []);

  return {
    list,
    atEnd,
    onScroll: () => {
      const { scrollHeight, scrollTop, clientHeight } = list.current!;
      const below = scrollHeight - scrollTop - clientHeight;
      // Any way up is the person's, unless it is the end that has come up, as when a section folds. No way down leads
      // away from the end: one that is not at it has lost room since, and is told of late.
      const up = scrollTop < scrolled.current;
      scrolled.current = scrollTop;
      following.current = below < 1.5 || (!up && (following.current || below < AT_END));
      setAtEnd(following.current);
    },
    /** Goes to the end, and stays there again. */
    follow: () => {
      following.current = true;
      setAtEnd(true);
      toEnd();
    },
  };
}
