import { Tooltip } from "@rudehn/ui";
import { useEffect, useState } from "react";
import { fullTime, relativeTime } from "./time.ts";

/** A time such as "3 minutes ago", kept up to date, with the full date on hover or focus. */
export function RelativeTime({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Tooltip content={fullTime(iso)}>
      {/* A tooltip's child has to take the focus, which is also how the keyboard reaches the date. */}
      <time
        dateTime={iso}
        tabIndex={0}
        className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {relativeTime(iso, now)}
      </time>
    </Tooltip>
  );
}
