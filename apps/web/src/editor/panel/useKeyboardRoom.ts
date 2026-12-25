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
      const covered = Math.round(window.innerHeight - view!.height - view!.offsetTop);
      // Zoomed in, less is seen too, and nothing is in the way.
      const typing = window.matchMedia(PHONE).matches && view!.scale <= 1.01 && covered > 80;
      const most = Math.round(view!.height - ABOVE);
      setRoom(typing ? { bottom: covered, maxHeight: most, height: most } : undefined);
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
