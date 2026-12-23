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

function script(name: string, doc: string, tc: boolean, others?: string): Script {
  return {
    name,
    doc,
    keys: ['Backspace'],
    tc,
    ids: ['k3x9', 'm2bd', 'n8fx', 'p4hw', 'q7tz', 'r5vc', 's3wg', 't9xk'],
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

  // Shapes the join asked about, which the quote-level change writes: on the file's first line, and
  // above dashes that would read otherwise after the join.
  for (const doc of [
    '> > ‸a⏎> > b',
    '> > ‸a⏎> -',
    '| a |⏎| - |⏎| b |⏎⏎> > ‸two⏎> -',
    'x⏎⏎> > ‸one⏎> -⏎> > two',
  ]) {
    it(`${doc}: written, soundly, no longer asked`, () => {
      const result = runScript(script(doc, doc, true));
      checkInvariants(result);
      expect(result.refusals).toEqual([]);
      expect(result.file).not.toBe(result.start);
    });
  }

  it('untracked, the key is as it was: the level off', () => {
    const off = runScript(script('two levels', 'Para.⏎⏎> > ‸One two.', false));
    expect(off.caret).toBe('Para.⏎⏎> ‸One two.');
  });
});

const WORDS = ['harbor', 'lamp', 'fog', 'keeper', 'wick', 'tide', 'ledger', 'rope'];

/**
 * A document with a quote two or three deep, the caret at the start of its text: a block of the
 * outer quote before it or none, a second line, lazy or marked, a list or a callout in it, a block
 * after it in the outer quote, in an item or not, Bo's insertion or deletion on the line, LF or CRLF.
 */
function nestedQuote(random: () => number): { doc: string; others: boolean } {
  const below = (n: number) => Math.floor(random() * n);
  const words = (n: number) =>
    Array.from({ length: n }, () => WORDS[below(WORDS.length)]).join(' ');
  const depth = 2 + below(2);
  const inner = '> '.repeat(depth);
  const outer = '> '.repeat(depth - 1);
  const lines: string[] = [];
  if (below(2)) lines.push(`${outer}${words(3)}`, outer.trimEnd());
  const others = below(3) === 0;
  const mark = others ? (below(2) ? ` <ins>${words(1)}</ins>` : ` <del ${words(1)} >`) : '';
  const callout = below(4);
  if (callout === 0) lines.push(`${inner}[!NOTE]`);
  if (callout === 1) lines.push(`${inner}‸[!NOTE]`);
  lines.push(`${inner}${callout === 1 ? '' : '‸'}${words(2)}${mark} ${words(2)}`);
  const more = below(4);
  if (more === 1) lines.push(`${inner}${words(3)}`);
  if (more === 2) lines.push(words(2));
  if (more === 3) lines.push(`${inner}- ${words(2)}`);
  if (below(2)) lines.push(outer.trimEnd(), `${outer}${words(3)}`);
  const item = below(4) === 0;
  const body = item ? lines.map((line) => `  ${line}`) : lines;
  const text = `Para.⏎⏎${item ? `- ${words(2)}⏎⏎` : ''}${body.join('⏎')}`;
  return { doc: below(2) ? text : crlf(text), others };
}

const RANDOM = fuzzCount(40);

it(
  `#2359: Backspace at the start of a quote in a quote, ${RANDOM} random documents, Track Changes on: sound`,
  () => {
    const random = seeded(2359);
    const failures: string[] = [];
    for (let n = 0; n < RANDOM; n++) {
      const { doc, others } = nestedQuote(random);
      const result = runScript(script(`random ${n}`, doc, true, others ? 'bo' : undefined), {
        light: true,
      });
      const problems = Object.entries(invariantProblems(result)).filter(([, list]) => list.length);
      const off = runScript(script(`random ${n}`, doc, false), { light: true });
      // The newest view reads as what the key writes untracked (Paragraph › Quote's form keeps a
      // blank `>` between the paragraph and the rest of the quote, which the plain edit leaves out).
      const read = (file: string) => micromark(newestView(file).text);
      if (read(result.file) !== read(off.file)) {
        problems.push(['newest', ['reads otherwise than what the key writes untracked']]);
      }
      // A callout's text joins its `[!NOTE]` line, a deletion of the break, rightly.
      if (!others && !/\[!NOTE\]\r?⏎[ >]*‸/.test(doc) && /<!--del /.test(bodyOf(result.file))) {
        problems.push(['struck', ['a deletion']]);
      }
      if (problems.length) failures.push(`${JSON.stringify(doc)}: ${JSON.stringify(problems)}`);
    }
    expect(failures).toEqual([]);
  },
  fuzzTimeout(120_000, 40),
);
