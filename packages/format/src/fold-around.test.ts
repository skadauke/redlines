// An edit made inside another person's pending insertion or replacement whose only write takes
// their change into the author's old text (#2472): the first word of a line deleted in front of
// their closer, where the rest of the line would start with the closer, an HTML block, and no form
// with a carrier reads right (the issue has the forms tried). Accepting the author's change would
// accept theirs. It is refused with words that name whose change it is, and the editor asks to make
// it without tracking, which keeps their change as it is; it is never written as a fold.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits, withoutAskAround } from './track.ts';
import { expectSound } from './oracle.ts';

const SHAPES: [string, string][] = [
  ['an item, their insertion', '- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n- third\n'],
  ['an item, their replacement', '- a <!--sub n8fx was-->is\n- bee<!--/n8fx--> cat\n- third\n'],
  ['a paragraph, their insertion', 'a <!--ins n8fx-->is\n\nbee<!--/n8fx--> cat\n'],
  ['a paragraph, their replacement', 'a <!--sub n8fx was-->is\n\nbee<!--/n8fx--> cat\n'],
  ['a quote', '> a <!--ins n8fx-->is\n>\n> bee<!--/n8fx--> cat\n'],
];

const crlf = (s: string) => s.replaceAll('\n', '\r\n');

function write(doc: string, from: number, to: number, insert = ''): string {
  try {
    return applyChanges(
      doc,
      trackedEdits(doc, [{ from, to, insert }], context(bo, ['p2bd'])).changes,
    );
  } catch (error) {
    if (error instanceof EditError) return `refused: ${error.message}`;
    throw error;
  }
}

describe('deleting the first word of a line in front of another person’s closer (#2472)', () => {
  for (const [shape, body] of SHAPES)
    for (const eol of ['LF', 'CRLF'] as const) {
      const doc = (eol === 'LF' ? (s: string) => s : crlf)(file(body, { n8fx: 'cy' }));
      const at = doc.indexOf('bee');
      it(`${shape}, ${eol}: asks, naming whose change, where it folded`, () => {
        expect(withoutAskAround(() => write(doc, at, at + 3))).toContain('<!-\\-');
        expect(write(doc, at, at + 3)).toBe(
          'refused: Tracking this change would take cy’s pending change into yours.',
        );
      });
      it(`${shape}, ${eol}: a letter of the word is written as before`, () => {
        const one = write(doc, at + 1, at + 2);
        expect(one).toBe(withoutAskAround(() => write(doc, at + 1, at + 2)));
        expect(one).not.toContain('<!-\\-');
        expectSound(shape, one);
      });
    }
  it('names the person by their name in the ledger', () => {
    const doc = file('- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n', { n8fx: 'ada' });
    const at = doc.indexOf('bee');
    expect(write(doc, at, at + 3)).toMatch(/take Ada Lovelace’s pending change/);
  });
});

type Verdict = 'sound' | 'fold' | 'asked' | 'other';

function verdict(doc: string, from: number, to: number, insert: string): Verdict {
  let after: string;
  try {
    after = applyChanges(
      doc,
      trackedEdits(doc, [{ from, to, insert }], context(bo, ['p2bd'])).changes,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'asked';
  }
  const live = new Set(parse(after).marks.map((mark) => mark.id));
  return parse(doc).marks.every((mark) => live.has(mark.id)) &&
    !/<!-\\-(?:ins|sub) /.test(bodyOf(after))
    ? 'sound'
    : 'fold';
}

describe('edits inside another person’s change, against before #2472', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random edits`,
    () => {
      const random = seeded(2472);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const counts = { before: {} as Record<string, number>, now: {} as Record<string, number> };
      const failures: string[] = [];
      for (let n = 0; n < draws; n++) {
        const [, body] = pick(SHAPES);
        const word = pick(['bee', 'b', 'bee two', 'x1']);
        const doc = file(body.replace('bee', word), { n8fx: 'cy' });
        const at = doc.indexOf(word);
        const from = at + Math.floor(random() * (word.length + 1));
        const to = Math.min(at + word.length, from + Math.floor(random() * (word.length + 1)));
        const insert = pick(['', '', 'Z', ' ']);
        if (from === to && insert === '') continue;
        const before = withoutAskAround(() => verdict(doc, from, to, insert));
        const now = verdict(doc, from, to, insert);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} ${from}-${to} ${JSON.stringify(insert)}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if (now === 'asked' && before !== 'fold' && before !== 'asked')
          failures.push(`asked now: ${where}`);
        // A deletion never folds now; text typed there is written as before (#2472's next step).
        if (now === 'fold' && insert === '') failures.push(`fold now: ${where}`);
        if (insert !== '' && now !== before)
          failures.push(`typed text written otherwise: ${where}`);
      }
      console.log(`#2472 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
