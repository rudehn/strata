/** As a ref, for a message that appears at the top of a page which may be scrolled far below it. */
export const bringIntoView = (element: Element | null) => element?.scrollIntoView({ block: "nearest" });
