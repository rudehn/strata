import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

// Sooner than this, the message would only flash.
const PATIENCE = 300;

/** Says that something is on its way, once that has taken a while. */
export function Loading() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
      Loading…
    </p>
  );
}
