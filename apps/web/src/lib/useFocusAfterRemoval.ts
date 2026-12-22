import { useCallback, useEffect, useRef } from "react";

/**
 * Gives the focus somewhere to go when the row holding it is removed, which would otherwise leave it on the page
 * as a whole. Each row's control carries its model's id as data-row.
 *
 * Call leaving() before removing a row. The focus then goes to the next row, else the previous one, else to the
 * element given the fallback ref.
 */
export function useFocusAfterRemoval(models: { id: string }[] | undefined) {
  const fallbackRef = useRef<HTMLButtonElement>(null);
  // The row being removed, then those that can take its place.
  const rows = useRef<(string | undefined)[]>([]);

  const leaving = useCallback(
    (id: string) => {
      const ids = models?.map((model) => model.id) ?? [];
      const at = ids.indexOf(id);
      rows.current = [id, ids[at + 1], ids[at - 1]];
    },
    [models],
  );

  /** Where the focus belongs, once the row is gone. */
  const target = useCallback(() => {
    const [gone, ...near] = rows.current;
    const find = (id?: string) => (id === undefined ? null : document.querySelector<HTMLElement>(`[data-row="${id}"]`));
    if (gone === undefined || find(gone)) return null;
    return near.map(find).find((row) => row !== null) ?? fallbackRef.current;
  }, []);

  // For a row that goes while no dialog is open to say where the focus should return to.
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    const element = target();
    if (!element) return;
    element.focus();
    rows.current = [];
  }, [models, target]);

  return { fallbackRef, leaving, target };
}
