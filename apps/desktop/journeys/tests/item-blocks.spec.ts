// A code block in a list item (#1551) is drawn as one outside a list: a box that starts where the
// item's text does, as a callout's does (#1538), not at the column's edge, with the code's own
// indentation inside it. A GitHub alert in an item is a plain quote, which is how GitHub draws it.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '# Blocks in a list',
  '',
  '- An item that holds code:',
  '',
  '  ```js',
  '  const answer = 42;',
  '    if (answer) run();',
  '  ```',
  '',
  '1. A numbered item:',
  '',
  '   ```',
  '   npm install',
  '   ```',
  '',
  '   - A nested item:',
  '',
  '     ```sh',
  '     echo nested',
  '     ```',
  '',
  '- An item that holds an alert, which GitHub draws as a plain quote:',
  '',
  '  > [!NOTE]',
  '  > Inside an item.',
  '',
  'After the list, code at the top level:',
  '',
  '```js',
  'const outside = 1;',
  '```',
  '',
].join('\n');

test.describe('a code block in a list item @blocks', () => {
  test('is a box under the item’s text, with its own indentation inside', async ({ start }) => {
    const j = await start({ doc: DOC, file: 'item-blocks.md', tracking: false, view: 'redlines' });
    await j.caretAfter('After the list');
    await j.shot('item-blocks');
    const found = await j.page.evaluate(() => {
      const lines = [...document.querySelectorAll<HTMLElement>('.cm-line')];
      const lineOf = (text: string) => lines.find((line) => line.textContent?.includes(text));
      // Where the first character of `needle` is drawn in `line`.
      const glyph = (line: HTMLElement | undefined, needle: string) => {
        if (!line) return NaN;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent?.indexOf(needle) ?? -1;
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect().left;
        }
        return NaN;
      };
      const box = (text: string, item: string, extra = 0) => {
        const line = lineOf(text);
        const rect = line?.getBoundingClientRect();
        const font = line ? parseFloat(getComputedStyle(line).fontSize) : NaN;
        return {
          left: rect?.left ?? NaN,
          right: rect?.right ?? NaN,
          itemText: glyph(lineOf(item), item.charAt(0)),
          // The code's first character, where it stands in the box: the padding and, for a line
          // that is indented in the code, its own columns of the code's monospace font.
          inset: glyph(line, text.trim().charAt(0)) - (rect?.left ?? NaN),
          padding: line ? parseFloat(getComputedStyle(line).paddingLeft) : NaN,
          extra: extra * 0.6 * font,
        };
      };
      const quote = lineOf('[!NOTE]');
      return {
        bullet: box('const answer', 'An item that holds code'),
        indented: box('if (answer)', 'An item that holds code', 2),
        numbered: box('npm install', 'A numbered item'),
        nested: box('echo nested', 'A nested item'),
        outside: box('const outside', 'After the list'),
        quote: {
          classes: [...(quote?.classList ?? [])],
          text: quote?.textContent ?? '',
        },
      };
    });
    // The box starts where the item's text does.
    for (const name of ['bullet', 'indented', 'numbered', 'nested'] as const) {
      const code = found[name];
      expect(
        Math.abs(code.left - code.itemText),
        `the box of the ${name} code starts under its item's text (${code.left} and ${code.itemText})`,
      ).toBeLessThan(2);
    }
    // Its right edge is the column's, as that of code at the top level.
    for (const name of ['bullet', 'indented', 'numbered', 'nested'] as const) {
      expect(
        Math.abs(found[name].right - found.outside.right),
        `${name}: the right edge`,
      ).toBeLessThan(1.5);
    }
    // The code starts after the padding, and what is indented in the code, by its own columns, and
    // the item's indentation is no part of it.
    for (const name of ['bullet', 'numbered', 'nested', 'outside'] as const) {
      const code = found[name];
      expect(
        Math.abs(code.inset - code.padding),
        `${name}: the code starts at the padding`,
      ).toBeLessThan(1.5);
    }
    const indented = found.indented;
    expect(
      Math.abs(indented.inset - (indented.padding + indented.extra)),
      'two columns of its own indentation, no more',
    ).toBeLessThan(1.5);
    // A nested item's text starts further in, and so does its code.
    expect(found.nested.left).toBeGreaterThan(found.numbered.left + 10);
    // An alert in an item is a plain quote, with its type as text, as GitHub draws it.
    expect(found.quote.classes).toContain('rl-quote');
    expect(found.quote.classes).not.toContain('rl-callout');
    expect(found.quote.text).toContain('[!NOTE]');
  });

  test('wraps back to its padding, and stays put while the caret is in the code', async ({
    start,
  }) => {
    const code =
      'const aVeryLongNameThatKeepsGoing = someFunctionCall(argumentNumberOne, argumentNumberTwo, ' +
      'argumentNumberThree, argumentNumberFour, argumentNumberFive);';
    const words =
      'A quote in an item with enough words to wrap onto a second line of the quote, which should ' +
      'start under the first line’s words, not under its bar, as it does outside a list.';
    const doc = [
      '- An item:',
      '',
      '  ```',
      `  ${code}`,
      '  ```',
      '',
      `  > ${words}`,
      '',
      'After.',
      '',
    ].join('\n');
    const j = await start({ doc, file: 'item-wrap.md', tracking: false, view: 'redlines' });
    await j.caretAfter('After.');
    const measure = () =>
      j.page.evaluate(
        ({ code, words }) => {
          // The box of the line that holds `text`, and where each visual line of its text starts.
          const find = (text: string) => {
            const line = [...document.querySelectorAll<HTMLElement>('.cm-line')].find((each) =>
              each.textContent?.includes(text.slice(0, 20)),
            )!;
            const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            let node: Node | null = walker.nextNode();
            while (node && !node.textContent?.includes(text.slice(0, 20))) node = walker.nextNode();
            const range = document.createRange();
            range.selectNodeContents(node!);
            const rects = [...range.getClientRects()];
            const tops = [...new Set(rects.map((rect) => Math.round(rect.top)))];
            const starts = tops.map((top) =>
              Math.min(...rects.filter((rect) => Math.round(rect.top) === top).map((r) => r.left)),
            );
            const style = getComputedStyle(line);
            return {
              box: line.getBoundingClientRect().left,
              // What the box puts before its text: its bar, which keeps its size at every text
              // size, and its padding, which follows it.
              before: parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
              starts,
            };
          };
          return { code: find(code), quote: find(words) };
        },
        { code, words },
      );
    const closed = await measure();
    await j.shot('item-blocks-wrapped');
    // Each wraps to a second line at least.
    expect(closed.code.starts.length, 'the code wraps').toBeGreaterThan(1);
    expect(closed.quote.starts.length, 'the quote wraps').toBeGreaterThan(1);
    // Code: a first line and a wrapped line start at the padding.
    for (const start of closed.code.starts) {
      expect(
        Math.abs(start - closed.code.box - closed.code.before),
        'code starts at its padding',
      ).toBeLessThan(1.5);
    }
    // A quote: after its bar and its padding, on every line.
    for (const start of closed.quote.starts) {
      expect(
        Math.abs(start - closed.quote.box - closed.quote.before),
        'the quote’s words start after its bar',
      ).toBeLessThan(1.5);
    }
    // The caret in the code shows its fences, and moves nothing.
    await j.caretAfter('aVeryLongName');
    const open = await measure();
    expect(open.code.box, 'the box stays').toBeCloseTo(closed.code.box, 0);
    expect(open.code.starts[0], 'the code stays').toBeCloseTo(closed.code.starts[0]!, 0);
    await j.shot('item-blocks-open');
  });
});
