// @vitest-environment happy-dom
// #2359: Backspace at the start of a quote's text in a quote, with Track Changes on, takes one level
// off as Paragraph › Quote does: the format's change of the block (format §2.6, "Quote levels"),
// with nothing struck on the line above. It wrote a join that began at the line above, and the old
// `> >` was drawn struck at that line's end. Untracked, the key is as it was.

import { applyChanges, newestView, trackedFormat } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Script } from './script.ts';

/** A row: the document in the scripts' notation, the caret at the start of a quote's text. */
const ROWS: [string, string, string?][] = [
  ['two levels', 'Para.⏎⏎> > ‸One two.'],
  ['two levels, two lines', 'Para.⏎⏎> > ‸One⏎> > more.'],
  [
    'two levels, a later block of the outer quote',
    'Para.⏎⏎> Mira said.⏎>⏎> > ‸The sea.⏎> > but.⏎>⏎> And then.',
  ],
  ['three levels', 'Para.⏎⏎> > > ‸Deep words.'],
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
    ids: ['k3x9', 'm2bd', 'n8fx', 'p4hw'],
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
        const words = doc.slice(doc.indexOf('‸') + 1).split(/[⏎<]/)[0]!;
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
        expect(on.caret).toMatch(/‸(?:One|The sea|Deep)/);
      });
    }
  }

  for (const eol of ['LF', 'CRLF'] as const) {
    it(`a callout in a quote, ${eol}: written soundly`, () => {
      const doc = 'Para.⏎⏎> Said.⏎>⏎> > [!NOTE]⏎> > ‸Words here.';
      checkInvariants(runScript(script('callout', eol === 'CRLF' ? crlf(doc) : doc, true)));
    });
  }

  it('untracked, the key is as it was: the level off', () => {
    const off = runScript(script('two levels', 'Para.⏎⏎> > ‸One two.', false));
    expect(off.caret).toBe('Para.⏎⏎> ‸One two.');
  });
});
