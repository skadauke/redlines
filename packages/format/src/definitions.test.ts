// Text typed under the link reference definitions a paragraph starts with (#1849). CommonMark reads
// the line under them as the start of the paragraph's own text, while the reading of the lines has
// it as a wrapped line, whose marker goes back to the end of the line above. On a definition's line
// a marker leaves it no definition (format §3.2), and every picture and link that uses it loses its
// address: the opener stands alone on a line of its own there, as at a block's start.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { afterDefinitions } from './blocks.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { TIME, ada, bodyOf, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

/** What a reader sees: micromark's HTML, comments left out, white space next to tags. */
const reads = (html: string) =>
  html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^>]*>) ?/g, '$1')
    .trim();
const readsAsNewest = (text: string) =>
  reads(micromark(bodyOf(text), { allowDangerousHtml: true })) ===
  reads(micromark(newestView(text).text, { allowDangerousHtml: true }));

/** Ada types `insert` where `‸` is, with Track Changes on: the file after. The ids are drawn from
 * bytes that go on, the same at every run: one mark is `fpxh`, and the marks after it differ. */
function typed(doc: string, insert = 'x'): string {
  const at = doc.indexOf('‸');
  const text = doc.replace('‸', '');
  let drawn = 0;
  const result = trackedEdits(text, [{ from: at, to: at, insert }], {
    author: ada,
    time: TIME,
    random: (n) => Uint8Array.from({ length: n }, () => (drawn++ * 7 + 3) % 19),
  });
  return applyChanges(text, result.changes);
}

describe('the line under the definitions a paragraph starts with (#1849)', () => {
  const at = (doc: string) => afterDefinitions(doc.replace('‸', ''), doc.indexOf('‸'));

  it('starts the paragraph’s own text, after one definition or several', () => {
    expect(at('Intro.\n\n[pic]: picture.png\n‸x\n')).toBe(true);
    expect(at('[pic]: picture.png\n‸x\n')).toBe(true);
    expect(at('Intro.\n\n[pic]: picture.png "A title"\n‸x\n')).toBe(true);
    expect(at('Intro.\n\n[pic]:\n  picture.png\n‸x\n')).toBe(true);
    expect(at('Intro.\n\n[pic]: picture.png\n[l]: https://example.com\n‸x\n')).toBe(true);
    expect(at('> [pic]: picture.png\n> ‸x\n')).toBe(true);
    expect(at('# Heading\n[pic]: picture.png\n‸x\n')).toBe(true);
  });

  it('is a wrapped line anywhere else', () => {
    // A paragraph's line, and a definition that a paragraph's text comes before (which is none).
    expect(at('Intro.\n‸x\n')).toBe(false);
    expect(at('Intro.\n[pic]: picture.png\n‸x\n')).toBe(false);
    // Text after the address: a paragraph.
    expect(at('[Note]: this is important.\n‸x\n')).toBe(false);
    // A footnote's definition takes the line after it as its own text.
    expect(at('Intro[^1].\n\n[^1]: A note.\n‸x\n')).toBe(false);
    // A lazy line, out of the item that holds the definition.
    expect(at('- [pic]: picture.png\n‸x\n')).toBe(false);
    // Not at the start of the line's text.
    expect(at('[pic]: picture.png\nx‸y\n')).toBe(false);
  });
});

describe('text typed under a definition, Track Changes on (#1849)', () => {
  const rows: [string, string, string][] = [
    [
      'at the end of the file',
      'Intro\n\n![a][pic]\n\n[pic]: picture.png\n‸',
      'Intro\n\n![a][pic]\n\n[pic]: picture.png\n<!--ins fpxh-->\n\nx<!--/fpxh-->',
    ],
    [
      'in front of the paragraph’s text',
      'Intro\n\n![a][pic]\n\n[pic]: picture.png\n‸more\n',
      'Intro\n\n![a][pic]\n\n[pic]: picture.png\n<!--ins fpxh-->\n\nx<!--/fpxh-->more',
    ],
    [
      'under a definition with a title',
      '![a][pic]\n\n[pic]: picture.png "A title"\n‸',
      '![a][pic]\n\n[pic]: picture.png "A title"\n<!--ins fpxh-->\n\nx<!--/fpxh-->',
    ],
    [
      'under a definition with its address on the next line',
      '![a][pic]\n\n[pic]:\n  picture.png\n‸',
      '![a][pic]\n\n[pic]:\n  picture.png\n<!--ins fpxh-->\n\nx<!--/fpxh-->',
    ],
    [
      'under a link’s definition',
      'A [link][l].\n\n[l]: https://example.com\n‸',
      'A [link][l].\n\n[l]: https://example.com\n<!--ins fpxh-->\n\nx<!--/fpxh-->',
    ],
    [
      'in a quote',
      '> ![a][pic]\n>\n> [pic]: picture.png\n> ‸',
      '> ![a][pic]\n>\n> [pic]: picture.png\n> <!--ins fpxh-->\n>\n> x<!--/fpxh-->',
    ],
  ];
  for (const [name, doc, body] of rows) {
    it(`opens on a line of its own ${name}, and the definition stays one`, () => {
      const written = typed(doc);
      expect(bodyOf(written).replace(/\n+$/, '')).toBe(body);
      expect(readsAsNewest(written), 'micromark reads the file as the newest view').toBe(true);
      expectSound(name, written);
    });
  }

  it('goes on writing a wrapped line of a paragraph at the end of the line above', () => {
    const written = typed('Intro.\n‸');
    expect(bodyOf(written).replace(/\n+$/, '')).toBe('Intro.<!--sub fpxh \\n-->\nx<!--/fpxh-->');
  });
});

describe('text typed under definitions, drawn at random (#1849)', () => {
  const DRAWS = 150;
  const COUNT = fuzzCount(DRAWS);
  const DEFINITIONS = [
    (n: number) => `[p${n}]: picture${n}.png`,
    (n: number) => `[p${n}]: <a picture ${n}.png> "A title"`,
    (n: number) => `[p${n}]: picture${n}.png\n  'A title on its own line'`,
    (n: number) => `[p${n}]:\n  picture${n}.png`,
    (n: number) => `[P${n}]: https://example.com/${n}`,
  ];
  const INSERTS = ['x', 'x y', 'x\n', '\n', 'x\n\ny', '- x'];

  it(
    `writes a file that reads as its newest view, in every order (${COUNT} documents)`,
    () => {
      const random = seeded(1849);
      const below = (n: number) => Math.floor(random() * n);
      let refused = 0;
      for (let i = 0; i < COUNT; i++) {
        const count = 1 + below(3);
        const definitions = Array.from({ length: count }, (_, n) =>
          DEFINITIONS[below(DEFINITIONS.length)]!(n),
        );
        // Bo's insertion in the text under them, or none; text under them, or the file's end.
        const after = [
          '',
          'more text',
          'more <!--ins k3x9-->text<!--/k3x9-->',
          '<!--ins k3x9-->more<!--/k3x9--> text',
        ][below(4)]!;
        const quoted = random() < 0.3;
        const lines = [
          'Intro.',
          '',
          `![a picture][p0] and ![another][p${count - 1}]`,
          '',
          ...definitions.join('\n').split('\n'),
          `‸${after}`,
        ];
        const body = (quoted ? lines.map((line) => (line ? `> ${line}` : '>')) : lines).join('\n');
        const marks: Record<string, string> = after.includes('k3x9') ? { k3x9: 'bo' } : {};
        // A line break typed last at the end of the body, over the ledger, is refused wherever it is,
        // under a paragraph or a rule as well: no break ends what is typed where nothing follows.
        const drawn = INSERTS[below(INSERTS.length)]!;
        const insert = after === '' && drawn.endsWith('\n') ? drawn.slice(0, -1) || 'x' : drawn;
        const label = `${JSON.stringify(body)} + ${JSON.stringify(insert)}`;
        let text: string;
        try {
          text = typed(file(body, marks), insert);
        } catch (error) {
          // A refusal is no wrong write; any other error is.
          if (error instanceof EditError) {
            refused++;
            continue;
          }
          throw error;
        }
        // Every definition keeps its line: no marker on one.
        for (const line of bodyOf(text).split('\n')) {
          if (/^(?:> )?\[(?:p|P)\d\]:/.test(line)) expect(line, label).not.toMatch(/<!--/);
        }
        expect(readsAsNewest(text), `${label}: micromark reads the file as the newest view`).toBe(
          true,
        );
        expectSound(label, text);
      }
      // What is typed there is written, not refused: the suite tests writes.
      expect(refused).toBe(0);
    },
    fuzzTimeout(60_000, DRAWS),
  );
});
