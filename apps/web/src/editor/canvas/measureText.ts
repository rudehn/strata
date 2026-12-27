// How many lines a text takes on a card that is not drawn so yet, laid out by the browser in the card's own styles. It
// is a size before any zoom, so the answer is the same however far in or out the view is.

/** The faces the cards' text is drawn in. */
const FACES = { name: '500 14px "IBM Plex Sans Variable"', text: '400 12px "IBM Plex Sans Variable"' };

/** Loads what a font needs to draw these, without which they would be measured in another. */
export async function loadCardFonts(names: string, texts: string): Promise<void> {
  await Promise.all([document.fonts?.load(FACES.name, names), document.fonts?.load(FACES.text, texts)]);
}

/** @param line The height of one line, in pixels. */
export function linesIn(className: string, text: string, width: number, line: number): number {
  const probe = document.createElement("div");
  probe.className = className;
  probe.style.cssText = `position:absolute;top:0;left:0;visibility:hidden;width:${width}px`;
  probe.textContent = text;
  document.body.append(probe);
  const height = probe.offsetHeight;
  probe.remove();
  return Math.max(1, Math.round(height / line));
}
