// What is typed for a model and not yet sent, kept in this browser. In localStorage, which is written at once: a
// reload can come with the next key.
const PREFIX = "strata.draft.";

export function read(modelId: string): string {
  try {
    return localStorage.getItem(PREFIX + modelId) ?? "";
  } catch {
    return "";
  }
}

export function write(modelId: string, text: string): void {
  try {
    if (text === "") localStorage.removeItem(PREFIX + modelId);
    else localStorage.setItem(PREFIX + modelId, text);
  } catch {
    // Then it lasts as long as the page.
  }
}

/** The models that something is kept for. */
export function modelIds(): string[] {
  try {
    return Object.keys(localStorage).flatMap((key) => (key.startsWith(PREFIX) ? [key.slice(PREFIX.length)] : []));
  } catch {
    return [];
  }
}
