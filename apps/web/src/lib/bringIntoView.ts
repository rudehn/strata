/**
 * As a ref, for a message that appears at the top of a page which may be scrolled far below it.
 *
 * It returns nothing on purpose. React takes what an effect returns to be its cleanup, and in some browsers
 * scrollIntoView returns a promise.
 */
export function bringIntoView(element: Element | null): void {
  void element?.scrollIntoView({ block: "nearest" });
}
