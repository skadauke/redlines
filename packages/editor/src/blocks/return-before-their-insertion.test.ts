// @vitest-environment happy-dom
// Return at the start of an item's text that begins with another person's pending insertion, Track
// Changes on (#2406): Ada's line break goes before Bo's insertion, never inside it, so that their
// insertion stays whole and theirs, and rejecting Ada's changes gives the file back.
import { applyChanges, newestView, parse, reject } from '@redlines/format';
import { describe, expect, it } from 'vitest';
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
const run = (shape: string, eol: 'lf' | 'crlf', tc: boolean) =>
  runScript({
    name: shape,
    doc: eol === 'crlf' ? shape.replaceAll('⏎', '\r\n') : shape,
    keys: ['Enter'],
    tc,
    others: 'bo',
    expect: {},
  });

const shapes = [
  '- [ ] aa⏎- [ ] ‸<ins>Z</ins>bb cc',
  '- aa⏎- ‸<ins>Z</ins>bb cc',
  '+ [ ] aa⏎+ [ ] ‸<ins>Z</ins>bb cc',
  '1. aa⏎2. ‸<ins>Z</ins>bb cc',
  '1. [ ] aa⏎2. [ ] ‸<ins>Z</ins>bb cc',
  '- [x] aa⏎- [x] ‸<ins>Z</ins>bb cc',
  '> - [ ] aa⏎> - [ ] ‸<ins>Z</ins>bb cc',
  '- pp⏎  - [ ] aa⏎  - [ ] ‸<ins>Z</ins>bb cc',
  // Their change on a line of its own: the opener, then its carrier, then the text (#2406, I1).
  '- aa⏎- <ins>⏎  ‸Z</ins>bb cc⏎- dd',
  '- aa⏎- <sub Y>⏎  ‸Z</sub>bb cc⏎- dd',
  '- aa⏎- <del Y>⏎  ‸bb cc⏎- dd',
];

describe("Return before another person's insertion at the start of an item's text (#2406)", () => {
  for (const shape of shapes)
    for (const eol of ['lf', 'crlf'] as const)
      it(`${shape} (${eol})`, () => {
        const off = run(shape, eol, false);
        const on = run(shape, eol, true);
        checkInvariants(on);
        expect(on.refusals).toEqual([]);
        expectSound(shape, on.file);
        expect(readAs(body(newestView(on.file).text))).toBe(
          readAs(body(newestView(off.file).text)),
        );
        // Bo's insertion is whole and theirs: no marker of Ada's inside it.
        expect(bos(on.file)).toBe(bos(on.start));
        expect(on.file).not.toMatch(/<!--ins [a-z0-9]{4}--><!--split/);
        expect(body(rejectAda(on.file))).toBe(body(on.start));
      });
});
