// #1571: a selection across blocks draws them as they are drawn away from the caret. No `##`
// shows where a heading's marks are, bold has no gap where its asterisks are, and the formulas stay
// drawn instead of falling back to their TeX; a chip and a callout's fences stay drawn too. Only a
// caret in an element, or a selection made inside it, shows its source.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '## Before',
  '',
  'A paragraph before the selection starts in it.',
  '',
  '## Copy out',
  '',
  '### The text',
  '',
  'The **bold** word, some `inline code`, a *slanted* one and a [link](https://example.org). The',
  'formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:',
  '',
  '$$ E = mc^2 $$ {#eq-mass}',
  '',
  'See @eq-mass for it, and [@knuth1984] for the book.',
  '',
  '::: {.callout-note}',
  'A callout between the paragraphs.',
  ':::',
  '',
  '> A quote, and a line of code under it.',
  '',
  '```js',
  'const total = items.length;',
  '```',
  '',
  'After the quote, where the selection ends.',
  '',
].join('\n');

/** The marks the selection must not show, as text. */
const MARKS = ['##', '**', '`', '](', '$', '{#eq-mass}', '@eq-mass', '[@knuth', ':::', '```', '> '];

async function open(j: Journey): Promise<void> {
  await j.page.evaluate(() => document.querySelector<HTMLElement>('.rl-scroller')!.scrollTo(0, 0));
  await j.settle();
}

/** Selects from inside `from` to inside `to`, as a drag leaves it. */
async function select(j: Journey, from: string, to: string): Promise<void> {
  const text = await j.cmText();
  await j.place(text.indexOf(from) + 4, text.indexOf(to) + 4);
  await open(j);
}

/** What shows: no mark in the syntax color, the formulas drawn, and the text of what is drawn. */
const shown = (j: Journey) =>
  j.page.evaluate(() => {
    const content = window.__redlines!.editor.view.contentDOM;
    return {
      syntax: content.querySelectorAll('.rl-syntax').length,
      formulas: content.querySelectorAll('.rl-math').length,
      chips: content.querySelectorAll('.rl-xref, .rl-cite').length,
      text: content.innerText,
    };
  });

test.describe('a selection across blocks shows no marks @selection', () => {
  test('draws every block as it is drawn away from the caret (#1571)', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'copy-out.qmd', tracking: false, view: 'redlines' });
    await open(j);
    // A caret in the first paragraph: the baseline, with every mark hidden.
    await j.caretAfter('A paragraph before the');
    await expect.poll(async () => (await shown(j)).formulas, 'the formulas are drawn').toBe(2);
    const apart = await shown(j);
    expect(apart.syntax, 'no mark shows with the caret apart').toBe(0);
    for (const mark of MARKS) expect(apart.text, mark).not.toContain(mark);
    await j.shot('caret-apart');

    await select(j, 'paragraph before the selection', 'After the quote');
    await j.shot('selected-across-marks');
    const selected = await shown(j);
    expect(selected.syntax, 'a selection shows no mark').toBe(0);
    expect(selected.formulas, 'both formulas stay drawn').toBe(2);
    expect(selected.chips, 'the chips stay drawn').toBe(apart.chips);
    for (const mark of MARKS) expect(selected.text, mark).not.toContain(mark);
    expect(selected.text, 'the same text is drawn').toBe(apart.text);

    // All of it, from the first character to the last.
    await j.place(0, (await j.cmText()).length);
    await open(j);
    const all = await shown(j);
    expect(all.syntax).toBe(0);
    expect(all.formulas).toBe(2);
    for (const mark of MARKS) expect(all.text, mark).not.toContain(mark);
    await j.shot('selected-all');
  });

  test('shows the marks of the one element a caret is in, or a selection is made in', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, file: 'copy-out.qmd', tracking: false, view: 'redlines' });
    await open(j);
    await j.caretAfter('The **bo');
    expect((await shown(j)).text, 'the caret in bold').toContain('**bold**');
    // A word chosen inside the bold phrase keeps its asterisks.
    const text = await j.cmText();
    const bold = text.indexOf('bold');
    await j.place(bold, bold + 4);
    expect((await shown(j)).text, 'a word chosen in bold').toContain('**bold**');
    await j.shot('selected-in-bold');
    // The whole phrase, asterisks and all, is the element selected as a whole: drawn.
    await j.place(bold - 2, bold + 6);
    const whole = await shown(j);
    expect(whole.text, 'the whole phrase, selected').not.toContain('**');
    // The caret in a heading's marks.
    await j.place(text.indexOf('## Copy out') + 1);
    expect((await shown(j)).text, 'the caret in a heading’s marks').toContain('## Copy out');
  });
});

test.describe('a selection from the keyboard over hidden syntax @selection', () => {
  const KEYS = [
    '## Heading two',
    '',
    '> A quote here',
    '',
    'Text [link](https://example.org/a/long/destination) end.',
    '',
  ].join('\n');

  /** What the browser has selected, as text: what a person sees highlighted. */
  const highlighted = (j: Journey) => j.page.evaluate(() => String(getSelection()));

  test('steps over the marks it hides in one press, and shows the ones it starts in (#1571)', async ({
    start,
  }) => {
    const j = await start({ doc: KEYS, file: 'keys.qmd', tracking: false, view: 'redlines' });
    const text = await j.cmText();
    // Shift-→ from the start of a heading selects its #s as they are drawn, a character a press,
    // and they go when the selection reaches the text.
    await j.place(0);
    const seen: string[] = [];
    for (let n = 0; n < 5; n++) {
      await j.press('Shift+ArrowRight');
      seen.push(await highlighted(j));
    }
    expect(seen, 'each press selects one more character').toEqual(['#', '##', '## ', 'H', 'He']);
    // The quote's > the same.
    const quote = text.indexOf('> A quote');
    await j.place(quote);
    seen.length = 0;
    for (let n = 0; n < 3; n++) {
      await j.press('Shift+ArrowRight');
      seen.push(await highlighted(j));
    }
    expect(seen, 'the marker, its space, then the text').toEqual(['>', '> ', 'A']);
    // Shift-← from the heading's text goes over its hidden #s in one press.
    await j.place(text.indexOf('Heading two') + 11, text.indexOf('Heading two'));
    await j.press('Shift+ArrowLeft');
    expect((await j.caret()).head, 'the #s are one step').toBe(0);
    // And Shift-→ from a link's text over its hidden destination.
    const link = text.indexOf('[link](');
    await j.place(link - 5, link + 5);
    await j.press('Shift+ArrowRight');
    expect((await j.caret()).head, 'the destination is one step').toBe(text.indexOf(') end') + 1);
    await j.shot('shift-over-destination');
  });
});
