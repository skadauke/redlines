// Cards stay near their text when there are many comments (#1377): a paragraph whose cards can't sit
// within a third of a screen of their text has them folded into one badge, in its first author's
// color, which opens them over the page; and a card that had to move has a faint line back to its
// text. The document has thirty comments in ten paragraphs (the shape of a long review; the words
// are made up), at the theme's size and at 200%.

import { expect, test, type Journey } from '../src/journey.ts';

const PARAGRAPHS = 10;
const PER_PARAGRAPH = 3;

// Mark ids have no vowels, `y`, `l`, `0` or `1` (format §2.3).
const LETTERS = 'bcdfghjkmnpqrstvwxz';
const DIGITS = '23456789';
const idOf = (n: number) =>
  `${LETTERS[n % LETTERS.length]}${DIGITS[(n * 3) % DIGITS.length]}${LETTERS[(n * 7 + 3) % LETTERS.length]}${DIGITS[(n * 5 + 1) % DIGITS.length]}`;

const WORDS = [
  ['importer', 'schema', 'table'],
  ['export', 'columns', 'headers'],
  ['report', 'totals', 'summary'],
  ['archive', 'backup', 'restore'],
  ['filter', 'search', 'results'],
  ['sync', 'conflict', 'merge'],
  ['login', 'session', 'token'],
  ['upload', 'preview', 'limit'],
  ['cache', 'refresh', 'expiry'],
  ['notice', 'schedule', 'delivery'],
];

const NOTES = [
  'Is this the new one or the old one?',
  'Please say what happens when the list is empty.',
  'I would keep this as it is.',
  'This reads better with an example.',
  'Which of the two does the guide mean?',
  'Can we show this earlier on the page?',
  'The name here differs from the name above.',
  'Add a sentence on what it costs.',
  'Is that still true after the last change?',
  'Shorter, please: this is the third time we say it.',
];

/** The thirty comments and the document they are in: three on each of ten paragraphs. */
function crowd(): { doc: string; ids: string[] } {
  const ids: string[] = [];
  const paragraphs: string[] = [];
  const ledger: string[] = [];
  for (let p = 0; p < PARAGRAPHS; p++) {
    const [first, second, third] = WORDS[p]!;
    const mark = (word: string, n: number) => {
      const id = idOf(n);
      ids.push(id);
      return `<!--cmt ${id}-->${word}<!--/${id}-->`;
    };
    const base = p * PER_PARAGRAPH;
    paragraphs.push(
      `The ${mark(first!, base)} handles every case we have seen so far, and the ${mark(second!, base + 1)} is checked before anything is written. What it leaves for the person to decide is shown in the ${mark(third!, base + 2)}, with the reason beside each item, so that the choice can be made without opening the file again.`,
    );
  }
  ids.forEach((id, n) => {
    const by = n % 3 === 0 ? 'bo' : n % 3 === 1 ? 'ada' : 'claude-ada';
    ledger.push(
      `  ${id}:`,
      `    by: ${by}`,
      '    at: 2026-11-27T09:41Z',
      ...(n % 4 === 0
        ? [
            '    replies:',
            '      - id: r5tw',
            '        by: ada',
            '        at: 2026-11-27T09:45Z',
            '        text: |-',
            '          Thanks, that helps.',
          ].map((line) => line.replace('r5tw', `r${idOf(n + 50)}`))
        : []),
      '    text: |-',
      `      ${NOTES[n % NOTES.length]}`,
    );
  });
  const head = [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    '  claude-ada: {name: Claude, agent: true, for: ada}',
    'comments:',
  ];
  return { doc: `${paragraphs.join('\n\n')}\n\n${[...head, ...ledger, '-->'].join('\n')}\n`, ids };
}

const { doc: DOC, ids: IDS } = crowd();

const cards = (j: Journey) => j.page.locator('.rl-rail:not(.rl-rail-compact) .rl-note');
const badges = (j: Journey) => j.page.locator('.rl-badge');

/** Where each comment's text is on the page, by its id: the line it starts on. */
async function textLines(j: Journey): Promise<Record<string, { top: number; bottom: number }>> {
  return j.page.evaluate((ids) => {
    const { view } = window.__redlines!.editor;
    const text = view.state.doc.toString();
    const found: Record<string, { top: number; bottom: number }> = {};
    for (const id of ids) {
      const pos = text.indexOf(`<!--cmt ${id}-->`) + `<!--cmt ${id}-->`.length;
      const box = view.coordsAtPos(pos);
      if (box) found[id] = { top: box.top, bottom: box.bottom };
    }
    return found;
  }, IDS);
}

/**
 * Opens the document with its comments in the markup view. At 200% the rail needs a wider window
 * than the journeys' (below that it is dots, as it always was), so the window is made as wide as a
 * person's would be at that size.
 */
async function openCrowd(j: Journey, textSize: number): Promise<void> {
  if (textSize > 1) await j.page.setViewportSize({ width: 2200, height: 1100 });
  await j.settle();
  await expect(cards(j).first()).toBeVisible();
}

test.describe('comment cards with many comments @views', () => {
  test('fold a crowded paragraph’s cards into a badge, and keep the others near their text', async ({
    start,
    textSize,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await openCrowd(j, textSize);
    // Some blocks fold, and some don't.
    const folded = await badges(j).count();
    expect(folded, 'a crowded page has badges').toBeGreaterThan(0);
    expect(folded, 'and not one for every paragraph').toBeLessThan(PARAGRAPHS);
    await j.shot('crowd-badges');
    // Each card in view is within a third of a screen of its text, and none lies on another.
    const lines = await textLines(j);
    const size = j.page.viewportSize() ?? { width: 1280, height: 800 };
    const shown = await cards(j).evaluateAll((els) =>
      els
        .filter((el) => getComputedStyle(el).visibility !== 'hidden')
        .map((el) => ({
          id: (el as HTMLElement).dataset['note'] ?? '',
          box: el.getBoundingClientRect(),
        })),
    );
    expect(shown.length).toBeGreaterThan(0);
    for (const { id, box } of shown) {
      const line = lines[id];
      if (!line || box.bottom < 0 || box.top > size.height) continue;
      expect(
        Math.abs(box.top - line.top),
        `the card of ${id} is near its text`,
      ).toBeLessThanOrEqual(size.height / 3 + 40);
    }
    const sorted = shown.filter(({ box }) => box.height > 0).sort((a, b) => a.box.top - b.box.top);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i]!.box.top, 'cards do not overlap').toBeGreaterThanOrEqual(
        sorted[i - 1]!.box.bottom - 1,
      );
    }
    // Scrolled down the page, the cards are near the text there too, as they were at its top.
    await j.page.evaluate(
      (by) => {
        document.querySelector('.rl-scroller')!.scrollTop += by;
      },
      Math.round(size.height * 0.8),
    );
    await j.settle();
    // The notes slide into place for a moment, and the lines wait for them.
    await expect(j.page.locator('.rl-rail-sliding')).toHaveCount(0);
    await j.shot('crowd-badges-scrolled');
  });

  test('open a badge’s cards over the page, and put them away', async ({ start, textSize }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await openCrowd(j, textSize);
    const badge = badges(j).first();
    await expect(badge).toBeVisible();
    const count = Number(await badge.textContent());
    expect(count).toBeGreaterThanOrEqual(2);
    await badge.click();
    await expect(j.page.locator('.rl-rail .rl-note-folded.rl-note-open')).toHaveCount(count);
    const open = j.page.locator('.rl-rail .rl-note-folded.rl-note-open');
    await expect(open.first()).toBeVisible();
    await j.shot('crowd-badge-open');
    await badge.click();
    await expect(j.page.locator('.rl-rail .rl-note-folded.rl-note-open')).toHaveCount(0);
    await expect(j.page.locator('.rl-rail .rl-note-folded').first()).toBeHidden();
  });

  test('open the block of the selected comment, whole, and draw a line for a moved card', async ({
    start,
    textSize,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await openCrowd(j, textSize);
    // The text of a comment in a folded block selects it.
    const hidden = await j.page
      .locator('.rl-rail .rl-note-folded')
      .first()
      .evaluate((el) => (el as HTMLElement).dataset['note'] ?? '');
    expect(hidden).not.toBe('');
    const word = await j.page.evaluate((id) => {
      const { view } = window.__redlines!.editor;
      const text = view.state.doc.toString();
      const at = text.indexOf(`<!--cmt ${id}-->`) + `<!--cmt ${id}-->`.length;
      return text.slice(at, text.indexOf('<!--/', at));
    }, hidden);
    await j.click(word);
    await expect(j.page.locator('.rl-rail .rl-note-folded.rl-note-open').first()).toBeVisible();
    const selected = j.page.locator(`.rl-rail .rl-note[data-note="${hidden}"]`);
    await expect(selected).toHaveClass(/rl-note-selected/);
    await expect(selected).not.toHaveClass(/rl-note-compact/);
    await expect(j.page.locator('.rl-badge-selected')).toHaveCount(1);
    await j.shot('crowd-selected-block');
    // A card that had to move has a line back to its text.
    expect(await j.page.locator('.rl-link').count(), 'a moved card has a line').toBeGreaterThan(0);
  });

  test('keep a block as cards while a reply is written in one of them, and fold it again after', async ({
    start,
    textSize,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await openCrowd(j, textSize);
    const badge = badges(j).first();
    const count = Number(await badge.textContent());
    await badge.click();
    const open = j.page.locator('.rl-rail .rl-note-folded.rl-note-open');
    await expect(open).toHaveCount(count);
    // Reply on the second card of the block: its box opens, and the block is cards while it does
    // (the blocks after it may fold, for these cards take room now).
    const id = (await open.nth(1).getAttribute('data-note')) ?? '';
    const card = j.page.locator(`.rl-rail .rl-note[data-note="${id}"]`);
    await open.nth(1).hover();
    await open.nth(1).getByRole('button', { name: 'Reply' }).click();
    const box = card.locator('textarea');
    await expect(box).toBeVisible();
    await expect(card).not.toHaveClass(/rl-note-folded/);
    await expect(card).toBeVisible();
    await j.shot('crowd-reply-in-block');
    // Cancelled, the block folds again.
    await card.getByRole('button', { name: 'Cancel' }).click();
    await expect(box).toBeHidden();
    await expect(card).toHaveClass(/rl-note-folded/);
  });

  test('keep a badge’s cards open when the first one is resolved', async ({ start, textSize }) => {
    // Six comments on one paragraph: still a badge of five after one is resolved.
    const ids = ['b2c3', 'd4f5', 'g6h7', 'j8k9', 'm2n3', 'p4q5'];
    const body = ids.map((id, n) => `<!--cmt ${id}-->word${n}<!--/${id}-->`).join(' and ');
    const ledger = ids.flatMap((id, n) => [
      `  ${id}:`,
      `    by: ${n % 2 ? 'ada' : 'bo'}`,
      '    at: 2026-11-27T09:41Z',
      '    text: |-',
      `      ${NOTES[n]}`,
    ]);
    const doc = `A paragraph about ${body} and the rest of it.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\ncomments:\n${ledger.join('\n')}\n-->\n`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    if (textSize > 1) await j.page.setViewportSize({ width: 2200, height: 1100 });
    await j.settle();
    const badge = badges(j).first();
    await expect(badge).toHaveText('6');
    await badge.click();
    const open = j.page.locator('.rl-rail .rl-note-folded.rl-note-open');
    await expect(open).toHaveCount(6);
    // A click leaves the keyboard where it was: not in a card.
    expect(await j.page.evaluate(() => !!document.activeElement?.closest('.rl-note'))).toBe(false);
    await badge.click();
    await expect(open).toHaveCount(0);
    // Enter on the badge opens the cards and puts the keyboard on the first.
    await badge.focus();
    await j.page.keyboard.press('Enter');
    await expect(open).toHaveCount(6);
    await expect(open.first()).toBeFocused();
    await j.shot('crowd-badge-keyboard-focus');
    await j.shot('crowd-badge-before-resolve');
    await open.first().hover();
    await open.first().getByRole('button', { name: 'Resolve' }).click();
    // The block's other cards stay open under the badge, which now counts one fewer.
    await j.page.waitForTimeout(500);
    await j.shot('crowd-badge-after-resolve');
    await expect(badges(j).first()).toHaveText('5');
    await expect(open).toHaveCount(5);
  });
});
