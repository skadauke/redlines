// A file that opens has its caret at the start of its first block's text (#2229): typing at once
// goes into the heading, the quote or the item, not in front of its `#`, `>` or `-`. Back puts a
// file's caret where it was left, and nothing scrolls.

import { expect, test, type Journey } from '../src/journey.ts';

const HEADING = '# Redlines design\n\nThe first paragraph.\n';
const QUOTE = '> > Quoted twice.\n\nAfter.\n';
const ITEM = '- One\n- Two\n';
const ALERT = '> [!NOTE]\n> Read this first.\n\nAfter.\n';
const RULE = '***\n\n## Heading\n';

const open = (j: Journey, path: string, text: string) =>
  j.page.evaluate(([file, body]) => window.__redlines!.openFile(file!, body!), [path, text]);

const scrolled = (j: Journey) =>
  j.page.evaluate(() => document.querySelector('.rl-scroller')!.scrollTop);

test.describe('the caret of a file that opens @files', () => {
  test('typing at once goes into the heading (#2229)', async ({ start }) => {
    const j = await start({ doc: HEADING, file: 'design.md', tracking: false });
    expect((await j.caret()).head).toBe('# '.length);
    await j.shotWithCaret('heading-opened');
    await j.type('Hi ');
    expect(await j.text()).toBe('# Hi Redlines design\n\nThe first paragraph.\n');
    await j.settle();
    expect(await scrolled(j)).toBe(0);
    await j.shotWithCaret('heading-typed');
  });

  test('with Track Changes on, what is typed is an insertion in the heading', async ({ start }) => {
    const j = await start({ doc: HEADING, file: 'design.md', tracking: true });
    await j.type('Hi ');
    const text = await j.text();
    expect(text).toMatch(/^# <!--ins [a-z0-9]{4}-->Hi <!--\/[a-z0-9]{4}-->Redlines design\n/);
    expect(text).not.toContain('<!--sub');
  });

  test('a quote in a quote and a list item, opened from the sidebar', async ({ start }) => {
    const j = await start({ doc: HEADING, file: 'design.md', tracking: false });
    await open(j, 'quote.md', QUOTE);
    await j.page.evaluate(() => window.__redlines!.editor.view.focus());
    await j.type('X');
    expect(await j.text()).toBe('> > XQuoted twice.\n\nAfter.\n');
    // Saved, so that the next file opens with no question.
    await j.press('Meta+s');
    await expect
      .poll(() => j.page.evaluate(() => window.__redlines!.controller.state.dirty))
      .toBe(false);
    await open(j, 'item.md', ITEM);
    await j.page.evaluate(() => window.__redlines!.editor.view.focus());
    await j.type('X');
    expect(await j.text()).toBe('- XOne\n- Two\n');
    await j.settle();
    expect(await scrolled(j)).toBe(0);
  });

  test('Back puts the caret where the file was left', async ({ start }) => {
    const j = await start({ doc: HEADING, file: 'design.md', tracking: false });
    await j.caretAfter('first');
    const left = (await j.caret()).head;
    await open(j, 'item.md', ITEM);
    expect((await j.caret()).head).toBe('- '.length);
    await j.press('Control+Meta+ArrowLeft');
    await expect.poll(() => j.text()).toBe(HEADING);
    expect((await j.caret()).head).toBe(left);
  });

  // #2257: an alert opens with the caret at its text, under `[!NOTE]`, and stays an alert.
  test('typing at once goes into an alert’s text, and it stays an alert', async ({ start }) => {
    const j = await start({ doc: ALERT, file: 'alert.md', tracking: false });
    expect((await j.caret()).head).toBe('> [!NOTE]\n> '.length);
    await j.shotWithCaret('alert-opened');
    await j.type('Hi ');
    expect(await j.text()).toBe('> [!NOTE]\n> Hi Read this first.\n\nAfter.\n');
    // Drawn as an alert still: its head is the title, not `[!NOTE]` as text.
    await expect(j.content.getByText('[!NOTE]')).toHaveCount(0);
    await j.shotWithCaret('alert-typed');
  });

  test('with Track Changes on, an alert’s text takes what is typed, and it stays an alert', async ({
    start,
  }) => {
    const j = await start({ doc: ALERT, file: 'alert.md', tracking: true });
    await j.type('Hi ');
    const text = await j.text();
    expect(text).toMatch(/^> \[!NOTE\]/);
    expect(text).toContain('Hi ');
    expect(text).not.toMatch(/<!--sub [a-z0-9]{4} >/);
  });

  test('a rule first: the caret opens at the heading after it', async ({ start }) => {
    const j = await start({ doc: RULE, file: 'rule.md', tracking: false });
    expect((await j.caret()).head).toBe('***\n\n## '.length);
    await j.type('Hi ');
    expect(await j.text()).toBe('***\n\n## Hi Heading\n');
  });
});
