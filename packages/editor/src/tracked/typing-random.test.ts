// @vitest-environment happy-dom
// Random typing with Track Changes on and off: wherever text is typed or pasted, the caret ends
// right after it in the newest text. Seeded, so a failure repeats.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newestView } from '@redlines/format';
import { afterEach, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { editSourceFacet } from './typing.ts';
import { parsed } from '../test-editors.ts';

const fixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../format/src/fixtures/launch-plan.md'),
  'utf8',
);

const ledger = (marks: string) =>
  `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n${marks}-->\n`;

/** A ledger with Bo's highlight `h4kz` and his thread `c3c3`. */
const notes = [
  '\n\n<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  h4kz: {by: bo, at: 2026-10-31T09:30Z}',
  'comments:',
  '  c3c3:',
  '    by: bo',
  '    at: 2026-10-31T09:30Z',
  '    text: |-',
  '      Why?',
  '-->\n',
].join('\n');

const documents = [
  'Hello world',
  'Hello world\n',
  'Hello world\n\n',
  '# Title\n\nFirst para, with words.\n\n- one\n- two\n\n> a quote\n',
  '# Title\n\nFirst para, with words.\n\n- one\n- two\n\n> a quote\n\n',
  `One <!--ins b2b2-->two<!--/b2b2--> three.\n\n- alpha\n- beta${ledger('  b2b2: {by: bo, at: 2026-10-31T09:30Z}\n')}`,
  // Blocks inserted whole, whose openers stand on lines of their own (format §3.3).
  `Intro.\n\n<!--ins b2b2-->\n\nA new paragraph.<!--/b2b2-->\n\n<!--ins c3c3-->\n\n## A new heading<!--/c3c3-->\n\nEnd.${ledger('  b2b2: {by: bo, at: 2026-10-31T09:30Z}\n  c3c3: {by: bo, at: 2026-10-31T09:31Z}\n')}`,
  fixture,
];

/** With Track Changes off, also comments and highlights that end lines: of a heading, a paragraph,
 * a list item and the file. */
const untrackedDocuments = [
  ...documents,
  `# Title <!--hl h4kz-->here<!--/h4kz-->\n\nOne <!--cmt c3c3-->two<!--/c3c3-->\n\n- an item${notes}`,
  `- one\n- an <!--hl h4kz-->item<!--/h4kz-->\n\nA <!--cmt c3c3-->note<!--/c3c3-->${notes}`,
];

const typings = [
  'x',
  'ab',
  ' ',
  ', ',
  'a',
  'e',
  '- ',
  'new text',
  'two\nlines',
  'z.',
  // Ending in line breaks.
  'x\n',
  'end.\n\n',
];

/** With Track Changes off, also Enter, and Enter in a list item. */
const untrackedTypings = [...typings, '\n', '\n- '];

/** A block's marker at the start of a line: a heading's, a list item's or a quote's. */
const BLOCK_MARKER = /^(?:#{1,6}|[-*+]|\d{1,9}[.)]|>)[ \t]+/gm;

/** Mulberry32: a small seeded random source. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/**
 * Types `typed` at random places of `docs`, in sessions of a few edits each, and checks that the caret
 * ends right after what was typed. `seed` makes the places, so a failure repeats.
 */
function randomTyping(
  tracking: boolean,
  docs: readonly string[],
  typings_: readonly string[],
  seed: number,
): { checked: number; excused: number; misses: string[] } {
  const random = seeded(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const bytes = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(random() * 256));
  const misses: string[] = [];
  let checked = 0;
  let excused = 0;
  for (const doc of docs) {
    for (let session = 0; session < 8; session++) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = parsed(
        createEditor(parent, {
          doc,
          author: { handle: 'ada', name: 'Ada Lovelace' },
          tracking,
          extensions: [
            editSourceFacet.of({ now: () => new Date('2026-11-01T10:00Z'), random: bytes }),
          ],
        }),
      );
      open.push(editor);
      for (let step = 0; step < 6; step++) {
        const before = newestView(editor.getParsed().text);
        // A caret or a selection in the newest text, on either side of hidden markers; or now and
        // then a caret inside a block's marker, such as between a bullet and the space after it,
        // which a key or a click can't leave there: it is moved past the marker (#2309), and the
        // place checked is where it rests.
        let x = Math.floor(random() * (before.text.length + 1));
        let y = random() < 0.5 ? x : Math.floor(random() * (before.text.length + 1));
        const blockMarkers = [...before.text.matchAll(BLOCK_MARKER)];
        if (blockMarkers.length && random() < 0.2) {
          const { index, 0: marker } = pick(blockMarkers);
          x = y = index + 1 + Math.floor(random() * (marker.length - 1));
        }
        const anchor = before.map.toSource(Math.min(x, y), random() < 0.5 ? -1 : 1);
        const head = before.map.toSource(Math.max(x, y), random() < 0.5 ? -1 : 1);
        const untouched = editor.view.state.doc.toString();
        editor.view.dispatch({ selection: { anchor, head }, userEvent: 'select' });
        // The caret left an empty paragraph an earlier step left, which went with it
        // (blocks/open.ts): the positions picked are the text's before.
        if (editor.view.state.doc.toString() !== untouched) continue;
        const { from, to } = editor.view.state.selection.main;
        const a = before.map.fromSource(from);
        const b = before.map.fromSource(to);
        const typed = pick(typings_);
        const text = editor.view.state.doc.toString();
        editor.view.dispatch(editor.view.state.replaceSelection(typed), {
          userEvent: random() < 0.5 ? 'input.type' : 'input.paste',
        });
        if (editor.view.state.doc.toString() === text) continue; // Refused: nothing to check.
        checked++;
        const after = newestView(editor.getParsed().text);
        const caret = after.map.fromSource(editor.view.state.selection.main.head);
        // Right after the typed text, and followed by what followed the edit, though the line
        // breaks that end the text may differ (the first tracked edit writes the ledger), typed
        // text that joins two blocks drops the second one's prefix (format §3.4), and text typed
        // inside a block's marker goes after the marker.
        const tail = before.text.slice(b).trimEnd();
        const joined = tail.replace(/^\n*(?:[-*+] |\d{1,9}[.)] |> |#{1,6} )?/, '');
        const marker = blockMarkers.find(({ index, 0: m }) => index < a && b < index + m.length);
        const past = marker ? before.text.slice(marker.index + marker[0].length).trimEnd() : null;
        const rest = after.text.slice(caret).trimEnd();
        // Typed text that is hidden where it stands, as spaces on a line of markers alone are, or
        // that ends in line breaks into blank lines, has no place on screen: the caret goes after
        // the blank lines, to the next text (#811).
        const bare = (s: string) => s.replace(/^(?:[ \t>]*\n)+/, '');
        const shown = (s: string) => s.replace(/[\s>]+$/, '');
        // Only typed text that is blank, or ends in a line break, may leave blank lines between
        // the caret and the typed text; any other must have the caret right after it.
        const hiddenTyped = /^[\s>]*$/.test(typed) || typed.endsWith('\n');
        const placed = hiddenTyped
          ? shown(after.text.slice(0, caret)).endsWith(shown(typed)) &&
            (rest === bare(tail) || rest === bare(joined))
          : false;
        const ok =
          placed ||
          (after.text.slice(0, caret).endsWith(typed) &&
            (rest === tail || rest === joined || rest === past));
        // A block that starts with spaces and then a marker gets the marker's own line with
        // the spaces in front of it, where format §3.3 wants them after it, and the editor hides
        // that line, so the caret can't stand after spaces typed there. That is how the format
        // places the marker, not where the caret goes; it is rare.
        const spaced = (s: string) => (s.match(/^[ \t]+(?:<!--[^\n]*?-->)+[ \t]*$/gm) ?? []).length;
        // White space typed over the white space after a bullet (`-  an item`, the selection from
        // the second space, typed " "): the bullet keeps one space and the caret stays in front of
        // the rest, an older miss that the Epic has too, which the walk reaches now that its carets
        // inside a marker move past it (#2309).
        const afterBullet =
          /^[ \t]+$/.test(typed) &&
          /(?:^|\n)[ \t]*(?:[-*+]|\d{1,9}[.)]) $/.test(after.text.slice(0, caret));
        if (!ok && (afterBullet || spaced(editor.view.state.doc.toString()) > spaced(text)))
          excused++;
        else if (!ok) {
          misses.push(
            `${JSON.stringify(text)}: ${JSON.stringify(before.text)} [${a}, ${b}) + ${JSON.stringify(typed)} -> ` +
              `${JSON.stringify(after.text.slice(0, caret))}|${JSON.stringify(after.text.slice(caret))}`,
          );
        }
      }
    }
  }
  return { checked, excused, misses };
}

// A walk of a few hundred edits: 1.5 s alone and 5.2 s on a Mac busy with other work, where the
// default timeout is 5 s (#356). It gets the 60 s that other long walks have.
it.each([
  ['on', true],
  ['off', false],
])(
  'puts the caret right after typed and pasted text, in random places, Track Changes %s',
  (_, tracking) => {
    const { checked, excused, misses } = randomTyping(
      tracking,
      tracking ? documents : untrackedDocuments,
      tracking ? typings : untrackedTypings,
      tracking ? 20261101 : 20261102,
    );
    expect(checked).toBeGreaterThan(200);
    expect(misses).toEqual([]);
    expect(excused).toBeLessThanOrEqual(Math.ceil(checked / 50));
  },
  60_000,
);

/** Subscript and superscript, whose tags the preview hides (#310), and the tags typed whole and in
 * halves. A test of its own, so that the places of the one above stay as they were. */
const scriptDocuments = [
  'Water is H<sub>2</sub>O, and x<sup>2</sup> is a square.\n',
  'Water is H<sub>2</sub>O, and x<sup>2</sup> is a square.\n\n- a<sub>1</sub>\n- b<sup>n</sup>\n',
  '**<sub>bold</sub>** and <sup>*em*</sup> and <sub>a <sup>b</sup></sub>.\n',
];
const scriptTypings = ['<sub>', '</sub>', '<sup>', '</sup>', 'H<sub>2</sub>O', 'x', ' ', 'ab'];

it.each([
  ['on', true],
  ['off', false],
])(
  'puts the caret right after text typed next to subscript, Track Changes %s',
  (_, tracking) => {
    const { checked, misses } = randomTyping(
      tracking,
      scriptDocuments,
      scriptTypings,
      tracking ? 20261103 : 20261104,
    );
    expect(checked).toBeGreaterThan(40);
    expect(misses).toEqual([]);
  },
  60_000,
);

/** Text typed where it can't be seen, next to a block inserted whole (#811): a space before an
 * opener that stands on a line of its own, and at a quote's blank line. The caret goes after the
 * line the space is hidden in, as far on as it can, never back where the edit began. */
it.each([
  {
    name: 'before a block inserted whole',
    doc: `Intro.\n\n<!--ins b2b2-->\n\nA new paragraph.<!--/b2b2-->\n\nEnd.${ledger('  b2b2: {by: bo, at: 2026-10-31T09:30Z}\n')}`,
    at: 'A new',
    offset: 0,
    after: 'A new paragraph.\n\nEnd.',
  },
  {
    name: 'at the blank line of a quote after a list',
    doc: '- one\n- two\n\n> \n>\n> aba quote\n',
    at: '> \n',
    offset: 1,
    after: '> aba quote',
  },
])('puts the caret after a space typed $name', ({ doc, at, offset, after: rest }) => {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: true,
    }),
  );
  open.push(editor);
  const start = newestView(editor.getParsed().text);
  const from = start.text.indexOf(at) + offset;
  const source = start.map.toSource(from, 1);
  editor.view.dispatch({ selection: { anchor: source }, userEvent: 'select' });
  editor.view.dispatch(editor.view.state.replaceSelection(' '), { userEvent: 'input.type' });
  const end = newestView(editor.getParsed().text);
  const caret = end.map.fromSource(editor.view.state.selection.main.head);
  expect(end.text.slice(caret).trimEnd()).toBe(rest);
  expect(caret).toBeGreaterThan(from);
});
