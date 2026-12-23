// A list to choose from that changes under the person choosing, as when someone else edits the model. The highlight
// holds a place in the list, not a thing, so what is about to be chosen must not move.

/**
 * The new list, with the held item where it was before. `lost` says that it has left the list, which another would now
 * be highlighted in the place of.
 */
export function keptInPlace<Item, Key>(
  before: readonly Item[],
  now: Item[],
  held: Key | undefined,
  keyOf: (item: Item) => Key,
): { items: Item[]; lost: boolean } {
  const was = before.findIndex((item) => keyOf(item) === held);
  const is = now.findIndex((item) => keyOf(item) === held);
  if (was < 0 || is < 0) return { items: now, lost: was >= 0 };
  const items = now.toSpliced(is, 1);
  items.splice(was, 0, now[is]!);
  return { items, lost: false };
}
