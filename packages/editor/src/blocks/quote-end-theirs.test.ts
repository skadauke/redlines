// @vitest-environment happy-dom
// Return at the end of a quote right above an HTML comment line, and a letter after it, with
// another person's pending insertion in the quote (#2417): the break and the letter are Ada's own
// marks, and Bo's insertion stays live and his, in no old text of hers.
import { applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { runScript, type Step } from './script.ts';

const X: Step = { type: 'x' };
const body = (text: string) => text.split('\n\n<!-- redlines')[0]!;
const ids = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.kind !== 'cmt')
    .map((mark) => mark.id);

/** The file with every mark rejected that isn't one of `keep`, all at once. */
function rejectedOwn(text: string, keep: readonly string[]): string {
  return applyChanges(
    text,
    rejectAll(text, (mark) => mark.kind !== 'cmt' && !keep.includes(mark.id)),
  );
}

const DOCS = [
  '> text <ins>new </ins>here‸⏎<!-- c -->',
  '> text <ins>new </ins>here‸⏎<!-- c -->⏎⏎End.',
  '> one <ins>new</ins>⏎> two‸⏎<!-- c -->',
  '> text <ins>new </ins>here‸⏎<?php x ?>',
  '> text <ins>new </ins>here‸⏎<div>',
];

describe('Return at a quote’s end above an HTML comment line (#2417)', () => {
  for (const doc of DOCS)
    for (const keys of [['Enter'], ['Enter', X]] as Step[][])
      it(`${doc}, ${keys.map((k) => (typeof k === 'string' ? k : 'x')).join(' ')}`, () => {
        const off = runScript({ name: doc, doc, keys, tc: false, others: 'bo', expect: {} });
        const on = runScript({ name: doc, doc, keys, tc: true, others: 'bo', expect: {} });
        expect(on.refusals, 'no refusal').toEqual([]);
        expect(off.refusals, 'no refusal, Track Changes off').toEqual([]);
        const kept = ids(on.start);
        expect(kept.length, 'Bo has a mark').toBe(1);
        const marks = parse(on.file).marks;
        for (const id of kept) {
          const bo = marks.find((mark) => mark.id === id);
          expect(bo?.entry.by, `${on.file}: Bo's mark stays his`).toBe('bo');
          for (const mark of marks.filter((m) => m.entry.by !== 'bo'))
            expect(mark.payload ?? '', `${on.file}: in no old text`).not.toContain(id);
        }
        // Rejecting Ada's gives the body back, with Bo's mark.
        const back = rejectedOwn(on.file, kept);
        expect(body(back), 'Ada’s marks rejected').toBe(body(on.start));
        // The same text as with Track Changes off, once a letter is typed.
        if (keys.length > 1) expect(newestView(on.file).text).toBe(newestView(off.file).text);
      });
});

// The ledger's opening line with one line break before it, which a reader takes as the ledger
// (format §5.1, §9.5), is no HTML line of the person's: Return twice there writes as on the Epic
// (the review of #2433).
describe('Return twice at a quote’s end right above the ledger (#2417)', () => {
  const LEDGER = '<!-- redlines⏎version: 1⏎marks:⏎  k3x9: {by: bo, at: 2026-10-31T09:30Z}⏎-->⏎';
  const docs = [`> text here‸⏎${LEDGER}`, `> text <!--ins k3x9-->new <!--/k3x9-->here‸⏎${LEDGER}`];
  for (const doc of docs)
    for (const crlf of [false, true])
      it(`${doc.includes('k3x9-->new') ? 'Bo’s insertion' : 'no mark'}, ${crlf ? 'CRLF' : 'LF'}`, () => {
        const text = crlf ? doc.replaceAll('⏎', '\r⏎') : doc;
        const on = runScript({
          name: doc,
          doc: text,
          keys: ['Enter', 'Enter'],
          tc: true,
          expect: {},
        });
        expect(on.refusals).toEqual([]);
        const eol = crlf ? '\r\n' : '\n';
        expect(
          on.file.startsWith(
            `> text ${doc.includes('k3x9-->new') ? '<!--ins k3x9-->new <!--/k3x9-->' : ''}here${eol}`,
          ),
        ).toBe(true);
        expect(newestView(on.file).text.replaceAll('\r', '')).toMatch(/^> text (?:new )?here\n/);
      });
});
