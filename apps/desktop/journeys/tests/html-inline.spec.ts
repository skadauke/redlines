// GitHub's inline HTML tags, drawn as GitHub draws them (#687, design "HTML as GitHub draws it",
// #686): the text in the real element with its tags hidden and edited in place, `<br>` a line break
// that the caret steps over in one, the tags GFM escapes as text, and an element GitHub drops that
// has no text as a small muted chip. In Clean and in the Redlines view, where `ins`, `del` and `s`
// keep the text's ink (never an author's color) and `mark` is GitHub's yellow.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# Inline HTML',
  '',
  'Press <kbd>⌘</kbd> <kbd>S</kbd> to save, and <samp>Saved</samp> shows.',
  '',
  'A <mark>marked</mark> word, an <abbr title="HyperText Markup Language">HTML</abbr> abbreviation, H<sub>2</sub>O and x<sup>2</sup>.',
  '',
  'Read <ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby> as kan, and <small>small print</small>.',
  '',
  'Text <ins>put in</ins>, <del>taken out</del> and <s>struck</s>.',
  '',
  'The first line<br>and the second, after a break.',
  '',
  'A clip <video src="clip.mp4"></video> GitHub drops, and <script>alert(1)</script> it escapes.',
  '',
].join('\n');

/** The tags that must not show in the window, as GitHub hides them. */
const HIDDEN = [
  '<kbd>',
  '<samp>',
  '<mark>',
  '<abbr',
  '<sub>',
  '<sup>',
  '<ruby>',
  '<rt>',
  '<small>',
];
const HIDDEN_TOO = ['<ins>', '<del>', '<s>', '<br>', '<video'];

async function open(j: Journey) {
  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), DOC);
  await j.caretAtStart();
  await j.settle();
}

test.describe('inline HTML as GitHub draws it @blocks', () => {
  for (const view of ['clean', 'redlines'] as const) {
    test(`the tags are hidden and the text is drawn in its element (${view})`, async ({
      start,
    }) => {
      const j = await start({ doc: '', tracking: false, view });
      await open(j);
      const drawn = await j.drawn();
      for (const tag of [...HIDDEN, ...HIDDEN_TOO]) expect(drawn, tag).not.toContain(tag);
      // The text is in its element.
      await expect(j.page.locator('.rl-h-kbd')).toHaveCount(2);
      await expect(j.page.locator('.rl-h-mark')).toHaveText('marked');
      await expect(j.page.locator('.rl-h-abbr')).toHaveText('HTML');
      await expect(j.page.locator('.rl-h-ins')).toHaveText('put in');
      await expect(j.page.locator('.rl-h-del')).toHaveText('taken out');
      await expect(j.page.locator('.rl-h-s')).toHaveText('struck');
      // The element GitHub drops shows as the chip; the escaped tag shows as text.
      await expect(j.page.locator('.rl-html-chip')).toHaveCount(1);
      expect(drawn).toContain('<script>alert(1)</script>');
      // `<br>` breaks the line.
      const first = await j.pointOf('The first line');
      const second = await j.pointOf('and the second');
      expect(second.y, 'the text after <br> is on the next line').toBeGreaterThan(first.y + 5);
      // In the Redlines view, ins, del and s keep the text's ink: an author's color is for changes.
      const inks = await j.page.evaluate(() => {
        const color = (selector: string) =>
          getComputedStyle(document.querySelector(selector)!).color;
        return {
          text: color('.cm-content'),
          ins: color('.rl-h-ins'),
          del: color('.rl-h-del'),
          s: color('.rl-h-s'),
          mark: getComputedStyle(document.querySelector('.rl-h-mark')!).backgroundColor,
        };
      });
      expect(inks.ins).toBe(inks.text);
      expect(inks.del).toBe(inks.text);
      expect(inks.s).toBe(inks.text);
      expect(inks.mark, 'mark has a fill').not.toBe('rgba(0, 0, 0, 0)');
      await j.baseline(`html-inline-${view}`);
    });
  }

  test('the caret steps over <br> in one, and text typed in a tag goes in its element', async ({
    start,
  }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j);
    await j.caretAfter('The first line');
    await j.press('ArrowRight');
    const after = await j.offsetAfter('The first line<br>');
    expect((await j.caret()).head, 'one step over <br>').toBe(after);
    // Typed inside <mark>, the text stays in the element, and the tags stay where they were.
    await j.caretAfter('<mark>mark');
    await j.type('-');
    await expect(j.page.locator('.rl-h-mark')).toHaveText('mark-ed');
    expect(await j.text()).toContain('A <mark>mark-ed</mark> word');
    await j.shotWithCaret('html-inline-typed');
  });

  test('the chip of an element GitHub drops shows its tag with the caret in it, and leaving draws it again', async ({
    start,
  }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j);
    // As a picture's source does, the tag shows while the caret is in it.
    await j.caretAfter('<video src');
    await j.settle();
    await expect(j.page.locator('.rl-html-chip')).toHaveCount(0);
    expect(await j.drawn()).toContain('<video src="clip.mp4">');
    await j.shot('html-inline-chip-open');
    await j.caretAtStart();
    await j.settle();
    await expect(j.page.locator('.rl-html-chip')).toHaveCount(1);
    expect(await j.drawn()).not.toContain('<video');
  });
});
