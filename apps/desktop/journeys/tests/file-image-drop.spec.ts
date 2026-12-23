// An image file dragged in from Finder lands between blocks, on the same drop line as one dragged from
// the sidebar, never in the middle of a paragraph (#674).

import { expect, test } from '../src/journey.ts';

const DOC = ['First paragraph of the plan.', '', 'Second paragraph, after a gap.', ''].join('\n');

test.describe('an image file dropped from Finder', () => {
  test('shows the line between blocks, and lands there, not in the middle of text', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean' });
    // Saved, so that the document has a folder for the image.
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const first = await j.page
      .locator('.cm-content .cm-line', { hasText: 'First paragraph' })
      .boundingBox();
    if (!first) throw new Error('No first paragraph');
    // In the middle of the first paragraph's words, nearer the first gap than any other.
    const at = { x: first.x + 60, y: first.y + first.height / 2 };
    const data = await j.page.evaluateHandle(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c0392b';
      context.fillRect(0, 0, 160, 90);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'red.png', { type: 'image/png' }));
      return transfer;
    });
    const content = j.page.locator('.cm-content');
    await content.dispatchEvent('dragover', { dataTransfer: data, clientX: at.x, clientY: at.y });
    await expect(j.page.locator('.rl-drop-line'), 'the same line as the sidebar draws').toHaveCount(
      1,
    );
    await j.shot('file-drag-line');
    await content.dispatchEvent('drop', { dataTransfer: data, clientX: at.x, clientY: at.y });
    await expect(j.page.locator('.rl-drop-line')).toHaveCount(0);
    await expect(j.page.locator('.cm-content img:not(.cm-widgetBuffer)').first()).toBeVisible();
    await j.shot('file-dropped');
    const text = await j.text();
    // Both paragraphs are whole, and the link is a block of its own between or around them.
    expect(text).toContain('First paragraph of the plan.');
    expect(text).toContain('Second paragraph, after a gap.');
    expect(text).toMatch(/(^|\n\n)!\[\]\([^)]*red[^)]*\.png\)(\n\n|\n?$)/);
  });

  // #2193: a change to the document during the drag (a collaborator's edit, a save writing another
  // drop's link) moves the blocks under a pointer that stays still; the line goes with the gap the
  // pointer is nearest now, as a new move of the pointer would put it, and not where it was.
  test('moves the line with the gaps when the document changes under a still pointer', async ({
    start,
  }) => {
    const doc = ['One.', '', 'Two.', '', 'Three.', '', 'Four.', '', 'Five.', ''].join('\n');
    const j = await start({ doc, tracking: false, view: 'clean' });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const data = await j.page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['x'], 'red.png', { type: 'image/png' }));
      return transfer;
    });
    const content = j.page.locator('.cm-content');
    await j.settle();
    const three = await j.pointOf('Three.');
    const at = { clientX: three.x, clientY: three.y };
    await content.dispatchEvent('dragover', { dataTransfer: data, ...at });
    const line = j.page.locator('.rl-drop-line');
    await expect(line).toHaveCount(1);
    const before = await line.evaluate((el) => el.getBoundingClientRect().top);
    // A heading and a paragraph come in above, by an edit that is no one's pointer.
    await j.page.evaluate(() =>
      window.__redlines!.editor.view.dispatch({
        changes: {
          from: 0,
          insert: '# A heading that came in\n\nA paragraph that came in too.\n\n',
        },
      }),
    );
    await j.settle();
    const followed = await line.evaluate((el) => el.getBoundingClientRect().top);
    // Where a new move of the pointer, at the same place, puts it.
    await content.dispatchEvent('dragover', { dataTransfer: data, ...at });
    await j.settle();
    const fresh = await line.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(followed - fresh), `was at ${before}`).toBeLessThanOrEqual(1);
    expect(Math.abs(before - fresh)).toBeGreaterThan(2);
    await content.dispatchEvent('dragleave', { dataTransfer: data, ...at });
  });

  test('moves the line with the gaps when the page scrolls under a still pointer', async ({
    start,
  }) => {
    const doc = Array.from({ length: 80 }, (_, i) => `Paragraph number ${i}.\n`).join('\n');
    const j = await start({ doc, tracking: false, view: 'clean' });
    await j.press('Meta+s');
    await j.press('Control+Meta+s');
    const data = await j.page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['x'], 'red.png', { type: 'image/png' }));
      return transfer;
    });
    const content = j.page.locator('.cm-content');
    await j.settle();
    const five = await j.pointOf('Paragraph number 5.');
    const at = { clientX: five.x, clientY: five.y };
    await content.dispatchEvent('dragover', { dataTransfer: data, ...at });
    const line = j.page.locator('.rl-drop-line');
    await expect(line).toHaveCount(1);
    const before = await line.evaluate((el) => el.getBoundingClientRect().top);
    // A wheel's scroll, with no move of the pointer: the scroller that holds the editor.
    const scrolled = await j.page.evaluate(() => {
      let scroller: Element | null = window.__redlines!.editor.view.contentDOM;
      while (
        scroller &&
        !(
          scroller.scrollHeight > scroller.clientHeight + 50 &&
          /auto|scroll/.test(getComputedStyle(scroller).overflowY)
        )
      ) {
        scroller = scroller.parentElement;
      }
      if (!scroller) return 0;
      const was = scroller.scrollTop;
      scroller.scrollTop += 200;
      return scroller.scrollTop - was;
    });
    expect(scrolled).toBeGreaterThan(100);
    await j.settle();
    const followed = await line.evaluate((el) => el.getBoundingClientRect().top);
    await content.dispatchEvent('dragover', { dataTransfer: data, ...at });
    await j.settle();
    const fresh = await line.evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(followed - fresh), `was at ${before}`).toBeLessThanOrEqual(1);
    await content.dispatchEvent('dragleave', { dataTransfer: data, ...at });
  });
});
