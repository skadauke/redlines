// #1601, the refusal audit's rows `fmt-not-in-item` and `fmt-marker-only`. A list item made a heading
// said "A list item can't be made into a heading. Take it out of the list first…", and Bold on a
// selection of only a change's marker said "Select some of the text to format it." The item is now
// taken out of its list to be the heading, and Bold formats the text of that change.

import { expect, test } from '../src/journey.ts';

const list = 'Intro.\n\n- First item\n- Second item\n- Third item\n';

test.describe('formatting that did what its refusal said @lists', () => {
  for (const tracking of [false, true]) {
    test(`a list item made a heading, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: list, tracking, view: 'redlines' });
      await j.caretAfter('First');
      await j.press('ControlOrMeta+2');
      await j.settle();
      await j.shot(`item-heading-${tracking ? 'tracked' : 'untracked'}`);
      const text = (await j.cmText()).replace(/<!--[^]*?-->/g, '');
      expect(text).toContain('## First item\n- Second item');
    });
  }

  test('Bold on the marker of a change formats its text', async ({ start }) => {
    const doc =
      'One <!--ins k3x9-->new words<!--/k3x9--> three.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n  k3x9: {by: ada, at: 2026-11-30T09:00Z}\n-->\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.selectText('ins k3x9');
    await j.press('ControlOrMeta+b');
    await j.settle();
    await j.shot('marker-bold');
    expect(await j.cmText()).toContain('**new words**');
  });
});
