// C3 of #1899's sweep: on an item with no text, Checkboxes, Bulleted List and Numbered List write
// the item's new marker (with Track Changes on, as the list's replacement), and the caret stands
// after it, so that typing writes the item. Heading stays grayed there, with the reason as its hint.

import { expect, test } from '../src/journey.ts';

const DOC = '# Notes\n\n- Write\n- \n- Read\n\nAfter.\n';
const NUMBERED = '# Notes\n\n1. Write\n2. \n3. Read\n\nAfter.\n';

test.describe('a list command on an empty item @lists', () => {
  for (const tracking of [true, false]) {
    test(`Checkboxes writes the box, the caret after it (Track Changes ${tracking ? 'on' : 'off'})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.caretAfter('Write\n- ');
      await j.press('Meta+Alt+X');
      await j.settle();
      const caret = await j.caret();
      expect({ line: caret.lineText, column: caret.column }).toEqual({ line: '- [ ] ', column: 6 });
      await j.shotWithCaret(`empty-item-task-${tracking ? 'on' : 'off'}`);
      await j.type('Feed the gulls');
      await j.settle();
      expect((await j.caret()).lineText).toBe('- [ ] Feed the gulls');
      if (tracking) {
        expect(await j.text()).toMatch(/<!--sub [a-z0-9]{4} /);
        expect(await j.text(), 'one mark: the author’s replacement').not.toMatch(/<!--ins /);
      } else {
        expect(await j.text()).toBe('# Notes\n\n- Write\n- [ ] Feed the gulls\n- Read\n\nAfter.\n');
      }
      await j.shotWithCaret(`empty-item-task-typed-${tracking ? 'on' : 'off'}`);
    });
  }

  test('Bulleted List on an empty numbered item, tracked', async ({ start }) => {
    const j = await start({ doc: NUMBERED, tracking: true, view: 'redlines' });
    await j.caretAfter('Write\n2. ');
    await j.press('Meta+Alt+U');
    await j.settle();
    const caret = await j.caret();
    expect({ line: caret.lineText, column: caret.column }).toEqual({ line: '- ', column: 2 });
    await j.type('x');
    await j.settle();
    expect((await j.caret()).lineText).toBe('- x');
    await j.shotWithCaret('empty-item-ul-from-numbered');
  });
});
