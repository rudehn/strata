// What a type of connection is called where types are told apart: in the list of types, and on a line counting them.

/**
 * @param none What having no type is called there. One with spaces at its ends is quoted, or it would look like its
 * twin without them. One that would read as having none, or as nothing at all, is also marked as a type.
 */
export function typeName(type: string, none: string): string {
  if (type === "") return none;
  const text = type.trim();
  const quoted = `“${type}”`;
  if (text === "" || text.toLowerCase() === none.toLowerCase()) return `${quoted} (a type)`;
  return text === type ? type : quoted;
}
