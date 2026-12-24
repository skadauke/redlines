// The alert for an edit that can't be tracked (R6, #497, #1601): typing in front matter, in Raw, or
// anywhere no mark and no unit holds the edit (a `:::` line), with Track Changes on, asks first, in a
// sheet whose title says what can't be tracked, and the edit waits for the answer. Return is Cancel;
// Make Edit makes the edit without a mark. The sheet is the one interruption the app makes.

import { expect, test } from '../src/journey.ts';

const FRONT = '---\ntitle: Notes\n---\n';

/** A ledger in which Bo Chen made the mark `k3x9`. */
const BO = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  k3x9: {by: bo, at: 2026-11-29T09:02Z}',
  '-->',
  '',
].join('\n');
const DOC = `${FRONT}\nFirst words, then more.\n`;

// Columns whose last holds a callout: no replacement holds an edit of a column's fence (#1601).
const COLUMNS =
  '::: {.columns}\n::: {.column width="30%"}\nLeft words.\n:::\n::: {.column width="30%"}\nMiddle words.\n:::\n::: {.column}\n::: {.callout-note}\n## In a column\n\nA callout.\n:::\n:::\n:::\n';

test.describe('the alert for an edit that can’t be tracked @views', () => {
  test('front matter asks first, Return cancels, and Make Edit makes it without a mark', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.caretAfter('title: Notes');
    await j.type('X');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(
      "Changes in front matter can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet).toContainText('Other tools read this block as data');
    // The edit waits: the file is as it was while the sheet is up.
    expect(await j.text()).toBe(DOC);
    await j.shot('sheet-front-matter');

    // Return is Cancel, once the sheet answers keys: one pressed as it opens is meant for the text
    // (`untracked-sheet.ts`), and a fast run reached it before.
    await expect(sheet).toHaveAttribute('data-ready', '');
    await j.press('Enter');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC);

    await j.type('X');
    await expect(sheet).toBeVisible();
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC.replace('Notes', 'NotesX'));
  });

  test('with Track Changes off, an edit beside pending changes asks to accept them', async ({
    start,
  }) => {
    const doc = 'First <!--ins k3x9-->new words<!--/k3x9--> here.\n\nSecond paragraph.\n';
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.caretAfter('First <!--ins k3x9-->new');
    await j.type('X');
    const sheet = j.page.locator('.rl-sheet');
    // Nobody is named for the insertion in the file: the question says so (#1601).
    await expect(sheet).toContainText(
      'This edit would accept a pending change whose author is unknown in this paragraph. Make the edit?',
    );
    // No detail line and no "Don't ask again": it decides other people's changes, every time.
    await expect(sheet.getByRole('checkbox')).toHaveCount(0);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-pending');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe('First newX words here.\n\nSecond paragraph.\n');
  });

  test('with Track Changes off, a heading typed after Bo’s line break asks to accept it', async ({
    start,
  }) => {
    // Bo's line break ends the paragraph before: it is next to the edit, not in it (#107, #1601).
    const doc = `alpha <!--split k3x9-->\n\nbeta\n${BO}`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.caretBefore('beta');
    await j.type('# ');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText(
      "Making this edit accepts Bo Chen's 1 pending change next to this paragraph. Make the edit?",
    );
    await j.shot('sheet-accept-next-to');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect((await j.text()).startsWith('alpha \n\n# beta\n')).toBe(true);
  });

  test('with Track Changes off, Bold on Bo’s pending sentence asks to accept it and bold', async ({
    start,
  }) => {
    // A format on text of another person's insertion asks as a key does, with the format's name;
    // it was refused (#2080).
    const doc = `The ferry leaves at noon.<!--ins k3x9--> Bo adds that it waits for the mail.<!--/k3x9-->\n\nNext.\n${BO}`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.selectText('Bo adds that it waits for the mail.');
    await j.press('Meta+b');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText(
      "Making this edit accepts Bo Chen's 1 pending change in this paragraph. Make the text bold?",
    );
    await expect(sheet.getByRole('checkbox')).toHaveCount(0);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-format');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(
      'The ferry leaves at noon. **Bo adds that it waits for the mail.**\n\nNext.\n',
    );
  });

  test('with Track Changes off, Delete before an item of Bo’s deletion asks to accept it', async ({
    start,
  }) => {
    // The key's own plan is refused while the deletion is pending (#1601).
    const doc = `- one\n- <!--del k3x9 x-->\n- two\n${BO}`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    await j.caretAfter('- one');
    await j.press('Delete');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText(
      "Making this edit accepts Bo Chen's 1 pending change next to this list item. Make the edit?",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-key');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe('- one\n- two\n');
  });

  test('with Track Changes on, Backspace at a file’s first item asks to accept Bo’s split (#1862)', async ({
    start,
  }) => {
    // The key's plan isn't refused, but Track Changes can't write it with the split there: it asked
    // to make the edit without tracking, where the numbered list asked to accept the split.
    const doc = `- one<!--split k3x9-->\n- two\n${BO}`;
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretBefore('one');
    await j.press('Backspace');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText(
      "Making this edit accepts Bo Chen's 1 pending change in this list item. Make the edit?",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-first-item');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    // Bo's split accepted, and the bullet's removal tracked as Ada's.
    const text = await j.text();
    expect(text).not.toContain('split k3x9');
    expect(text).toMatch(/^<!--del [a-z2-9]{4} - -->\n\none\n- two\n/);
    await j.shotWithCaret('first-item-out-tracked');
  });

  test('with Track Changes on, a key that takes in Bo’s line break asks to accept it', async ({
    start,
  }) => {
    const doc = `- one<!--split k3x9-->\n  - x\n${BO}`;
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('  - x');
    await j.press('Backspace');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText(
      "This edit would take in Bo Chen's pending line break. Accept it and make the edit?",
    );
    // Never "without tracking": the edit is tracked after Bo's line break is accepted.
    await expect(sheet.getByRole('checkbox')).toHaveCount(0);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-accept-tracked');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).toMatch(/^- one<!--del [a-z2-9]{4} \\n {2}- x-->\n/);
  });

  test('a ::: line that no unit holds asks in its own words, once for a word', async ({
    start,
  }) => {
    const j = await start({ doc: COLUMNS, file: 'columns.qmd', tracking: true, view: 'redlines' });
    await j.caretAfter('width="3');
    await j.type('5');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "Changes on a ::: line can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet.locator('.rl-sheet-detail')).toHaveText(
      'Without tracking, the edit leaves no change to accept or reject.',
    );
    await expect(sheet.getByRole('checkbox')).toHaveCount(1);
    // The edit waits: the file is as it was while the sheet is up.
    expect(await j.text()).toBe(COLUMNS);
    await j.shot('sheet-div-fence');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    // The next key of the word is made at once, in the same run.
    await j.type('5');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(COLUMNS.replace('width="30%"', 'width="3550%"'));
  });

  test('a key that Track Changes refuses asks, and makes what it does untracked', async ({
    start,
  }) => {
    // Backspace in front of a quote in a quote, on the file's first line, takes its quote mark
    // out: tracked, the format has no place for the mark in front of it. (The first numbered item
    // above `2.` was the example, which the list's replacement now holds, #1754.)
    const doc = '> > One\n> > Two\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretBefore('One');
    await j.press('Backspace');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "Taking out a bullet or quote mark on the first line of the file can't be tracked. Make the edit without tracking?",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-key');
    await j.page.waitForTimeout(200);
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    expect(await j.text()).not.toBe(doc);
    expect(await j.text()).not.toContain('<!--');
  });

  test('a table operation that no tracked write holds asks the same question', async ({
    start,
  }) => {
    // An unclosed `<!--` in the header: no mark can be written in the table, tracked or widened.
    const doc = '| A | B <!-- x |\n| - | - |\n| a1 | b1 |\n';
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.caretAfter('a1');
    expect(await j.menu('Align Center')).toBe(true);
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "This change to the table can't be tracked. Make the edit without tracking?",
    );
    await expect(sheet.locator('.rl-sheet-detail')).toHaveText(
      'Without tracking, the edit leaves no change to accept or reject.',
    );
    await expect(sheet.getByRole('checkbox')).toHaveCount(1);
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-table');
  });

  test('Bold beside a pending change is tracked beside it, his insertion outside (#2488)', async ({
    start,
  }) => {
    // Bo's insertion in the emphasis next to the word. Until #2493 no tracked write held Ada's bold
    // there and this asked to make it untracked; now the fine form writes her bold beside his
    // change, his insertion byte for byte as it was and in no payload (the format's pinned form,
    // `inline-beside-theirs.test.ts`: `Bo <his> <!--fmt k3x9 +bold-->**and**<!--/k3x9--> y.`).
    const his = '*delt<!--ins k3x9-->qq<!--/k3x9-->a*';
    const doc = `> ~~lemon~~ ${his} _charm_\n\n${BO}`;
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.selectText('charm');
    expect(await j.menu('Bold')).toBe(true);
    // Two cards: a click on his insertion opens his, a click on her bold opens hers.
    const card = j.page.locator('.cm-tooltip .rl-card');
    for (const [change, words] of [
      ['.rl-ins', /^Bo Chen\n[^]*Inserted “qq”$/],
      ['.rl-fmt', /^Ada\n[^]*Formatted: Bold$/],
    ] as const) {
      const box = (await j.page.locator(change).first().boundingBox())!;
      await j.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(card).toBeVisible({ timeout: 3000 });
      expect(await card.innerText()).toMatch(words);
      await j.page.keyboard.press('Escape');
      await expect(card).toBeHidden();
    }
    await expect(j.page.locator('.rl-sheet')).toHaveCount(0);
    const text = await j.text();
    const id = /<!--fmt ([a-z0-9]+) \+bold-->/.exec(text)?.[1] ?? '';
    expect(text.split('\n\n<!-- redlines')[0]).toBe(
      `> ~~lemon~~ ${his} <!--fmt ${id} +bold-->**_charm_**<!--/${id}-->`,
    );
    expect(text).toContain('  k3x9: {by: bo, at: 2026-11-29T09:02Z}\n');
    expect(text).toMatch(new RegExp(`\\n  ${id}: \\{by: ada, at: `));
    await j.shot('sheet-format-tracked');
  });

  test('Bold that no tracked write holds beside his change asks, and names him', async ({
    start,
  }) => {
    // Bold on the word in front of Bo's inserted backslash: tracked, the syntax would nest with his
    // insertion (#2493's `TAKES_IN` row); without tracking, his change stays pending.
    const doc = `a and<!--ins k3x9-->\\<!--/k3x9--> y.\n\n${BO}`;
    const j = await start({ doc, tracking: true, view: 'redlines' });
    await j.selectText('and');
    expect(await j.menu('Bold')).toBe(true);
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet.locator('.rl-sheet-title')).toHaveText(
      "This change can't be tracked apart from Bo Chen's pending change next to it. Make the edit without tracking?",
    );
    await expect(sheet.locator('.rl-sheet-detail')).toContainText(
      "Bo Chen's change stays as it is.",
    );
    expect(await j.text()).toBe(doc);
    await j.shot('sheet-format');
    await expect(sheet).toHaveAttribute('data-ready', '');
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    const body = (await j.text()).split('\n\n<!-- redlines')[0]!;
    expect(body).toContain('<!--ins k3x9-->\\<!--/k3x9-->');
    expect(body.replace(/<!--[^]*?-->/g, '')).toContain('**and**');
  });

  test('Plain asks once for a word, and the answer holds for the run', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'raw' });
    await j.caretAfter('then more');
    await j.type('a');
    const sheet = j.page.locator('.rl-sheet');
    await expect(sheet).toContainText("Changes in Plain can't be tracked.");
    await expect(sheet).toContainText("Plain shows the file's own text");
    await j.shot('sheet-raw');
    await expect(sheet).toHaveAttribute('data-ready', '');
    await sheet.getByRole('button', { name: 'Make Edit' }).click();
    await expect(sheet).toBeHidden();
    await j.type('bc');
    await expect(sheet).toBeHidden();
    expect(await j.text()).toBe(DOC.replace('then more', 'then moreabc'));
  });
});
