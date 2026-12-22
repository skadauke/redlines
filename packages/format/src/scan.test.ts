// @whole-tree: reads docs/format.md, the spec of record
import { readFileSync } from 'node:fs';
import { micromark } from 'micromark';
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table';
import { describe, expect, it } from 'vitest';
import { parse } from './parse.ts';
import { scan } from './scan.ts';

/** A marker in the text, used as an example. */
const MARK = '<!--ins k3x9-->x<!--/k3x9-->';
const OTHER_MARK = '<!--ins w8nn-->y<!--/w8nn-->';

const LEDGER_EXAMPLE = [
  '<!-- redlines',
  'version: 1',
  'marks:',
  '  k3x9: {by: ada, at: 2026-10-13T22:30Z}',
  '-->',
];

/** The ids of the marks that `parse` finds in the lines. */
function idsIn(...lines: string[]): string[] {
  return parse(lines.join('\n')).marks.map((mark) => mark.id);
}

describe('fenced code blocks', () => {
  it('hold no marker and no ledger', () => {
    const text = [
      '# Syntax',
      '',
      'A marker looks like this:',
      '',
      '```markdown',
      `We ship ${MARK} importer.`,
      '',
      ...LEDGER_EXAMPLE,
      '```',
      '',
      'That is all.',
      '',
    ].join('\n');
    const parsed = parse(text);
    expect(parsed.marks).toEqual([]);
    expect(parsed.ledgerRange).toBeNull();
    expect(parsed.warnings).toEqual([]);
    expect(parsed.text).toBe(text);
  });

  it('do not hide the ledger that follows an example of one', () => {
    const real = [`Real ${MARK}.`, '', ...LEDGER_EXAMPLE.map((l) => l.replace('22:30', '22:31'))];
    const text = ['Example:', '', '```', ...LEDGER_EXAMPLE, '```', '', ...real, ''].join('\n');
    const parsed = parse(text);
    expect(parsed.marks.map((mark) => mark.entry.at)).toEqual(['2026-10-13T22:31Z']);
    expect(parsed.ledgerRange?.from).toBeGreaterThan(text.indexOf('Real'));
    expect(parsed.warnings).toEqual([]);
  });

  it('end where CommonMark ends them', () => {
    const inside = `in ${MARK}`;
    const after = `after ${OTHER_MARK}`;
    // A fence closes with the same character, at least as many, and nothing after it.
    expect(idsIn('```', inside, '```', after)).toEqual(['w8nn']);
    expect(idsIn('~~~', inside, '~~~', after)).toEqual(['w8nn']);
    expect(idsIn('````', inside, '```', inside, '````', after)).toEqual(['w8nn']);
    expect(idsIn('```', inside, '~~~', inside, '```', after)).toEqual(['w8nn']);
    expect(idsIn('```', inside, '``` not a closing fence', after, '```')).toEqual([]);
    expect(idsIn('```js', inside, '  ```  ', after)).toEqual(['w8nn']);
    // An unclosed fence runs to the end of the file.
    expect(idsIn('```', inside, after)).toEqual([]);
    // Inside a list item or a block quote.
    expect(idsIn('- item', '', '    ```', `    ${inside}`, '    ```', after)).toEqual(['w8nn']);
    expect(idsIn('> ```', `> ${inside}`, '> ```', after)).toEqual(['w8nn']);
    expect(idsIn('1. ```', `   ${inside}`, '   ```', after)).toEqual(['w8nn']);
    // Three backticks closed on the same line are a code span, not a fence.
    expect(idsIn('``` code ```', MARK, after)).toEqual(['k3x9', 'w8nn']);
    // CRLF.
    expect(idsIn(...['```', inside, '```', after].map((line) => `${line}\r`))).toEqual(['w8nn']);
  });

  it('end where CommonMark ends them, in their container', () => {
    // Each case: the lines, and whether the mark on the last line is read. CommonMark (micromark)
    // reads it as a comment, not as code, exactly then.
    const after = `after ${OTHER_MARK}`;
    const inside = `in ${MARK}`;
    const cases: [string[], boolean][] = [
      // Up to three columns past where the content of the fence's container starts, and a tab is
      // four. At the top level that is the left edge, however the opening fence is indented.
      [['```', inside, '   ```', after], true],
      [['```', inside, '    ```', after], false],
      [['```', inside, '\t```', after], false],
      [['  ```', inside, '```', after], true],
      [['  ```', `    ${inside}`, '     ```', after], false],
      [[' ```', inside, '    ```', after], false],
      // In a list item, from where its content starts: the marker's, or that of the item above.
      [['- ```', `  ${inside}`, '     ```', after], true],
      [['- a', '', '  ```', `  ${inside}`, '     ```', after], true],
      [['- ```', `  ${inside}`, '  ```', after], true],
      // Out of the quote or the item, a line ends the block with its container, a blank one in a
      // quote too; a fence there opens a block of its own.
      [['> ```', `> ${inside}`, '>     ```', after], true],
      [['> ```', `> ${inside}`, '', after], true],
      [['> ```', `> ${inside}`, '```', after], false],
      [['> > ```', `> > ${inside}`, '> ```', after], true],
      [['>```', `>${inside}`, '> ```', after], true],
      [['- ```', `  ${inside}`, '', after], true],
      [['- ```', `  ${inside}`, '```', after], false],
      [['1. ```', `   ${inside}`, '  ```', after], false],
      [['- a', '', '  ```', `  ${inside}`, '      ```', after], true],
      // An ordered item numbered other than 1 can't interrupt a paragraph: after a line of text it
      // is text, and the fence after it opens a block. After a blank line, a heading or an item of
      // the same list it opens one.
      [['Text', '2. ```', inside, '```', after], false],
      [['Text', '3) ```', 'in', '```', after], false],
      [['Text', '', '2. ```', `   ${inside}`, '   ```', after], true],
      [['# H', '2. ```', `   ${inside}`, '   ```', after], true],
      [['1. a', '2. ```', `   ${inside}`, '   ```', after], true],
      [['Text', '1. ```', `   ${inside}`, '   ```', after], true],
    ];
    for (const [lines, read] of cases) {
      const html = micromark(lines.join('\n'), { allowDangerousHtml: true });
      expect(html.includes(OTHER_MARK), `CommonMark: ${JSON.stringify(lines)}`).toBe(read);
      expect(idsIn(...lines).includes('w8nn'), JSON.stringify(lines)).toBe(read);
    }
    // `2. ```` after text is no fence: the mark on the line after it is read.
    expect(idsIn('Text', '2. ```', inside, 'more')).toEqual(['k3x9']);
  });
});

describe('code spans', () => {
  it('hold no marker, even over several lines', () => {
    expect(idsIn(`Use \`${MARK}\` for that.`)).toEqual([]);
    expect(idsIn(`Use \`\`a \` ${MARK} b\`\` for that.`)).toEqual([]);
    expect(idsIn('A span `over', `two ${MARK} lines\` and more.`)).toEqual([]);
  });

  it('leave a marker after them, or between two of them', () => {
    expect(idsIn(`\`code\` ${MARK} \`more\``)).toEqual(['k3x9']);
  });

  it('do not let an unmatched backtick hide a marker', () => {
    // Nothing closes it, or it ends with its paragraph, its list item or its heading.
    expect(idsIn(`It is 5\` tall ${MARK}.`)).toEqual(['k3x9']);
    expect(idsIn('An odd `backtick', '', `then ${MARK}`, '', 'and `a span`')).toEqual(['k3x9']);
    expect(idsIn('- one `', `- two ${MARK} \``)).toEqual(['k3x9']);
    expect(idsIn('# A heading `', `${MARK} \``)).toEqual(['k3x9']);
    // A span closes with a run of the same length, not a longer or a shorter one.
    expect(idsIn(`\`\`a\` ${MARK} b`)).toEqual(['k3x9']);
    expect(idsIn(`\`a\`\` ${MARK} b\`\`\` c`)).toEqual(['k3x9']);
  });

  it('are not opened by an escaped backtick', () => {
    expect(idsIn(`\\\`${MARK}\\\``)).toEqual(['k3x9']);
    // The first backtick of a run is escaped, the rest opens a span.
    expect(idsIn(`\\\`\`${MARK}\``)).toEqual([]);
    // An escaped backslash escapes nothing.
    expect(idsIn(`\\\\\`${MARK}\``)).toEqual([]);
  });
});

describe('the format specification', () => {
  it('parses as a document with no marks and no ledger', () => {
    const spec = readFileSync(new URL('../../../docs/format.md', import.meta.url), 'utf8');
    const parsed = parse(spec);
    expect(parsed.marks).toEqual([]);
    expect(parsed.ledgerRange).toBeNull();
    expect(parsed.warnings).toEqual([]);
  });
});

describe('where a blank line is content', () => {
  /** The stretches of `text` that `scan` reports, as the text they cover. */
  const verbatim = (text: string) =>
    scan(text).verbatim.map((range) => text.slice(range.from, range.to));

  it('is a fenced code block, from the start of its first line to the end of its last', () => {
    expect(verbatim('Intro.\n\n```js\none\n\ntwo\n```\n\nAfter.')).toEqual([
      '```js\none\n\ntwo\n```',
    ]);
    expect(verbatim('~~~\none\n~~~\n')).toEqual(['~~~\none\n~~~']);
    // In a quote or a list item, with the prefix of the lines, and never closed.
    expect(verbatim('> ```\n> one\n> ```\n')).toEqual(['> ```\n> one\n> ```']);
    expect(verbatim('- item\n\n  ```\n  one\n')).toEqual(['  ```\n  one\n']);
  });

  it('is an HTML comment that is not a marker, and not the ledger', () => {
    expect(verbatim('A <!-- note\n\nmore --> b.')).toEqual(['<!-- note\n\nmore -->']);
    expect(verbatim(`${MARK}\n\n${LEDGER_EXAMPLE.join('\n')}\n`)).toEqual([]);
  });

  it('is a block of raw text, up to the line of its closing tag', () => {
    expect(verbatim('Intro.\n\n<pre>\none\n\ntwo\n</pre>\n\nAfter.')).toEqual([
      '<pre>\none\n\ntwo\n</pre>',
    ]);
    expect(verbatim('<SCRIPT type="x">\na\n\nb\n</script>\n')).toEqual([
      '<SCRIPT type="x">\na\n\nb\n</script>',
    ]);
    expect(verbatim('<style>\na {}\n')).toEqual(['<style>\na {}\n']);
    // A tag whose name only starts with one of them is another element.
    expect(verbatim('<prefix>\n\nx\n')).toEqual([]);
  });

  it('is nothing in text with none of these', () => {
    expect(verbatim('One.\n\nTwo `code` and <b>bold</b>.\n')).toEqual([]);
  });
});

describe('front matter (format §3.8)', () => {
  it('ends at its closing line, whatever an unclosed comment in it holds (#239)', () => {
    for (const closing of ['---', '...']) {
      const text = ['---', 'note: <!-- never closed', closing, '', `Words ${MARK} here.`].join(
        '\n',
      );
      expect(idsIn(...text.split('\n')), closing).toEqual(['k3x9']);
    }
  });

  it('still finds a comment that closes inside it', () => {
    const text = ['---', 'note: <!-- closed -->', '---', '', `Words ${MARK} here.`].join('\n');
    expect(idsIn(...text.split('\n'))).toEqual(['k3x9']);
  });
});

describe('code spans in a table (GFM, #376)', () => {
  /** What micromark with GFM tables shows of a text. */
  const read = (text: string) =>
    micromark(text, {
      allowDangerousHtml: true,
      extensions: [gfmTable()],
      htmlExtensions: [gfmTableHtml()],
    });

  it('end with their cell: a backtick in one cell pairs with none in another cell or row', () => {
    const cases: [string, string[]][] = [
      [`| \`a | ${MARK} | b\` |\n| - | - | - |`, ['k3x9']],
      [`\`a | ${MARK} | b\`\n--- | --- | ---`, ['k3x9']],
      [`| \`a | b |\n| - | - |\n| ${MARK} | c\` |`, ['k3x9']],
      [`> | \`a | b |\n> | - | - |\n> | ${MARK} | c\` |`, ['k3x9']],
      // `- | -` is a bullet, no delimiter row (micromark): the lines are no table, and the span that
      // a table would end at its cell runs on (the review of #1756).
      [`| a | b |\n- | -\n| \`x | ${MARK} y\` |`, []],
      [`| a | b |\n-|-\n| \`x | ${MARK} y\` |`, ['k3x9']],
      // A header that is a lazy line of a list item or a quote starts no table; after a paragraph's
      // line it does.
      [`- item\n\`a | b\n--- | ---\nc | ${MARK} d\``, []],
      [`1. item\n\`a | b\n--- | ---\nc | ${MARK} d\``, []],
      [`> q\n\`a | b\n--- | ---\nc | ${MARK} d\``, []],
      [`Words.\n\`a | b\n--- | ---\nc | ${MARK} d\``, ['k3x9']],
      [`- item\n  \`a | b\n  --- | ---\n  c | ${MARK} d\``, ['k3x9']],
      [`> q\n> \`a | b\n> --- | ---\n> c | ${MARK} d\``, ['k3x9']],
      // In its own cell a code span holds the marker, as anywhere.
      [`| a | \`b ${MARK}\` |\n| - | - |`, []],
      // An escaped pipe is in the cell.
      [`| \`a \\| ${MARK}\` | b |\n| - | - |`, []],
    ];
    for (const [text, ids] of cases) {
      expect(idsIn(text), text).toEqual(ids);
      // As micromark reads it: the marker shows as code exactly where the scan reads code.
      expect(read(text).includes('&lt;!--ins'), text).toBe(ids.length === 0);
    }
  });

  it('reach across lines in a paragraph, as before', () => {
    expect(idsIn('One `a', `c ${MARK} b\` two.`)).toEqual([]);
    // A marker never starts a line (format §3.2). Where a write would start one, the line is read as
    // the paragraph's, not as the HTML block micromark would make of it, so that the write is read
    // as in code, and refused.
    expect(idsIn('One `a', `${MARK} b\` two.`)).toEqual([]);
    expect(idsIn('> One `a', `> ${MARK} b\` two.`)).toEqual([]);
    // Lines with pipes and no delimiter row are a paragraph.
    expect(idsIn('One `a | b', `c ${MARK} | d\` two.`)).toEqual([]);
  });
});

describe('where a table or a paragraph ends, as micromark reads it (#1766)', () => {
  /** What micromark with GFM tables shows of a text. */
  const read = (text: string) =>
    micromark(text, {
      allowDangerousHtml: true,
      extensions: [gfmTable()],
      htmlExtensions: [gfmTableHtml()],
    });

  /** Each case: the text, and whether the scan reads its marker; micromark must show the marker as
   * code exactly where the scan reads none. */
  const expectAsMicromark = (cases: [string, boolean][]) => {
    for (const [text, read_] of cases) {
      expect(idsIn(text), text).toEqual(read_ ? ['k3x9'] : []);
      expect(read(text).includes('&lt;!--ins'), text).toBe(!read_);
    }
  };

  it('is no table where the header and the delimiter row have other numbers of cells (GFM)', () => {
    expectAsMicromark([
      // Two cells over three, and three over two: a paragraph, whose span runs on.
      [`\`a | b\n--- | --- | ---\nc | ${MARK} d\``, false],
      [`| \`a | b | c |\n| - | - |\n| ${MARK} | d\` |`, false],
      [`| \`a |\n| - | - |\n| ${MARK} d\` |`, false],
      // As many: a table, whose span ends with its cell.
      [`\`a | b\n--- | ---\nc | ${MARK} d\``, true],
      [`| \`a | b | c |\n| - | - | - |\n| ${MARK} | d\` | e |`, true],
      // An escaped pipe is in its cell; an escaped backslash escapes no pipe.
      [`| \`a \\| b |\n| - |\n| ${MARK} c\` |`, true],
      [`| \`a \\| b |\n| - | - |\n| ${MARK} c\` |`, false],
      [`| \`a \\\\| b |\n| - | - |\n| ${MARK} c\` |`, true],
      // White space alone between two pipes is a cell; a pipe at either end ends none.
      [`| \`a |  | b |\n| - | - | - |\n| ${MARK} c\` | | |`, true],
      [`\`a | b |\n-- | -- | --\nd ${MARK} | c\``, false],
      [`\`a | b |\n-- | --\nd ${MARK} | c\``, true],
      // A marker in a cell is in the cell, and counts as its text.
      [`| \`a | <!--cmt w8nn-->\n| - | - |\n| ${MARK} | c\` |`, true],
      // The header of a list item's table is counted after the item's marker.
      [`- \`a | b\n  -- | --\n  c | ${MARK} d\``, true],
      [`- \`a | b\n  -- | -- | --\n  c | ${MARK} d\``, false],
    ]);
  });

  it('ends a table at a line that opens a quote, or stands outside its container', () => {
    expectAsMicromark([
      // A quote right after the rows is a quote, whose span runs on in it.
      [`| a | b |\n| - | - |\n| c | d |\n> q \`x\n> m ${MARK} y\` z`, false],
      [`a | b\n- | -\nc | d\n> q \`x\n> m ${MARK} y\` z`, false],
      [`> | a | b |\n> | - | - |\n> > q \`x\n> > m ${MARK} y\` z`, false],
      // A table takes no lazy line: the line after it outside its quote or item is a paragraph.
      [`> | a | b |\n> | - | - |\n\`x | ${MARK} y\``, false],
      [`- | a | b |\n  | - | - |\n\`x | ${MARK} y\``, false],
      [`1. | a | b |\n   | - | - |\n  \`x | ${MARK} y\``, false],
      // In its container a line is a row.
      [`> | a | b |\n> | - | - |\n> \`x | ${MARK} y\``, true],
      [`- | a | b |\n  | - | - |\n  \`x | ${MARK} y\``, true],
    ]);
  });

  it('ends a paragraph at a line that opens a quote, or starts with a comment', () => {
    expectAsMicromark([
      // A quote interrupts a paragraph; a lazy line goes on in a quote's.
      [`One \`a\n> c ${MARK} b\` two.`, true],
      [`> One \`a\n> > c ${MARK} b\` two.`, true],
      [`> One \`a\nc ${MARK} b\` two.`, false],
      [`> > One \`a\n> c ${MARK} b\` two.`, false],
      // A line that starts with a comment starts an HTML block: no span reaches it, and none is in it.
      [`One \`a\n<!-- note --> ${MARK} b\` two.`, true],
      [`| a | b |\n| - | - |\n<!-- note --> \`c | ${MARK} d\``, true],
      [`- One \`a\n  <!-- note --> ${MARK} b\` two.`, true],
      // Indented further, the comment is in the paragraph.
      [`One \`a\n    <!-- note --> ${MARK} b\` two.`, false],
      // An indented line right after the HTML block is indented code.
      [`<!-- note -->\n    \`x\nc ${MARK} y\` z`, true],
      // Three backticks with a backtick after them are no fence, and the paragraph goes on.
      [`One \`a\n\`\`\`b ${MARK} c\` two.`, false],
    ]);
  });
});
