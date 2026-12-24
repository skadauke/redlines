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
function doc(n: number, comment = false): string {
  const marks: Record<string, string> = {};
  let body = comment ? 'Start <!--cmt c8d2-->note<!--/c8d2--> ' : '';
  for (let i = 0; i < n; i++) {
    const id = `b${'cdfghjkmnpqrstvwxz'[i]}2d`;
    marks[id] = 'bo';
    body += `word <!--ins ${id}-->X<!--/${id}--> `;
  }
  return file(`${body}end.\n\nAfter.`, marks, comment ? thread('c8d2', 'bo') : []);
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
  const at = text.indexOf('end.') + 5;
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
      for (const key of ['*', '_', '~', '**', '_a_']) {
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
});
