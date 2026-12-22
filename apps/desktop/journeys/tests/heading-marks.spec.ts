// #1579: a heading's `#`s show as soon as the caret reaches the start of its text, by ←, ⌘←, Home,
// ↑ or ↓, or a click, and go when the caret moves away: no second press of ← is needed. #1861: ←
// from there steps into them, a `#` a press.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  'Intro text above the heading.',
  '',
  '## Heading text',
  '',
  'Text below the heading.',
  '',
  '### Third level',
  '',
].join('\n');

/** What the heading's line shows: its text as drawn, and how many marks are drawn as syntax. */
const heading = (j: Journey, text = 'Heading text') =>
  j.page.evaluate((needle) => {
    const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
      el.textContent?.includes(needle),
    )!;
    return { drawn: line.innerText, marks: line.querySelectorAll('.rl-syntax').length };
  }, text);

/** Whether the marks show with the caret where it is. */
async function shows(j: Journey, expected: boolean, why: string, level = 'Heading text') {
  const { drawn, marks } = await heading(j, level);
  expect(
    marks > 0,
    `${why}: the marks ${expected ? 'show' : 'are hidden'} (drawn "${drawn}")`,
  ).toBe(expected);
}

test.describe('a heading’s # marks @blocks', () => {
  test('show as soon as the caret reaches the start of the text, and go when it leaves (#1579)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const text = await j.cmText();
    const at = text.indexOf('## Heading text');
    const first = at + 3;
    // ← along the text: the marks show at the first letter, not a press later.
    await j.place(first + 3);
    await shows(j, false, 'in the middle of the text');
    await j.press('ArrowLeft', 'ArrowLeft');
    await shows(j, false, 'a character from the start');
    await j.press('ArrowLeft');
    expect((await j.caret()).head, 'the caret is at the first letter').toBe(first);
    await j.shotWithCaret('heading-caret-at-start');
    await shows(j, true, 'at the first letter, by ←');
    // Away from it, they go.
    await j.press('ArrowRight');
    await j.shotWithCaret('heading-caret-a-letter-on');
    await shows(j, false, 'a character on');
    // Home, and ⌘←, from the middle of the text.
    for (const key of ['Home', 'Meta+ArrowLeft']) {
      await j.place(first + 6);
      await j.press(key);
      expect((await j.caret()).head, `${key} goes to the first letter`).toBe(first);
      await shows(j, true, `at the first letter, by ${key}`);
      await j.place(first + 6);
      await shows(j, false, `after ${key}, away again`);
    }
    // ↓ from the paragraph above, and ↑ from the one below, at the left edge of the column.
    await j.place(text.indexOf('Intro'));
    await j.press('ArrowDown');
    expect((await j.caret()).head, '↓ lands at the first letter').toBe(first);
    await shows(j, true, 'at the first letter, by ↓');
    await j.place(text.indexOf('Text below'));
    await j.press('ArrowUp');
    expect((await j.caret()).head, '↑ lands at the first letter').toBe(first);
    await shows(j, true, 'at the first letter, by ↑');
    // A click at the left edge of the text.
    await j.place(text.indexOf('Intro'));
    const point = await j.pointAt(first);
    await j.page.mouse.click(point.x, point.y);
    expect((await j.caret()).head, 'a click at the start of the text').toBe(first);
    await shows(j, true, 'at the first letter, by a click');
    // The next level too.
    const third = text.indexOf('### Third level') + 4;
    await j.place(third + 4);
    await j.press('Home');
    expect((await j.caret()).head).toBe(third);
    await shows(j, true, 'in a level three heading', 'Third level');
  });

  test('typing or deleting a # in the marks changes the level (#1579)', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const text = await j.cmText();
    const at = text.indexOf('## Heading text');
    // At the first letter the marks show; Home goes into them, and a # typed there is a level.
    await j.place(at + 3);
    await shows(j, true, 'at the first letter');
    await j.press('Home');
    await j.type('#');
    expect((await j.text()).split('\n')[2]).toBe('### Heading text');
    // ⌦ at the start of the marks takes one off.
    await j.press('Delete');
    expect((await j.text()).split('\n')[2]).toBe('## Heading text');
  });

  test('← from the first letter steps into them, a # a press (#1861)', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    const text = await j.cmText();
    const at = text.indexOf('## Heading text');
    await j.place(at + 3);
    await shows(j, true, 'at the first letter');
    // Over the space to the end of the marks, then a # a press, and they stay drawn.
    for (const [head, where] of [
      [at + 2, 'after the marks'],
      [at + 1, 'between the marks'],
      [at, 'in front of the marks'],
    ] as const) {
      await j.press('ArrowLeft');
      expect((await j.caret()).head, `← goes ${where}`).toBe(head);
      await shows(j, true, where);
      if (head === at + 1) await j.shotWithCaret('heading-caret-in-marks');
    }
    // One more leaves for the line above, and the marks go.
    await j.press('ArrowLeft');
    expect((await j.caret()).head, 'the end of the line above').toBe(
      text.indexOf('Intro') + 'Intro text above the heading.'.length,
    );
    await shows(j, false, 'on the line above');
    // → crosses back to the first letter in one press, as ever; ← ← is between the marks again,
    // and a # typed there is a level.
    await j.press('ArrowRight');
    expect((await j.caret()).head, '→ from the line above').toBe(at + 3);
    await j.press('ArrowLeft', 'ArrowLeft');
    expect((await j.caret()).head, 'between the marks again').toBe(at + 1);
    await j.type('#');
    expect((await j.text()).split('\n')[2]).toBe('### Heading text');
    await j.press('Backspace', 'Backspace');
    expect((await j.text()).split('\n')[2]).toBe('# Heading text');
  });

  test('a # typed in the marks with Track Changes on is a tracked change of the level (#1861)', async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    const text = await j.cmText();
    const at = text.indexOf('## Heading text');
    await j.place(at + 3);
    await j.press('ArrowLeft', 'ArrowLeft');
    expect((await j.caret()).head, 'between the marks').toBe(at + 1);
    await j.type('#');
    expect(await j.text(), 'a change whose new text has the new level').toMatch(
      /<!--sub [a-z0-9]{4} [^]*-->\n\n### Heading/,
    );
    expect((await j.caret()).lineText.slice(0, (await j.caret()).column), 'the caret').toBe('##');
    await j.shotWithCaret('heading-level-typed-tracked');
  });

  test('show with the caret before the first visible letter after a tracked change (#1713)', async ({
    start,
  }) => {
    const ledger = [
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      'marks:',
      '  k3x9: {by: ada, at: 2026-10-13T22:30Z}',
      '-->',
      '',
    ].join('\n');
    const doc = `Intro text.\n\n## <!--ins k3x9-->Title<!--/k3x9--> here\n\nText below.\n\n${ledger}`;
    const j = await start({ doc, tracking: false, view: 'redlines' });
    const text = await j.cmText();
    const start3 = text.indexOf('## <!--ins') + 3;
    const first = start3 + '<!--ins k3x9-->'.length;
    const line = 'Title';
    await j.place(first + 4);
    await shows(j, false, 'in the middle of the text', line);
    // ← along the text: the marks show before the first visible letter, not a press later.
    await j.press('ArrowLeft', 'ArrowLeft', 'ArrowLeft');
    await shows(j, false, 'a letter from the start', line);
    await j.press('ArrowLeft');
    expect((await j.caret()).head, 'the caret is before the T').toBe(first);
    await j.shotWithCaret('heading-tracked-caret-at-start');
    await shows(j, true, 'before the first letter, by ←', line);
    // One letter on, they go.
    await j.press('ArrowRight');
    await shows(j, false, 'a letter on', line);
    // A click at the left edge of the text.
    await j.place(text.indexOf('Intro'));
    const point = await j.pointAt(first);
    await j.page.mouse.click(point.x, point.y);
    await shows(j, true, 'before the first letter, by a click', line);
  });
});

// #2153: a heading someone replaced shows its old text struck above the new. With the caret at its
// start the marks show before the old text, and the new text starts under the old, after the marks'
// room, not at the column's edge; with the caret away both start at the edge. Simple shows the new
// text alone.
test.describe('a replaced heading’s new text @blocks', () => {
  const ledger = [
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    '  d4d4: {by: bo, at: 2026-10-13T22:30Z}',
    '-->',
    '',
  ].join('\n');
  const doc = `Intro text.\n\n## <!--sub d4d4 Old heading text-->New heading text<!--/d4d4-->\n\nText below.\n\n${ledger}`;

  /** Where the old text and the new text start, and the marks shown. */
  const lefts = (j: Journey) =>
    j.page.evaluate(() => {
      const line = Array.from(document.querySelectorAll<HTMLElement>('.cm-line')).find((el) =>
        el.textContent?.includes('New heading text'),
      )!;
      const first = (el: Element | null) => {
        if (!el) return null;
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects()[0]?.left ?? null;
      };
      return {
        old: first(line.querySelector('.rl-del')),
        new: first(line.querySelector('.rl-ins, .rl-ins-plain')),
        edge: line.getBoundingClientRect().left + parseFloat(getComputedStyle(line).paddingLeft),
        marks: line.querySelectorAll('.rl-syntax').length,
      };
    });

  test('starts under the old text, with the caret at the heading’s start or away (#2153)', async ({
    start,
  }) => {
    const j = await start({ doc, tracking: false, view: 'redlines' });
    const text = await j.cmText();
    // At the heading's start: the marks show, and the new text starts where the old does.
    await j.place(text.indexOf('## ') + 3);
    const at = await lefts(j);
    expect(at.marks, 'the marks show').toBeGreaterThan(0);
    expect(at.old!, 'the old text starts after the marks').toBeGreaterThan(at.edge + 4);
    expect(Math.abs(at.new! - at.old!), `new at ${at.new}, old at ${at.old}`).toBeLessThan(1.5);
    await j.shotWithCaret('heading-replaced-caret-at-start');
    // Away from it: no marks, and both start at the column's edge.
    await j.place(text.indexOf('Text below.'));
    const away = await lefts(j);
    expect(away.marks, 'the marks are hidden').toBe(0);
    expect(Math.abs(away.old! - away.edge), 'the old text at the edge').toBeLessThan(1.5);
    expect(Math.abs(away.new! - away.old!), `new at ${away.new}, old at ${away.old}`).toBeLessThan(
      1.5,
    );
    await j.shot('heading-replaced-caret-away');
  });

  test('shows the new text alone in the simple look, at the column’s edge (#2153)', async ({
    start,
  }) => {
    const j = await start({ doc, tracking: false, view: 'simple' });
    const text = await j.cmText();
    await j.place(text.indexOf('## ') + 3);
    const at = await lefts(j);
    expect(at.old, 'no old text').toBeNull();
    expect(at.new, 'the new text is drawn').not.toBeNull();
    await j.shotWithCaret('heading-replaced-simple-caret-at-start');
  });
});

// #1987: a heading's line is as tall with its `#` hidden as with the caret in it, so the text below
// stays where it is as the caret goes in and out of the marks. CodeMirror's zero-width buffers
// beside the hidden marks made it taller: 2.8 px at 100% for a first-level heading, 5.6 at 200%.
test.describe('a heading’s height @blocks', () => {
  const LEVELS = [
    '# First level',
    '## Second level',
    '### Third level',
    '#### Fourth level',
    '# A **bold** word',
  ];
  for (const textSize of [1, 2]) {
    test(`stays the same with the caret in its marks or away, at ${textSize * 100}% (#1987)`, async ({
      start,
    }) => {
      const doc = `${LEVELS.map((line) => `${line}\n\nText below the heading.\n`).join('\n')}`;
      const j = await start({ doc, tracking: false, view: 'redlines', textSize });
      /** Each heading's height, and how far below its top the next line starts (as the window may scroll to the caret). */
      const measure = () =>
        j.page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLElement>('.cm-line[class*="rl-h"]')).map(
            (line) => ({
              height: line.getBoundingClientRect().height,
              below:
                (line.nextElementSibling as HTMLElement).getBoundingClientRect().top -
                line.getBoundingClientRect().top,
            }),
          ),
        );
      await j.caretAtEnd();
      await j.settle();
      const away = await measure();
      expect(away).toHaveLength(LEVELS.length);
      await j.shot(`heading-height-away-${textSize * 100}`);
      for (const [n, line] of LEVELS.entries()) {
        // Into the `#`s, and for the bold word into its asterisks too.
        const marks = [
          line.indexOf('#') + 1,
          ...(line.includes('**') ? [line.indexOf('**') + 1] : []),
        ];
        const from = (await j.offsetAfter(line)) - line.length;
        for (const mark of marks) {
          await j.place(from + mark);
          await j.settle();
          const here = await measure();
          expect(
            Math.abs(here[n]!.height - away[n]!.height),
            `"${line}" with the caret at ${mark}: ${here[n]!.height} px, ${away[n]!.height} away`,
          ).toBeLessThan(0.5);
          expect(Math.abs(here[n]!.below - away[n]!.below)).toBeLessThan(0.5);
          if (n === 0) await j.shot(`heading-height-in-mark-${textSize * 100}`);
        }
      }
    });
  }
});
