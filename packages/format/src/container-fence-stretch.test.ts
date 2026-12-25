// A key's micromark reading (`readsOtherMicromark`) reads the paragraphs the key is in, not the file
// (`stretchOf`). It gave up on any fence in a container: a fence line had to start its line, so a
// fence in a quote, a list item or a quote in an item sent every key in its code to the whole file,
// 1.2 s a Return at half a megabyte (#2561). A container's end closes its fence, and the stretch
// holds its container's lines, so the stretch now reads such a fence. Each row here holds the
// stretch's reading to the file's, at every key of every place, in LF and CRLF; the rows without a
// mark across the stretch's edge are read by the stretch.
import { describe, expect, it } from 'vitest';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { readsOtherMicromark, stretchReadFor } from './widen.ts';

const FILLER = Array.from(
  { length: 30 },
  (_, i) => `Filler paragraph ${i} with plain words that pad the file past two kilobytes.`,
).join('\n\n');

const IDS = ['p9q8', 'p9q7', 'p9q6', 'p9q5'];

/** `snippet` between 2 KB of filler on each side, with Bo's mark k3x9 if it holds one. */
function padded(snippet: string, eol: string): string {
  const marks: Record<string, string> = snippet.includes('k3x9') ? { k3x9: 'bo' } : {};
  return file(`${FILLER}\n\n${snippet}\n\n${FILLER}`, marks).replace(/\r?\n/g, eol);
}

/** The fences, each in its container: its lines' own part in front of the code. */
const FENCES: [string, string, string][] = [
  ['a quote', '> ```js', '> '],
  ['a list item', '- ```js', '  '],
  ['a quote in an item', '- > ```js', '  > '],
  ['an item’s quote, on its own line', '- item\n\n  > ```js', '  > '],
  ['a numbered item', '10. ```js', '    '],
  ['an item in a quote', '> - ```js', '>   '],
];

/** The snippet: the fence with two lines of code and its closer, Bo's insertion `where` it goes. */
function snippet(opener: string, lead: string, where: string): string {
  const bo = '<!--ins k3x9-->bo<!--/k3x9-->';
  const code = [`${lead}let a = ${where === 'code' ? bo : ''}1;`, `${lead}let b = 2;`];
  const closer = `${lead}\`\`\``;
  const before = where === 'before' ? `Text ${bo} above.\n\n` : 'Text above.\n\n';
  const after = where === 'after' ? `\n\nText ${bo} below.` : '\n\nText below.';
  return `${before}${opener}\n${code.join('\n')}\n${closer}${after}`;
}

describe('a key in a fence in a container: the stretch reads it as the file does (#2561)', () => {
  for (const [name, opener, lead] of FENCES) {
    for (const where of ['none', 'code', 'before', 'after']) {
      for (const eol of ['\n', '\r\n']) {
        it(`${name}, his mark ${where === 'none' ? 'nowhere' : where}${eol === '\n' ? '' : ' (CRLF)'}`, () => {
          const text = padded(snippet(opener, lead, where), eol);
          const first = text.indexOf(`${lead}let a`);
          const end = text.indexOf('```', text.indexOf(`${lead}let b`)) + 3;
          let read = 0;
          let narrowed = 0;
          // (a key in his marker is no key in the code; one at a line's start, in front of an
          // item's lead, takes the line out of the item: both are read, and need not be narrowed)
          const marker = [text.indexOf('<!--ins k3x9'), text.indexOf('<!--/k3x9-->') + 12];
          for (let at = first; at <= end; at++) {
            const inMarker =
              (marker[0]! >= 0 &&
                at > marker[0]! && at < text.indexOf('-->', marker[0]!) + 3) ||
              (marker[0]! >= 0 && at > text.indexOf('<!--/k3x9') && at < marker[1]!);
            const outOfItem = text[at - 1] === '\n' && lead.startsWith(' ');
            for (const [insert, back] of [
              ['x', 0],
              [`${eol}${lead}`, 0],
              ['`', 0],
              ['', 1],
            ] as const) {
              let changes;
              try {
                changes = trackedEdits(
                  text,
                  [{ from: at - back, to: at, insert }],
                  context(ada, [...IDS]),
                ).changes;
              } catch {
                continue;
              }
              if (!inMarker && !outOfItem) {
                read++;
                if (stretchReadFor(text, changes) !== undefined) narrowed++;
              }
              const key = `${JSON.stringify(insert || 'Backspace')} at ${at - first}`;
              expect(readsOtherMicromark(text, changes), key).toBe(
                readsOtherMicromark(text, changes, true),
              );
            }
          }
          expect(read).toBeGreaterThan(80);
          // No mark runs across the stretch's edge: the stretch reads every key.
          expect(narrowed).toBe(read);
        }, 120_000);
      }
    }
  }
});
