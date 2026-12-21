// Text typed on the blank line of another person's pending paragraph break, with Track Changes on
// (#1811). It was written as a replacement of the two paragraphs, with a notice: both paragraphs
// struck and typed again. It is the edit itself now: Bo's break joined, the words, and the break
// typed again, and the paragraphs around them are not touched.

import { expect, test } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  s3vb: {by: bo, at: 2026-10-31T09:31Z}',
  '-->',
  '',
].join('\n');

const BODY = [
  'Intro.',
  '',
  'We review the plan every Monday. <!--split s3vb-->',
  '',
  'Before the meeting, the security team joins us.',
  '',
  'Outro.',
  '',
].join('\n');

const QUOTE = [
  'Intro.',
  '',
  '> We review the plan every Monday. <!--split s3vb-->',
  '>',
  '> Before the meeting, the security team joins us.',
  '',
  'Outro.',
  '',
].join('\n');

test.describe('text typed on the blank line of another person’s paragraph break', () => {
  for (const view of ['redlines'] as const) {
    test(`is the join, the words and the break again, in ${view}`, async ({ start }) => {
      const j = await start({ doc: `${BODY}\n${LEDGER}`, tracking: true, view });
      await j.shot(`their-break-${view}-before`);
      // The blank line of Bo's break: between its two line breaks.
      await j.place((await j.offsetAfter('<!--split s3vb-->')) + 1);
      await j.type('Agenda');
      await j.settle();
      const text = await j.text();
      expect(text).toMatch(
        /Monday\. <!--split s3vb--><!--del \w{4} \\n\\n--><!--ins \w{4}--><!--split \w{4}-->\nAgenda<!--\/\w{4}--><!--split \w{4}-->\nBefore the meeting/,
      );
      // No replacement of the paragraphs: their words are written once, and never as old text.
      expect(text).not.toContain('<!--sub ');
      expect(text.match(/We review the plan/g)).toHaveLength(1);
      await j.shot(`their-break-${view}`);
    });
  }

  test('in a quote, with the quote’s markers', async ({ start }) => {
    const j = await start({ doc: `${QUOTE}\n${LEDGER}`, tracking: true, view: 'redlines' });
    await j.place((await j.offsetAfter('<!--split s3vb-->')) + 2);
    await j.type('Agenda');
    await j.settle();
    const text = await j.text();
    expect(text).toMatch(
      /Monday\. <!--split s3vb--><!--del \w{4} \\n>\\n> --><!--ins \w{4}--><!--split \w{4}-->\n> Agenda<!--\/\w{4}--><!--split \w{4}-->\n> Before the meeting/,
    );
    expect(text).not.toContain('<!--sub ');
    await j.shot('their-break-quote');
  });
});
