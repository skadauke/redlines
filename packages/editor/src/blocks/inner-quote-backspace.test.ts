// @vitest-environment happy-dom
// #2359: Backspace at the start of a quote's text in a quote, with Track Changes on, takes one level
// off as Paragraph › Quote does: the format's change of the block (format §2.6, "Quote levels"),
// with nothing struck on the line above. It wrote a join that began at the line above, and the old
// `> >` was drawn struck at that line's end. Untracked, the key is as it was.

import { applyChanges, newestView, trackedFormat } from '@redlines/format';
import { fuzzCount, fuzzTimeout, seeded } from '../../../format/src/random-docs.ts';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { checkInvariants, invariantProblems, runScript, type Script } from './script.ts';

/** A row: the document in the scripts' notation, the caret at the start of a quote's text. */
const ROWS: [string, string, string?][] = [
  ['two levels', 'Para.⏎⏎> > ‸One two.'],
  ['two levels, two lines', 'Para.⏎⏎> > ‸One⏎> > more.'],
  [
    'two levels, a later block of the outer quote',
    'Para.⏎⏎> Mira said.⏎>⏎> > ‸The sea.⏎> > but.⏎>⏎> And then.',
  ],
  ['three levels', 'Para.⏎⏎> > > ‸Deep words.'],
  ['a callout in a quote', 'Para.⏎⏎> Said.⏎>⏎> > ‸[!NOTE]⏎> > Words here.'],
  ['a quote in a quote in an item', '- Item.⏎⏎  > > ‸One two.'],
  ['a quote in a quote, Bo’s insertion on the line', 'Para.⏎⏎> > ‸One <ins>two</ins> three.', 'bo'],
  ['a quote in a quote, Bo’s deletion on the line', 'Para.⏎⏎> > ‸One <del two >three.', 'bo'],
];

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');

/** A file's body, before its ledger. */
const bodyOf = (file: string) => file.split(/\r?\n<!-- redlines/)[0]!.trimEnd();

function script(name: string, doc: string, tc: boolean, others?: string, presses = 1): Script {
  return {
    name,
    doc,
    keys: Array.from({ length: presses }, () => 'Backspace' as const),
    tc,
    ids: [
      'k3x9',
      'm2bd',
      'n8fx',
      'p4hw',
      'q7tz',
      'r5vc',
      's3wg',
      't9xk',
      'v2bc',
      'w6df',
      'x4hn',
      'y8jp',
      'z3kq',
      'b5mr',
      'c9ns',
      'd2pt',
      'f6qv',
      'g4rw',
      'h7sx',
      'j3ty',
    ],
    ...(others ? { others } : {}),
    expect: {},
  };
}

/** The body with its marks' ids taken out, to compare two writes of the same change. */
const unnamed = (text: string) =>
  text
    .replace(/<!--(sub|ins|del|fmt|split) [a-z0-9]{4}/g, '<!--$1 mark')
    .replace(/<!--\/[a-z0-9]{4}-->/g, '<!--/mark-->');

describe('#2359: Backspace at the start of a quote in a quote, Track Changes on', () => {
  for (const [name, doc, others] of ROWS) {
    for (const eol of ['LF', 'CRLF'] as const) {
      const at = eol === 'CRLF' ? crlf(doc) : doc;
      it(`${name}, ${eol}: one level off${others ? ', Bo’s mark live' : ', as Paragraph › Quote writes it'}`, () => {
        const on = runScript(script(name, at, true, others));
        checkInvariants(on);
        const off = runScript(script(name, at, false, others));
        const body = bodyOf(on.file);
        // The newest view is what the key writes with Track Changes off.
        expect(newestView(on.file).text).toBe(newestView(off.file).text);
        if (others) {
          // Over Bo's mark the format's change would hold it in its old text, folded: the key
          // writes the join, and his mark stays live in the text, his.
          const id = /^ {2}([a-z0-9]{4}): \{by: bo/m.exec(on.file)?.[1];
          expect(id, 'Bo’s mark is kept, his').toBeDefined();
          expect(body).toMatch(new RegExp(`<!--(?:ins|del) ${id}`));
          expect(body).not.toMatch(/<!--sub /);
          return;
        }
        // Nothing struck: no deletion of the line break or of the `>` above.
        expect(body, 'nothing of the line above is deleted').not.toMatch(/<!--del /);
        // The key's change is the format's change of the block, the writer Paragraph › Quote uses.
        const words = doc.slice(doc.indexOf('‸') + 1).split(/[⏎<\r]/)[0]!;
        const from = on.start.indexOf(words);
        const made = trackedFormat(
          on.start,
          { from, to: from },
          { kind: 'quote', on: false },
          {
            author: { handle: 'ada', name: 'Ada Lovelace' },
            time: '2026-11-01T10:00Z',
          },
        );
        expect(unnamed(body)).toBe(unnamed(bodyOf(applyChanges(on.start, made.changes))));
        // The caret is at the start of the text.
        expect(on.caret).toMatch(/‸(?:One|The sea|Deep|\[!NOTE\])/);
      });
    }
  }

  // At the start of a callout's text, under its `[!NOTE]` line, the key joins the two lines, in a
  // quote as at the top level: no change of #2359's, but sound.
  for (const eol of ['LF', 'CRLF'] as const) {
    it(`the text of a callout in a quote, ${eol}: joined to its head, soundly`, () => {
      const doc = 'Para.⏎⏎> Said.⏎>⏎> > [!NOTE]⏎> > ‸Words here.';
      checkInvariants(runScript(script('callout', eol === 'CRLF' ? crlf(doc) : doc, true)));
    });
  }

  // Shapes the join asked about, which the quote-level change writes: above dashes that would read
  // otherwise after the join. (On the file's first line the key still asks: `ask-keys.test.ts`.)
  for (const doc of ['| a |⏎| - |⏎| b |⏎⏎> > ‸two⏎> -', 'x⏎⏎> > ‸one⏎> -⏎> > two']) {
    it(`${doc}: written, soundly, no longer asked`, () => {
      const result = runScript(script(doc, doc, true));
      checkInvariants(result);
      expect(result.refusals).toEqual([]);
      expect(result.file).not.toBe(result.start);
    });
  }

  // The format's change replaces the whole inner quote, and the block above it where another
  // person's change ends at its edge or their comment is in it (format §2.6): over their mark
  // anywhere in what it would replace, the key writes the join, which keeps the mark live and theirs
  // (the review of #2387, findings 1 and 2).
  const MARKED = 'k3x9: {by: bo, at: 2026-11-01T10:00Z}';
  const withMark = `⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  ${MARKED}⏎-->`;
  const withComment =
    '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎comments:⏎  c7q2:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';
  for (const [name, doc] of [
    [
      'Bo’s insertion in a later block of the inner quote',
      'Para.⏎⏎> > ‸One.⏎> >⏎> > Two <!--ins k3x9-->new<!--/k3x9-->.' + withMark,
    ],
    [
      'Bo’s deletion in a later block of the inner quote',
      'Para.⏎⏎> > ‸One.⏎> >⏎> > Two <!--del k3x9 old -->.' + withMark,
    ],
    [
      'Bo’s insertion in a list under the line',
      'Para.⏎⏎> > ‸One.⏎> > - item <!--ins k3x9-->new<!--/k3x9-->' + withMark,
    ],
    [
      'Bo’s insertion in a deeper quote',
      'Para.⏎⏎> > ‸One.⏎> >⏎> > > Deep <!--ins k3x9-->new<!--/k3x9-->.' + withMark,
    ],
    [
      'Bo’s insertion ending the outer block above',
      'Para.⏎⏎> Mira said.<!--ins k3x9--> tide<!--/k3x9-->⏎>⏎> > ‸Harbor lamp fog.⏎> >⏎> > Ledger two.⏎>⏎> And then.' +
        withMark,
    ],
    [
      'Bo’s deletion ending the outer block above',
      'Para.⏎⏎> Mira said.<!--del k3x9  tide -->⏎>⏎> > ‸Harbor lamp fog.⏎>⏎> And then.' + withMark,
    ],
    [
      'Bo’s comment in the outer block above',
      'Para.⏎⏎> Mira <!--cmt c7q2-->said.<!--/c7q2-->⏎>⏎> > ‸Harbor lamp fog.⏎>⏎> And then.' +
        withComment,
    ],
  ] as const) {
    for (const eol of ['LF', 'CRLF'] as const) {
      it(`${name}, ${eol}: the join, Bo’s mark live`, () => {
        const result = runScript(script(name, eol === 'CRLF' ? crlf(doc) : doc, true));
        checkInvariants(result);
        expect(result.refusals).toEqual([]);
        const body = bodyOf(result.file);
        expect(body).not.toMatch(/<!-\\-/);
        expect(body).toMatch(/<!--(?:ins|del|cmt) (?:k3x9|c7q2|[a-z0-9]{4})/);
        expect(body).not.toMatch(/<!--sub /);
      });
    }
  }

  // A second press takes the next level off, and a third the next: each press is one more change of
  // the author's own, folded into the one before, so that they are decided together; at one level
  // left the key joins out of the quote, as it did (the review of #2387, finding 3).
  for (const [doc, presses] of [
    [
      'Para.⏎⏎> > ‸Harbor lamp fog.',
      [
        'Para.⏎⏎> <sub > Harbor lamp fog.>⏎>⏎> ‸Harbor lamp fog.</sub>',
        '<sub Para.⏎⏎> > Harbor lamp fog.>⏎⏎Para.⏎⏎‸Harbor lamp fog.</sub>',
      ],
    ],
    [
      'Para.⏎⏎> > > ‸Harbor lamp fog.',
      [
        'Para.⏎⏎> > <sub > Harbor lamp fog.>⏎> >⏎> > ‸Harbor lamp fog.</sub>',
        '<sub Para.⏎⏎> > > Harbor lamp fog.>⏎⏎Para.⏎⏎> ‸Harbor lamp fog.</sub>',
        '<sub Para.⏎⏎> > > Harbor lamp fog.>⏎⏎<sub Para.⏎⏎> Harbor lamp fog.>⏎⏎Para.⏎⏎‸Harbor lamp fog.</sub></sub>',
      ],
    ],
    [
      'Para.⏎⏎> > > > ‸Harbor lamp fog.',
      [
        'Para.⏎⏎> > > <sub > Harbor lamp fog.>⏎> > >⏎> > > ‸Harbor lamp fog.</sub>',
        '<sub Para.⏎⏎> > > > Harbor lamp fog.>⏎⏎Para.⏎⏎> > ‸Harbor lamp fog.</sub>',
        '<sub Para.⏎⏎> > > > Harbor lamp fog.>⏎⏎<sub Para.⏎⏎> > Harbor lamp fog.>⏎⏎Para.⏎⏎> ‸Harbor lamp fog.</sub></sub>',
      ],
    ],
  ] as const) {
    presses.forEach((caret, n) => {
      it(`${doc}, ${n + 1} press${n ? 'es' : ''}: one level off each, no refusal`, () => {
        const result = runScript(script(doc, doc, true, undefined, n + 1));
        checkInvariants(result);
        expect(result.refusals).toEqual([]);
        expect(result.caret.split('⏎⏎<!-- redlines')[0]).toBe(caret);
      });
    });
  }

  // On the file's first line, where the key can't write the join, a write that would take another
  // person's mark in the quote into the author's old text asks to be made without tracking instead
  // (#2405).
  for (const doc of ['> - ‸In<!--ins k3x9-->tr<!--/k3x9-->o.']) {
    it(`#2405: ${doc}: asked, Bo’s mark never taken in`, () => {
      const result = runScript(script(doc, doc + withMark, true));
      expect(result.refusals).toEqual([
        "This change can't be tracked without taking in the pending changes and comments next to it.",
      ]);
      expect(result.file).toBe(result.start);
    });
  }
  // A one-line paragraph in the inner quote, Bo's change further down: the line's own replacement,
  // from its start, leaves his mark outside it, live and his (#2496; before, this was asked).
  for (const eol of ['⏎', '\r⏎']) {
    const doc = '> > ‸a⏎> >⏎> > b <!--ins k3x9-->new<!--/k3x9-->'.replaceAll('⏎', eol);
    it(`#2496: ${JSON.stringify(doc)}: the line alone, Bo’s mark outside it`, () => {
      const result = runScript(script(doc, doc + withMark, true));
      expect(result.refusals).toEqual([]);
      // (The ledger and the line break before it are LF, as the starting file's are.)
      expect(result.file.split('<!-- redlines')[0]).toBe(
        `${'<!--sub m2bd > > a-->⏎⏎> a<!--/m2bd-->⏎> >⏎> > b <!--ins k3x9-->new<!--/k3x9-->'.replaceAll('⏎', eol === '⏎' ? '\n' : '\r\n')}\n\n`,
      );
      checkInvariants(result);
    });
  }

  it('untracked, the key is as it was: the level off', () => {
    const off = runScript(script('two levels', 'Para.⏎⏎> > ‸One two.', false));
    expect(off.caret).toBe('Para.⏎⏎> ‸One two.');
  });
});

const WORDS = ['harbor', 'lamp', 'fog', 'keeper', 'wick', 'tide', 'ledger', 'rope'];

/** The ledger of a document with Bo's mark written out in full: `k3x9` his change, `c7q2` his
 * comment. */
const ledgerOf = (kind: 'mark' | 'comment' | null) =>
  kind === null
    ? ''
    : kind === 'mark'
      ? '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎marks:⏎  k3x9: {by: bo, at: 2026-11-01T10:00Z}⏎-->'
      : '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo Chen}⏎comments:⏎  c7q2:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';

/**
 * A document with a quote two to four deep, the caret at the start of its text: a block of the
 * outer quote before it or none, a second line, marked, a list or a callout in it, a later
 * block in it, a deeper quote, a block after it in the outer quote, in an item or not, LF or CRLF;
 * and now and then one mark of Bo's, an insertion, a deletion or a comment, in any of those blocks
 * or in the paragraph above: in the middle of a line, or ending at the end of its block.
 */
function nestedQuote(random: () => number): { doc: string; others: boolean } {
  const below = (n: number) => Math.floor(random() * n);
  const words = (n: number) =>
    Array.from({ length: n }, () => WORDS[below(WORDS.length)]).join(' ');
  const depth = 2 + below(3);
  const inner = '> '.repeat(depth);
  const outer = '> '.repeat(depth - 1);
  const blocks: string[][] = [['Para.']];
  if (below(2)) blocks.push([`${outer}${words(3)}`]);
  // A callout's head with the caret before it. (Lazy lines are left out: a quote's lazy line after
  // a join reads otherwise than the newest view as the key wrote it before #2359 too, #2189.)
  const callout = below(4) === 0;
  const first: string[] = [];
  if (callout) first.push(`${inner}‸[!NOTE]`);
  first.push(`${inner}${callout ? '' : '‸'}${words(2)} ${words(2)}`);
  const more = below(3);
  if (more === 1) first.push(`${inner}${words(3)}`);
  if (more === 2) first.push(`${inner}- ${words(2)}`);
  blocks.push(first);
  if (below(2)) blocks.push([`${inner}${words(3)}`]);
  if (below(3) === 0) blocks.push([`${inner}> ${words(3)}`]);
  if (below(2)) blocks.push([`${outer}${words(3)}`]);
  // Bo's mark, in one of the blocks.
  let kept: 'mark' | 'comment' | null = null;
  const others = below(2) === 0;
  if (others) {
    const lines = blocks[below(blocks.length)]!;
    const n = below(lines.length);
    const line = lines[n]!;
    const word = /[a-z]+\.?$/.exec(line)?.[0];
    if (word) {
      const kind = below(3);
      const at = below(2) === 0 ? line.length - word.length : line.indexOf(word);
      const mark =
        kind === 0
          ? `<!--ins k3x9-->${word}<!--/k3x9-->`
          : kind === 1
            ? `<!--del k3x9 ${word} -->`
            : `<!--cmt c7q2-->${word}<!--/c7q2-->`;
      lines[n] = `${line.slice(0, at)}${mark}${line.slice(at + word.length)}`;
      kept = kind === 2 ? 'comment' : 'mark';
    }
  }
  // Between two blocks, a blank line with the quote markers both have.
  const depthOf = (line: string) => /^(?:> ?)*/.exec(line)![0].split('>').length - 1;
  const lines: string[] = [];
  for (let n = 1; n < blocks.length; n++) {
    const block = blocks[n]!;
    if (n > 1) {
      const shared = Math.min(depthOf(blocks[n - 1]!.at(-1)!), depthOf(block[0]!)) || 1;
      lines.push('> '.repeat(shared).trimEnd());
    }
    lines.push(...block);
  }
  const item = below(4) === 0;
  const body = lines.map((line) => (item ? `  ${line}` : line));
  const text = `${blocks[0]![0]}⏎⏎${item ? `- ${words(2)}⏎⏎` : ''}${body.join('⏎')}${ledgerOf(kept)}`;
  return { doc: below(2) ? text : crlf(text), others };
}

const RANDOM = fuzzCount(40);

it(
  `#2359: Backspace, once to three times, at the start of a quote in a quote, ${RANDOM} random documents, Track Changes on: sound, nothing of Bo's folded, no refusal`,
  () => {
    const random = seeded(2359);
    const failures: string[] = [];
    for (let n = 0; n < RANDOM; n++) {
      const { doc } = nestedQuote(random);
      // A callout's head is joined into the block above by the second press, as before #2359.
      const presses = doc.includes('[!NOTE]') ? 1 : 1 + Math.floor(random() * 3);
      const result = runScript(script(`random ${n}`, doc, true, undefined, presses), {
        light: true,
      });
      // Where the key falls back on the join it wrote before #2359 (Bo's mark in the way), a reader
      // can read the joined quote otherwise than the newest view, as before (#2189).
      const joined = /<!--del [a-z0-9]{4} (?:\\r)?\\n/.test(result.file);
      const problems = Object.entries(invariantProblems(result)).filter(
        ([name, list]) => list.length && !(joined && name === 'render'),
      );
      const off = runScript(script(`random ${n}`, doc, false, undefined, presses), { light: true });
      // The newest view reads as what the key writes untracked (Paragraph › Quote's form keeps a
      // blank `>` between the paragraph and the rest of the quote, which the plain edit leaves out).
      // In an item the join the key falls back on reads otherwise, as before #2359 (#2189).
      const read = (file: string) => micromark(newestView(file).text);
      if (!doc.includes('⏎- ') && read(result.file) !== read(off.file)) {
        problems.push(['newest', ['reads otherwise than what the key writes untracked']]);
      }
      if (result.refusals.length > 0) problems.push(['refusal', result.refusals]);
      // Bo's mark, if any, stays live: never escaped into the old text of a replacement.
      if (/<!-\\-(?:ins|del|cmt) /.test(result.file)) problems.push(['fold', ['Bo’s mark folded']]);
      if (problems.length)
        failures.push(`${JSON.stringify(doc)} ×${presses}: ${JSON.stringify(problems)}`);
    }
    expect(failures).toEqual([]);
  },
  fuzzTimeout(240_000, 40),
);
