// Why something typed or picked was not taken.
import { useLayoutEffect, useRef } from "react";

export function Refusal({ id, children }: { id?: string; children: string }) {
  const reason = useRef<HTMLParagraphElement>(null);
  // The panel may end just below the field being typed in, as the phone's low sheet does.
  useLayoutEffect(() => {
    const element = reason.current;
    if (element?.parentElement?.contains(document.activeElement)) element.scrollIntoView({ block: "nearest" });
  }, [children]);
  // The margin, as scrolling to half a pixel would otherwise leave the last of it cut.
  return (
    <p ref={reason} id={id} role="alert" className="scroll-my-1 text-sm text-destructive-text wrap-anywhere">
      {children}
    </p>
  );
}
