// A block command's replacement that would hold another person's pending marks in its old text
// (format §3.12, #808) gives way to the write of the unit alone that leaves them out, where one
// folds nothing, reads as its newest view and gives one text in every order of decisions (#2411).
// Where none does, the first write stands, and the card of the change says what it holds (#2325).
// A differential against the writes before it (`withoutTheirsKeptOut`): no write that was sound is
// anything else now, and the newest view of every write is the one asked for. A quote put on is
// first written apart from Bo's marks at the grain of the edit (#2289), which needs no part of this
// path: the rows that change, and the rows #2289 writes alike on both sides, are named one by one.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withoutTheirsKeptOut } from './edits-widen.ts';
import { trackedFormat, type FormatOp } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { bodyOf, file, problemsOf } from './test-helpers.ts';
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
  // A mark that loses its ledger entry reads as nobody's, which the oracle doesn't see (#2598).
  const entries = (file: string) =>
    problemsOf(parse(file)).filter((problem) => problem.startsWith('missing-entry'));
  if (entries(after).some((problem) => !entries(text).includes(problem))) {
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
  // Bo's marks far from the command, a block before and a block after (#2598).
  () => `Far<!--ins g6q2--> Bo<!--/g6q2-->.\n\n> a1 one\n\n- a1 two\n\nTail<!--del t7vb gone-->.`,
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

const ITEMS = 'Para one<!--del g6q2 gone-->\n\n- item\n- item two';
const BO_WORDS = 'Bo<!--ins g6q2--> words<!--/g6q2-->\n\n> a1 one';
const BO_PARA = 'Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> a1 one\n\nTail.';
const QUOTE: FormatOp = { kind: 'quote', on: true };
const rowName = (op: FormatOp, at: number, body: string) =>
  `${JSON.stringify(op)} at ${at}: ${JSON.stringify(body)}`;

/** Folded before, and written by this path alone: a paragraph or a heading made of an item. */
const FOLD_TO_SOUND = [37, 40, 47].flatMap((at) =>
  (['p', 'h2'] as const).map((to) => rowName({ kind: 'block', to }, at, ITEMS)),
);
/** Folded at #2411's merge, and now written apart from Bo's marks by #2289 first, the narrower
 * write, in these bytes with or without this path. (None is asked before and written by it: #2289
 * quotes the first item alone, the next one left as it is, §3.3.) */
const BY_2289: [string, string][] = [
  ...[37, 40, 45].map((at): [string, string] => [
    rowName(QUOTE, at, BO_WORDS),
    'Bo<!--ins g6q2--> words<!--/g6q2-->\n\n> <!--sub q4gt a1 one-->\n>\n> > a1 one<!--/q4gt-->',
  ]),
  ...[30, 33, 36].map((at): [string, string] => [
    rowName(QUOTE, at, ITEMS),
    'Para one<!--del g6q2 gone-->\n\n<!--sub q4gt - item-->\n\n> - item<!--/q4gt-->\n- item two',
  ]),
  ...[37, 40, 47].map((at): [string, string] => [
    rowName(QUOTE, at, ITEMS),
    'Para one<!--del g6q2 gone-->\n\n- item\n<!--sub q4gt - item two-->\n\n\n> - item two<!--/q4gt-->',
  ]),
  ...[42, 45, 50].map((at): [string, string] => [
    rowName(QUOTE, at, BO_PARA),
    'Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> <!--sub q4gt a1 one-->\n>\n> > a1 one<!--/q4gt-->\n\nTail.',
  ]),
];

describe('a block command leaves another person’s marks out of its replacement where it can (#2411)', () => {
  it('Quote beside Bo’s inserted paragraph replaces the quote’s text alone, with or without it', () => {
    const text = file('Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> a1 one\n\nTail.', {
      g6q2: 'bo',
    });
    const at = text.indexOf('a1 one');
    const op: FormatOp = { kind: 'quote', on: true };
    const before = withoutTheirsKeptOut(() => classOf(text, at, op));
    const { cls, after } = classOf(text, at, op);
    expect(before.cls, 'before: written apart from Bo’s marks (#2289)').toBe('sound');
    expect(cls).toBe('sound');
    expect(after).toBe(before.after);
    expect(bodyOf(after)).toBe(
      'Head<!--ins g6q2--> more\n\nBo<!--/g6q2-->\n\n> <!--sub q4gt a1 one-->\n>\n> > a1 one<!--/q4gt-->\n\nTail.',
    );
  });

  it('no write that was sound is anything else, and every write reads as asked', () => {
    const counts: Record<string, number> = {};
    const worse: string[] = [];
    const seen = new Set<string>();
    const changed: Record<string, string> = {};
    const pinned = new Map(BY_2289);
    const by2289 = new Map<string, string>();
    for (const [bo] of BOS) {
      for (const shape of SHAPES) {
        const body = shape(bo);
        if (seen.has(body)) continue;
        seen.add(body);
        const far: Record<string, string> = body.includes('t7vb') ? { t7vb: 'bo' } : {};
        const text = file(body, { g6q2: 'bo', h7r3: 'ada', ...far });
        let off = 0;
        for (const line of body.split('\n')) {
          for (const at of [off, off + Math.min(3, line.length), off + line.length]) {
            for (const op of OPS) {
              const before = withoutTheirsKeptOut(() => classOf(text, at, op));
              const now = classOf(text, at, op);
              const key = `${before.cls}->${now.cls}`;
              counts[key] = (counts[key] ?? 0) + 1;
              const name = rowName(op, at, body);
              if (before.cls !== now.cls || before.after !== now.after) changed[name] = key;
              if (pinned.has(name)) {
                by2289.set(name, before.after === now.after ? `${key} ${bodyOf(now.after)}` : key);
              }
              const written = (c: Class) => c !== 'refused' && c !== 'none';
              const asked =
                !written(before.cls) ||
                !written(now.cls) ||
                newestView(before.after).text === newestView(now.after).text;
              if (
                (before.cls === 'sound' && now.cls !== 'sound') ||
                (before.cls !== now.cls && !(before.cls === 'fold' && now.cls === 'sound')) ||
                !asked
              ) {
                worse.push(`${key} ${name}`);
              }
            }
          }
          off += line.length + 1;
        }
      }
    }
    expect(worse).toEqual([]);
    // Only these rows change: folds, to the write that leaves Bo's marks out; no ask becomes a write.
    expect(changed).toEqual(Object.fromEntries(FOLD_TO_SOUND.map((name) => [name, 'fold->sound'])));
    expect(counts['fold->sound']).toBe(FOLD_TO_SOUND.length);
    expect(counts['refused->sound']).toBeUndefined();
    // And #2289 writes these alike on both sides, sound, in these bytes.
    expect(Object.fromEntries(by2289)).toEqual(
      Object.fromEntries(BY_2289.map(([name, bytes]) => [name, `sound->sound ${bytes}`])),
    );
  }, 120_000);
});
