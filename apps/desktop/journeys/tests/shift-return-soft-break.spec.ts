// #1960: ⇧↩ at a soft line break in a quote or a list item makes it a hard one, and the caret goes
// to the next line's text, after its `>` and its indent, so that what is typed next goes there. It
// went in front of them: `> one\⏎x> two`, `- one\⏎x  goes on`.

import { expect, test } from '../src/journey.ts';

const CASES = [
  { name: 'a quote', doc: '> one\n> two\n\nafter\n', at: 'one', want: '> one\\\n> xtwo' },
  {
    name: 'a list item',
    doc: '- one\n  goes on\n- two\n',
    at: 'one',
    want: '- one\\\n  xgoes on',
  },
];

test.describe('⇧↩ at a soft line break @lists', () => {
  for (const { name, doc, at, want } of CASES) {
    for (const tracking of [false, true]) {
      test(`in ${name}, with Track Changes ${tracking ? 'on' : 'off'}: the letter goes at the text (#1960)`, async ({
        start,
      }) => {
        const j = await start({ doc, tracking, view: 'redlines' });
        await j.caretAfter(at);
        await j.press('Shift+Enter');
        await j.type('x');
        const newest = (await j.text()).split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');
        expect(newest).toContain(want);
        await j.shot(
          `shift-return-soft-break-${name.split(' ').pop()}-${tracking ? 'tracked' : 'untracked'}`,
        );
      });
    }
  }
});
