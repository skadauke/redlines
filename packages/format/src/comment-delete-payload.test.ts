// Deleting a comment thread whose anchor is in the old text of a pending widened replacement (format
// §3.12, §4, #1753). The thread's markers go from the old text with its entry, so that rejecting the
// replacement afterwards gives back the file as it was before the edit without the comment, and no
// marker of a thread that is gone comes back to show as text in the views.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { deleteThread, reply, resolve } from './comments.ts';
import { accept, reject } from './decide.ts';
import { expectEveryOrderRead, expectSound, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';
import { widen } from './widen.ts';

const IDS = ['k3x9', 'w8nn', 'p5qm', 'q6rs'];

/** The file of `body` with Ada's thread `c8d2` (a reply from Bo and resolved, if asked), in LF or
 * CRLF line breaks. */
function start(body: string, more: 'plain' | 'reply' | 'resolved' = 'plain'): string {
  let text = file(body.replace(/\r\n/g, '\n'), {}, thread('c8d2'));
  if (more !== 'plain')
    text = applyChanges(text, reply(text, 'c8d2', 'Why?', context(bo, ['m7tv'])));
  if (more === 'resolved') text = applyChanges(text, resolve(text, 'c8d2', context(ada)));
  return body.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;
}

/**
 * Deleting the thread in `after`, a file with one widened replacement `id` whose old text holds the
 * thread's anchor: the markers go from the old text, every order of decisions reads alike, and
 * deleting the thread and deciding the replacement come to the same file in either order.
 */
function expectDeletedInOldText(label: string, before: string, after: string, id: string): string {
  expect(
    parse(after).marks.some((mark) => mark.id === 'c8d2'),
    label,
  ).toBe(false);
  expect(bodyOf(after), label).toContain('c8d2');
  const deleted = applyChanges(after, deleteThread(after, 'c8d2'));
  expect(deleted, label).not.toContain('c8d2');
  expect(newestView(deleted).text, label).toBe(newestView(after).text);
  expect(originalView(deleted).text, label).not.toContain('<!--');
  expectSound(label, deleted);
  // Rejecting it gives the file before the edit without the thread, byte for byte.
  const rejected = applyChanges(deleted, reject(deleted, id));
  expect(rejected, label).toBe(applyChanges(before, deleteThread(before, 'c8d2')));
  expect(newestView(rejected).text, label).not.toContain('<!--');
  // Accepting it gives the accepted file without the thread, as its words read.
  const accepted = applyChanges(after, accept(after, id));
  const acceptedThenDeleted = applyChanges(accepted, deleteThread(accepted, 'c8d2'));
  const deletedThenAccepted = applyChanges(deleted, accept(deleted, id));
  expect(readAs(bodyOf(deletedThenAccepted)), label).toBe(readAs(bodyOf(acceptedThenDeleted)));
  expect(newestView(deletedThenAccepted).text, label).toBe(newestView(acceptedThenDeleted).text);
  expect(deletedThenAccepted, label).not.toContain('c8d2');
  return deleted;
}

describe('deleting a thread whose anchor is in the old text of a widened replacement (#1753)', () => {
  const cases: [string, string, string, number, number, string][] = [
    [
      'in a paragraph',
      'Intro words here. One <!--cmt c8d2-->two<!--/c8d2--> three.',
      'Intro',
      6,
      0,
      'new ',
    ],
    [
      'its opener alone on its line, before the paragraph',
      'Intro.\n\n<!--cmt c8d2-->\n\nOne two<!--/c8d2--> three. Outro words.',
      'Outro',
      5,
      0,
      ' new',
    ],
    [
      'over two lines of a CRLF file',
      'Intro words here.\r\nOne <!--cmt c8d2-->two\r\nfour<!--/c8d2--> three.',
      'Intro',
      6,
      0,
      'new ',
    ],
    [
      'over two lines of a quote',
      '> Intro words here.\n> One <!--cmt c8d2-->two\n> four<!--/c8d2--> three.',
      'Intro',
      6,
      0,
      'new ',
    ],
    [
      'in a list item',
      '- item one\n- item <!--cmt c8d2-->two words<!--/c8d2-->\n- item three',
      'two',
      0,
      3,
      'QQ',
    ],
    [
      'a point comment',
      'Intro words here. One <!--cmt c8d2--><!--/c8d2-->two.',
      'Intro',
      6,
      0,
      'new ',
    ],
  ];
  for (const [label, body, find, offset, length, insert] of cases) {
    for (const more of ['plain', 'reply', 'resolved'] as const) {
      it(`${label}, ${more}`, () => {
        const before = start(body, more);
        const at = newestView(before).text.indexOf(find) + offset;
        const done = widen(before, [{ from: at, to: at + length, insert }], context(ada, IDS));
        expectEveryOrderRead(label, done.text);
        expectDeletedInOldText(label, before, done.text, done.id);
      }, 60_000);
    }
  }

  it('in the item under indented code, written by the editor (#1302)', () => {
    const before = start('     a a\n2. review <!--cmt c8d2-->a<!--/c8d2--> a');
    const at = newestView(before).text.indexOf('a a') + 1;
    const changes = trackedEdits(
      before,
      [{ from: at, to: at, insert: 'x' }],
      context(ada, IDS),
    ).changes;
    const after = applyChanges(before, changes);
    const id = parse(after).marks[0]?.id ?? '';
    const deleted = expectDeletedInOldText('code item', before, after, id);
    expect(bodyOf(applyChanges(deleted, reject(deleted, id))).trimEnd()).toBe(
      '     a a\n2. review a a',
    );
  });

  it('in an old text inside an old text: Bo widened the paragraph, Ada its join with the one above', () => {
    const before = start(
      'First words.\n\nIntro words here. One <!--cmt c8d2-->two<!--/c8d2--> three.',
    );
    let at = newestView(before).text.indexOf('Intro') + 6;
    const one = widen(before, [{ from: at, to: at, insert: 'new ' }], context(bo, ['k3x9']));
    at = newestView(one.text).text.indexOf('words.') + 6;
    const two = widen(one.text, [{ from: at, to: at + 2, insert: ' ' }], context(ada, ['w8nn']));
    expect(bodyOf(two.text)).toMatch(/^<!--sub w8nn .*<!-\\-sub k3x9 .*c8d2/);
    const deleted = applyChanges(two.text, deleteThread(two.text, 'c8d2'));
    expect(deleted).not.toContain('c8d2');
    expectSound('depth 2', deleted);
    // Rejecting Ada's join gives Bo's replacement back, its old text without the comment.
    const rejected = applyChanges(deleted, reject(deleted, 'w8nn'));
    expect(rejected).toBe(applyChanges(one.text, deleteThread(one.text, 'c8d2')));
    expect(applyChanges(rejected, reject(rejected, 'k3x9'))).toBe(
      applyChanges(before, deleteThread(before, 'c8d2')),
    );
  });

  it('every edit of a paragraph and a list that widens: the thread goes from the old text', () => {
    let widened = 0;
    for (const body of [
      'Intro words. One <!--cmt c8d2-->two<!--/c8d2--> three.',
      '- one\n- two <!--cmt c8d2-->words<!--/c8d2-->\n- three',
      '> a <!--cmt c8d2-->b<!--/c8d2--> c\r\n> d',
    ]) {
      const before = start(body, 'reply');
      const view = newestView(before).text;
      for (let at = 0; at <= view.length; at++) {
        for (const edit of [
          { from: at, to: at, insert: 'x' },
          { from: at, to: Math.min(view.length, at + 2), insert: '' },
        ]) {
          // An edit that leaves a bare CR (the `\n` of a `\r\n` deleted) is no edit a person makes.
          const made = view.slice(0, edit.from) + edit.insert + view.slice(edit.to);
          if (/\r(?!\n)/.test(made)) continue;
          let done;
          try {
            done = widen(before, [edit], context(ada, IDS));
          } catch {
            continue;
          }
          if (!bodyOf(done.text).includes('c8d2') || done.folded.length > 0) continue;
          if (parse(done.text).marks.some((mark) => mark.id === 'c8d2')) continue;
          widened++;
          expectDeletedInOldText(
            `${JSON.stringify(body)} ${JSON.stringify(edit)}`,
            before,
            done.text,
            done.id,
          );
        }
      }
    }
    expect(widened).toBeGreaterThan(50);
  }, 60_000);
});
