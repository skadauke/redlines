// The attributes of a heading's line in a pandoc file (`## Methods {#sec-methods}`), read as text. The
// preview draws them as a chip (quarto-heading-attrs.ts), and a table's caption has them too
// (quarto-table-caption.ts); a printed page hides them (clipboard/copy-html.ts).

/**
 * The attributes at the end of a heading's line: braces that hold an id, a class or a key, after a
 * space, followed by nothing but the markers of changes. The groups are the whitespace before, the
 * braces, and the markers after.
 */
const ATTRIBUTES =
  /([ \t]+)(\{[ \t]*(?:[#.][^\s{}]|-(?=[ \t]*\})|[\w:-]+=)[^{}\n]*\})((?:<!--[^]*?-->)*)[ \t]*$/;

/** The attributes of a heading's line, and where they are: `from`–`to` are the braces. */
export function headingAttributes(
  text: string,
): { from: number; to: number; inner: string } | null {
  const found = ATTRIBUTES.exec(text);
  if (!found) return null;
  const from = found.index + (found[1]?.length ?? 0);
  const braces = found[2] ?? '';
  return { from, to: from + braces.length, inner: braces.slice(1, -1).trim() };
}
