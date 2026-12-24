// Lists and records that are checked up to the first thing wrong in them. z.array and z.record check all of what they
// hold and collect what is wrong with each, which one large request can make millions of: more than there is memory for.
import { z } from "zod";

type Path = (string | number)[];

/** The value as the schema gives it, or undefined, with the first thing wrong with it added to the context. */
function checked<T>(schema: z.ZodType<T>, value: unknown, at: Path, context: z.RefinementCtx): { value: T } | undefined {
  const result = schema.safeParse(value);
  if (result.success) return { value: result.data };
  const [issue] = result.error.issues;
  context.addIssue({ code: "custom", message: issue!.message, path: [...at, ...(issue!.path as Path)] });
  return undefined;
}

/** At most `max` of them. A longer list is refused before any of it is looked at. */
export function listOf<T>(item: z.ZodType<T>, max: number, min = 0) {
  return z
    .array(z.unknown())
    .min(min)
    .max(max, `Use at most ${max} entries.`)
    .transform((items, context) => {
      const found: T[] = [];
      for (const [index, each] of items.entries()) {
        const one = checked(item, each, [index], context);
        if (!one) return z.NEVER;
        found.push(one.value);
      }
      return found;
    });
}

export function recordOf<T>(key: z.ZodType<string>, value: z.ZodType<T>, max = Infinity) {
  return z
    .record(z.string(), z.unknown())
    .refine((record) => Object.keys(record).length <= max, `Use at most ${max} entries.`)
    .transform((record, context) => {
      const found: Record<string, T> = {};
      for (const name in record) {
        const one = checked(key, name, [name], context) && checked(value, record[name], [name], context);
        if (!one) return z.NEVER;
        found[name] = one.value;
      }
      return found;
    });
}
