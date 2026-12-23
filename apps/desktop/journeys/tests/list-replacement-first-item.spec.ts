// #2106: a list written as one replacement (Numbered List on an empty item, #1601; Body on an item
// of a tight list, #2082) drew its first new item indented, as if in a sublist, under the struck old
// text. The old list is drawn struck above the new one, and the first new item stands at its list's
// column, as the items under it do. The caret stays in the item it was in.

import { expect, type Journey, test } from '../src/journey.ts';

const NUMBERED = '# Notes\n\n- Write\n- \n- Read\n\nAfter.\n';
const TIGHT =
  '# Notes\n\n<!--sub k3x9 - Gulls nest on the roof\\n- Tide tables for March\\n- Rope in the shed-->\n- Gulls nest on the roof\n\nTide tables for March\n\n- Rope in the shed<!--/k3x9-->\n\nAfter.\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-12-21T09:30Z}\n-->\n';

/** The left edge of the bullet on the line whose new text (underlined as inserted) is `text`. */
async function bulletLeft(j: Journey, text: string): Promise<number | null> {
  return j.page.evaluate((word) => {
    const line = [...document.querySelectorAll('.cm-content > .cm-line')].find((el) =>
      [...el.querySelectorAll('.rl-ins')].some((ins) => ins.textContent?.startsWith(word)),
    );
    return line?.querySelector('.rl-list-mark')?.getBoundingClientRect().left ?? null;
  }, text);
}

test.describe('a list replaced whole, drawn @lists', () => {
  test('Numbered List on an empty item: the first new item at its list’s column (#2106)', async ({
    start,
  }) => {
    const j = await start({ doc: NUMBERED, tracking: true, view: 'redlines' });
    await j.caretAfter('Write\n- ');
    await j.press('Meta+Alt+O');
    await j.settle();
    expect(await j.text()).toMatch(/<!--sub [a-z0-9]{4} - Write\\n- \\n- Read-->\n- Write\n1\. \n/);
    const write = await bulletLeft(j, 'Write');
    const read = await bulletLeft(j, 'Read');
    expect(write).not.toBeNull();
    expect(write, 'the first new item stands at its list’s column').toBe(read);
    // The caret stays in its item, after the new marker, and a letter typed goes in it.
    const caret = await j.caret();
    expect({ line: caret.lineText, column: caret.column }, 'the caret in the new item').toEqual({
      line: '1. ',
      column: 3,
    });
    await j.shotWithCaret('list-replacement-numbered');
    await j.type('x');
    await j.settle();
    expect((await j.caret()).lineText).toBe('1. x');
    expect(await j.text()).toMatch(/\n- Write\n1\. x\n- Read<!--\/[a-z0-9]{4}-->/);
    expect(await j.text(), 'one mark: the author’s own replacement').not.toMatch(/<!--ins /);
    await j.shotWithCaret('list-replacement-numbered-typed');
  });

  test('Body on a tight item, tracked: the old list struck above the new blocks (#2106)', async ({
    start,
  }) => {
    const j = await start({ doc: TIGHT, tracking: true, view: 'redlines' });
    await j.settle();
    const gulls = await bulletLeft(j, 'Gulls');
    expect(gulls).not.toBeNull();
    expect(gulls, 'the first new item stands at its list’s column').toBe(
      await bulletLeft(j, 'Rope'),
    );
    await j.shot('list-replacement-body');
  });

  test('under a heading: the heading’s space above the old list, a block’s above the new (#2193)', async ({
    start,
  }) => {
    const doc = TIGHT.replace('# Notes', '## Notes');
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.settle();
    const pads = await j.page.evaluate(() => {
      const pad = (el: Element | null | undefined) =>
        el ? parseFloat(getComputedStyle(el).paddingTop) : null;
      const struck = document.querySelector('.rl-struck-blocks');
      const plain = [...document.querySelectorAll('.cm-content > .cm-line')].find(
        (line) => line.textContent === 'After.',
      );
      return {
        old: pad(struck?.querySelector(':scope > .rl-struck')),
        new: pad(struck?.nextElementSibling),
        block: pad(plain),
      };
    });
    expect(pads.new, 'the new list is a block apart from the old').toBe(pads.block);
    expect(pads.old!, 'the old list has the heading’s space, less than a block’s').toBeLessThan(
      pads.block!,
    );
    await j.shot('list-replacement-under-heading');
  });
});
