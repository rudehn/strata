// The one order of names in every list, in which the numbers in them count as numbers.
const collator = new Intl.Collator(undefined, { numeric: true });

export const compareNames = (a: string, b: string): number => collator.compare(a, b);
