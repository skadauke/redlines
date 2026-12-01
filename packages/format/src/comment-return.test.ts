// A new item's line break typed in front of a comment's opener that ends its line, whose range so
// starts with the line break (#1570): the break goes in front of the opener, so that the new item
// stays outside the comment, and the opener follows the new item's bullet (format §4). Before, it
// went after the opener, and the new item was in the comment, its highlight over an empty item.
// Text typed at the comment's start stays outside it, and at its end goes in, as before.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { rangeEdge, untrackedEdit } from './untracked.ts';
import { parse } from './parse.ts';
import { newestView } from './views.ts';
import { micromark } from 'micromark';
import { gfmTaskListItem, gfmTaskListItemHtml } from 'micromark-extension-gfm-task-list-item';

const COMMENT = '  c3c3:\n    by: bo\n    at: 2026-11-01T10:00Z\n    text: |-\n      Why?';

/** The file with a comment of Bo's, `c3c3`, around the text the body marks. */
const commented = (body: string) => file(body, {}, [COMMENT]);

/** The file after `insert` typed where the caret shows the end of `before`, at the edge the
 * format asks for (`rangeEdge`, as the editor places it), tracked or not. */
function typed(text: string, before: string, insert: string, tracked: boolean): string {
  const caret = text.indexOf(before) + before.length;
  const at = rangeEdge(parse(text), caret, insert);
  const edit = { from: at, to: at, insert };
  const changes = tracked
    ? trackedEdits(text, [edit], context(ada, ['k3x9', 'q2hw'])).changes
    : untrackedEdit(text, edit);
  return applyChanges(text, changes);
}

describe('Return in front of a comment that starts with the line break (#1570)', () => {
  const rows: [
    label: string,
    body: string,
    before: string,
    insert: string,
    off: string,
    on: string,
  ][] = [
    [
      'a bullet',
      '- one<!--cmt c3c3-->\n- two<!--/c3c3-->',
      '- one',
      '\n- ',
      '- one\n- <!--cmt c3c3-->\n- two<!--/c3c3-->',
      '- one<!--split k3x9-->\n- <!--cmt c3c3-->\n- two<!--/c3c3-->',
    ],
    [
      'a numbered item',
      '1. one<!--cmt c3c3-->\n2. two<!--/c3c3-->',
      '1. one',
      '\n2. ',
      '1. one\n2. <!--cmt c3c3-->\n2. two<!--/c3c3-->',
      '1. one<!--split k3x9-->\n2. <!--cmt c3c3-->\n2. two<!--/c3c3-->',
    ],
    [
      'a loose list',
      '- one<!--cmt c3c3-->\n\n- two<!--/c3c3-->',
      '- one',
      '\n\n- ',
      '- one\n\n- <!--cmt c3c3-->\n\n- two<!--/c3c3-->',
      '- one<!--split k3x9-->\n\n- <!--cmt c3c3-->\n\n- two<!--/c3c3-->',
    ],
  ];
  for (const [label, body, before, insert, off, on] of rows) {
    for (const tracked of [false, true]) {
      it(`${label}, Track Changes ${tracked ? 'on' : 'off'}`, () => {
        const out = typed(commented(body), before, insert, tracked);
        expect(bodyOf(out).trimEnd()).toBe(tracked ? on : off);
        expectSound(label, out);
      });
    }
  }

  it('text typed at the comment’s start stays outside it, and at its end goes in', () => {
    const text = commented('- one <!--cmt c3c3-->two<!--/c3c3-->');
    for (const tracked of [false, true]) {
      const start = typed(text, '- one ', 'x', tracked);
      expect(bodyOf(start)).toMatch(/x(?:<!--\/\w+-->)?<!--cmt c3c3-->two/);
      const end = typed(text, '- one <!--cmt c3c3-->two', 'y', tracked);
      expect(bodyOf(end)).toMatch(/two(?:<!--ins \w+-->)?y(?:<!--\/\w+-->)?<!--\/c3c3-->/);
    }
  });

  // Items nested under the line the opener ends (the Test Drive's shape): the new item stays
  // outside the comment, and the opener goes to the first nested item, alone after its marker, its
  // text on the next line (format §3.3), with Track Changes on and off. In front of the new item's
  // line the opener would take its line break, and the nested item would come up onto it.
  const nested: [label: string, body: string, before: string, insert: string, file: string][] = [
    [
      'items nested under it',
      '- OpenClaw<!--cmt c3c3-->\n  - Connection worked!\n  - Third item<!--/c3c3-->',
      '- OpenClaw',
      '\n- ',
      '- OpenClaw%\n- \n  - <!--cmt c3c3-->\n    Connection worked!\n  - Third item<!--/c3c3-->',
    ],
    [
      'items nested under a numbered item',
      '1. OpenClaw<!--cmt c3c3-->\n   - Connection worked!<!--/c3c3-->',
      '1. OpenClaw',
      '\n2. ',
      '1. OpenClaw%\n2. \n   - <!--cmt c3c3-->\n     Connection worked!<!--/c3c3-->',
    ],
    [
      'items nested under it, a loose list',
      '- OpenClaw<!--cmt c3c3-->\n\n  - Connection worked!<!--/c3c3-->',
      '- OpenClaw',
      '\n- ',
      '- OpenClaw%\n- \n\n  - <!--cmt c3c3-->\n    Connection worked!<!--/c3c3-->',
    ],
    [
      'items nested under it, in a quote',
      '> - OpenClaw<!--cmt c3c3-->\n>   - Connection worked!<!--/c3c3-->',
      '> - OpenClaw',
      '\n> - ',
      '> - OpenClaw%\n> - \n>   - <!--cmt c3c3-->\n>     Connection worked!<!--/c3c3-->',
    ],
    [
      'items nested under a task item',
      '- [ ] OpenClaw<!--cmt c3c3-->\n  - Connection worked!<!--/c3c3-->',
      '- [ ] OpenClaw',
      '\n- [ ] ',
      '- [ ] OpenClaw%\n- [ ] \n  - <!--cmt c3c3-->\n    Connection worked!<!--/c3c3-->',
    ],
  ];
  for (const crlf of [false, true]) {
    for (const [label, raw, before, insert, written] of nested) {
      for (const tracked of [false, true]) {
        it(`${label}, Track Changes ${tracked ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`, () => {
          const eol = crlf ? '\r\n' : '\n';
          const text = commented(raw.replaceAll('\n', eol));
          const out = typed(text, before, insert.replaceAll('\n', eol), tracked);
          const want = written
            .replace('%', tracked ? '<!--split k3x9-->' : '')
            .replaceAll('\n', eol);
          expect(bodyOf(out).trimEnd()).toBe(want);
          expectSound(label, out);
        });
      }
    }
  }

  // Nested items that are task items: the box stays in front of the moved opener, where GFM reads
  // it (format §3.3), and every item keeps its box (the review of #1783). The suites' oracle reads
  // no boxes, so GFM's task items read the file here.
  const gfm = (source: string) =>
    micromark(source, {
      allowDangerousHtml: true,
      extensions: [gfmTaskListItem()],
      htmlExtensions: [gfmTaskListItemHtml()],
    })
      .replace(/<!--[^]*?-->/g, '')
      .replace(/\s+/g, ' ')
      .replace(/ ?(<[^>]*>) ?/g, '$1');
  const tasks: [label: string, body: string, before: string, insert: string, file: string][] = [
    [
      'nested task items',
      '- a<!--cmt c3c3-->\n  - [ ] b\n  - [x] c<!--/c3c3-->',
      '- a',
      '\n- ',
      '- a%\n- \n  - [ ] <!--cmt c3c3-->\n    b\n  - [x] c<!--/c3c3-->',
    ],
    [
      'a nested checked task item',
      '- a<!--cmt c3c3-->\n  - [x] b<!--/c3c3-->',
      '- a',
      '\n- ',
      '- a%\n- \n  - [x] <!--cmt c3c3-->\n    b<!--/c3c3-->',
    ],
    [
      'task items nested under a task item',
      '- [ ] a<!--cmt c3c3-->\n  - [ ] b<!--/c3c3-->',
      '- [ ] a',
      '\n- [ ] ',
      '- [ ] a%\n- [ ] \n  - [ ] <!--cmt c3c3-->\n    b<!--/c3c3-->',
    ],
    [
      'task items two levels in',
      '- a\n  - b<!--cmt c3c3-->\n    - [ ] c\n    - [x] d<!--/c3c3-->',
      '  - b',
      '\n  - ',
      '- a\n  - b%\n  - \n    - [ ] <!--cmt c3c3-->\n      c\n    - [x] d<!--/c3c3-->',
    ],
  ];
  for (const crlf of [false, true]) {
    for (const [label, raw, before, insert, written] of tasks) {
      for (const tracked of [false, true]) {
        it(`${label}, Track Changes ${tracked ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`, () => {
          const eol = crlf ? '\r\n' : '\n';
          const text = commented(raw.replaceAll('\n', eol));
          const out = typed(text, before, insert.replaceAll('\n', eol), tracked);
          const want = written
            .replace('%', tracked ? '<!--split k3x9-->' : '')
            .replaceAll('\n', eol);
          expect(bodyOf(out).trimEnd()).toBe(want);
          expectSound(label, out);
          // GFM reads the file as its newest view, every box with it.
          expect(gfm(bodyOf(out))).toBe(gfm(newestView(out).text));
          const boxes = (source: string) => (gfm(source).match(/<input /g) ?? []).length;
          // (The new item's box, with no text after it yet, is no box to GFM.)
          expect(boxes(bodyOf(out))).toBe(boxes(bodyOf(text)));
        });
      }
    }
  }

  // A nested task item with a box and nothing after it but the closer: no text to move the opener
  // to, and the write stays as it was, every box read (the re-review of #1783).
  for (const crlf of [false, true]) {
    for (const tracked of [false, true]) {
      it(`a nested task item with no text, Track Changes ${tracked ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`, () => {
        const eol = crlf ? '\r\n' : '\n';
        const text = commented(`- [ ] a<!--cmt c3c3-->${eol}  - [ ] <!--/c3c3-->`);
        const out = typed(text, '- [ ] a', `${eol}- [ ] `, tracked);
        expect(bodyOf(out)).not.toMatch(/- \[ \] <!--cmt c3c3-->/);
        expectSound('a nested task item with no text', out);
        // The closer after the box reads as text to GFM, in the file as it was too: the write adds
        // no box and takes none.
        const boxes = (source: string) => (gfm(source).match(/<input /g) ?? []).length;
        expect(boxes(bodyOf(out))).toBe(boxes(bodyOf(text)));
      });
    }
  }

  it('Return at the comment’s end goes after its closer, as before', () => {
    const text = commented('- one <!--cmt c3c3-->two<!--/c3c3-->');
    expect(bodyOf(typed(text, '- one <!--cmt c3c3-->two', '\n- ', false)).trimEnd()).toBe(
      '- one <!--cmt c3c3-->two<!--/c3c3-->\n-',
    );
  });
});
