// #2552: ⇧↩ in the empty paragraph that Return just opened did nothing, the view and the caret as
// they were, with no word of why. A line break has nothing to break in an empty paragraph, and
// Markdown can't write one there, so it does what Return does: the empty paragraph gets a line of
// room and the next one opens below it, where what is typed goes.

import { expect, test } from '../src/journey.ts';

const doc = '## Notes\n\nOne two\n\nAfter.\n';

test.describe('⇧↩ in the empty paragraph Return opened @blocks', () => {
  for (const tracking of [false, true]) {
    test(`what Return does, with Track Changes ${tracking ? 'on' : 'off'}`, async ({ start }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.place(doc.indexOf('One two') + 'One two'.length);
      await j.press('Enter');
      await j.press('Shift+Enter');
      await j.type('Typed.');
      await j.shot(`shift-return-empty-${tracking ? 'tracked' : 'untracked'}`);
      const newest = (await j.text()).split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');
      expect(newest).toContain('One two\n\n&nbsp;\n\nTyped.\n\nAfter.');
      expect((await j.caret()).lineText.replace(/<!--[^]*?-->/g, '')).toBe('Typed.');
    });
  }
});

// #2564's review: in the paragraph ⌘↩ opens in a list item, Return's write is one that Undo doesn't
// give back (#2584), so ⇧↩ there does nothing yet; ⌘↩, ⇧↩ and Undo give the file back as it was.
test.describe('⇧↩ in the paragraph ⌘↩ opened in an item, then Undo @lists', () => {
  const doc = '## Notes\n\n- One two\n- After.\n';
  for (const tracking of [false, true]) {
    test(`the file as it was, with Track Changes ${tracking ? 'on' : 'off'}`, async ({ start }) => {
      const j = await start({ doc, tracking, view: 'redlines' });
      await j.place(doc.indexOf('One two') + 'One two'.length);
      await j.press('ControlOrMeta+Enter');
      await j.press('Shift+Enter');
      await j.press('ControlOrMeta+z');
      expect(await j.text()).toBe(doc);
      expect((await j.caret()).lineText).toBe('- One two');
    });
  }
});
