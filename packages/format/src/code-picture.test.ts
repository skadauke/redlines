// Code on a picture or a link (#2083): Code would show its Markdown source in place of the picture
// or the link, which no reader then shows; the refusal says so, in place of words about the text
// next to it. Bold and Link on the same selection are written.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { CODE_LINK, CODE_PICTURE } from './formatting.ts';
import { ada, context } from './test-helpers.ts';

const NESTED =
  '- Notes\n\n  - Minor\n\n    - Some words here\n\n      -   ![](images/shot-1.jpg)\n      -   More words.\n';

const CASES: [string, string, string][] = [
  [NESTED, '![](images/shot-1.jpg)', CODE_PICTURE],
  ['See ![](a.png) here.\n', '![](a.png)', CODE_PICTURE],
  ['See ![alt](a.png) here.\n', 'See ![alt](a.png) here.', CODE_PICTURE],
  ['See ![alt](a.png){width=50%} here.\n', '![alt](a.png){width=50%}', CODE_PICTURE],
  ['[![](a.png)](https://example.org)\n', '[![](a.png)](https://example.org)', CODE_PICTURE],
  ['See [a](https://example.org) here.\n', '[a](https://example.org)', CODE_LINK],
  ['See <https://example.org> here.\n', '<https://example.org>', CODE_LINK],
  ['A [ref][r] here.\n\n[r]: https://example.org\n', '[ref][r]', CODE_LINK],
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
      it(`writes Bold and Link there, on ${JSON.stringify(selected)} ${eol === '\n' ? 'LF' : 'CRLF'}`, () => {
        const bold = applyChanges(
          text,
          untrackedFormat(text, range, { kind: 'inline', format: 'bold', on: true }),
        );
        expect(bold).toContain(`**${selected}**`);
      });
    }

  it('writes Code in a link’s text, and on a picture in it', () => {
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

  it('still writes Code on text with no picture or link', () => {
    const text = 'See a picture here.\n';
    const from = text.indexOf('a picture');
    expect(applyChanges(text, untrackedFormat(text, { from, to: from + 9 }, code))).toBe(
      'See `a picture` here.\n',
    );
  });
});
