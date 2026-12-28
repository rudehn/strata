// The font that names on lines are drawn in, and how wide a text is in it, which the labeller is told by.
const FONT = '12px "IBM Plex Sans Variable", sans-serif';
const measured = new Map<string, number>();
let context: OffscreenCanvasRenderingContext2D | null | undefined;

export function measureLabel(text: string): number {
  let width = measured.get(text);
  if (width !== undefined) return width;
  context ??= typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (context) context.font = FONT;
  // Where nothing can measure it, a generous guess.
  width = context ? context.measureText(text).width : text.length * 6.6;
  // One made in another font, while this one is on its way, is not worth keeping.
  if (typeof document === "undefined" || document.fonts?.check(FONT) !== false) measured.set(text, width);
  return width;
}

/** Whether names can be measured as they will be drawn. */
export const hasLabelFont = (): boolean => typeof document === "undefined" || document.fonts?.check(FONT) !== false;

/** Loads the labels' font. Names placed before it came were measured in another, so are to be placed again. */
export async function loadLabelFont(): Promise<void> {
  await document.fonts?.load(FONT);
}
