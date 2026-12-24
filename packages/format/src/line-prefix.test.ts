// The substitution of a line's prefix alone (format §3.3, `line-prefix.ts`): the opener alone on a
// line of its own, after the container's marks, a blank line of the container, then the line again
// with the new text in front of the old; the mark after it stays live.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { linePrefixWrite } from './line-prefix.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, expectEachLineOldOrNew, file } from './test-helpers.ts';
import { newestView } from './views.ts';

const IDS = ['k3x9', 'm2b4', 'p5q6'];

/** The write of `old` (the first of it in `body`) as `insert` + `old`. */
function write(
  body: string,
  old: string,
  insert: string,
  marks: Record<string, string>,
  eol = '\n',
) {
  const doc = file(body, marks).replace(/\r?\n/g, eol);
  const from = doc.indexOf(old);
  const done = linePrefixWrite(
    doc,
    parse(doc),
    from,
    from + old.length,
    insert,
    context(ada, [...IDS]),
  );
  return { doc, done, after: done ? applyChanges(doc, done.changes) : null };
}

describe("a line's prefix, substituted alone (§3.3)", () => {
  const WRITTEN: [string, string, string, string, Record<string, string>, string, string][] = [
    [
      'a quote on an item, up to his highlight',
      '1. beta <!--hl qnxz-->café<!--/qnxz--> x',
      '1. beta ',
      '> ',
      { qnxz: 'bo' },
      '<!--sub k3x9 1. beta -->\n\n> 1. beta <!--/k3x9--><!--hl qnxz-->café<!--/qnxz--> x',
      '> 1. beta café x',
    ],
    [
      'a quote on a paragraph, its later line lazy',
      'One <!--hl qnxz-->two<!--/qnxz-->\nthree.',
      'One ',
      '> ',
      { qnxz: 'bo' },
      '<!--sub k3x9 One -->\n\n> One <!--/k3x9--><!--hl qnxz-->two<!--/qnxz-->\nthree.',
      '> One two\n> three.',
    ],
    [
      'a quote on a heading, its #s alone',
      '## gamma <!--ins m2bd-->new<!--/m2bd-->',
      '## ',
      '> ',
      { m2bd: 'bo' },
      '<!--sub k3x9 ## -->\n\n> ## <!--/k3x9-->gamma <!--ins m2bd-->new<!--/m2bd-->',
      '> ## gamma new',
    ],
    [
      'in a quote: the opener and the blank line carry its >',
      '> [!note]\n> café <!--ins m2bd-->new<!--/m2bd-->',
      '[!note]',
      '> ',
      { m2bd: 'bo' },
      '> <!--sub k3x9 [!note]-->\n>\n> > [!note]<!--/k3x9-->\n> café <!--ins m2bd-->new<!--/m2bd-->',
      '> > [!note]\n> café new',
    ],
  ];
  it.each(WRITTEN)('%s', (name, body, old, insert, marks, wanted, newest) => {
    for (const eol of ['\n', '\r\n']) {
      const { doc, done, after } = write(body, old, insert, marks, eol);
      expect(done, name).not.toBeNull();
      if (!done || !after) continue;
      expect(bodyOf(after).replace(/\r\n/g, '\n'), name).toBe(wanted);
      expect(parse(after).warnings, name).toEqual([]);
      // Accepted: the new text in front of the old; rejected: the file as it was.
      const accepted = applyChanges(after, accept(after, done.id));
      expect(readAs(newestView(accepted).text), name).toBe(readAs(newest.replace(/\n/g, eol)));
      expect(applyChanges(after, reject(after, done.id)), name).toBe(doc);
      // His mark is live, and decided alone, each line is its old or its new text.
      for (const id of Object.keys(marks)) {
        expect(
          parse(after).marks.some((mark) => mark.id === id),
          name,
        ).toBe(true);
      }
      expectEachLineOldOrNew(name, doc, after);
      // Each mark decided alone, and the other after it, in either order: none throws.
      const ids = parse(after)
        .marks.filter((mark) => mark.kind !== 'cmt')
        .map((mark) => mark.id);
      for (const first of ids) {
        for (const decide of [accept, reject]) {
          const once = applyChanges(after, decide(after, first));
          for (const then of ids.filter((id) => id !== first)) {
            for (const next of [accept, reject]) applyChanges(once, next(once, then));
          }
        }
      }
    }
  });

  it.each([
    ['the line starts with words, not a container', 'One <!--hl qnxz-->two<!--/qnxz-->', 'two'],
    ['the old text runs past its line', 'One\ntwo <!--hl qnxz-->x<!--/qnxz-->', 'One\ntwo '],
    ['the old text holds a marker', 'One <!--hl qnxz-->two<!--/qnxz-->', 'One <!--hl qnxz-->'],
    ["a later line is a list's next item", '- a <!--hl qnxz-->x<!--/qnxz-->\n- b', '- a '],
    ['a later line opens a fence', 'One <!--hl qnxz-->x<!--/qnxz-->\n```\ncode\n```', 'One '],
    ['a later line opens a heading', 'One <!--hl qnxz-->x<!--/qnxz-->\n# Two', 'One '],
  ])('is not written where %s', (_name, body, old) => {
    expect(write(body, old, '> ', { qnxz: 'bo' }).done).toBeNull();
  });

  it('is not written for nothing', () => {
    const doc = file('One.');
    expect(linePrefixWrite(doc, parse(doc), 0, 0, '> ', context(ada, [...IDS]))).toBeNull();
  });
});
