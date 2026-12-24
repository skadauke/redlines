// The drawing every handle of a table and a picture shares (#1893, "Hairline"): the paper's fill
// and one 1 px line in the theme's gray, which goes darker under the pointer, with the pressed
// ground there, and fills with that gray when pressed. No shadow, the same tokens in both themes.
// The object handle at a table's and a picture's top left (#1883) carries six dots.

/** The six dots of the object handle: 2 px each, 2 px apart, on whole pixels. */
export function handleDots(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '8');
  svg.setAttribute('height', '12');
  svg.setAttribute('viewBox', '0 0 8 12');
  svg.setAttribute('aria-hidden', 'true');
  const dots = document.createElementNS(ns, 'g');
  dots.setAttribute('fill', 'currentColor');
  for (const cy of [2, 6, 10]) {
    for (const cx of [2, 6]) {
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('cx', String(cx));
      dot.setAttribute('cy', String(cy));
      dot.setAttribute('r', '1');
      dots.append(dot);
    }
  }
  svg.append(dots);
  return svg;
}

/** What the object handle is, as VoiceOver says it, for a table or a picture. */
export function objectHandleLabel(what: 'table' | 'picture'): string {
  return `Select the ${what}, or drag it`;
}

/**
 * How the object handle is used, after its name: a click selects, a drag moves, and the keyboard's
 * way, which the handle itself has no need of.
 */
export function objectHandleDescription(what: 'table' | 'picture'): string {
  return what === 'table'
    ? 'Click to select the table, drag to move it. From the keyboard, ⌘A twice in a cell selects the table.'
    : 'Click to select the picture, drag to move it with the block it is in. From the keyboard, ⌥↑ and ⌥↓ move that block; in a list, its item, with the items under it.';
}
