// A block command's replacement that would hold another person's pending marks in its old text
// (format §3.12, #808) gives way to the write of the unit alone that leaves them out, where one
// folds nothing, reads as its newest view and gives one text in every order of decisions (#2411).
// Where none does, the first write stands, and the card of the change says what it holds (#2325).
// A differential against the writes before it (`withoutTheirsKeptOut`): no write that was sound is
// anything else now, and the newest view of every write is the one asked for.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withoutTheirsKeptOut } from './edits-widen.ts';
import { trackedFormat, type FormatOp } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { readHtml } from './micromark-read.ts';
import { parse } from './parse.ts';
import { bodyOf, file } from './test-helpers.ts';
import { newestView, originalView } from './views.ts';

const ctx = () => {
  let n = 0;
  return {
    author: { handle: 'ada', name: 'Ada' },
    time: '2026-12-23T10:00Z',
    random: (k: number) => new Uint8Array(k).map(() => (n++ * 37 + 11) % 256),
  };
};

type Class = 'none' | 'refused' | 'wrong' | 'fold' | 'sound';

/** What a block command at `at` writes, and how it reads: `fold` where Bo's marks are in the old
 * text of Ada's replacement, `sound` where they aren't, `wrong` where some order reads otherwise. */
function classOf(text: string, at: number, op: FormatOp): { cls: Class; after: string } {
  let after: string;
  try {
    after = applyChanges(text, trackedFormat(text, { from: at, to: at }, op, ctx()).changes);
  } catch {
    return { cls: 'refused', after: text };
  }
  if (after === text) return { cls: 'none', after };
  try {
    expectSound('', after);
  } catch {
    return { cls: 'wrong', after };
  }
  if (originalView(after).text !== originalView(text).text) return { cls: 'wrong', after };
  const held = parse(after).payloads.some((site) => site.marks.some((m) => m.entry.by === 'bo'));
  return { cls: held ? 'fold' : 'sound', after };
}

/** Bo's marks, in the shapes below where they take `bo`; `Q ` starts a line of the mark. */
const BOS: [string, string][] = [
  ['x<!--sub g6q2 qq-->1 one', 'sub'],
  ['x<!--ins g6q2-->1 one<!--/g6q2-->', 'ins'],
  ['x<!--del g6q2 1 one-->', 'del'],
  ['x<!--sub g6q2 qq-->1 o\nQ ne<!--/g6q2-->', 'subx'],
];
/** Quotes, lists and paragraphs beside Bo's marks, and Ada's own insertion `h7r3`. */
const SHAPES: ((bo: string) => string)[] = [
  () => `Bo<!--ins g6q2--> words<!--/g6q2-->\n\n> a1 one`,
  () => `> a1 one\n\nBo<!--ins g6q2--> words<!--/g6q2-->`,
  () => `<!--ins g6q2-->Bo para\n\n<!--/g6q2-->> a1 one`,
  () => `> a1 one\n\n<!--ins g6q2-->Bo para<!--/g6q2-->`,
  () => `Para one<!--split g6q2-->\n\nPara two`,
  () => `Para one\n\nPara<!--split g6q2-->\n\ntwo`,
  () => `- a1 one\n- b<!--ins g6q2--> c<!--/g6q2-->`,
  () => `- a1 one\n\n- b<!--ins g6q2--> c<!--/g6q2-->`,
  () => `# Head<!--ins g6q2--> more<!--/g6q2-->\n\nPara two`,
  () => `Para one<!--del g6q2 gone-->\n\n- item\n- item two`,
  () => `> a1 one<!--ins g6q2-->\n\nBo para<!--/g6q2-->\n\nTail.`,
  () => `> a1 one<!--split g6q2-->\n\n> two\n\nTail.`,
  () => `> a1 one\n> b<!--split g6q2-->\n\nTail.`,
  () => `Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> a1 one\n\nTail.`,
  () => `Head.<!--split g6q2-->\n\n> a1 one\n\nTail.`,
  () => `> a1 one\n\n<!--del g6q2 Gone.\n\n-->Tail.`,
  () => `- > a1 one\n- b<!--split g6q2-->\n\n  c`,
  () => `> > a1 one<!--split g6q2-->\n>\n> two`,
  () => `> a1 one\n><!--ins g6q2-->\n> Bo line<!--/g6q2-->\n\nTail.`,
  (bo) => `- > a1 one\n- ${bo.replaceAll('Q ', '  ')} two`,
  (bo) => `- a1 one\n- > ${bo.replaceAll('Q ', '  > ')} two`,
  (bo) => `- > a1 one\n\n- ${bo.replaceAll('Q ', '  ')} two`,
  (bo) => `> - a1 one\n> - ${bo.replaceAll('Q ', '>   ')} two`,
  (bo) => `> > a1 one\n> ${bo.replaceAll('Q ', '> ')} two`,
  (bo) => `- > a1 one\n  ${bo.replaceAll('Q ', '  ')} two`,
  (bo) => `- > a1 one\n\n  ${bo.replaceAll('Q ', '  ')} two`,
  (bo) => `> a1 one\n${bo.replaceAll('Q ', '')} two`,
  (bo) => `> a1 one\n>\n> ${bo.replaceAll('Q ', '> ')} two`,
  (bo) => `> ${bo.replaceAll('Q ', '> ')} two\n>\n> a1 one`,
  (bo) => `> a1 one\n> > ${bo.replaceAll('Q ', '> > ')} two`,
  (bo) => `> > a1 one\n>\n> ${bo.replaceAll('Q ', '> ')} two`,
  (bo) => `> a1 one\n>\n> - ${bo.replaceAll('Q ', '>   ')} two`,
  (bo) => `- > a1 one\n  >\n  > ${bo.replaceAll('Q ', '  > ')} two`,
  (bo) => `> a1 one\n\n> ${bo.replaceAll('Q ', '> ')} two`,
  (bo) => `> a1 one\n> ${bo.replaceAll('Q ', '> ')} two\n> c<!--ins h7r3-->3<!--/h7r3--> three`,
  () => `> a<!--sub g6q2 qq-->1 one\n> b2<!--/g6q2--> two\n> c<!--ins h7r3-->3<!--/h7r3--> three`,
];

const OPS: FormatOp[] = [
  { kind: 'quote', on: false },
  { kind: 'quote', on: true },
  { kind: 'block', to: 'p' },
  { kind: 'block', to: 'h2' },
  { kind: 'block', to: 'ul' },
  { kind: 'block', to: 'ol' },
  { kind: 'block', to: 'task' },
  { kind: 'block', to: 'quote' },
];

describe('a block command leaves another person’s marks out of its replacement where it can (#2411)', () => {
  it('Quote beside Bo’s inserted paragraph replaces the quote alone', () => {
    const text = file('Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> a1 one\n\nTail.', {
      g6q2: 'bo',
    });
    const at = text.indexOf('a1 one');
    const op: FormatOp = { kind: 'quote', on: true };
    // (A quote put on never holds their marks, #2289: without #2411's write it is written apart.)
    expect(withoutTheirsKeptOut(() => classOf(text, at, op)).cls, 'before: Bo’s marks out').toBe(
      'sound',
    );
    const { cls, after } = classOf(text, at, op);
    expect(cls).toBe('sound');
    expect(bodyOf(after)).toMatch(
      /^Head<!--ins g6q2--> more\n\nBo<!--\/g6q2-->\n\n<!--sub (\w{4}) > a1 one-->\n\n> > a1 one<!--\/\1-->\n\nTail\.\n*$/,
    );
  });

  it('no write that was sound is anything else, and every write reads as asked', () => {
    const counts: Record<string, number> = {};
    const worse: string[] = [];
    const seen = new Set<string>();
    for (const [bo] of BOS) {
      for (const shape of SHAPES) {
        const body = shape(bo);
        if (seen.has(body)) continue;
        seen.add(body);
        const text = file(body, { g6q2: 'bo', h7r3: 'ada' });
        let off = 0;
        for (const line of body.split('\n')) {
          for (const at of [off, off + Math.min(3, line.length), off + line.length]) {
            for (const op of OPS) {
              const before = withoutTheirsKeptOut(() => classOf(text, at, op));
              const now = classOf(text, at, op);
              const key = `${before.cls}->${now.cls}`;
              counts[key] = (counts[key] ?? 0) + 1;
              const written = (c: Class) => c !== 'refused' && c !== 'none';
              // (Read alike: a quote put on is written apart from their marks without #2411's write
              // too, #2289, and its blocks may stand apart, a blank line between them.)
              const asked =
                !written(before.cls) ||
                !written(now.cls) ||
                readHtml(newestView(before.after).text) === readHtml(newestView(now.after).text);
              const better =
                (before.cls === 'fold' || before.cls === 'refused') && now.cls === 'sound';
              if (
                (before.cls === 'sound' && now.cls !== 'sound') ||
                (before.cls !== now.cls && !better) ||
                !asked
              ) {
                worse.push(`${key} ${JSON.stringify(op)} at ${at}: ${JSON.stringify(body)}`);
              }
            }
          }
          off += line.length + 1;
        }
      }
    }
    expect(worse).toEqual([]);
    // Only folds and asks change, to the write that leaves Bo's marks out. (Without #2411's write,
    // a quote put on is written apart from them already, #2289: 6 folds and 3 asks are left for it.)
    expect((counts['fold->sound'] ?? 0) + (counts['refused->sound'] ?? 0)).toBeGreaterThanOrEqual(
      9,
    );
  }, 120_000);
});
