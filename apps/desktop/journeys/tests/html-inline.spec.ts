// GitHub's inline HTML tags, drawn as GitHub draws them (#687, design "HTML as GitHub draws it",
// #686): the text in the real element with its tags hidden and edited in place, `<br>` a line break
// that the caret steps over in one, the tags GFM escapes as text, and an element GitHub drops that
// has no text as a small muted chip. HTML never runs: no handler, style or address reaches an
// element, and nothing remote is fetched. In the Redlines view, `ins`, `del` and `s` keep the
// text's ink (an author's color only where the text is that author's change), and the tags hold
// through tracked changes: an insertion around a tag, a deleted closing tag, typing in a tag.

import { expect, test, type Journey } from '../src/journey.ts';

/** A host nothing may be fetched from: the document's hostile addresses point there. */
const HOSTILE_HOST = 'example.invalid';

const HOSTILE = [
  `Hostile: a <a href="javascript:alert(2)" onclick="alert(3)" style="background:url(https://${HOSTILE_HOST}/a.png)">link</a>, a <span onmouseover="alert(4)" style="background:url(https://${HOSTILE_HOST}/s.png)">span</span> and an <img src="https://${HOSTILE_HOST}/i.png" alt="remote picture"> inline.`,
  '',
  `<p align="center" onclick="alert(5)" style="background:url(https://${HOSTILE_HOST}/p.png)">A block <a href="javascript:alert(6)">link</a> and <img src="https://${HOSTILE_HOST}/b.png" alt="remote block picture"></p>`,
  '',
];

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
  ...HOSTILE,
].join('\n');

const LEDGER = `
<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
  bo: {name: Bo Chen}
marks:
  c4rt: {by: bo, at: 2026-11-10T09:01Z}
  d5sw: {by: ada, at: 2026-11-10T09:02Z}
  h8mn: {by: bo, at: 2026-11-10T09:05Z}
-->
`;

/** Others' changes around the tags: an insertion that holds two, a deleted pair and a deleted closer. */
const TRACKED =
  [
    '# Tracked',
    '',
    'Bo put in <!--ins c4rt--><mark>a marked note</mark> and <ins>an ins</ins><!--/c4rt--> here.',
    '',
    'Ada took out <!--del d5sw <del>an old del</del> -->words.',
    '',
    'A <mark>closed early<!--del h8mn </mark>--> and longer</mark> ends.',
    '',
    'Press <kbd>⌘</kbd> to go, and a <mark>marked</mark> word, with <ins>put in</ins> text.',
    '',
  ].join('\n') + LEDGER;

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
  '<ins>',
  '<del>',
  '<s>',
  '<br>',
  '<video',
  '<a ',
  '<span',
  '<img',
  '<p ',
];

async function open(j: Journey, text: string) {
  await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), text);
  await j.caretAtStart();
  await j.settle();
}

/** Every address the page asks for on the hostile host, from now on, with the page it names. */
function watchRequests(j: Journey): { url: string; referrer: string | null }[] {
  const asked: { url: string; referrer: string | null }[] = [];
  j.page.on('request', (request) => {
    if (!request.url().includes(HOSTILE_HOST)) return;
    asked.push({ url: request.url(), referrer: request.headers()['referer'] ?? null });
  });
  return asked;
}

test.describe('inline HTML as GitHub draws it @blocks', () => {
  test('the tags are hidden and the text is drawn in its element (clean)', async ({ start }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j, DOC);
    const drawn = await j.drawn();
    for (const tag of HIDDEN) expect(drawn, tag).not.toContain(tag);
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
    // Outside a change, ins, del and s take the text's ink.
    const inks = await j.page.evaluate(() => {
      const color = (selector: string) => getComputedStyle(document.querySelector(selector)!).color;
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
    await j.baseline('html-inline-clean');
  });

  // Each assertion guards one rule; html-inline.test.ts and html-block.test.ts hold each filter.
  test('nothing of it runs: no handler, style or address on an element, and only a picture in the text is fetched', async ({
    start,
  }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    const asked = watchRequests(j);
    await open(j, DOC);
    await expect(j.page.locator('.rl-html-block')).toHaveCount(1);
    const found = await j.page.evaluate(() => {
      const content = document.querySelector('.cm-content')!;
      // The elements drawn from the file's HTML: the inline tags and the block's body.
      const drawnFromHtml = [
        ...content.querySelectorAll('[class*="rl-h-"]'),
        ...content.querySelectorAll('.rl-html-body *'),
      ];
      return {
        handlers: drawnFromHtml.flatMap((el) =>
          [...el.attributes].filter((a) => /^on/i.test(a.name)).map((a) => a.name),
        ),
        styles: drawnFromHtml.filter((el) => el.hasAttribute('style')).length,
        // Rule: an inline element never carries an address (PASSED in html-draw.ts).
        inlineAddresses: [...content.querySelectorAll('.rl-h-a')].filter(
          (el) => el.hasAttribute('href') || el.hasAttribute('src'),
        ).length,
        // Rule: a block keeps an address only with GitHub's protocols (isAllowedAddress).
        scriptAddresses: [...content.querySelectorAll('a[href], img[src]')]
          .map((el) => el.getAttribute('href') ?? el.getAttribute('src') ?? '')
          .filter((address) => /^\s*javascript:/i.test(address) || address.includes('invalid')),
        // Rule: GFM's escaped tags are text (htmlHandling 'text').
        scripts: content.querySelectorAll('script').length,
        // A picture that doesn't arrive (inline) or is never fetched (a block's) is its alt text.
        pictures: [...content.querySelectorAll('.rl-image-missing, .rl-html-img')].map(
          (el) => el.textContent,
        ),
      };
    });
    expect(found.handlers, 'no on… attribute').toEqual([]);
    expect(found.styles, 'no style attribute').toBe(0);
    expect(found.inlineAddresses, 'no address on an inline element').toBe(0);
    expect(found.scriptAddresses, 'no javascript: or remote address').toEqual([]);
    expect(found.scripts, 'no script element').toBe(0);
    expect(await j.drawn(), 'the escaped tag shows as text').toContain('<script>alert(1)</script>');
    expect(found.pictures).toEqual(['remote picture', 'remote block picture']);
    // Give a stray request time to be made. Rule: a picture in the text is fetched as a Markdown
    // picture is, telling the server nothing of the document (image.ts, `no-referrer`); a block's
    // picture and an address in a style never are (html-block.ts, design "HTML blocks").
    await j.page.waitForTimeout(500);
    expect(asked, `what was fetched from ${HOSTILE_HOST}`).toEqual([
      { url: `https://${HOSTILE_HOST}/i.png`, referrer: null },
    ]);
  });

  test('in the Redlines view the tags hold through others’ changes, in the text’s ink', async ({
    start,
  }) => {
    const j = await start({ doc: TRACKED, tracking: false, view: 'redlines' });
    await j.settle();
    // An insertion holding a <mark> and an <ins>: the element is drawn, its text in Bo's color,
    // the same as Bo's other words; the <ins> element itself carries no author's color, but draws
    // its own underline in Bo's color, as the words it is under (#2028).
    const bo = await j.page.evaluate(() => {
      const color = (el: Element | null) => (el ? getComputedStyle(el).color : null);
      const line = [...document.querySelectorAll('.cm-line')].find((l) =>
        l.textContent?.startsWith('Bo put in'),
      )!;
      const words = [...line.querySelectorAll('.rl-ins')].find((el) => el.textContent === ' and ');
      const plainIns = [...document.querySelectorAll('.rl-h-ins')].find(
        (el) => el.textContent === 'put in',
      );
      return {
        mark: line.querySelector('.rl-h-mark')?.textContent,
        markText: color(line.querySelector('.rl-h-mark .rl-ins')),
        insText: color(line.querySelector('.rl-h-ins .rl-ins')),
        words: color(words ?? null),
        insClass: line.querySelector('.rl-h-ins')?.className,
        insLine: line.querySelector('.rl-h-ins')
          ? getComputedStyle(line.querySelector('.rl-h-ins')!).textDecorationColor
          : null,
        plainIns: color(plainIns ?? null),
        plainInsLine: plainIns ? getComputedStyle(plainIns).textDecorationColor : null,
        text: color(document.querySelector('.cm-content')),
      };
    });
    expect(bo.mark).toBe('a marked note');
    expect(bo.markText, 'the marked note is in Bo’s color').toBe(bo.words);
    expect(bo.insText, 'the <ins> in Bo’s insertion is in Bo’s color').toBe(bo.words);
    expect(bo.words, 'Bo’s color is not the text’s ink').not.toBe(bo.text);
    expect(bo.insClass, 'the <ins> element has no author').toBe('rl-h-ins');
    expect(bo.plainIns, 'an <ins> outside any change takes the text’s ink').toBe(bo.text);
    expect(bo.insLine, 'the <ins> underline in Bo’s insertion is in Bo’s color').toBe(bo.words);
    expect(bo.plainInsLine, 'an <ins> outside any change underlines in the ink').toBe(bo.text);
    // Ada's deletion of a pair of tags shows as deleted text, the tags and all.
    await expect(j.page.locator('.rl-del[data-mark="d5sw"]')).toHaveText('<del>an old del</del> ');
    // Bo deleted a closing tag: the element reaches the one that stands, with the deleted one
    // struck inside it.
    const closed = j.page.locator('.rl-h-mark', { hasText: 'closed early' });
    await expect(closed).toContainText('and longer');
    await expect(closed.locator('.rl-del[data-mark="h8mn"]')).toHaveText('</mark>');
    await j.baseline('html-inline-redlines');
  });

  test('the caret steps over <br> in one, and into a tag’s source one step at a time', async ({
    start,
  }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j, DOC);
    await j.caretAfter('The first line');
    await j.press('ArrowRight');
    const after = await j.offsetAfter('The first line<br>');
    expect((await j.caret()).head, 'one step over <br>').toBe(after);
    // Into <kbd>, as into <sub>: the tags show while the caret is in the element, and each
    // ArrowRight is one character of the source.
    await j.caretBefore('<kbd>⌘');
    const start_ = (await j.caret()).head;
    await j.press('ArrowRight');
    expect((await j.caret()).head).toBe(start_ + 1);
    expect(await j.drawn(), 'the tag shows with the caret in it').toContain('<kbd>⌘</kbd>');
    await j.caretAtStart();
    await j.settle();
    expect(await j.drawn()).not.toContain('<kbd>');
  });

  test('text typed in a tag goes in its element', async ({ start }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j, DOC);
    await j.caretAfter('<mark>mark');
    await j.type('-');
    await expect(j.page.locator('.rl-h-mark')).toHaveText('mark-ed');
    expect(await j.text()).toContain('A <mark>mark-ed</mark> word');
    await j.shotWithCaret('html-inline-typed');
  });

  test('typed in a tag with Track Changes on, the insertion is in the element', async ({
    start,
  }) => {
    const j = await start({ doc: TRACKED, tracking: true, view: 'redlines' });
    await j.settle();
    await j.caretAfter('a <mark>mark');
    await j.type('-');
    const text = await j.text();
    expect(text).toMatch(/a <mark>mark<!--ins [a-z0-9]{4}-->-<!--\/[a-z0-9]{4}-->ed<\/mark> word/);
    const marked = j.page.locator('.rl-h-mark', { hasText: 'mark-ed' });
    await expect(marked).toHaveCount(1);
    await expect(marked.locator('.rl-ins')).toHaveText('-');
    await j.shotWithCaret('html-inline-typed-tracked');
  });

  test('the chip of an element GitHub drops shows its tag with the caret in it, and leaving draws it again', async ({
    start,
  }) => {
    const j = await start({ doc: '', tracking: false, view: 'clean' });
    await open(j, DOC);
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
