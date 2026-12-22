// @vitest-environment happy-dom
// Return at the start of a done task's text with Track Changes on (#2285): the empty item above is
// a task not done, as with Track Changes off, written as Return at the end of the line above writes
// it. The done item's line stays as it was, box, text and another person's marks on it, and every
// order of decisions reads as Markdown (`expectSound`). Where the item's container has no line
// above it, the key writes as for any task: the empty item takes a copy of the box.
import { applyChanges, newestView, parse, reject } from '@redlines/format';
import { expect, it } from 'vitest';
import { expectSound } from '../../../format/src/oracle.ts';
import { checkInvariants, runScript, type Step } from './script.ts';

const typed: Step = { type: 'Call ' };
const body = (file: string) =>
  file.replace(/\r\n/g, '\n').split('\n\n<!-- redlines')[0]!.replace(/\n+$/, '');
const bos = (file: string) => parse(file).marks.filter((mark) => mark.entry.by === 'bo').length;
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

// [the file, the done line as it stands in it, a mark's id as `#`]
const shapes: [string, string][] = [
  ['- [ ] Send⏎- [x] ‸Book⏎- [ ] Order', '- [x] Book'],
  ['* [ ] Send⏎* [X] ‸Book', '* [X] Book'],
  ['1. [ ] Send⏎2. [x] ‸Book⏎3. [ ] Order', '2. [x] Book'],
  ['- [ ] Send⏎  more⏎- [x] ‸Book', '- [x] Book'],
  ['- [ ] Send⏎⏎- [x] ‸Book⏎⏎- [ ] Order', '- [x] Book'],
  ['- [ ] Send⏎  - [ ] a⏎  - [x] ‸Book', '  - [x] Book'],
  ['- [ ] Send⏎  - [x] ‸Book⏎  - [ ] b', '  - [x] Book'],
  ['- [ ] Send⏎⏎  - [x] ‸Book⏎⏎  - [ ] b', '  - [x] Book'],
  ['> - [ ] Send⏎> - [x] ‸Book', '> - [x] Book'],
  ['> Intro⏎>⏎> - [x] ‸Book⏎>⏎> - [ ] Order', '> - [x] Book'],
  ['Intro⏎⏎- [x] ‸Book⏎- [ ] Order', '- [x] Book'],
  ['Intro⏎⏎- [x] ‸Book⏎⏎- [ ] Order', '- [x] Book'],
  ['Intro⏎- [x] ‸Book', '- [x] Book'],
  ['# H⏎⏎- [x] ‸Book', '- [x] Book'],
  // Two spaces after the box: the new item takes one, as Track Changes off writes it.
  ['- [ ] Send⏎- [x]  ‸Book⏎- [ ] Order', '- [x]  Book'],
  ['Intro⏎- [x]  ‸Book', '- [x]  Book'],
  // Another person's marks: at the done item's text, ending the line above, after the text.
  ['- [ ] Send⏎- [x] ‸<ins>Bo </ins>Book', '- [x] <!--ins #-->Bo <!--/#-->Book'],
  ['- [ ] Send<ins> now</ins>⏎- [x] ‸Book', '- [x] Book'],
  ['- [ ] Send⏎- [x] ‸Book<del  old>', '- [x] Book<!--del #  old-->'],
  ['- [ ] Send⏎- [x] ‸Book<fmt +check>', '- [x] Book<!--fmt # +check-->'],
  ['- [ ] Send<del  old⏎- [ ] gone>⏎- [x] ‸Book', '- [x] Book'],
];

for (const [shape, done] of shapes) {
  for (const eol of ['lf', 'crlf'] as const) {
    const doc = eol === 'crlf' ? shape.replaceAll('⏎', '\r\n') : shape;
    it(`${shape} (${eol})`, () => {
      const others = shape.includes('<') ? { others: 'bo' as const } : {};
      const off = runScript({
        name: shape,
        doc,
        keys: ['Enter'],
        tc: false,
        ...others,
        expect: {},
      });
      const on = runScript({ name: shape, doc, keys: ['Enter'], tc: true, ...others, expect: {} });
      checkInvariants(on);
      expectSound(shape, on.file);
      expect(on.refusals).toEqual([]);
      expect(body(newestView(on.file).text)).toBe(body(newestView(off.file).text));
      expect(
        body(on.file)
          .replace(/(<!--(?:[a-z]+ |\/))z[a-z0-9]+/g, '$1#')
          .split('\n'),
      ).toContain(done);
      expect(body(rejectAda(on.file))).toBe(body(on.start));
      expect(bos(on.file)).toBe(bos(on.start));
      // The caret stays with the done item's text, where typing goes.
      expect(on.caret).toMatch(/\[[xX]\] +(?:<ins>)?‸/);
    });
  }
}

// Typed after the Return: in the done item, as with Track Changes off.
it('types into the done item after the Return', () => {
  const doc = '- [ ] Send⏎- [x] ‸Book⏎- [ ] Order';
  const off = runScript({ name: doc, doc, keys: ['Enter', typed], tc: false, expect: {} });
  const on = runScript({ name: doc, doc, keys: ['Enter', typed], tc: true, expect: {} });
  checkInvariants(on);
  expectSound(doc, on.file);
  expect(body(newestView(on.file).text)).toBe(body(newestView(off.file).text));
  expect(body(newestView(on.file).text)).toBe('- [ ] Send\n- [ ] \n- [x] Call Book\n- [ ] Order');
});

// No line above in the item's container, or a pending split on the line above or making it (the
// format writes a break beside one, in a list of `*`, over the whole list and another person's marks
// after it): the key writes as for any task, the empty item a copy of the box (the done line keeps
// it), and the file still reads as Markdown.
for (const doc of [
  '- [x] ‸Book⏎- [ ] Order',
  '> - [x] ‸Book⏎> - [ ] Order',
  'Intro⏎⏎> - [x] ‸Book',
  '- [ ] Send<split>⏎- [ ] more⏎- [x] ‸Book',
  '⏎- [x] ‸Book',
  '- [ ] Send⏎  ```⏎  c⏎  ```⏎- [x] ‸Book',
]) {
  it(`keeps the copy of the box: ${doc}`, () => {
    const others = doc.includes('<') ? { others: 'bo' as const } : {};
    const on = runScript({ name: doc, doc, keys: ['Enter'], tc: true, ...others, expect: {} });
    checkInvariants(on);
    expectSound(doc, on.file);
    expect(on.refusals).toEqual([]);
    expect(body(newestView(on.file).text)).toMatch(/- \[x\] \n(?:> )?- \[x\] Book/);
  });
}

// The done item's own pending insertion at its text: Ada types, goes back to the start and presses
// Return.
it("keeps the done item's own insertion", () => {
  const doc = '- [ ] Send⏎- [x] ‸Book';
  const keys: Step[] = [
    { type: 'New ' },
    'ArrowLeft',
    'ArrowLeft',
    'ArrowLeft',
    'ArrowLeft',
    'Enter',
  ];
  const off = runScript({ name: doc, doc, keys, tc: false, expect: {} });
  const on = runScript({ name: doc, doc, keys, tc: true, expect: {} });
  checkInvariants(on);
  expectSound(doc, on.file);
  expect(on.refusals).toEqual([]);
  expect(body(newestView(on.file).text)).toBe(body(newestView(off.file).text));
  expect(body(rejectAda(on.file))).toBe(body(on.start));
});

// Return twice in a list of `*` with another person's paragraph after it: the second Return writes as
// before, beside the first one's split, and Bo's insertion stays his.
it('keeps the second Return beside the first one', () => {
  const doc = '* [ ] Send⏎* [x] ‸Book⏎⏎Last <ins>bo </ins>para';
  const on = runScript({
    name: doc,
    doc,
    keys: ['Enter', 'Enter'],
    tc: true,
    others: 'bo',
    expect: {},
  });
  checkInvariants(on);
  expectSound(doc, on.file);
  expect(on.refusals).toEqual([]);
  expect(bos(on.file)).toBe(bos(on.start));
  expect(body(on.file)).toMatch(/Last <!--ins z[a-z0-9]+-->bo <!--\/z[a-z0-9]+-->para$/);
});
