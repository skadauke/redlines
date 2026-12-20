// A comment or a highlight at a div's fence, or at the start of its body, in a list item or a quote
// of a `.qmd` (#1704). The marker that stands on a line of its own takes the white space and the
// quote markers of the line it stands beside, so that it is a line of the same item and quote: at
// the left edge it is an HTML block that ends both for other readers. At the top level nothing
// changes (`fence-comment.test.ts`).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment, deleteThread } from './comments.ts';
import { addHighlight } from './highlights.ts';
import { readAs } from './oracle.ts';
import { ada, bodyOf, context } from './test-helpers.ts';
import type { Range } from './types.ts';
import { newestView, originalView } from './views.ts';

const ctx = (id = 'c2bd') => context(ada, [id], { dialect: 'pandoc' });

/** The quotes, lists and items micromark reads, with the text in them: a marker's own line splits a
 * paragraph in two for a reader that knows no div, so the paragraphs are not compared. */
const holds = (text: string) =>
  readAs(text)
    .replace(/<\/?p>/g, '')
    .replace(/\s+/g, ' ');

/** No line's text starts with a marker that has text after it on the line (hardening property 3):
 * after the quote markers, a bullet or a number, the rest of the line would be read as HTML. A line of
 * nothing but markers is one of its own; after a heading's `#`s a marker is inline. */
const startsWithMarker = (text: string) =>
  text.split(/\r?\n/).filter((line) => {
    const rest = line.replace(
      /^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d{1,9}[.)][ \t]+))*[ \t]*/,
      '',
    );
    return rest.startsWith('<!--') && rest.replace(/<!--[^]*?-->/g, '').trim() !== '';
  });

const DIV = ['::: {.callout-note}', 'Its body here.', '', 'Second para.', ':::'];
/** The body as a list, and as a quote of two paragraphs (the review of #1973). */
const LIST_DIV = ['::: {.callout-note}', '- Its body here.', '- Second para.', ':::'];
const QUOTE_DIV = ['::: {.callout-note}', '> Its body here.', '>', '> Second para.', ':::'];
/** The body under a heading, which Quarto takes for the callout's title. */
const HEADING_DIV = ['::: {.callout-note}', '## Its body here.', '', 'Second para.', ':::'];
const inside = (prefix: string, div = DIV) =>
  div.map((line) => (prefix + line).replace(/[ \t]+$/, ''));
const doc = (...lines: string[]) => [...lines, '', 'After.', ''].join('\n');
const DOCS: Record<string, string> = {
  'an item': doc('- An item', '', ...inside('  ')),
  'a nested item': doc('- An item', '', '  - Inner', '', ...inside('    ')),
  'an item three deep': doc('- A', '', '  - B', '', '    - C', '', ...inside('      ')),
  'a numbered item': doc('1. An item', '', ...inside('   ')),
  'a quote': doc('> A quote', '>', ...inside('> ')),
  'a quote in an item': doc('- An item', '', ...inside('  > ')),
  'an item in a quote': doc('> - An item', '>', ...inside('>   ')),
  'an item with an item after it': doc('- An item', '', ...inside('  '), '', '- Next'),
  'the top level': doc('Para', '', ...inside('')),
  'a list body in an item': doc('- An item', '', ...inside('  ', LIST_DIV)),
  'a list body in a quote': doc('> A quote', '>', ...inside('> ', LIST_DIV)),
  'a list body at the top level': doc('Para', '', ...inside('', LIST_DIV)),
  'a quote body in an item': doc('- An item', '', ...inside('  ', QUOTE_DIV)),
  'a quote body in a quote': doc('> A quote', '>', ...inside('> ', QUOTE_DIV)),
  'a heading body in an item': doc('- An item', '', ...inside('  ', HEADING_DIV)),
  'a heading body in a quote': doc('> A quote', '>', ...inside('> ', HEADING_DIV)),
  'a heading body at the top level': doc('Para', '', ...inside('', HEADING_DIV)),
};

/** A range on the text, or none where the text has nothing for it to be on. */
type At = (text: string) => Range | undefined;
/** Where the line that `needle` is on starts. */
const lineOf = (text: string, needle: string) => text.lastIndexOf('\n', text.indexOf(needle)) + 1;
/** Where the line after the one that `needle` is on starts. */
const lineAfter = (text: string, needle: string) => text.indexOf('\n', text.indexOf(needle)) + 1;
const word =
  (needle: string) =>
  (text: string): Range => ({
    from: text.indexOf(needle),
    to: text.indexOf(needle) + needle.length,
  });
const RANGES: Record<string, At> = {
  "the body's first line": word('Its body here.'),
  'its first word': word('Its'),
  'a point at its start': (text) => ({ from: text.indexOf('Its'), to: text.indexOf('Its') }),
  "from the line's first column": (text) => ({
    from: text.lastIndexOf('\n', text.indexOf('Its')) + 1,
    to: text.indexOf('Its') + 3,
  }),
  'the whole body': (text) => ({ from: text.indexOf('Its'), to: text.indexOf('para.') + 5 }),
  'the opening fence': word('::: {.callout-note}'),
  'the opening fence into the body': (text) => ({
    from: text.indexOf(':::'),
    to: text.indexOf('body') + 4,
  }),
  'the body into the closing fence': (text) => ({
    from: text.indexOf('Second'),
    to: text.lastIndexOf(':::') + 3,
  }),
  'the closing fence': (text) => ({
    from: text.lastIndexOf(':::'),
    to: text.lastIndexOf(':::') + 3,
  }),
  'text above into the body': (text) => ({ from: text.search(/[A-Z]/), to: text.indexOf('body') }),
  // A triple-click: the line and its line break, which ends at the start of the next line.
  "the body's first line with its line break": (text) => ({
    from: lineOf(text, 'Its'),
    to: lineAfter(text, 'Its'),
  }),
  'the second line with its line break': (text) => ({
    from: lineOf(text, 'Second'),
    to: lineAfter(text, 'Second'),
  }),
  'from the first line to the start of the second paragraph': (text) => ({
    from: lineOf(text, 'Its'),
    to: lineOf(text, 'Second'),
  }),
  'into the bullet of the second line': (text) => {
    const bullet = text.indexOf('- Second');
    return bullet === -1 ? undefined : { from: text.indexOf('body'), to: bullet + 1 };
  },
  'the bullet alone': (text) => {
    const bullet = text.indexOf('- Its');
    return bullet === -1 ? undefined : { from: bullet, to: bullet + 1 };
  },
};

const item = DOCS['an item']!;
const comment = (text: string, range: Range, id = 'c2bd') =>
  applyChanges(text, addComment(text, range, 'A note.', ctx(id)).changes);

describe('the start of a callout in a list item (#1704)', () => {
  it.each([
    ["the body's first line", '  <!--cmt c2bd-->\n  Its body here.<!--/c2bd-->\n'],
    ['its first word', '  <!--cmt c2bd-->\n  Its<!--/c2bd--> body here.\n'],
    ['a point at its start', '  <!--cmt c2bd-->\n  Its body here.\n'],
    ["from the line's first column", '  <!--cmt c2bd-->\n  Its<!--/c2bd--> body here.\n'],
  ])('a comment on %s has its opener on a line of the item, under the fence', (range, written) => {
    const after = comment(item, RANGES[range]!(item)!);
    expect(bodyOf(after)).toContain(`\n  ::: {.callout-note}\n${written}`);
    expect(newestView(after).text).toBe(item);
  });

  it('a highlight has the same form', () => {
    const { changes } = addHighlight(item, word('Its body here.')(item), ctx());
    expect(bodyOf(applyChanges(item, changes))).toContain(
      '\n  ::: {.callout-note}\n  <!--hl c2bd-->\n  Its body here.<!--/c2bd-->\n',
    );
  });

  it('a word in the middle and the last word are placed as before', () => {
    expect(bodyOf(comment(item, word('body')(item)))).toContain(
      '  Its <!--cmt c2bd-->body<!--/c2bd--> here.',
    );
    expect(bodyOf(comment(item, word('here.')(item)))).toContain(
      '  Its body <!--cmt c2bd-->here.<!--/c2bd-->',
    );
  });

  it('in a nested item, and in a quote, the opener takes the prefix of the line', () => {
    const nested = DOCS['a nested item']!;
    expect(bodyOf(comment(nested, word('Its')(nested)))).toContain(
      '\n    ::: {.callout-note}\n    <!--cmt c2bd-->\n    Its<!--/c2bd--> body here.\n',
    );
    const quote = DOCS['a quote']!;
    expect(bodyOf(comment(quote, word('Its')(quote)))).toContain(
      '\n> ::: {.callout-note}\n> <!--cmt c2bd-->\n> Its<!--/c2bd--> body here.\n',
    );
  });
});

describe('a fence of a div in a list item or a quote', () => {
  it('the whole div has its markers on lines of the item, not at the left edge', () => {
    expect(bodyOf(comment(item, word('::: {.callout-note}')(item)))).toBe(
      [
        '- An item',
        '',
        '  <!--cmt c2bd-->',
        '  ::: {.callout-note}',
        '  Its body here.',
        '',
        '  Second para.',
        '  :::',
        '  <!--/c2bd-->',
        '',
        'After.',
      ].join('\n'),
    );
  });

  it('a range from the body into the closing fence has its closer above the fence, in the quote', () => {
    const quote = DOCS['a quote']!;
    const after = comment(quote, RANGES['the body into the closing fence']!(quote)!);
    expect(bodyOf(after)).toContain('\n> Second para.\n> <!--/c2bd-->\n> :::\n');
    expect(newestView(after).text).toBe(quote);
  });

  it('a second mark around the div goes outside the first, on lines of the item', () => {
    const once = comment(item, word('::: {.callout-note}')(item));
    const twice = comment(once, word('::: {.callout-note}')(bodyOf(once)), 'd3ff');
    expect(bodyOf(twice)).toContain(
      '\n  <!--cmt d3ff-->\n  <!--cmt c2bd-->\n  ::: {.callout-note}\n',
    );
    expect(bodyOf(twice)).toContain('\n  :::\n  <!--/c2bd-->\n  <!--/d3ff-->\n');
    expect(newestView(twice).text).toBe(item);
  });

  it('two closers above the closing fence are both read as syntax, at the top level too', () => {
    for (const name of ['an item', 'the top level']) {
      const text = DOCS[name]!;
      const range = RANGES['the body into the closing fence']!;
      const once = comment(text, range(text)!);
      const twice = comment(once, range(bodyOf(once))!, 'd3ff');
      expect(newestView(twice).text, name).toBe(text);
      expect(originalView(twice).text, name).toBe(text);
    }
  });

  it('a file written before, with the markers at the left edge, is read as it was', () => {
    const file = comment(item, word('::: {.callout-note}')(item))
      .replace('  <!--cmt c2bd-->\n', '<!--cmt c2bd-->\n')
      .replace('  :::\n  <!--/c2bd-->', '  :::\n<!--/c2bd-->');
    expect(bodyOf(file)).toContain('\n<!--cmt c2bd-->\n  ::: {.callout-note}');
    expect(newestView(file).text).toBe(item);
    expect(applyChanges(file, deleteThread(file, 'c2bd'))).toBe(item);
  });
});

describe('a range that ends at the start of a line of the body (the review of #1973)', () => {
  // A triple-click selects a line and its line break, so it ends at the start of the next line: a
  // closer there started a list item's text or a paragraph's line, and the rest of the line was read
  // as HTML. The end goes back to the end of the text above it.
  const lineOf = (text: string, needle: string) => text.lastIndexOf('\n', text.indexOf(needle)) + 1;

  it('a list in a callout in a quote in an item: the first item and its line break', () => {
    const text = doc(
      '- An item',
      '',
      '  > ::: {.callout-note}',
      '  > - one',
      '  > - two',
      '  > :::',
    );
    const range = { from: lineOf(text, '- one'), to: lineOf(text, '- two') };
    for (const [kind, add] of [
      ['cmt', () => addComment(text, range, 'A note.', ctx()).changes],
      ['hl', () => addHighlight(text, range, ctx()).changes],
    ] as const) {
      const after = applyChanges(text, add());
      expect(bodyOf(after), kind).toContain(
        `  > ::: {.callout-note}\n  > <!--${kind} c2bd-->\n  > - one<!--/c2bd-->\n  > - two\n`,
      );
      expect(readAs(after), kind).toBe(readAs(text));
    }
  });

  it('two paragraphs in a quote: the next paragraph stays one', () => {
    const text = doc(
      '> A',
      '>',
      '> ::: {.callout-note}',
      '> Its body here.',
      '>',
      '> More.',
      '> :::',
    );
    const after = comment(text, { from: lineOf(text, 'Its'), to: lineOf(text, 'More.') });
    expect(bodyOf(after)).toContain(
      '> <!--cmt c2bd-->\n> Its body here.<!--/c2bd-->\n>\n> More.\n',
    );
    expect(readAs(after)).toContain('<p>More.\n:::</p>');
  });

  it('the bullet alone is a point comment above the list', () => {
    const text = doc('- An item', '', '  ::: {.callout-note}', '  - **one** x', '  - two', '  :::');
    const bullet = text.indexOf('- **');
    const after = comment(text, { from: bullet, to: bullet + 1 });
    expect(bodyOf(after)).toContain('  ::: {.callout-note}\n  <!--cmt c2bd-->\n  - **one** x\n');
    expect(readAs(after)).toBe(readAs(text));
  });
});

describe('a body that starts with a heading (the review of #1973)', () => {
  // Quarto takes the heading for the callout's title: an opener on a line of its own in front of it
  // would be a block there, and the callout would lose its title. The opener goes in the heading.
  it.each([
    ['an item', 'a heading body in an item', '  ## '],
    ['a quote', 'a heading body in a quote', '> ## '],
    ['the top level', 'a heading body at the top level', '## '],
  ])('in %s, from the line’s first column, its `#` or its text', (_, name, prefix) => {
    const text = DOCS[name]!;
    const line = text.lastIndexOf('\n', text.indexOf('## Its')) + 1;
    const end = text.indexOf('Its') + 3;
    for (const from of [line, text.indexOf('## Its'), text.indexOf('Its')]) {
      const after = comment(text, { from, to: end });
      expect(bodyOf(after)).toContain(`\n${prefix}<!--cmt c2bd-->Its<!--/c2bd--> body here.\n`);
      expect(readAs(after)).toBe(readAs(text));
    }
  });
});

describe('every container, range and line ending', () => {
  it('reads as it was in every view, keeps its quotes and items, and gives the bytes back', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [container, lf] of Object.entries(DOCS)) {
        const text = lf.replaceAll('\n', eol);
        for (const [name, at] of Object.entries(RANGES)) {
          const range = at(text);
          if (!range) continue;
          for (const kind of ['comment', 'highlight'] as const) {
            if (kind === 'highlight' && name === 'a point at its start') continue;
            const label = `${kind} on ${name} in ${container}${eol === '\n' ? '' : ' (CRLF)'}`;
            // A bullet is no text: a comment on it is a point comment, and a highlight is asked for
            // text, as on any empty selection.
            if (kind === 'highlight' && name === 'the bullet alone') {
              expect(() => addHighlight(text, range, ctx()), label).toThrow(
                'Select some text to highlight.',
              );
              continue;
            }
            const { changes, id } =
              kind === 'comment'
                ? addComment(text, range, 'A note.', ctx())
                : addHighlight(text, range, ctx());
            const after = applyChanges(text, changes);
            expect(newestView(after).text, label).toBe(text);
            expect(originalView(after).text, label).toBe(text);
            expect(holds(bodyOf(after)), label).toBe(holds(text));
            expect(startsWithMarker(bodyOf(after)), label).toEqual([]);
            // No marker is on a fence's line.
            for (const line of bodyOf(after).split(/\r?\n/)) {
              if (line.includes(':::')) expect(line, label).not.toContain('<!--');
            }
            if (kind !== 'comment') continue;
            expect(applyChanges(after, deleteThread(after, id)), label).toBe(text);
            // A second comment on the same range, beside the first one's markers.
            const twice = comment(after, at(bodyOf(after))!, 'd3ff');
            expect(newestView(twice).text, `a second ${label}`).toBe(text);
            expect(holds(bodyOf(twice)), `a second ${label}`).toBe(holds(text));
            expect(startsWithMarker(bodyOf(twice)), `a second ${label}`).toEqual([]);
          }
        }
      }
    }
  }, 240_000);
});
