// What the old opener's repair (#1974) costs a keystroke in a file without that form: nothing.
// micromark's reads are counted through a spy, for a letter typed with Track Changes on and off,
// in a file whose item openers are in the §3.3 form and in one with no item opener at all.

import { describe, expect, it, vi } from 'vitest';
import { applyChanges } from './changes.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { untrackedEdit } from './untracked.ts';

const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('./micromark-read.ts', async (original) => {
  const actual = await original<typeof import('./micromark-read.ts')>();
  return {
    ...actual,
    readHtml: (...args: Parameters<typeof actual.readHtml>) => {
      reads.count++;
      return actual.readHtml(...args);
    },
    readHtmlExactly: (...args: Parameters<typeof actual.readHtmlExactly>) => {
      reads.count++;
      return actual.readHtmlExactly(...args);
    },
  };
});

const paragraphs = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} of words.`).join('\n\n');

/** micromark's reads for one letter typed in a paragraph, with Track Changes on or off. */
const readsFor = (body: string, ledger: Record<string, string>, tracked: boolean) => {
  const text = file(`${body}\n\n${paragraphs}`, ledger);
  const at = text.indexOf('Paragraph 30') + 3;
  const change = { from: at, to: at, insert: 'x' };
  reads.count = 0;
  applyChanges(
    text,
    tracked ? trackedEdit(text, change, context(ada, ['k3x9'])) : untrackedEdit(text, change, {}),
  );
  return reads.count;
};

describe('a keystroke in a file without an old item opener (#1974)', () => {
  const plain = '- one\n- bob\n- three';
  const newForm = '- one\n- <!--ins b2cd-->\n  **bob**<!--/b2cd-->\n- three';
  const oldForm = '- one\n- <!--ins b2cd-->**bob**<!--/b2cd-->\n- three';
  for (const tracked of [true, false])
    it(`reads nothing with micromark, Track Changes ${tracked ? 'on' : 'off'}`, () => {
      expect(readsFor(plain, {}, tracked)).toBe(0);
      expect(readsFor(newForm, { b2cd: 'bo' }, tracked)).toBe(0);
      // (The spy counts: with the old form, the keystroke reads the file, and puts it right.)
      expect(readsFor(oldForm, { b2cd: 'bo' }, tracked)).toBeGreaterThan(0);
    });
});
