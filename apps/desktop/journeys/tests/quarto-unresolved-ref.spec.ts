// A cross-reference whose target is not in the file (#1531) is drawn as Quarto prints it: in bold,
// with a question mark before the label, `?@sec-methods`, and its card says that the target is not in
// this file. A part of a document that is opened by itself has the targets of the document that
// includes it nowhere, and draws no bare `@` token.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '## Results',
  '',
  'These follow the method in @sec-methods and the sketch in @fig-sketch, and the figure of this part, @fig-own.',
  '',
  '![A pencil sketch of the red caret](sketch.png){#fig-own}',
  '',
  'The last line of the part.',
  '',
].join('\n');

test.describe('a cross-reference with no target in the file @blocks', () => {
  for (const view of ['redlines', 'clean', 'simple'] as const) {
    test(`reads as Quarto prints it, in ${view}`, async ({ start }) => {
      const j = await start({ doc: DOC, file: '_results.qmd', tracking: false, view });
      await j.caretAfter('The last line');
      await j.shot(`quarto-unresolved-ref-${view}`);
      const found = await j.page.evaluate(() => {
        const missing = [...document.querySelectorAll<HTMLElement>('.rl-xref-missing')];
        return {
          texts: missing.map((el) => el.textContent),
          weights: missing.map((el) =>
            Number(getComputedStyle(el.querySelector('strong')!).fontWeight),
          ),
          resolved: [
            ...document.querySelectorAll<HTMLElement>('.rl-xref:not(.rl-xref-missing)'),
          ].map((el) => el.textContent),
          // The page's text: a bare `@` token is raw markup.
          bare: /(?<!\?)@(?:sec|fig)-/.test(
            document.querySelector('.cm-content')!.textContent ?? '',
          ),
        };
      });
      expect(found.texts, 'the references with no target').toEqual([
        '?@sec-methods',
        '?@fig-sketch',
      ]);
      for (const weight of found.weights)
        expect(weight, 'printed in bold').toBeGreaterThanOrEqual(600);
      // The one whose target is in the part is a chip, as before.
      expect(found.resolved).toEqual(['Figure 1']);
      expect(found.bare, 'no bare token is left in the text').toBe(false);
    });
  }

  test('says on hover that the target is not in this file', async ({ start }) => {
    const j = await start({ doc: DOC, file: '_results.qmd', tracking: false, view: 'redlines' });
    await j.caretAfter('The last line');
    await j.hover(j.page.locator('.rl-xref-missing').first());
    const card = j.page.locator('.rl-xref-card');
    await expect(card).toBeVisible();
    await expect(card).toHaveText('The target “sec-methods” isn’t in this file.');
    await j.shot('quarto-unresolved-ref-card');
  });
});
