/** Whether two values of a field are the same: by identity, or for properties by kind and value. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const [left, right] = [a, b] as { kind: unknown; value: unknown }[];
  return left!.kind === right!.kind && left!.value === right!.value;
}
