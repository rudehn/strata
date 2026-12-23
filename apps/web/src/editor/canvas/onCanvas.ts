/**
 * What is at a point of the screen, from the top down, if the topmost of it is the canvas's own. Whatever else lies
 * there, a message or a panel, hides the cards beneath, which cannot have been aimed at: then nothing.
 */
export function onCanvas(x: number, y: number): Element[] {
  const under = document.elementsFromPoint(x, y);
  return under[0]?.closest(".react-flow") ? under : [];
}
