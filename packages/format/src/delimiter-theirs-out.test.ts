// #2087: an emphasis delimiter typed on the blank line after a paragraph that holds another
// person's insertions. No write may put it next to a marker (format §3.1, rule 5), so the key was
// written as a replacement of the paragraphs, with Bo's insertions in its old text. The write a
// letter gets there (the line break replaced by itself and the letter) is written with the
// delimiter, kept only where every order of deciding reads alike (`keptOut`, #2448).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withoutKeptOut } from './kept-out.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { trackedEdit } from './track.ts';
import { readsOtherMicromark } from './widen.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';

const IDS = ['vsbr', 'r2kk', 'm2bd', 'n3be'];

/** `n` insertions of Bo's in one paragraph, a paragraph after it, and a comment of Bo's first. */
function doc(n: number, comment = false, eol = '\n'): string {
  const marks: Record<string, string> = {};
  let body = comment ? 'Start <!--cmt c8d2-->note<!--/c8d2--> ' : '';
  for (let i = 0; i < n; i++) {
    const id = `b${'cdfghjkmnpqrstvwxz'[i]}2d`;
    marks[id] = 'bo';
    body += `word <!--ins ${id}-->X<!--/${id}--> `;
  }
  const text = file(`${body}end.\n\nAfter.`, marks, comment ? thread('c8d2', 'bo') : []);
  return text.replaceAll('\n', eol);
}

/** The one change that makes `after` of `text`. */
const changesOf = (text: string, after: string) => {
  let from = 0;
  while (from < text.length && text[from] === after[from]) from++;
  let end = 0;
  while (end < text.length - from && text[text.length - 1 - end] === after[after.length - 1 - end])
    end++;
  return [{ from, to: text.length - end, insert: after.slice(from, after.length - end) }];
};

const typed = (text: string, insert: string) => {
  const end = text.indexOf('end.') + 4;
  const at = end + (text.startsWith('\r\n', end) ? 2 : 1);
  return applyChanges(text, trackedEdit(text, { from: at, to: at, insert }, context(ada, IDS)));
};

describe('a delimiter typed on the blank line after their insertions (#2087)', () => {
  it('replaces the line break, as a letter does, and leaves Bo’s insertions out', () => {
    const text = doc(2);
    const after = typed(text, '*');
    expect(bodyOf(after)).toBe(
      'word <!--ins bc2d-->X<!--/bc2d--> word <!--ins bd2d-->X<!--/bd2d--> end.<!--sub vsbr \\n-->\n*<!--/vsbr-->\nAfter.',
    );
    expectSound('*', after);
    // Before, a replacement of both paragraphs held them.
    expect(withoutKeptOut(() => typed(text, '*'))).toMatch(/<!-\\-ins bc2d-\\->/);
  });

  for (const n of [2, 4, 10]) {
    for (const comment of [false, true]) {
      for (const key of ['*', '_', '~', '**']) {
        it(`${JSON.stringify(key)} after ${n} insertions${comment ? ', with a comment' : ''}`, () => {
          const text = doc(n, comment);
          const after = typed(text, key);
          expect(after).not.toMatch(/<!-\\-(ins|del|sub) b/);
          expect(parse(after).marks.filter((mark) => mark.entry.by === 'bo')).toHaveLength(
            n + (comment ? 1 : 0),
          );
          // Every order of ten insertions is too many to read in a test: micromark reads the file.
          if (n <= 4) expectSound(key, after);
          else expect(readsOtherMicromark(text, changesOf(text, after))).toBe(false);
        }, 60_000);
      }
    }
  }

  for (const n of [2, 4]) {
    for (const key of ['*', '_']) {
      it(`${JSON.stringify(key)} after ${n} insertions, CRLF`, () => {
        const text = doc(n, false, '\r\n');
        const after = typed(text, key);
        expect(after).not.toMatch(/<!-\\-(ins|del|sub) b/);
        expect(after.replace(/\r\n/g, '')).not.toContain('\n');
        expectSound(key, after);
      }, 60_000);
    }
  }

  it('in CRLF, under paragraphs that hold Bo’s insertions with punctuation, as in LF', () => {
    const above = (i: number) =>
      `Para ${i}, with <!--ins bq${i}d-->Bo’s, words<!--/bq${i}d--> in it.`;
    const marks: Record<string, string> = { bc2d: 'bo', bd2d: 'bo' };
    for (let i = 2; i < 6; i++) marks[`bq${i}d`] = 'bo';
    const body = [2, 3, 4, 5].map(above).join('\n\n');
    const write = (eol: string) => {
      const text = file(
        `${body}\n\nword <!--ins bc2d-->X<!--/bc2d--> word <!--ins bd2d-->X<!--/bd2d--> end.\n\nAfter.`,
        marks,
      ).replaceAll('\n', eol);
      const after = typed(text, '*');
      expect(after, JSON.stringify(eol)).not.toMatch(/<!-\\-(ins|del|sub) b/);
      expect(readsOtherMicromark(text, changesOf(text, after))).toBe(false);
      return after;
    };
    // The same write as in LF, which the rows above read in every order.
    expect(write('\r\n')).toBe(write('\n').replaceAll('\n', '\r\n'));
  }, 60_000);
});

// The rule that decides other people's plain marks first, where the stretch has more marks than are
// read, never takes digits alone for plain: nine digits and a `.` start a list item, and ten don't
// (#2483's review). Rejected, Bo's insertion would leave `123456789. end.`, an item that the `*`
// below would join.
describe('Bo’s insertion in a number that starts a line', () => {
  for (const more of [0, 1, 2, 4]) {
    it(`after it, ${more} more insertion${more === 1 ? '' : 's'} of Bo’s`, () => {
      const marks: Record<string, string> = { pc2d: 'bo' };
      let tail = '';
      for (let i = 0; i < more; i++) {
        const id = `p${'dfgh'[i]}2d`;
        marks[id] = 'bo';
        tail += ` word <!--ins ${id}-->X<!--/${id}-->`;
      }
      const text = file(`12345678<!--ins pc2d-->0<!--/pc2d-->9. end.${tail}\n\nAfter.`, marks);
      const at = text.indexOf('\n\nAfter.') + 1;
      const after = applyChanges(
        text,
        trackedEdit(text, { from: at, to: at, insert: '*' }, context(ada, IDS)),
      );
      // Alone on its line, his insertion is held in the replacement's old text, which reads alike.
      // With more of his after it, the Epic's own write (the delimiter's fine form) reads otherwise
      // once his first is rejected (#2524): this PR writes no other bytes there.
      if (more === 0) expectSound('*', after);
      else
        expect(after).toBe(
          withoutKeptOut(() =>
            applyChanges(
              text,
              trackedEdit(text, { from: at, to: at, insert: '*' }, context(ada, IDS)),
            ),
          ),
        );
    }, 60_000);
  }
});
