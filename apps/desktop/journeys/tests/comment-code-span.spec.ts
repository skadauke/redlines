// A comment on part of a code span is anchored on the whole span (#1601, step 4), as the old
// refusal told the person to do, instead of keeping the draft with "To comment on code, select all
// of it."

import { expect, test } from '../src/journey.ts';

test.describe('a comment in a code span @views', () => {
  test('is anchored on the whole span', async ({ start }) => {
    const doc = 'Run `the importer` before the export.\n\nAnother paragraph.\n';
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.selectText('importer');
    await j.press('ControlOrMeta+Alt+m');
    await j.type('Which importer?');
    await j.press('ControlOrMeta+Enter');
    await j.settle();
    await j.shot('comment-code-span');
    expect(await j.text()).toMatch(
      /Run <!--cmt (\w+)-->`the importer`<!--\/\1--> before the export\./,
    );
  });
});
