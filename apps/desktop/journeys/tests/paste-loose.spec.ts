// #1566, build 23's Test Drive: list items cut from a loose list (blank lines between them) and
// pasted into an empty nested item went in as text: `  -   - text`, two markers on one line, drawn
// as two bullets side by side. Now they fill the empty item, at its depth, in its list's spacing.

import { expect, test } from '../src/journey.ts';

const doc = '- Parent\n  - one\n  - two\n- next\n';

test.describe('pasting the items of a loose list @lists', () => {
  for (const tracking of [false, true]) {
    test(`into an empty nested item, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.caretAfter('two');
      await j.press('Enter');
      await j.paste('  - And if we connected\n\n  - Another one\n\n');
      await j.shot(`paste-loose-${tracking ? 'tracked' : 'untracked'}`);
      const text = (await j.cmText()).split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');
      expect(text, 'no two markers on one line').not.toMatch(/^ *- +- /m);
      expect(text.replace(/\n +(?=And if)/, ' ')).toContain(
        '  - two\n  - And if we connected\n  - Another one\n- next',
      );
    });
  }
});
