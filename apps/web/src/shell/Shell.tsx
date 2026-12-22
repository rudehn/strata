import { Button, Popover, ThemeToggle } from "@rudehn/ui";
import { SunMoon, Trash2 } from "lucide-react";
import { Link, NavLink, Outlet } from "react-router";
import { Mark } from "./Mark.tsx";

/** The bar across the top, and the page under it. */
export function Shell() {
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-1 px-4 sm:px-6">
          <Link
            to="/"
            className="mr-auto flex items-center gap-2 rounded-md text-lg font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Mark />
            Strata
          </Link>
          <Button
            variant="ghost"
            // NavLink sets aria-current on the page it leads to.
            className="aria-[current=page]:[--button-fill:var(--accent)] aria-[current=page]:[--button-fill-hover:var(--accent)] aria-[current=page]:[--button-ink:var(--accent-foreground)]"
            render={<NavLink to="/trash" />}
          >
            <Trash2 aria-hidden="true" />
            Trash
          </Button>
          <Popover
            aria-label="Theme"
            align="end"
            className="p-2"
            trigger={
              <Button variant="ghost" size="icon" aria-label="Theme">
                <SunMoon aria-hidden="true" />
              </Button>
            }
          >
            <ThemeToggle />
          </Popover>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </>
  );
}
