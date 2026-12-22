import { useCallback, useEffect, useRef } from "react";

/** A row that is to be removed, and those that can take its place. */
export interface Removal {
  id: string;
  near: string[];
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`);

/**
 * Gives the focus somewhere to go when the row holding it is removed, which would otherwise leave it on the page
 * as a whole. Each row's control carries its model's id as data-row.
 *
 * The focus goes to the next row, else the previous one, else to the element given the fallback ref.
 */
export function useFocusAfterRemoval(models: { id: string }[] | undefined) {
  const fallbackRef = useRef<HTMLButtonElement>(null);
  const awaited = useRef<Removal>(undefined);

  /** Notes what is around a row, while it is still in the list. */
  const removalOf = useCallback(
    (id: string): Removal => {
      const ids = models?.map((model) => model.id) ?? [];
      const at = ids.indexOf(id);
      return { id, near: [ids[at + 1], ids[at - 1]].filter((near) => near !== undefined) };
    },
    [models],
  );

  /** Where the focus belongs if the row has gone, and null if it is still there. */
  const inPlaceOf = useCallback(
    ({ id, near }: Removal) => (row(id) ? null : (near.map(row).find((found) => found) ?? fallbackRef.current)),
    [],
  );

  /** For a row that may go while no dialog is open to say where the focus should return to. */
  const leaving = useCallback(
    (id: string) => {
      awaited.current = removalOf(id);
    },
    [removalOf],
  );

  useEffect(() => {
    const element = awaited.current && inPlaceOf(awaited.current);
    if (!element) return;
    // Forgotten as soon as the row has gone, whoever has the focus, so that it cannot move it later.
    awaited.current = undefined;
    if (document.activeElement === document.body) element.focus();
  }, [models, inPlaceOf]);

  return { fallbackRef, removalOf, inPlaceOf, leaving };
}
