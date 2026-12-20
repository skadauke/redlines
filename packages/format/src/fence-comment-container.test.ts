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

const DIV = ['::: {.callout-note}', 'Its body here.', '', 'Second para.', ':::'];
const inside = (prefix: string) => DIV.map((line) => (prefix + line).replace(/[ \t]+$/, ''));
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
};

type At = (text: string) => Range;
const word =
  (needle: string): At =>
  (text) => ({ from: text.indexOf(needle), to: text.indexOf(needle) + needle.length });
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
    const after = comment(item, RANGES[range]!(item));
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
    const after = comment(quote, RANGES['the body into the closing fence']!(quote));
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
      const once = comment(text, range(text));
      const twice = comment(once, range(bodyOf(once)), 'd3ff');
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

describe('every container, range and line ending', () => {
  it('reads as it was in every view, keeps its quotes and items, and gives the bytes back', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [container, lf] of Object.entries(DOCS)) {
        const text = lf.replaceAll('\n', eol);
        for (const [name, range] of Object.entries(RANGES)) {
          for (const kind of ['comment', 'highlight'] as const) {
            if (kind === 'highlight' && name === 'a point at its start') continue;
            const label = `${kind} on ${name} in ${container}${eol === '\n' ? '' : ' (CRLF)'}`;
            const { changes, id } =
              kind === 'comment'
                ? addComment(text, range(text), 'A note.', ctx())
                : addHighlight(text, range(text), ctx());
            const after = applyChanges(text, changes);
            expect(newestView(after).text, label).toBe(text);
            expect(originalView(after).text, label).toBe(text);
            expect(holds(bodyOf(after)), label).toBe(holds(text));
            // No marker is on a fence's line.
            for (const line of bodyOf(after).split(/\r?\n/)) {
              if (line.includes(':::')) expect(line, label).not.toContain('<!--');
            }
            if (kind !== 'comment') continue;
            expect(applyChanges(after, deleteThread(after, id)), label).toBe(text);
            // A second comment on the same range, beside the first one's markers.
            const twice = comment(after, range(bodyOf(after)), 'd3ff');
            expect(newestView(twice).text, `a second ${label}`).toBe(text);
            expect(holds(bodyOf(twice)), `a second ${label}`).toBe(holds(text));
          }
        }
      }
    }
  }, 60_000);
});
