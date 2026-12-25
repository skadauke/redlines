// The rest of #2472, Track Changes on: Bo's key on the first word of a line inside another
// person's insertion, replacement, highlight or comment that ends later (their closer right after the
// word, or at the line's end). A space typed over the word is its deletion, which reads alike (a
// line's text starts at its first character that isn't white space); a highlight's and a comment's
// closer is held as an insertion's is (#2497's write); and on a soft line, with their closer later
// on it, the word's deletion is Bo's replacement inside their text, from the line break to the next
// marker, retyped on a line of its own. Each wrote a replacement that took their change into Bo's
// old text, or asked; in a CRLF item the soft line's write threw (a window of `emptiesItemInDecisions`
// that ended inside the CRLF) or split the CRLF.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { bo, bodyOf, context, everyOrder, exactly, file, thread } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

type Edit = { from: number; to: number; insert: string };

const OPEN: Record<string, [string, string]> = {
  ins: ['<!--ins n8fx-->', '<!--/n8fx-->'],
  sub: ['<!--sub n8fx was-->', '<!--/n8fx-->'],
  hl: ['<!--hl n8fx-->', '<!--/n8fx-->'],
  cmt: ['<!--cmt c8d2-->', '<!--/c8d2-->'],
};

const SHAPES: Record<string, (open: string, close: string) => string> = {
  'an item, their closer after the word': (o, c) => `- a ${o}is\n- bee${c} cat\n- third\n`,
  'a paragraph, their closer after the word': (o, c) => `a ${o}is\n\nbee${c} cat\n`,
  'a quote, their closer after the word': (o, c) => `> a ${o}is\n>\n> bee${c} cat\n`,
  'a soft line, their closer after the word': (o, c) => `a ${o}is\nbee${c} cat\n`,
  'a soft line, their closer at its end': (o, c) => `a ${o}is\nbee cat${c}\n`,
  'an item’s soft line, their closer at its end': (o, c) => `- a ${o}is\n  bee cat${c}\n- third\n`,
  'a quote’s soft line, their closer at its end': (o, c) => `> a ${o}is\n> bee cat${c}\n`,
  'a soft line, their closer before more text': (o, c) => `a ${o}is\nbee cat${c} dog\n`,
  'a soft line, Dee’s insertion inside theirs': (o, c) =>
    `a ${o}is <!--ins k3x9-->x\nbee cat<!--/k3x9-->${c}\n`,
  'a soft line, Dee’s insertion after theirs': (o, c) =>
    `a ${o}is\nbee cat${c} <!--ins k3x9-->dee<!--/k3x9-->\n`,
  'a paragraph, their closer at its end': (o, c) => `a ${o}is\n\nbee cat${c}\n`,
};

const EDITS: Record<string, (at: number) => Edit> = {
  'the word deleted': (at) => ({ from: at, to: at + 3, insert: '' }),
  'a space typed over the word': (at) => ({ from: at, to: at + 3, insert: ' ' }),
  'a letter typed over the word': (at) => ({ from: at, to: at + 3, insert: 'X' }),
};

function start(kind: string, shape: string, nl: string): string {
  const [open, close] = OPEN[kind]!;
  return file(
    SHAPES[shape]!(open, close).replaceAll('\n', nl),
    { n8fx: 'cy', k3x9: 'dee' },
    kind === 'cmt' ? thread('c8d2', 'cy') : [],
  );
}

function write(doc: string, edit: Edit): string {
  const { changes } = trackedEdits(doc, [edit], context(bo, ['p2bd', 'g4tz', 'k3x7', 'k3x8']));
  return applyChanges(doc, changes);
}

/** Their marks kept, unescaped, no warning added; rejecting Bo's changes gives the file back;
 * accepting them reads as the edit made to the newest view; the file reads as its newest view; and
 * every order of decisions reads alike. */
function expectSound(doc: string, edit: Edit) {
  const after = write(doc, edit);
  const codes = (text: string) => parse(text).warnings.map((warning) => warning.code);
  expect(codes(after).filter((code) => !codes(doc).includes(code))).toEqual([]);
  const now = parse(after).marks;
  for (const mark of parse(doc).marks)
    expect(now.some((m) => m.id === mark.id && m.kind === mark.kind)).toBe(true);
  expect(bodyOf(after)).not.toContain('<!-\\-');
  const mine = (mark: { entry: { by: string } }) => mark.entry.by === 'bo';
  expect(bodyOf(applyChanges(after, rejectAll(after, mine)))).toBe(bodyOf(doc));
  const view = newestView(doc);
  const typed = applyChanges(view.text, [
    { from: view.map.fromSource(edit.from), to: view.map.fromSource(edit.to), insert: edit.insert },
  ]);
  expect(readAs(newestView(applyChanges(after, acceptAll(after, mine))).text)).toBe(readAs(typed));
  expect(readAs(bodyOf(after))).toBe(readAs(newestView(after).text));
  const { outcomes, stuck } = everyOrder(after, exactly);
  expect(stuck).toEqual([]);
  for (const results of outcomes.values()) expect(results.size).toBe(1);
  return after;
}

describe('Bo’s key on the first word of a line inside another person’s change (#2472)', () => {
  for (const nl of ['\n', '\r\n'])
    for (const kind of Object.keys(OPEN))
      for (const shape of Object.keys(SHAPES))
        for (const [what, edit] of Object.entries(EDITS))
          it(`${kind}, ${shape}, ${what}${nl === '\r\n' ? ', CRLF' : ''}: sound`, () => {
            const doc = start(kind, shape, nl);
            expectSound(doc, edit(doc.indexOf('bee')));
          });

  // The writes, as bytes.
  const PINNED: [string, string, string, string][] = [
    [
      'ins',
      'an item, their closer after the word',
      'a space typed over the word',
      '- a <!--ins n8fx-->is<!--del k3x7 \\n- bee--><!--/n8fx--><!--split k3x8-->\n-  cat\n- third\n',
    ],
    [
      'hl',
      'a paragraph, their closer after the word',
      'the word deleted',
      'a <!--hl n8fx-->is<!--del k3x7 \\n\\nbee--><!--/n8fx--><!--split k3x8-->\n\n cat\n',
    ],
    [
      'cmt',
      'an item, their closer after the word',
      'the word deleted',
      '- a <!--cmt c8d2-->is<!--del k3x7 \\n- bee--><!--/c8d2--><!--split k3x8-->\n-  cat\n- third\n',
    ],
    [
      'ins',
      'a soft line, their closer at its end',
      'the word deleted',
      'a <!--ins n8fx-->is<!--sub g4tz \\nbee cat-->\n cat<!--/g4tz--><!--/n8fx-->\n',
    ],
    [
      'sub',
      'an item’s soft line, their closer at its end',
      'the word deleted',
      '- a <!--sub n8fx was-->is<!--sub g4tz \\n  bee cat-->\n   cat<!--/g4tz--><!--/n8fx-->\n- third\n',
    ],
    [
      'ins',
      'a soft line, Dee’s insertion inside theirs',
      'the word deleted',
      'a <!--ins n8fx-->is <!--ins k3x9-->x<!--sub g4tz \\nbee cat-->\n cat<!--/g4tz--><!--/k3x9--><!--/n8fx-->\n',
    ],
  ];
  for (const nl of ['\n', '\r\n'])
    for (const [kind, shape, what, written] of PINNED)
      it(`${kind}, ${shape}, ${what}${nl === '\r\n' ? ', CRLF' : ''}: written as`, () => {
        const doc = start(kind, shape, nl);
        // (A payload holds a CRLF file's line break as `\n`.)
        expect(bodyOf(write(doc, EDITS[what]!(doc.indexOf('bee'))))).toBe(
          written.replaceAll('\n', nl),
        );
      });

  it('another person’s mark between the word and their closer on a soft line: still asked', () => {
    const doc = file('a <!--ins n8fx-->is\nbee <!--hl k3x9-->x<!--/k3x9--> cat<!--/n8fx-->\n', {
      n8fx: 'cy',
      k3x9: 'dee',
    });
    const at = doc.indexOf('bee');
    expect(() => write(doc, { from: at, to: at + 3, insert: '' })).toThrow(EditError);
  });
});
