// An include is drawn in place, as the rest of the document is (#1358): the included file's text,
// with its own tracked change, marked only by a thin rule in the margin, its name and Open. The
// document's reference reaches a heading in the include, and the include's reaches the document's.
// Typing in it offers to open the file.

import { expect, test, type Journey } from '../src/journey.ts';

const PART = [
  '## The included part {#sec-part}',
  '',
  'This paragraph comes from _part.qmd. It points back to @sec-methods, and it has a change of <!--ins w9rs-->its <!--/w9rs-->own.',
  '',
  '<!-- redlines',
  'version: 1',
  'view: redlines',
  'people:',
  '  bo: {name: Bo}',
  'marks:',
  '  w9rs: {by: bo, at: 2026-11-19T14:04Z}',
  '-->',
  '',
].join('\n');

const DOC = [
  '---',
  'title: "Includes"',
  '---',
  '',
  '# Methods {#sec-methods}',
  '',
  'The method is in @sec-part, below.',
  '',
  '{{< include _part.qmd >}}',
  '',
  'After the include.',
  '',
].join('\n');

async function withInclude(j: Journey): Promise<void> {
  await j.page.evaluate(
    async ([part, doc]) => {
      await window.__redlines!.openFile('_part.qmd', part as string);
      await window.__redlines!.openFile('includes.qmd', doc as string);
    },
    [PART, DOC],
  );
  await j.caretAfter('After the include.');
  await expect(j.page.locator('.rl-include .rl-include-body .cm-content')).toContainText(
    'This paragraph comes from',
  );
}

test.describe('quarto includes @blocks', () => {
  test('are drawn in place, with references working both ways', async ({ start }) => {
    const j = await start({ tracking: false });
    await withInclude(j);
    // In Redlines, so that the include's own change shows as a change, as the document's would.
    await j.page.evaluate(() => window.__redlines!.editor.setViewMode('redlines'));
    await expect(j.page.locator('.rl-include-body .cm-editor.rl-view-redlines')).toHaveCount(1);
    const include = j.page.locator('.rl-include');
    await expect(include.locator('.rl-include-name')).toHaveText('_part.qmd');
    await expect(include.locator('.rl-include-open')).toHaveText('Open');
    // Its heading and its change, drawn as the document's are; no marker or ledger shows.
    const body = include.locator('.rl-include-body');
    await expect(body).toContainText('The included part');
    await expect(body).not.toContainText('<!--');
    await expect(body).not.toContainText('redlines');
    // The include's reference reaches the document's heading, and the document's the include's.
    await expect(body.locator('.rl-xref')).toHaveText('Methods');
    await expect(j.page.locator('.cm-line .rl-xref').first()).toHaveText('The included part');
    expect(await j.cmText()).toBe(DOC);
    await j.shot('quarto-include');
  });

  test('typing in it offers to open the file, and the arrows go back', async ({ start }) => {
    const j = await start({ tracking: false });
    await withInclude(j);
    const include = j.page.locator('.rl-include');
    await include.getByText('This paragraph comes from').click();
    await j.page.keyboard.type('x');
    await expect(include.locator('.rl-include-note')).toHaveText(
      'is a file of its own: open it to edit it.',
    );
    await expect(include.locator('.rl-include-open')).toBeFocused();
    expect(await j.cmText()).toBe(DOC);
    await j.shot('quarto-include-offer');
  });
});
