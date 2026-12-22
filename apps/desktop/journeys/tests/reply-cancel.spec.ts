// A reply typed and cancelled is gone (#2228): opening another file asks nothing. A reply still
// being written, or put away with Escape, is asked about before another file takes its place.

import { expect, test, type Journey } from '../src/journey.ts';

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c2dk:',
  '    by: bo',
  '    at: 2026-11-27T09:41Z',
  '    text: |-',
  '      Which importer is this?',
  '-->',
].join('\n');

const DOC = `The <!--cmt c2dk-->importer<!--/c2dk--> ships in April.\n\nA second paragraph.\n\n${LEDGER}\n`;
const OTHER = '# Other\n\nAnother file.\n';

const note = (j: Journey) => j.page.locator('.rl-note').first();

/** Opens the thread's reply box and types in it. */
async function writeReply(j: Journey, text: string): Promise<void> {
  if (await j.page.locator('.rl-rail-compact').count()) {
    await j.page.locator('.rl-note-dot').first().click();
  }
  await note(j).hover();
  await note(j).getByRole('button', { name: 'Reply' }).click();
  const box = note(j).locator('textarea');
  await expect(box).toBeFocused();
  await box.pressSequentially(text);
}

/** Opens another file as the sidebar would; the questions it asked, each answered Cancel. */
async function openOther(j: Journey, path: string): Promise<string[]> {
  const asked: string[] = [];
  const answer = (dialog: { message(): string; dismiss(): Promise<void> }) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  };
  j.page.on('dialog', answer);
  await j.page.evaluate(([file, body]) => window.__redlines!.openFile(file!, body!), [path, OTHER]);
  await j.settle();
  j.page.off('dialog', answer);
  return asked;
}

test.describe('a reply cancelled @review', () => {
  test('is thrown away: another file opens with no question (#2228)', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'review.md', tracking: false, view: 'redlines' });
    await writeReply(j, 'The new one.');
    await j.shot('reply-written');
    await note(j).getByRole('button', { name: 'Cancel' }).click();
    // Reply opens an empty box: the draft is gone, not put away.
    await note(j).hover();
    await note(j).getByRole('button', { name: 'Reply' }).click();
    await expect(note(j).locator('textarea')).toHaveValue('');
    await note(j).getByRole('button', { name: 'Cancel' }).click();
    expect(await openOther(j, 'other.md')).toEqual([]);
    expect(await j.text()).toBe(OTHER);
  });

  test('is asked about while written, and when put away with Escape', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'review.md', tracking: false, view: 'redlines' });
    await writeReply(j, 'The new one.');
    // The box still open: asked, and Cancel keeps the document and the draft.
    expect(await openOther(j, 'other.md')).toHaveLength(1);
    await expect(note(j).locator('textarea')).toHaveValue('The new one.');
    // Put away with Escape: still a draft, still asked about.
    await note(j).locator('textarea').press('Escape');
    expect(await openOther(j, 'other.md')).toHaveLength(1);
    expect(await j.text()).toBe(DOC);
  });
});
