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
import { newestView, originalView } from './views.ts';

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
    [
      'his marks far from it too, a block before and a block after (#2598)',
      'Far <!--ins f4rb-->Bo<!--/f4rb-->.\n\n1. beta <!--hl qnxz-->café<!--/qnxz-->\n\nTail<!--del t4kb gone-->.',
      '1. beta ',
      '> ',
      { f4rb: 'bo', qnxz: 'bo', t4kb: 'bo' },
      'Far <!--ins f4rb-->Bo<!--/f4rb-->.\n\n<!--sub k3x9 1. beta -->\n\n> 1. beta <!--/k3x9--><!--hl qnxz-->café<!--/qnxz-->\n\nTail<!--del t4kb gone-->.',
      'Far Bo.\n\n> 1. beta café\n\nTail.',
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
      // ...with its ledger entry, which the oracle doesn't read yet (#2598).
      for (const [id, by] of Object.entries(marks)) {
        expect(parse(after).marks.find((mark) => mark.id === id)?.entry.by, name).toBe(by);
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

  it('stands for the plain write its caller names: a quote put on one item, items after it', () => {
    const doc = file('- a <!--hl qnxz-->x<!--/qnxz-->\n- b', { qnxz: 'bo' });
    const parsed = parse(doc);
    const from = doc.indexOf('- a');
    const to = from + '- a '.length;
    const plain = [{ from, to: from, insert: '> ' }];
    const done = linePrefixWrite(doc, parsed, from, to, '> ', context(ada, [...IDS]), plain);
    expect(done).not.toBeNull();
    const after = applyChanges(doc, done!.changes);
    expect(bodyOf(after)).toBe(
      '<!--sub k3x9 - a -->\n\n> - a <!--/k3x9--><!--hl qnxz-->x<!--/qnxz-->\n- b',
    );
    expect(readAs(newestView(after).text)).toBe(readAs('> - a x\n- b'));
    expect(parse(after).warnings).toEqual([]);
    expect(readAs(originalView(after).text)).toBe(readAs(originalView(doc).text));
  });

  // Planted: plain writes that the form doesn't read as, which the check with `plain` refuses.
  const at = (doc: string, find: string) => {
    const from = doc.indexOf(find);
    return { from, to: from, insert: '> ' };
  };
  it.each([
    // The next item taken into the quote, as a lazy line can't be.
    ['the next item too', '- a <!--hl qnxz-->x<!--/qnxz-->\n- b', ['- a', '- b']],
    // One line too few for the form: the item's fence is quoted in the plain write, not the form.
    [
      "the item's fence too, which isn't lazy",
      '- a <!--hl qnxz-->x<!--/qnxz-->\n  ```\n  code\n  ```',
      ['- a', '  ```', '  code', '  ```'],
    ],
    // One line too many in the form: the plain write quotes only the next item.
    ['the next item alone', '- a <!--hl qnxz-->x<!--/qnxz-->\n- b', ['- b']],
    // None at all.
    ['nothing', '- a <!--hl qnxz-->x<!--/qnxz-->\n- b', []],
  ])('is not written where the plain write is %s', (_name, body, lines) => {
    const doc = file(body, { qnxz: 'bo' });
    const from = doc.indexOf('- a');
    const seen = new Set<number>();
    const plain = lines.map((line) => {
      let change = at(doc, line);
      // A line that repeats (the fence's closer) is the next of it.
      while (seen.has(change.from)) {
        const next = doc.indexOf(line, change.from + 1);
        change = { from: next, to: next, insert: '> ' };
      }
      seen.add(change.from);
      return change;
    });
    expect(
      linePrefixWrite(doc, parse(doc), from, from + 4, '> ', context(ada, [...IDS]), plain),
    ).toBeNull();
  });

  it('is not written for nothing', () => {
    const doc = file('One.');
    expect(linePrefixWrite(doc, parse(doc), 0, 0, '> ', context(ada, [...IDS]))).toBeNull();
  });
});
