// Resting the pointer on a reference to a table shows a card with the table's caption and its first
// rows, as a figure's reference shows its picture and an equation's its formula (#1584), and
// ⌘-click goes to the table.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Owners {#sec-owners}',
  '',
  'Who owns what is in @tbl-owners, and a short one is @tbl-small.',
  '',
  '| Milestone | Owner | Due |',
  '|:----------|------:|-----|',
  '| Review    | Ada   | Mon |',
  '| **Beta**  | Bo    | Tue |',
  '| Ship      | Cy    | Wed |',
  '| Retro     | Di    | Thu |',
  '| Party     | Ed    | Fri |',
  '',
  ': Who owns *what* {#tbl-owners}',
  '',
  '| Key | Value |',
  '|-----|-------|',
  '| a   | 1     |',
  '',
  ': A short one {#tbl-small}',
  '',
  'After the tables.',
  '',
].join('\n');

test.describe('quarto table cards @blocks', () => {
  test('a reference to a table shows its caption and first rows, and ⌘-click goes there', async ({
    start,
    page,
  }) => {
    const j = await start({ doc: DOC, file: 'owners.qmd', tracking: false, view: 'redlines' });
    await j.caretAtEnd();
    const card = page.locator('.rl-xref-card');
    await j.hover(page.locator('.rl-xref', { hasText: 'Table 1' }));
    await expect(card).toBeVisible();
    await expect(card.locator('.rl-xref-card-title')).toHaveText('Table 1: Who owns what');
    // The header and the first three rows, and what is left out.
    const rows = await card
      .locator('.rl-xref-card-table tr')
      .evaluateAll((trs) => trs.map((tr) => [...tr.children].map((cell) => cell.textContent)));
    expect(rows).toEqual([
      ['Milestone', 'Owner', 'Due'],
      ['Review', 'Ada', 'Mon'],
      ['Beta', 'Bo', 'Tue'],
      ['Ship', 'Cy', 'Wed'],
    ]);
    await expect(card.locator('.rl-xref-card-more')).toHaveText('… 2 more rows');
    // The card is in the card look, in the interface's sizes, and fits on the page.
    const look = await card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const cell = el.querySelector('td')!;
      const head = el.querySelector('th')!;
      return {
        inside: box.left >= 0 && box.right <= window.innerWidth && box.top >= 0,
        cell: parseFloat(getComputedStyle(cell).fontSize),
        head: parseFloat(getComputedStyle(head).fontWeight),
      };
    });
    expect(look.inside).toBe(true);
    expect(look.cell, 'the cells are at least the small interface size').toBeGreaterThanOrEqual(12);
    expect(look.head).toBeGreaterThanOrEqual(600);
    await j.shot('quarto-table-card');
    // A short table whole, with nothing said of more.
    await j.hover(page.locator('.rl-xref', { hasText: 'Table 2' }));
    await expect(card.locator('.rl-xref-card-title')).toHaveText('Table 2: A short one');
    await expect(card.locator('.rl-xref-card-table tr')).toHaveCount(2);
    await expect(card.locator('.rl-xref-card-more')).toHaveCount(0);
    await j.shot('quarto-table-card-short');
    // ⌘-click goes to the table.
    await page.locator('.rl-xref', { hasText: 'Table 1' }).click({ modifiers: ['Meta'] });
    expect((await j.caret()).lineText).toBe('| Milestone | Owner | Due |');
    expect(await j.cmText()).toBe(DOC);
  });

  test('a card shows each cell as the table draws it (#1679)', async ({ start, page }) => {
    const doc = [
      'The fields are in @tbl-fields.',
      '',
      '| Field | Note |',
      '|-------|------|',
      '| patient_id | \\*lit\\* |',
      '| `a\\|b` | $$z$$ |',
      '| [x [y]](u (v)) | snake_case_name |',
      '',
      ': The fields {#tbl-fields}',
      '',
      'After the table.',
      '',
    ].join('\n');
    const j = await start({ doc, file: 'fields.qmd', tracking: false, view: 'redlines' });
    await j.caretAtEnd();
    // The table itself draws the same: the pipe in code with no backslash, the link as a link (#1738).
    await j.shot('quarto-table-cells-drawn');
    await expect(page.locator('.rl-tc .rl-code', { hasText: 'a|b' })).toBeVisible();
    await expect(page.locator('.rl-tc .rl-link', { hasText: 'x [y]' })).toBeVisible();
    const card = page.locator('.rl-xref-card');
    await j.hover(page.locator('.rl-xref', { hasText: 'Table 1' }));
    await expect(card).toBeVisible();
    const rows = await card
      .locator('.rl-xref-card-table tr')
      .evaluateAll((trs) => trs.map((tr) => [...tr.children].map((cell) => cell.textContent)));
    expect(rows).toEqual([
      ['Field', 'Note'],
      ['patient_id', '*lit*'],
      ['a|b', 'z'],
      ['x [y]', 'snake_case_name'],
    ]);
    await j.shot('quarto-table-card-cells');
  });
});
