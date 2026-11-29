// The reply line of a compact card (#1377): plain text, never Markdown.
import { describe, expect, it } from 'vitest';
import { firstSentenceEnd, replyPreview } from './reply-preview.ts';

describe('replyPreview', () => {
  it.each([
    ['plain words', 'Yes. Mention me in a comment.', 'Yes. Mention me in a comment.'],
    ['the first line only', 'First line.\nSecond line.', 'First line.'],
    ['past blank lines', '\n\n  Then this.', 'Then this.'],
    [
      'past a code block, to the first prose line',
      '```ts\nconst a = 1;\n```\nThat fixes it.',
      'That fixes it.',
    ],
    ['a code block alone: its first line', '```ts\nconst a = 1;\n```', 'const a = 1;'],
    ['a tilde fence', '~~~\ncode\n~~~\nAfter.', 'After.'],
    ['a list item, without its marker', '- first item\n- second', 'first item'],
    ['a numbered item', '1. Do this', 'Do this'],
    ['a task', '- [x] Done it', 'Done it'],
    ['a heading', '## Why', 'Why'],
    ['a quote', '> As you said', 'As you said'],
    ['a link, by its words', 'See [the docs](https://example.org/docs).', 'See the docs.'],
    ['a picture, by its words', '![a chart](chart.png) shows it', 'a chart shows it'],
    [
      'bold, italics and struck text',
      '**Now** 5, _per_ ~~old~~ uploader.ts:88.',
      'Now 5, per old uploader.ts:88.',
    ],
    ['code spans', 'Use `npm ci` here', 'Use npm ci here'],
    ['tags and autolinks', 'See <https://example.org> <b>now</b>', 'See https://example.org now'],
    ['escapes', 'A \\*star\\*', 'A *star*'],
    ['underscores inside a name', 'See file_name_here.ts', 'See file_name_here.ts'],
  ])('%s', (_what, text, shown) => {
    expect(replyPreview(text)).toBe(shown);
  });
});

describe('firstSentenceEnd', () => {
  it('is after the first sentence’s stop, and -1 without one', () => {
    expect(firstSentenceEnd('Yes. Mention me in a comment.')).toBe(4);
    expect(firstSentenceEnd('Per uploader.ts:88 it is fixed')).toBe(-1);
    expect(firstSentenceEnd('Done!')).toBe(5);
  });
});
