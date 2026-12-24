// @vitest-environment happy-dom
// Return at the start of a task's text, not done, in a list of `*` with Track Changes on (#2190, from
// the review of #2294): the empty item above is written as Return at the end of the line above
// writes it, as for a done task (#2285). The format wrote the item's own new line as a replacement of
// the whole list, which took in another person's marks in it. The item's line stays as it was, every
// order of decisions reads as Markdown, and the newest text is Track Changes off's.
import { applyChanges, newestView, parse, reject } from '@redlines/format';
import { expect, it } from 'vitest';
import { expectSound, readAs } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript } from './script.ts';

const body = (file: string) =>
  file.replace(/\r\n/g, '\n').split('\n\n<!-- redlines')[0]!.replace(/\n+$/, '');
const bos = (file: string) =>
  parse(file)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) => mark.id)
    .sort()
    .join(',');
/** The file with every mark but Bo's rejected. */
function rejectAda(file: string): string {
  let text = file;
  for (let n = 0; n < 20; n++) {
    const mark = parse(text).marks.find((m) => m.kind !== 'cmt' && m.entry.by !== 'bo');
    if (!mark) break;
    text = applyChanges(text, reject(text, mark.id));
  }
  return text;
}

const shapes = [
  '* [ ] a<ins>Z</ins>⏎* [ ] ‸c',
  '* [ ] a⏎* [ ] ‸c<ins>Z</ins>',
  '* [ ] a⏎* [ ] ‸<ins>Z</ins>c',
  '* [ ] a⏎* [ ] ‸c⏎* [ ] d<ins>Z</ins>',
  '* [ ] a<ins>Z</ins>⏎⏎* [ ] ‸c',
  '* [ ] a⏎  * [ ] ‸c<ins>Z</ins>',
  '> * [ ] a<ins>Z</ins>⏎> * [ ] ‸c',
  'Intro<ins>Z</ins>⏎⏎* [ ] ‸c⏎* [ ] d',
  '* [ ] a⏎* [ ] ‸c<del  old>',
  // A nested list's second item.
  '* pp⏎  * [ ] aa<ins>Z</ins>⏎  * [ ] ‸bb',
  // A loose list in a quote: the empty item goes in at the end of the item above, with a blank
  // line of the quote's own (the format wrote one at the end of the quote's blank line as a
  // replacement of the whole list, which took in Bo's marks), right under a line of text there or
  // a callout's title too (the review of #2317), for a task not done and a done one.
  '> * [ ] aa<ins>Z</ins>⏎>⏎> * [ ] ‸bb cc⏎>⏎> * [ ] dd',
  '> * [ ] aa⏎>⏎> * [ ] ‸bb cc<ins>Z</ins>⏎>⏎> * [ ] dd',
  '> * [ ] aa⏎>⏎> * [ ] ‸<ins>Z</ins>bb cc⏎>⏎> * [ ] dd',
  '> * [ ] aa⏎>⏎> * [ ] ‸bb cc⏎>⏎> * [ ] dd<del xx>',
  '> * [ ] aa⏎>⏎> * [ ] bb<ins>Z</ins>⏎>⏎> * [ ] ‸cc',
  '> * [x] aa<ins>Z</ins>⏎>⏎> * [x] ‸bb',
  '> tt⏎> * [ ] aa⏎>⏎> * [ ] ‸bb',
  '> tt⏎> * [ ] aa<ins>Z</ins>⏎>⏎> * [ ] ‸bb',
  '> tt⏎>⏎> * [ ] aa<ins>Z</ins>⏎>⏎> * [ ] ‸bb',
  '> [!NOTE]⏎> * [ ] aa⏎>⏎> * [ ] ‸bb',
  '> [!NOTE]⏎> * [ ] aa<ins>Z</ins>⏎>⏎> * [ ] ‸bb',
  '> [!NOTE]⏎> * [ ] aa⏎>⏎> * [ ] ‸bb cc<ins>Z</ins>',
  '> [!TIP] Title⏎> * [ ] aa⏎>⏎> * [ ] ‸bb',
  '> [!NOTE]⏎> * [x] aa⏎>⏎> * [x] ‸bb',
  '> tt⏎> * [x] aa⏎>⏎> * [x] ‸bb',
  '> > * [ ] aa<ins>Z</ins>⏎> >⏎> > * [ ] ‸bb',
  '* pp⏎⏎  > * [ ] aa<ins>Z</ins>⏎  >⏎  > * [ ] ‸bb',
];

for (const shape of shapes) {
  for (const eol of ['lf', 'crlf'] as const) {
    const doc = eol === 'crlf' ? shape.replaceAll('⏎', '\r\n') : shape;
    it(`${shape} (${eol})`, () => {
      const off = runScript({
        name: shape,
        doc,
        keys: ['Enter'],
        tc: false,
        others: 'bo',
        expect: {},
      });
      const on = runScript({
        name: shape,
        doc,
        keys: ['Enter'],
        tc: true,
        others: 'bo',
        expect: {},
      });
      checkInvariants(on);
      expectSound(shape, on.file);
      expect(on.refusals).toEqual([]);
      // In a quote the new item has a blank line of the quote's own above it, where Track Changes
      // off writes none: the list is as loose, and reads the same.
      const newest = body(newestView(on.file).text);
      const plain = body(newestView(off.file).text);
      if (shape.trimStart().startsWith('>') || shape.includes('⏎  >')) {
        expect(readAs(newest)).toBe(readAs(plain));
      } else expect(newest).toBe(plain);
      // Bo's marks stay his, none taken into a replacement of Ada's.
      expect(bos(on.file)).toBe(bos(on.start));
      expect(parse(on.file).marks.some((mark) => mark.kind === 'sub')).toBe(false);
      expect(body(rejectAda(on.file))).toBe(body(on.start));
      // The caret stays with the item's text.
      expect(on.caret).toMatch(/\[[ x]\] (?:<ins>)?‸/);
    });
  }
}
