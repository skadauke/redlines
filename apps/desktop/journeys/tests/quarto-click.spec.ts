// A click on a heading's attributes, a div's chip or a typeset formula puts the caret in its source,
// which then shows, as it does when the caret arrives by the keys (#1356); a click away draws it
// again. The press is a real one, through WebKit's layout.

import { expect, test } from '../src/journey.ts';

const QMD = [
  '---',
  'title: "Clicks"',
  '---',
  '',
  '# Introduction {#sec-intro}',
  '',
  'Energy is $E = mc^2$ here.',
  '',
  '::: {.columns}',
  '::: {.column width="50%"}',
  'Left.',
  ':::',
  ':::',
  '',
  '$$',
  '\\sum_i a_i',
  '$$',
  '',
  'The end.',
  '',
].join('\n');

test.describe('a click on Quarto syntax that is drawn @blocks', () => {
  for (const tracking of [false, true]) {
    test(`puts the caret in its source, with Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: QMD, file: 'clicks.qmd', tracking });
      await j.caretAfter('The end.');
      const content = j.page.locator('.cm-content');

      // A heading's attributes: the start of what the braces hold.
      await j.page.locator('.rl-attr-chip', { hasText: '#sec-intro' }).click();
      expect((await j.caret()).head).toBe(QMD.indexOf('#sec-intro'));
      await expect(content).toContainText('{#sec-intro}');
      if (!tracking) await j.shotWithCaret('quarto-click-heading');

      // An inline formula: after its dollar.
      await j.page.locator('.rl-math').first().click();
      expect((await j.caret()).head).toBe(QMD.indexOf('E = mc^2'));
      await expect(content).toContainText('$E = mc^2$');
      // The heading's chip is drawn again, now that the caret has left it.
      await expect(j.page.locator('.rl-attr-chip', { hasText: '#sec-intro' })).toBeVisible();

      // A div's chip: the start of its name in the fence.
      await j.page.locator('.rl-div-chip', { hasText: /^columns$/ }).click();
      expect((await j.caret()).head).toBe(QMD.indexOf('columns}'));
      await expect(content).toContainText('::: {.columns}');
      if (!tracking) await j.shotWithCaret('quarto-click-div');

      // A display formula across lines: the start of its TeX.
      await j.page.locator('.rl-math-block').click();
      expect((await j.caret()).head).toBe(QMD.indexOf('\\sum'));
      await expect(content).toContainText('\\sum_i a_i');
      if (!tracking) await j.shotWithCaret('quarto-click-display');

      // A click away draws it all again, and the clicks changed nothing.
      await j.click('The end.');
      await expect(j.page.locator('.rl-math')).toHaveCount(2);
      await expect(j.page.locator('.rl-div-chip', { hasText: /^columns$/ })).toBeVisible();
      expect(await j.cmText()).toBe(QMD);
      if (!tracking) await j.shot('quarto-click-away');
    });
  }

  test('a drag from one selects from its source into the next paragraph', async ({ start }) => {
    const j = await start({ doc: QMD, file: 'clicks.qmd', tracking: false });
    const drags = [
      { from: '.rl-attr-chip', at: QMD.indexOf('#sec-intro'), to: 'Energy is' },
      { from: '.rl-math >> nth=0', at: QMD.indexOf('E = mc^2'), to: 'Left.' },
      { from: '.rl-div-chip >> nth=0', at: QMD.indexOf('columns}'), to: 'Left.' },
    ];
    for (const { from, at, to } of drags) {
      await j.caretAfter('The end.');
      const box = (await j.page.locator(from).boundingBox())!;
      await j.page.mouse.move(box.x + 4, box.y + box.height / 2);
      await j.page.mouse.down();
      // The source shows as the press lands; the drag then reaches into the next paragraph.
      const target = await j.pointOf(to, 'end');
      await j.page.mouse.move(target.x, target.y, { steps: 8 });
      await j.page.mouse.up();
      const caret = await j.caret();
      expect(caret.anchor, from).toBe(at);
      expect(caret.head, from).toBe(QMD.indexOf(to) + to.length);
      if (from === '.rl-attr-chip') await j.shot('quarto-drag-heading');
    }
    expect(await j.cmText()).toBe(QMD);
  });

  test('inline math in a Markdown file takes the click too', async ({ start }) => {
    const doc = 'Euler: $e^{i\\pi}+1=0$, the identity.\n\nAfter.\n';
    const j = await start({ doc, file: 'euler.md', tracking: false });
    await j.caretAfter('After.');
    await j.page.locator('.rl-math').click();
    expect((await j.caret()).head).toBe(doc.indexOf('e^{i'));
    await expect(j.page.locator('.cm-content')).toContainText('$e^{i\\pi}+1=0$');
    await j.shotWithCaret('quarto-click-md-math');
  });
});
