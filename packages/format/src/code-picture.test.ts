// Code on a picture or an autolink (#2083): Code would show its Markdown source in place of the
// picture or the link, which no reader then shows; the refusal says so, in place of words about the
// text next to it. Bold on the same selection is written. Code over a link with text goes in the
// link's text instead (the review of #2322): the link stays, its text reads as code.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { CODE_LINK, CODE_PICTURE } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { TAKES_IN } from './takes-in.ts';
import { ada, context, file } from './test-helpers.ts';

const NESTED =
  '- Notes\n\n  - Minor\n\n    - Some words here\n\n      -   ![](images/shot-1.jpg)\n      -   More words.\n';

const CASES: [string, string, string][] = [
  [NESTED, '![](images/shot-1.jpg)', CODE_PICTURE],
  ['See ![](a.png) here.\n', '![](a.png)', CODE_PICTURE],
  ['See ![alt](a.png){width=50%} here.\n', '![alt](a.png){width=50%}', CODE_PICTURE],
  ['[![](a.png)](https://example.org)\n', '[![](a.png)](https://example.org)', CODE_PICTURE],
  ['See <https://example.org> here.\n', '<https://example.org>', CODE_LINK],
  ['An ![i][r] here.\n\n[r]: https://example.org\n', '![i][r]', CODE_PICTURE],
];

const code = { kind: 'inline', format: 'code', on: true } as const;

describe('Code on a picture or a link (#2083)', () => {
  for (const eol of ['\n', '\r\n'])
    for (const [plain, selected, words] of CASES) {
      const text = plain.replaceAll('\n', eol);
      const from = text.indexOf(selected);
      const range = { from, to: from + selected.length };
      it(`says why, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        expect(() => untrackedFormat(text, range, code)).toThrow(words);
        expect(() => trackedFormat(text, range, code, context(ada, ['k3x9']))).toThrow(words);
      });
      it(`writes Bold there, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const bold = applyChanges(
          text,
          untrackedFormat(text, range, { kind: 'inline', format: 'bold', on: true }),
        );
        expect(bold).toContain(`**${selected}**`);
      });
    }

  it('writes Code in a link’s text, and refuses it on a picture in that text', () => {
    const text = 'See [some word](https://example.org) here.\n';
    const from = text.indexOf('word');
    expect(applyChanges(text, untrackedFormat(text, { from, to: from + 4 }, code))).toBe(
      'See [some `word`](https://example.org) here.\n',
    );
    const pictured = 'See [![](a.png) now](https://example.org) here.\n';
    const at = pictured.indexOf('![');
    expect(() => untrackedFormat(pictured, { from: at, to: at + 10 }, code)).toThrow(CODE_PICTURE);
  });

  it('writes Code on a selection that holds some of a link, as before', () => {
    const text = 'See ![alt](a.png) and [some word](https://e.org) here.\n';
    const from = text.indexOf(' and [s');
    expect(applyChanges(text, untrackedFormat(text, { from, to: from + 7 }, code))).toBe(
      'See ![alt](a.png) `and` [`s`ome word](https://e.org) here.\n',
    );
  });

  // Text beside a whole picture or autolink takes the code, and the picture or the link is skipped
  // (#2322's review): Code is refused only where nothing else is selected.
  const BESIDE: [string, string, string][] = [
    ['See ![alt](a.png) here.\n', 'See ![alt](a.png) here.', '`See` ![alt](a.png) `here.`\n'],
    ['See ![alt](a.png) here.\n', 'See ![alt](a.png)', '`See` ![alt](a.png) here.\n'],
    ['Go <https://e.org> now.\n', 'Go <https://e.org>', '`Go` <https://e.org> now.\n'],
    [
      'A [![](a.png)](https://e.org) b.\n',
      'A [![](a.png)](https://e.org) b',
      '`A` [![](a.png)](https://e.org) `b`.\n',
    ],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [plain, selected, written] of BESIDE) {
      const text = plain.replaceAll('\n', eol);
      const from = text.indexOf(selected);
      const range = { from, to: from + selected.length };
      it(`writes Code beside the picture or the link, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        expect(applyChanges(text, untrackedFormat(text, range, code))).toBe(
          written.replaceAll('\n', eol),
        );
        const tracked = applyChanges(
          text,
          trackedFormat(text, range, code, context(ada, ['k3x9', 'k4x9', 'k5x9'])).changes,
        );
        expectSound(selected, tracked);
      });
    }

  // Code on a selection that reaches a link, in a paragraph that holds another person's change
  // (#2322's review): never a replacement whose old text takes their change in. Where no fine form
  // holds, the editor asks to make it without tracking (TAKES_IN), which keeps their change.
  const BESIDE_BO: [string, string][] = [
    ['Bo <!--ins b2b2-->his<!--/b2b2--> and [a](u) y.\n', 'and [a'],
    ['Bo <!--ins b2b2-->his<!--/b2b2--> and [a](u) y.\n', 'and [a](u) y'],
    ['<!--fmt b2b2 +bold-->**Bo**<!--/b2b2--> and [a](u) y.\n', 'and [a'],
    ['Bo <!--ins b2b2-->his<!--/b2b2--> and <https://e.org> y.\n', 'and <https://e.org> y'],
    ['Bo <!--ins b2b2-->his<!--/b2b2--> and ![p](a.png) y.\n', 'and ![p](a.png) y'],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [plain, selected] of BESIDE_BO) {
      it(`never takes Bo's change into a replacement, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = file(plain.replaceAll('\n', eol), { b2b2: 'bo' });
        const from = text.indexOf(selected);
        const range = { from, to: from + selected.length };
        let written: string | undefined;
        try {
          written = applyChanges(
            text,
            trackedFormat(text, range, code, context(ada, ['k3x9', 'k4x9', 'k5x9'])).changes,
          );
        } catch (error) {
          expect(String(error)).toContain(TAKES_IN);
        }
        if (written !== undefined) {
          expect(parse(written).marks.some((mark) => mark.id === 'b2b2')).toBe(true);
          expect(written).not.toMatch(/<!--sub [^]*b2b2/);
        }
        // Without tracking it is written, and Bo's change stays as it was.
        const untracked = applyChanges(text, untrackedFormat(text, range, code));
        expect(parse(untracked).marks.some((mark) => mark.id === 'b2b2')).toBe(true);
      });
    }

  // With Track Changes off, Code beside Bo's format change on a link is written inside it, which
  // keeps it pending: typed from the start, no backtick pairs with one past Bo's marker.
  const IN_BO: [string, string, string][] = [
    [
      'Fmt <!--fmt b2b2 +bold-->**[a](u)**<!--/b2b2--> z\n',
      'Fmt <!--fmt b2b2 +bold-->**[a',
      '`Fmt` <!--fmt b2b2 +bold-->**[`a`](u)**<!--/b2b2--> z',
    ],
    [
      'Fmt <!--fmt b2b2 +bold-->**ab**<!--/b2b2--> z\n',
      'Fmt <!--fmt b2b2 +bold-->**a',
      '`Fmt` <!--fmt b2b2 +bold-->**`a`b**<!--/b2b2--> z',
    ],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [plain, selected, written] of IN_BO) {
      it(`writes Code inside Bo's format change, Track Changes off, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const text = file(plain.replaceAll('\n', eol), { b2b2: 'bo' });
        const from = text.indexOf(selected);
        const out = applyChanges(
          text,
          untrackedFormat(text, { from, to: from + selected.length }, code),
        );
        expect(out).toContain(written + eol);
      });
    }

  it('says only why on a picture alone in its item', () => {
    const text = '- ![](a.png)\n- more\n';
    const from = text.indexOf('![');
    expect(() => untrackedFormat(text, { from, to: from + 10 }, code)).toThrow(
      /^Code would show the picture's Markdown instead of the picture\.$/,
    );
  });

  it('still writes Code on text with no picture or link', () => {
    const text = 'See a picture here.\n';
    const from = text.indexOf('a picture');
    expect(applyChanges(text, untrackedFormat(text, { from, to: from + 9 }, code))).toBe(
      'See `a picture` here.\n',
    );
  });

  // Code over a link with text: in the link's text, and on the text around it.
  const LINKS: [string, string, string][] = [
    [
      'See [a](https://example.org) here.\n',
      '[a](https://example.org)',
      'See [`a`](https://example.org) here.\n',
    ],
    [
      'A [ref][r] here.\n\n[r]: https://example.org\n',
      '[ref][r]',
      'A [`ref`][r] here.\n\n[r]: https://example.org\n',
    ],
    [
      'See [ab cd](https://e.org) here.\n',
      'See [ab cd](https://e.org) here.',
      '`See` [`ab cd`](https://e.org) `here.`\n',
    ],
    ['[link with `code`](u)\n', '[link with `code`](u)', '[`link with` `code`](u)\n'],
  ];
  for (const eol of ['\n', '\r\n'])
    for (const [plain, selected, written] of LINKS) {
      const text = plain.replaceAll('\n', eol);
      const from = text.indexOf(selected);
      const range = { from, to: from + selected.length };
      it(`writes Code in the link’s text, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        expect(applyChanges(text, untrackedFormat(text, range, code))).toBe(
          written.replaceAll('\n', eol),
        );
        const tracked = applyChanges(
          text,
          trackedFormat(text, range, code, context(ada, ['k3x9', 'm7w2', 'h3k9'])).changes,
        );
        expectSound(selected, tracked);
      });
    }
});
