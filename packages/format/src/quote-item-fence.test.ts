// #2293: fenced code in a block quote that starts a list item (`- > ````). The scan didn't read its
// fence, so a key in the code was written with markers inside the code, which a reader shows as
// code. The scan reads the fence now, and a key in the code is written as in fenced code anywhere
// else (format §3.5, §3.8): a replacement of the block, or the editor asks.

import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { EditError } from './errors.ts';
import { expectWidened } from './oracle.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const CLOSED = '- > ```\n  > let a = 1;\n  > let b = 2;\n  > let c = 3;\n  > ```\n\nAfter that.\n';
const OPEN = '- > ```\n  > let a = 1;\n  > let b = 2;\n  > let c = 3;\n\nAfter that.\n';

/** The edit a key makes at the second letter of the code line that starts with `word`. */
const keys: [string, (at: number) => { from: number; to: number; insert: string }][] = [
  ['a letter', (at) => ({ from: at, to: at, insert: 'x' })],
  ['Return', (at) => ({ from: at, to: at, insert: '\n  > ' })],
  ['Backspace', (at) => ({ from: at - 1, to: at, insert: '' })],
  ['a paste', (at) => ({ from: at, to: at, insert: 'y = 0;\n  > let z' })],
];

/** The lines of the fenced block in `text`, as the scan reads it. */
function codeOf(text: string): string {
  const fence = scan(text).verbatim.find((range) => range.kind === 'fence');
  expect(fence, 'the scan reads the fence').toBeDefined();
  return text.slice(fence!.from, fence!.to);
}

describe('#2293: a key in fenced code in a quote that starts a list item', () => {
  it('the scan reads the fence, closed or not, and a marker in the code is code', () => {
    for (const body of [CLOSED, OPEN]) {
      const text = file(body.replace('let b', 'let <!--ins k3x9-->b<!--/k3x9-->'), { k3x9: 'bo' });
      expect(codeOf(text)).toContain('<!--ins k3x9-->');
      expect(parse(text).marks).toEqual([]);
    }
  });

  it('a closing fence ends the block, and so does a line outside the item', () => {
    const closed = file(CLOSED);
    expect(codeOf(closed).endsWith('  > ```')).toBe(true);
    const outside = file('- > ```\n  > let a = 1;\n> let b = 2;\n');
    expect(codeOf(outside)).toBe('- > ```\n  > let a = 1;');
    const ordered = file('1. > ~~~\n   > let a = 1;\n   > ~~~\n\nAfter.\n');
    expect(codeOf(ordered)).toBe('1. > ~~~\n   > let a = 1;\n   > ~~~');
  });

  for (const [shape, body] of [
    ['closed', CLOSED],
    ['no closing fence', OPEN],
  ] as const) {
    for (const eol of ['\n', '\r\n']) {
      for (const beside of [false, true]) {
        for (const word of ['let a', 'let b', 'let c']) {
          for (const [key, edit] of keys) {
            const name = `${shape}, ${JSON.stringify(eol)}${beside ? ", Bo's mark after" : ''}, ${key} in “${word}”`;
            it(name, () => {
              const marked = beside
                ? body.replace('After that.', 'After <!--ins k3x9-->all<!--/k3x9--> that.')
                : body;
              const text = file(marked, beside ? { k3x9: 'bo' } : {}).replace(/\r?\n/g, eol);
              const at = text.indexOf(word) + 1;
              const change = edit(at);
              change.insert = change.insert.replace(/\n/g, eol);
              const applied = `${text.slice(0, change.from)}${change.insert}${text.slice(change.to)}`;
              let changes;
              try {
                changes = trackedEdits(text, [change], context(ada, ['m2bd', 'n8fx'])).changes;
              } catch (error) {
                // The editor asks to make the edit without tracking, in the words of code that
                // starts a list item.
                expect(error).toBeInstanceOf(EditError);
                expect((error as EditError).code).toBe('inside-code');
                expect((error as EditError).message).toBe(
                  "A change in code that starts a list item can't be tracked.",
                );
                return;
              }
              const after = expectWidened(name, text, changes);
              // The new mark is read, not code: no marker of it stands in the code.
              const marks = parse(after).marks.filter((mark) => mark.entry.by === 'ada');
              expect(marks.length, 'the key’s mark is read').toBeGreaterThan(0);
              expect(newestView(after).text.replace(/\r\n/g, '\n')).toContain(
                bodyOf(applied).replace(/\r\n/g, '\n').split('\n\nAfter')[0],
              );
              if (beside) {
                expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
              }
            });
          }
        }
      }
    }
  }
});

// The review of #2385: files that micromark and the scan read alike before, and the first fix read
// otherwise. Each mark is read as a mark exactly where micromark reads its marker as text, and not
// where micromark reads it as code. (Their marks have no entry in a ledger: the scan reads markers
// all the same.)
const READ_ALIKE: [string, string[]][] = [
  ['- a\n- >    ~~~~ a b\n      > ~~~~~\n      > c<!--ins pbbb-->z<!--/pbbb-->\n   > ~~~~\n', []],
  [
    '> q\n - > ```\n      > ````\n      > ````\n  >\tc<!--ins pbbb-->z<!--/pbbb-->\n  > c<!--ins pbbc-->z<!--/pbbc-->\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbb', 'pbbc', 'pbbd'],
  ],
  [
    'Para.\n* > ~~~ js\n      > c<!--ins pbbb-->z<!--/pbbb-->\n  >\tc<!--ins pbbc-->z<!--/pbbc-->\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbc', 'pbbd'],
  ],
  [
    '> q\n-    > ~~~~ a b\n      > ~~~~\n    >   c<!--ins pbbb-->z<!--/pbbb-->\n\nAfter <!--ins pbbc-->z<!--/pbbc-->.\n',
    ['pbbc'],
  ],
  [
    'Para.\r\n- >\t````\r\n      > c<!--ins pbbb-->z<!--/pbbb-->\r\n  > > c<!--ins pbbc-->z<!--/pbbc-->\r\n  > ````\r\n  >c<!--ins pbbd-->z<!--/pbbd-->\r\n\r\nAfter <!--ins pbbf-->z<!--/pbbf-->.\r\n',
    ['pbbc', 'pbbf'],
  ],
  [
    '- a\n- >~~~ js\n    > ~~~~\n      > c<!--ins pbbb-->z<!--/pbbb-->\n   > c<!--ins pbbc-->z<!--/pbbc-->\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbc', 'pbbd'],
  ],
  [
    'Para.\n+ > ```\n      > c<!--ins pbbb-->z<!--/pbbb-->\n    > ```\n     > c<!--ins pbbc-->z<!--/pbbc-->\n  >\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbd'],
  ],
  [
    '- a\r\n10. > ~~~~ a b\r\n      > ~~~~\r\n  > \r\n      > c<!--ins pbbb-->z<!--/pbbb-->\r\n  >\tc<!--ins pbbc-->z<!--/pbbc-->\r\n\r\nAfter <!--ins pbbd-->z<!--/pbbd-->.\r\n',
    ['pbbc', 'pbbd'],
  ],
  [
    '> q\n- >````\n  >\tc<!--ins pbbb-->z<!--/pbbb-->\n\t> c<!--ins pbbc-->z<!--/pbbc-->\n      > c<!--ins pbbd-->z<!--/pbbd-->\n    >   c<!--ins pbbf-->z<!--/pbbf-->\n\nAfter <!--ins pbbg-->z<!--/pbbg-->.\n',
    ['pbbf', 'pbbg'],
  ],
  [
    '- a\n- >  ````\n      > c<!--ins pbbb-->z<!--/pbbb-->\n  >    c<!--ins pbbc-->z<!--/pbbc-->\n  > \n>   > c<!--ins pbbd-->z<!--/pbbd-->\n\nAfter <!--ins pbbf-->z<!--/pbbf-->.\n',
    ['pbbc', 'pbbd', 'pbbf'],
  ],
  [
    '- a\n\n- >```\n      > c<!--ins pbbb-->z<!--/pbbb-->\n\t> c<!--ins pbbc-->z<!--/pbbc-->\n  >\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbc', 'pbbd'],
  ],
  ['* > ~~~~ a b\r\n   > ~~~~\r\n    > ~~~~~\r\n> c<!--ins pbbb-->z<!--/pbbb-->\r\n', ['pbbb']],
  [
    '- a\n- >  ~~~~ a b\n     > c<!--ins pbbb-->z<!--/pbbb-->\n   > ~~~~\n      > c<!--ins pbbc-->z<!--/pbbc-->\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbd'],
  ],
  [
    '- a\n\n* > ~~~~ a b\n      > c<!--ins pbbb-->z<!--/pbbb-->\n  >   c<!--ins pbbc-->z<!--/pbbc-->\n   > ~~~~\n\nAfter <!--ins pbbd-->z<!--/pbbd-->.\n',
    ['pbbc', 'pbbd'],
  ],
  [
    '> q\n-    > ~~~~ a b\n      > ~~~~\n      > ~~~~\n>c<!--ins pbbb-->z<!--/pbbb-->\n\nAfter <!--ins pbbc-->z<!--/pbbc-->.\n',
    ['pbbb', 'pbbc'],
  ],
  [
    'Para.\n- >    ~~~~ a b\n  >   ~~~~\n      > c<!--ins pbbb-->z<!--/pbbb-->\n\nAfter <!--ins pbbc-->z<!--/pbbc-->.\n',
    ['pbbc'],
  ],
  [
    'Para.\n- >~~~~ a b\n      > c<!--ins pbbb-->z<!--/pbbb-->\n  >\tc<!--ins pbbc-->z<!--/pbbc-->\n>c<!--ins pbbd-->z<!--/pbbd-->\n\nAfter <!--ins pbbf-->z<!--/pbbf-->.\n',
    ['pbbc', 'pbbd', 'pbbf'],
  ],
  [
    '> q\r\n- > ```\r\n      > c<!--ins pbbb-->z<!--/pbbb-->\r\n  >    c<!--ins pbbc-->z<!--/pbbc-->\r\n\tc<!--ins pbbd-->z<!--/pbbd-->\r\n\r\nAfter <!--ins pbbf-->z<!--/pbbf-->.\r\n',
    ['pbbc', 'pbbd', 'pbbf'],
  ],
  [
    '> q\n- >\t~~~ js\n  > \n      > ~~~\n  >   ~~~~\n>c<!--ins pbbb-->z<!--/pbbb-->\n\nAfter <!--ins pbbc-->z<!--/pbbc-->.\n',
    ['pbbb', 'pbbc'],
  ],
];

describe('#2385: a fence in a quote in a list item ends where CommonMark ends it', () => {
  READ_ALIKE.forEach(([text, marks], index) => {
    it(`row ${index + 1}: ${JSON.stringify(text.split(/\r?\n/).find((line) => /```|~~~/.test(line)))}`, () => {
      const read = scan(text)
        .markers.filter((marker) => marker.type === 'open')
        .map((marker) => marker.id);
      expect(read).toEqual(marks);
      // The same as micromark reads it: a marker it reads as text is a mark, one in code is code.
      const html = micromark(text, { allowDangerousHtml: true });
      for (const id of new Set([...text.matchAll(/<!--ins ([a-z]{4})-->/g)].map((m) => m[1]))) {
        expect(html.includes(`&lt;!--ins ${id}--&gt;`), id).toBe(!marks.includes(id!));
      }
    });
  });

  it('a letter left of the closing fence’s `>` makes that line text, and the closer ends it', () => {
    for (const [body, prefix] of [
      ['- > ```\n  > let a = 1;\n  > ```\n', '  '],
      ['1. > ```\n   > let a = 1;\n   > ```\n\nAfter.\n', '   '],
      ['- - > ```\n    > let a = 1;\n    > ```\n', '    '],
      ['- > - ```\n  >   let a = 1;\n  >   ```\n', '  '],
    ] as const) {
      for (const eol of ['\n', '\r\n']) {
        const text = file(body).replace(/\r?\n/g, eol);
        const close = text.lastIndexOf('```');
        const at = text.lastIndexOf('\n', close) + 1 + prefix.length;
        const name = `${JSON.stringify(body)} ${JSON.stringify(eol)}`;
        const { changes } = trackedEdits(
          text,
          [{ from: at, to: at, insert: 'x' }],
          context(ada, ['m2bd']),
        );
        const after = expectWidened(name, text, changes);
        expect(after, name).toMatch(/x> *```<!--\/m2bd-->/);
      }
    }
  });
});

describe('#2385: a deletion in the run of a fence in a quote that starts an item', () => {
  for (const [open, run] of [
    ['- > ```', '```'],
    ['1. > ~~~', '~~~'],
    ['- - > ````', '````'],
  ] as const) {
    for (const eol of ['\n', '\r\n']) {
      for (const after of ['', '\n\nAfter that.']) {
        const name = `${open}, ${JSON.stringify(eol)}${after ? ', a paragraph after' : ''}`;
        it(`${name}: written, never asked`, () => {
          const pad = ' '.repeat(open.indexOf('>'));
          const body = `Intro that.\n\n${open}\n${pad}> let a = 1;\n${pad}> let b = 2;${after}\n`;
          const text = file(body).replace(/\r?\n/g, eol);
          const end = text.indexOf(run) + run.length;
          const changes = trackedEdits(
            text,
            [{ from: end - 1, to: end, insert: '' }],
            context(ada, ['m2bd', 'n8fx']),
          ).changes;
          const written = expectWidened(name, text, changes);
          // Three backticks or tildes become two, and the line text: a deletion where it is. Four
          // become three, still a fence, and the block is replaced (§3.12).
          if (run.length === 3) expect(written).toContain(`${open.slice(0, -1)}<!--del m2bd `);
          else expect(written).toMatch(/<!--sub m2bd /);
        });
      }
    }
  }
});

describe('#2385 round 3: what CommonMark reads around such a fence', () => {
  /** Whether micromark and the scan both read Bo's insertion on the last line as a mark (or both as
   * code). */
  const agree = (body: string) => {
    const text = `${body}<!--ins k3x9-->z<!--/k3x9-->\n`;
    const code = micromark(text, { allowDangerousHtml: true }).includes('&lt;!--ins');
    expect(scan(text).markers.length === 0, JSON.stringify(text)).toBe(code);
  };

  it('a deeper quote whose `>` stands left of the inner item’s content ends the fence', () => {
    agree('- > - ```\n  > >   c');
    agree('- > - ```\n  >   > c');
    agree('- > ```\n  > >   c');
  });

  it('a quote line at the left edge after the fence ends the item: indented code after it', () => {
    agree('- > ```\n  > ```\n>     c\n    > d');
  });

  it('an item that doesn’t start at the left edge is read as before (#2479)', () => {
    agree('- a\n\n   - > ````\n      > `````\n    > `````\n> `````\n\t> c');
  });
});

describe('#2385 round 3: a key on the opening line is written as before the scan read the fence', () => {
  const text = file('Before it.\n\n- > ```js\n  > let a = 1;\n  > ```\n\nAfter.\n');
  const at = text.indexOf('- > ```');

  it('Return after the `>`: a split, as before', () => {
    const { changes } = trackedEdits(
      text,
      [{ from: at + 4, to: at + 4, insert: '\n  > ' }],
      context(ada, ['m2bd']),
    );
    expect(bodyOf(expectWidened('Return', text, changes))).toContain(
      '- > <!--split m2bd-->\n  > ```js\n',
    );
  });

  it('a letter in the info string: as before, and no marker in the language’s name', () => {
    const from = text.indexOf('```js') + 4;
    const { changes } = trackedEdits(
      text,
      [{ from, to: from, insert: 'x' }],
      context(ada, ['m2bd']),
    );
    const applied = expectWidened('info string', text, changes);
    const written = bodyOf(applied);
    const opener = written.split('\n').find((line) => /```/.test(line)) ?? '';
    expect(opener.slice(opener.indexOf('```')), written).not.toContain('<!--');
    expect(newestView(applied).text, written).toContain('```jxs');
  });

  it('Return right after the run, with nothing after it: refused, as before', () => {
    const bare = file('Before it.\n\n- > ```\n\nAfter that.\n');
    const end = bare.indexOf('```') + 3;
    expect(() =>
      trackedEdits(bare, [{ from: end, to: end, insert: '\n  > ' }], context(ada, ['m2bd'])),
    ).toThrow("A line break at the end of this text can't be tracked.");
  });
});

describe('#2385 round 4: a file whose earlier write put Bo’s insertion in the code of such a fence', () => {
  // Written before #2385 read the fence: the scan read Bo's markers in the code as a mark, and the
  // write made as before took them into Ada's replacement, so the newest view lost `q`. Their
  // markers don't read alike in the file, so the key is written as the scan reads it now: Bo's text
  // stays what every renderer shows.
  const pending = (crlf: boolean) => {
    const lf = file(
      '- - > ```\n    > let a = 1;\n    > let <!--ins k3x9-->q<!--/k3x9-->b = 2;\n    > let c = 3;\n    > ```',
      { k3x9: 'bo' },
    );
    return crlf ? lf.replace(/\n/g, '\r\n') : lf;
  };
  const ids = Array.from({ length: 8 }, (_, i) => `m${i}bd`);
  const ada4 = (t: string) => t.replace(/m\dbd/g, 'ID');
  const OLD =
    '<!--sub ID > \\x60\\x60\\x60\\n    > let a = 1;\\n    > let <!-\\-ins k3x9-\\->q<!-\\-/k3x9-\\->b = 2;\\n    > let c = 3;\\n    > \\x60\\x60\\x60-->';
  for (const crlf of [false, true]) {
    const nl = crlf ? '\r\n' : '\n';
    const text = pending(crlf);
    const after = (lines: string[]) =>
      `- - ${OLD}${nl}${lines.map((l) => `    > ${l}`).join(nl)}${nl}    <!--/ID-->`;

    it(`Return at the end of the opening line, ${crlf ? 'CRLF' : 'LF'}: Bo’s text stays in the newest view`, () => {
      const end = text.indexOf('```') + 3;
      const { changes } = trackedEdits(
        text,
        [{ from: end, to: end, insert: `${nl}    > ` }],
        context(ada, ids),
      );
      const applied = expectWidened('Return', text, changes);
      expect(ada4(bodyOf(applied))).toBe(
        after([
          '```',
          '',
          'let a = 1;',
          'let <!--ins k3x9-->q<!--/k3x9-->b = 2;',
          'let c = 3;',
          '```',
        ]),
      );
      expect(newestView(applied).text).toContain('let <!--ins k3x9-->q<!--/k3x9-->b = 2;');
    });

    it(`a letter in the code, ${crlf ? 'CRLF' : 'LF'}: likewise`, () => {
      const from = text.indexOf('let a') + 4;
      const { changes } = trackedEdits(text, [{ from, to: from, insert: 'x' }], context(ada, ids));
      const applied = expectWidened('letter', text, changes);
      expect(ada4(bodyOf(applied))).toBe(
        after([
          '```',
          'let xa = 1;',
          'let <!--ins k3x9-->q<!--/k3x9-->b = 2;',
          'let c = 3;',
          '```',
        ]),
      );
    });
  }
});
