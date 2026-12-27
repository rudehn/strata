// Every shortcut of the editor, said once: the menus, the tooltips and the list that "?" opens take them from here.

export interface Shortcut {
  id: string;
  /** Each way of doing it, such as "Mod+K" and "/", the usual one first. "Mod" is Cmd on a Mac and Ctrl elsewhere. */
  keys: readonly string[];
  says: string;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

export const SHORTCUTS = [
  { id: "search", keys: ["Mod+K", "/"], says: "Search the whole model" },
  { id: "addNode", keys: ["N"], says: "Add a node in the middle of the view" },
  { id: "connect", keys: ["C"], says: "Connect the selected node to another" },
  { id: "moveInto", keys: ["M"], says: "Move the selected nodes into another node, or to the top" },
  { id: "duplicate", keys: ["Mod+D"], says: "Duplicate the selected nodes, with what is inside them" },
  { id: "delete", keys: MAC ? ["Backspace", "Delete"] : ["Delete", "Backspace"], says: "Delete the selection" },
  { id: "details", keys: ["E"], says: "Edit the details of the selection, or of the open node or the model" },
  { id: "ask", keys: ["A"], says: "Open the chat and ask" },
  { id: "arrange", keys: ["L"], says: "Arrange this layer, or cancel that" },
  { id: "enter", keys: ["Enter"], says: "Name the selected node or connection, or open a card for outside the layer" },
  { id: "select", keys: ["Space"], says: "Select the node or connection that has the focus" },
  { id: "focus", keys: ["Tab", "Shift+Tab"], says: "Move the focus between nodes and connections" },
  { id: "nudge", keys: ["Arrows", "Shift+Arrows"], says: "Move the selected nodes, and with Shift further" },
  { id: "undo", keys: ["Mod+Z"], says: "Undo" },
  { id: "redo", keys: ["Shift+Mod+Z"], says: "Redo" },
  { id: "selectAll", keys: ["Mod+A"], says: "Select everything" },
  { id: "fit", keys: ["Shift+1"], says: "Zoom to fit" },
  { id: "open", keys: ["O"], says: "Open the selected node" },
  { id: "up", keys: ["U"], says: "Go up a layer" },
  { id: "menu", keys: ["Shift+F10"], says: "Open the menu of actions" },
  { id: "escape", keys: ["Escape"], says: "Cancel a drag or what is being typed, then clear the selection" },
  { id: "keys", keys: ["?"], says: "This list" },
] as const satisfies readonly Shortcut[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const byId = new Map<ShortcutId, Shortcut>(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut]));

// As a keyboard has them printed.
const MAC_NAMES: Record<string, string> = { "Shift+Mod+": "Shift+⌘", "Mod+": "⌘", Backspace: "⌫", Delete: "Del" };
const NAMES: Record<string, string> = { "Shift+Mod+": "Ctrl+Shift+", "Mod+": "Ctrl+", Delete: "Del" };

/** Keys as people read them, such as "⌘K" or "Ctrl+K". */
export function written(keys: string, mac = MAC): string {
  const names = mac ? MAC_NAMES : NAMES;
  return keys.replace(/Shift\+Mod\+|Mod\+|Backspace|Delete/, (name) => names[name] ?? name);
}

/** The usual keys for this, as people read them. */
export const shortcut = (id: ShortcutId) => written(byId.get(id)!.keys[0]!);

/** All the ways of doing this, for `aria-keyshortcuts`. */
export const ariaShortcuts = (id: ShortcutId, mac = MAC) =>
  byId
    .get(id)!
    .keys.map((keys) => keys.replace("Mod+", mac ? "Meta+" : "Control+"))
    .join(" ");
