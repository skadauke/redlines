// Text typed with Track Changes off in the middle of another person's insertion, across a block
// break of it, splits the insertion in two around the text (format §"Track Changes off": typed text
// is never part of a pending change; the second part has a new id and a copy of the first part's
// ledger entry). #2467 asked whether that forges a mark in their name; it doesn't: both parts are
// text they inserted. These rows pin that the split reads right in the shapes where a block break
// is inside the insertion, so that a later change can't break it silently.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { parse } from './parse.ts';
import { file } from './test-helpers.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView, originalView } from './views.ts';

/** Each shape: the body with Bo's insertion `qbrb`, the text the edit starts after, and the text it
 * ends at, after that; the edit replaces what is between them with `z`. */
const SHAPES: Record<string, [string, string, string]> = {
  'a fence': ['Before.\n\n<!--ins qbrb-->\n\n```\ncode\n```\n\nText.<!--/qbrb-->', '``', 'Text'],
  'a list item': ['- one <!--ins qbrb-->new\n- two words<!--/qbrb--> end', 'new\n- t', 'wo'],
  'a quote': ['> one <!--ins qbrb-->new\n>\n> two words<!--/qbrb--> end', 'new\n>\n> t', 'wo'],
  'a table row': [
    '| a | b |\n| - | - |\n| c <!--ins qbrb-->new | d |\n| e | f<!--/qbrb--> |',
    'new |',
    ' d',
  ],
  'a fence, CRLF': [
    'Before.\r\n\r\n<!--ins qbrb-->\r\n\r\n```\r\ncode\r\n```\r\n\r\nText.<!--/qbrb-->',
    '``',
    'Text',
  ],
};

/** The file each shape gives, the second part's new id written `xxxx`. */
const BYTES: Record<string, string> = {
  'a fence': 'Before.\n\n<!--ins qbrb-->\n\n``<!--/qbrb-->z<!--ins xxxx-->Text.<!--/xxxx-->',
  'a list item':
    '- one <!--ins qbrb-->new\n- t<!--/qbrb-->z<!--ins xxxx-->wo words<!--/xxxx--> end',
  'a quote': '> one <!--ins qbrb-->new\n>\n> t<!--/qbrb-->z<!--ins xxxx-->wo words<!--/xxxx--> end',
  'a table row':
    '| a | b |\n| - | - |\n| c <!--ins qbrb-->new |<!--/qbrb-->z<!--ins xxxx--> d |\n| e | f<!--/xxxx--> |',
  'a fence, CRLF':
    'Before.\r\n\r\n<!--ins qbrb-->\r\n\r\n``<!--/qbrb-->z<!--ins xxxx-->Text.<!--/xxxx-->',
};

const body = (text: string) => text.split(/\r?\n\r?\n<!-- redlines/)[0]!;
const decided = (text: string, ids: readonly string[], how: typeof accept) => {
  let out = text;
  for (const id of ids) out = applyChanges(out, how(out, id));
  return out;
};

describe('typing with Track Changes off across a block break in Bo’s insertion splits it (#2467)', () => {
  for (const [name, [start, after, until]] of Object.entries(SHAPES)) {
    it(name, () => {
      const text = file(start, { qbrb: 'bo' });
      const from = text.indexOf(after) + after.length;
      const out = applyChanges(
        text,
        untrackedEdit(text, { from, to: text.indexOf(until, from), insert: 'z' }),
      );
      const parsed = parse(out);
      expect(parsed.warnings, out).toEqual([]);
      // Two parts, both Bo's, the second a copy of the first's entry; Ada's text in neither.
      const marks = parsed.marks;
      expect(marks.map((mark) => mark.kind)).toEqual(['ins', 'ins']);
      expect(marks[0]!.id).toBe('qbrb');
      expect(marks[1]!.entry).toEqual(marks[0]!.entry);
      const between = out.slice(
        marks[0]!.segments.at(-1)!.close!.to,
        marks[1]!.segments[0]!.open.from,
      );
      expect(between).toBe('z');
      // The bytes, the second part's new id written `xxxx`.
      const bytes = body(out).replaceAll(marks[1]!.id, 'xxxx');
      expect(bytes).toBe(BYTES[name]);
      const ids = marks.map((mark) => mark.id);
      const newest = newestView(out).text;
      const original = originalView(out).text;
      expect(original.replace(/\r/g, '')).not.toContain('new');
      expect(original).toContain('z');
      for (const order of [ids, [...ids].reverse()]) {
        // Accepting one part leaves the newest view as it was; accepting both is the file that
        // Track Changes off would make, Ada's text in it.
        expect(newestView(decided(out, order.slice(0, 1), accept)).text, order.join()).toBe(newest);
        const accepted = decided(out, order, accept);
        expect(parse(accepted).marks).toEqual([]);
        expect(newestView(accepted).text).toBe(newest);
        // Rejecting both leaves Ada's text alone, a file with no warning.
        const rejected = decided(out, order, reject);
        expect(parse(rejected).warnings).toEqual([]);
        expect(newestView(rejected).text).toBe(original);
        expect(body(rejected)).toContain('z');
      }
    });
  }
});
