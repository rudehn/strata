// A phone lays its keyboard over the bottom of the page, where the sheet is, and says so through the visual viewport
// alone. The sheet then stands on the keyboard.
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";

const PHONE = "(max-width: 40rem)";
// Left of the page above the sheet, to tap on.
const ABOVE = 48;

export function useKeyboardRoom(wanted: boolean): CSSProperties | undefined {
  const [room, setRoom] = useState<CSSProperties>();

  useEffect(() => {
    const view = window.visualViewport;
    if (!wanted || !view) return;
    function measure(): void {
      // With the view panned towards the page's end, less of the keyboard is below it, and it is there all the same.
      const keyboard = window.innerHeight - view!.height;
      const covered = Math.max(0, Math.round(keyboard - view!.offsetTop));
      // Zoomed in, less is seen too, and nothing is in the way.
      const typing = window.matchMedia(PHONE).matches && view!.scale <= 1.01 && keyboard > 80;
      const most = Math.round(view!.height - ABOVE);
      // The keyboard covers the part of the screen that room is otherwise kept for.
      setRoom(typing ? { bottom: covered, maxHeight: most, height: most, paddingBottom: 0 } : undefined);
    }
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
    };
  }, [wanted]);

  return wanted ? room : undefined;
}
