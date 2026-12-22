// Text typed under the link reference definitions a paragraph starts with (#1849). CommonMark reads
// the line under them as the start of the paragraph's own text, while the reading of the lines has
// it as a wrapped line, whose marker goes back to the end of the line above. On a definition's line
// a marker leaves it no definition (format §3.2), and every picture and link that uses it loses its
// address: the opener stands alone on a line of its own there, as at a block's start.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { afterDefinitions } from './blocks.ts';
import { markedDefinitionLines } from './definitions.ts';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { TIME, ada, bodyOf, file } from './test-helpers.ts';
import { trackedEdits, theirsInTheWayOf } from './track.ts';
import { ACCEPT_FIRST, untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';
import { parse } from './parse.ts';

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

/**
 * Ada's edit at `‸`, the `back` characters before it taken out and `insert` typed, with Track
 * Changes on or off, in `doc` with Bo's marks `k3x9` (and `w8nn`): the file after.
 */
function edited(doc: string, back: number, insert: string, tracked: boolean, eol = '\n'): string {
  const marks: Record<string, string> = {};
  for (const id of ['k3x9', 'w8nn']) if (doc.includes(id)) marks[id] = 'bo';
  const text = file(doc.replace('‸', ''), marks).replaceAll('\n', eol);
  const at = doc.replaceAll('\n', eol).indexOf('‸');
  const edit = { from: at - back, to: at, insert: insert.replaceAll('\n', eol) };
  if (!tracked) return applyChanges(text, untrackedEdit(text, edit, { author: ada }));
  let drawn = 0;
  const result = trackedEdits(text, [edit], {
    author: ada,
    time: TIME,
    random: (n) => Uint8Array.from({ length: n }, () => (drawn++ * 7 + 3) % 19),
  });
  return applyChanges(text, result.changes);
}

describe('an edit on a definition’s lines (#1997)', () => {
  // [name, doc, characters taken out before ‸, text typed, the body with Track Changes on]
  const rows: [string, string, number, string, string][] = [
    [
      'Backspace at the end of the address, a paragraph after',
      '![a][pic]\n\n[pic]: picture.png‸\n\nx',
      1,
      '',
      '![a][pic]\n\n<!--sub fpxh [pic]: picture.png\\n-->\n\n[pic]: picture.pn\n<!--/fpxh-->\nx',
    ],
    [
      'Backspace at the end of the address, at the end of the file',
      '![a][pic]\n\n[pic]: picture.png‸',
      1,
      '',
      '![a][pic]\n\n<!--sub fpxh [pic]: picture.png-->\n\n[pic]: picture.pn\n<!--/fpxh-->',
    ],
    [
      'a letter in the address',
      'A [link][pic] and ![a][pic]\n\n[pic]: pict‸ure.png\n',
      0,
      'X',
      'A [link][pic] and ![a][pic]\n\n<!--sub fpxh [pic]: picture.png-->\n\n[pic]: pictXure.png\n<!--/fpxh-->',
    ],
    [
      'a letter in the label, which links and pictures use',
      'A [link][pic] and ![a][pic]\n\n[pi‸c]: picture.png\n',
      0,
      'X',
      'A [link][pic] and ![a][pic]\n\n<!--sub fpxh [pic]: picture.png-->\n\n[piXc]: picture.png\n<!--/fpxh-->',
    ],
    [
      'Backspace in the label',
      '![a][pic]\n\n[pic‸]: picture.png\n',
      1,
      '',
      '![a][pic]\n\n<!--sub fpxh [pic]: picture.png-->\n\n[pi]: picture.png\n<!--/fpxh-->',
    ],
    [
      'a letter in the title',
      '![a][pic]\n\n[pic]: picture.png "A t‸itle"\n',
      0,
      'X',
      '![a][pic]\n\n<!--sub fpxh [pic]: picture.png "A title"-->\n\n[pic]: picture.png "A tXitle"\n<!--/fpxh-->',
    ],
    [
      'a letter in an address in angle brackets',
      '![a][pic]\n\n[pic]: <a pict‸ure.png>\n',
      0,
      'X',
      '![a][pic]\n\n<!--sub fpxh [pic]: <a picture.png>-->\n\n[pic]: <a pictXure.png>\n<!--/fpxh-->',
    ],
    [
      'Return at the end of an address on its own line, and a letter',
      '![a][pic]\n\n[pic]:\n  picture.png‸',
      0,
      '\n  x',
      '![a][pic]\n\n<!--sub fpxh [pic]:\\n  picture.png-->\n\n[pic]:\n  picture.png\n  x<!--/fpxh-->',
    ],
    [
      'a letter on an indented line under the definition',
      '![a][pic]\n\n[pic]: picture.png\n  ‸',
      0,
      'x',
      '![a][pic]\n\n[pic]: picture.png\n  <!--ins fpxh-->\n\n  x<!--/fpxh-->',
    ],
    [
      'in a quote',
      '![a][pic]\n\n> [pic]: pict‸ure.png\n',
      0,
      'X',
      '![a][pic]\n\n<!--sub fpxh > [pic]: picture.png-->\n\n> [pic]: pictXure.png\n<!--/fpxh-->',
    ],
    [
      'Backspace in a quote',
      '![a][pic]\n\n> [pic]: picture.png‸\n',
      1,
      '',
      '![a][pic]\n\n<!--sub fpxh > [pic]: picture.png-->\n\n> [pic]: picture.pn\n<!--/fpxh-->',
    ],
    [
      'in a list item',
      '![a][pic]\n\n- [pic]: pict‸ure.png\n',
      0,
      'X',
      '![a][pic]\n\n<!--sub fpxh - [pic]: picture.png-->\n- [pic]: pictXure.png\n<!--/fpxh-->',
    ],
    [
      'in a list item’s second block',
      '![a][pic]\n\n- one\n\n  [pic]: pict‸ure.png\n',
      0,
      'X',
      '![a][pic]\n\n<!--sub fpxh - one\\n\\n  [pic]: picture.png-->\n\n- one\n\n  [pic]: pictXure.png\n<!--/fpxh-->',
    ],
    [
      'Backspace in an item in a quote',
      '![a][pic]\n\n> - [pic]: picture.png‸\n',
      1,
      '',
      '![a][pic]\n\n<!--sub fpxh > - [pic]: picture.png-->\n\n> - [pic]: picture.pn\n<!--/fpxh-->',
    ],
    [
      'in Bo’s pending replacement of the definition: inside their new text',
      '![a][pic]\n\n<!--sub k3x9 [pic]: old.png-->\n\n[pic]: pict‸ure.png\n<!--/k3x9-->\n',
      0,
      'X',
      // (the closer joins Bo's on its line, as it would stand in a blank line: no line is added)
      '![a][pic]\n\n<!--sub k3x9 [pic]: old.png-->\n\n<!--sub fpxh [pic]: picture.png\\n-->\n\n[pic]: pictXure.png\n<!--/fpxh--><!--/k3x9-->',
    ],
    [
      'beside Bo’s insertion in the paragraph above: the definition alone',
      '![a][pic] <!--ins k3x9-->more<!--/k3x9-->\n\n[pic]: pict‸ure.png\n',
      0,
      'X',
      '![a][pic] <!--ins k3x9-->more<!--/k3x9-->\n\n<!--sub fpxh [pic]: picture.png-->\n\n[pic]: pictXure.png\n<!--/fpxh-->',
    ],
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const [name, doc, back, insert, body] of rows) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;
      it(`${label}: the definition's unit is replaced, and stays a definition in every order`, () => {
        const written = edited(doc, back, insert, true, eol);
        expect(bodyOf(written).replace(/(?:\r?\n)+$/, '')).toBe(body.replaceAll('\n', eol));
        for (const line of bodyOf(written).split(/\r?\n/)) {
          if (/^[ >-]*\[pi?X?c?\]:/.test(line)) expect(line, label).not.toMatch(/<!--/);
        }
        expect(readsAsNewest(written), 'micromark reads the file as the newest view').toBe(true);
        expectSound(label, written);
      });
      it(`${label}, Track Changes off: the definition stays one`, () => {
        // In Bo's change, the text typed would split it around the definition: Ada is asked to
        // decide it first.
        if (doc.includes('<!--sub k3x9')) {
          expect(() => edited(doc, back, insert, false, eol)).toThrow(ACCEPT_FIRST);
          return;
        }
        expect(readsAsNewest(edited(doc, back, insert, false, eol))).toBe(true);
      });
    }
  }

  // Bo's mark in the unit that holds the edit: their change is never folded into Ada's. Where no
  // narrower unit holds the edit, the edit is asked about (the editor offers to make it untracked).
  const theirs: [string, string, number, string, 'asks' | 'splits' | 'reads'][] = [
    [
      'in Bo’s pending insertion of the definition',
      '![a][pic]\n\n<!--ins k3x9-->\n\n[pic]: pict‸ure.png\n<!--/k3x9-->\n',
      0,
      'X',
      'asks',
    ],
    [
      'Backspace in Bo’s pending insertion of the definition',
      '![a][pic]\n\n<!--ins k3x9-->\n\n[pic]: picture.png‸\n<!--/k3x9-->\n',
      1,
      '',
      'reads',
    ],
    [
      'Return in the label of Bo’s pending insertion of the definition',
      '![a][pic]\n\n<!--ins k3x9-->\n\n[pi‸c]: picture.png\n<!--/k3x9-->\n',
      0,
      '\n',
      'splits',
    ],
    [
      'Bo’s insertion in the text under the definition, in its paragraph',
      '![a][pic]\n\n[pic]: pict‸ure.png\nText <!--ins k3x9-->x<!--/k3x9-->\n',
      0,
      'X',
      'reads',
    ],
    [
      'Bo’s insertion of the block under the definition',
      '![a][pic]\n\n[pic]: picture.png‸\n<!--ins k3x9-->\n\nmore<!--/k3x9-->\n',
      1,
      '',
      'reads',
    ],
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const [name, doc, back, insert, off] of theirs) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;
      it(`${label}: asked about, never folded into Ada's change`, () => {
        // Refused, as their change in the edit's way: the editor asks to make it untracked, or,
        // where that would split their change, to accept it first.
        let refusal: unknown;
        try {
          edited(doc, back, insert, true, eol);
        } catch (error) {
          refusal = error;
        }
        expect(refusal).toBeInstanceOf(EditError);
        expect(theirsInTheWayOf(refusal as EditError), label).toBe(true);
        // With Track Changes off, text typed in Bo's change would split it around the definition.
        if (off === 'asks') {
          expect(() => edited(doc, back, insert, false, eol)).toThrow(ACCEPT_FIRST);
        } else if (off === 'splits') {
          expect(() => edited(doc, back, insert, false, eol)).toThrow(/would split/);
        } else expect(readsAsNewest(edited(doc, back, insert, false, eol))).toBe(true);
      });
    }
  }
});

describe('Return in a definition’s label (the review of #2165)', () => {
  // A label goes on over a line break (not a blank line): the edit is on the definition's lines,
  // and its unit is replaced, the closer alone after it, as for any other edit there.
  const rows: [string, string][] = [
    ['at the label’s start', "Use [it][ref] here.\n\n[‸ref]: <https://x.org/a b> 'T'\n"],
    ['in the label', 'Use [it][ref] here.\n\n[re‸f]: https://x.org\n'],
    ['at the label’s end', 'Use [it][ref] here.\n\n[ref‸]: https://x.org\n'],
    ['under a heading', '# Title\n[re‸f]: https://x.org\n\nUse [ref].\n'],
    ['in a quote', 'Use [ref].\n\n> [re‸f]: https://x.org\n'],
    ['in a quote, a paragraph after', 'Use [ref].\n\n> [re‸f]: https://x.org\n\nAfter.\n'],
    ['in an item, a paragraph after', 'Use [ref].\n\n- [re‸f]: https://x.org\n\nAfter.\n'],
    [
      'in Bo’s pending replacement of an empty quote by the definition, a paragraph after',
      'Use [ref].\n\n<!--sub k3x9 > -->\n\n> [re‸f]: https://x.org\n<!--/k3x9-->\n\nAfter.\n',
    ],
    ['with the text under it', '[re‸f]: https://x.org\nSee [the docs][ref] now.\n'],
    [
      'in Bo’s pending replacement of the definition: inside their new text',
      'Use [ref].\n\n<!--sub k3x9 [ref]: https://old.org-->\n\n[re‸f]: https://x.org\n<!--/k3x9-->\n',
    ],
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const [name, doc] of rows) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;
      it(`${label}: tracked, and read as the newest view in every order`, () => {
        const written = edited(doc, 0, '\n', true, eol);
        expect(
          parse(written).marks.some((mark) => mark.entry.by === 'ada'),
          label,
        ).toBe(true);
        expect(markedDefinitionLines(written), 'no marker on a definition’s line').toBe(0);
        expect(readsAsNewest(written), 'micromark reads the file as the newest view').toBe(true);
        // The newest view is the edit as asked, blank lines and all: no closer's line added to it.
        const shown = (file: string) =>
          newestView(file).text.replaceAll('\r\n', '\n').replace(/\s+$/, '');
        const text = file(doc.replace('‸', '')).replaceAll('\n', eol);
        const at = doc.replaceAll('\n', eol).indexOf('‸');
        const asked = applyChanges(text, [{ from: at, to: at, insert: eol }]);
        expect(shown(written), 'the newest view').toBe(shown(asked));
        expectSound(label, written);
        if (doc.includes('k3x9')) {
          expect(parse(written).marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
        }
      });
    }
  }
});

describe('an edit on a definition’s lines that reads otherwise only in some order (#1997)', () => {
  it('Return over an item’s marker before its definition: rejecting the split keeps the definition', () => {
    // (drawn at 300 edits: the fine write rejected joined the marker's line to the definition's)
    const text = file(
      "A [link][p0] and ![a picture][p1]\n\n- [p0]: picture0.png\n    'A title on its own line'\n  [p1]:\n    picture1.png\n\nAfter.\n",
    );
    const at = text.indexOf('- [p0]');
    const written = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at + 2, insert: '\n' }], { author: ada, time: TIME })
        .changes,
    );
    expect(markedDefinitionLines(written)).toBe(0);
    expect(readsAsNewest(written)).toBe(true);
    expectSound('Return over the marker', written);
  });
});

describe('edits on definition lines, drawn at random (#1997)', () => {
  const DRAWS = 150;
  const COUNT = fuzzCount(DRAWS);
  const DEFINITIONS = [
    (n: number) => `[p${n}]: picture${n}.png`,
    (n: number) => `[p${n}]: <a picture ${n}.png> "A title"`,
    (n: number) => `[p${n}]: picture${n}.png\n  'A title on its own line'`,
    (n: number) => `[p${n}]:\n  picture${n}.png`,
  ];
  const INSERTS = ['x', ' ', 'x y', '\n', '"t"', '\\', ']', ':', '<'];

  it(
    `leaves no marker on a definition's line, and reads as its newest view in every order (${COUNT} edits)`,
    () => {
      const random = seeded(1997);
      const below = (n: number) => Math.floor(random() * n);
      let written = 0;
      for (let i = 0; i < COUNT; i++) {
        const count = 1 + below(2);
        const definitions = Array.from({ length: count }, (_, n) =>
          DEFINITIONS[below(DEFINITIONS.length)]!(n),
        ).join('\n');
        const container = ['', '> ', '- '][below(3)]!;
        const inner = container === '- ' ? '  ' : container;
        const lines = definitions
          .split('\n')
          .map((line, n) => (n === 0 ? container : inner) + line);
        // Bo's insertion in the paragraph above, or none; a paragraph after, or none.
        const above = random() < 0.3 ? ' <!--ins k3x9-->more<!--/k3x9-->' : '';
        const after = ['', '\n\nAfter.', '\n'][below(3)]!;
        const eol = random() < 0.3 ? '\r\n' : '\n';
        const body = `A [link][p0] and ![a picture][p${count - 1}]${above}\n\n${lines.join('\n')}${after}`;
        const text = file(body, above ? { k3x9: 'bo' } : {}).replaceAll('\n', eol);
        // A point on a definition's lines.
        const start = text.indexOf(container + '[p0]');
        const end = text.indexOf(`${eol}${after === '' ? '' : after.slice(0, 1)}`, start);
        const span = lines.join(eol).length;
        let at = start + container.length + below(span - container.length + 1);
        if (text[at - 1] === '\r') at--;
        const back = random() < 0.4 ? Math.min(at - start, 1 + below(3)) : 0;
        let from = at - back;
        if (text[from - 1] === '\r' && text[from] === '\n') from--;
        const insert = back > 0 && random() < 0.5 ? '' : INSERTS[below(INSERTS.length)]!;
        const edit = { from, to: at, insert: insert.replaceAll('\n', eol) };
        const label = `${JSON.stringify(text.slice(0, end + 40))} ${JSON.stringify(edit)}`;
        let after2: string;
        try {
          after2 = applyChanges(
            text,
            trackedEdits(text, [edit], { author: ada, time: TIME }).changes,
          );
        } catch (error) {
          // A refusal is no wrong write; any other error is.
          if (error instanceof EditError) continue;
          throw error;
        }
        written++;
        expect(markedDefinitionLines(after2), `${label}: a marker on a definition's line`).toBe(0);
        expect(readsAsNewest(after2), `${label}: micromark reads the file as its newest view`).toBe(
          true,
        );
        expectSound(label, after2);
      }
      // Most of them are written: a refusal is the edit asked about, not the rule.
      expect(written).toBeGreaterThan(COUNT * 0.8);
    },
    fuzzTimeout(120_000, DRAWS),
  );
});
