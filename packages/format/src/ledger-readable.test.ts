// `spanReadable` answers what `readSpan(span).valid` answers, without reading the entries (#2194):
// every tracked write asks it of the ledger it replaces.
import { describe, expect, it } from 'vitest';
import { findLedger, findLedgers, readSpan, spanReadable } from './ledger-read.ts';
import { serializeLedger, setLedger, UNREADABLE_LEDGER } from './ledger-write.ts';
import { parse } from './parse.ts';
import type { Ledger } from './types.ts';
import { file } from './test-helpers.ts';

const BODY = 'Hello world.\n\n';
const ledger = (yaml: string) => `${BODY}<!-- redlines\n${yaml}-->\n`;

/** Ledgers whose value holds itself through an anchor set in a key, and named in a value. */
const HOLDS_ITSELF_THROUGH_A_KEY: [string, string][] = [
  ['through a key that is a map', 'version: 1\nwobble: &x\n  ? &k {v: *x}\n  : 1\n  other: *k\n'],
  [
    'through a key, in a mark entry',
    'version: 1\nmarks:\n  bcdf: &x\n    by: ada\n    ? &k {v: *x}\n    : 1\n    self: *k\n',
  ],
  ['through a key that is a list', 'version: 1\nwobble: &x\n  ? &k [*x]\n  : 1\n  other: *k\n'],
  ['through a key of the whole ledger', '--- &x\n? &k [*x]\n: 1\nother: *k\n'],
  [
    'through a key, further down',
    'version: 1\nwobble: &x\n  ? {a: {b: &k [*x]}}\n  : 1\n  other: [[*k]]\n',
  ],
];

const CASES: [string, string][] = [
  ['a ledger the app writes', file('Hello world.', { bcdf: 'ada' })],
  ['an empty ledger', ledger('')],
  ['a ledger of comments alone', ledger('# nothing but a comment\n')],
  ['a version alone', ledger('version: 1\n')],
  ['YAML that is not valid', ledger('marks:\n  bcdf: {by: ada\n')],
  ['a key twice', ledger('marks:\n  bcdf: {by: ada}\n  bcdf: {by: bo}\n')],
  ['a list', ledger('- one\n- two\n')],
  ['a scalar', ledger('just words\n')],
  [
    'a setting twice, as a merge leaves it',
    ledger('version: 1\ntracking: everyone\ntracking: everyone\n'),
  ],
  ['marks that are not a mapping', ledger('version: 1\nmarks: words\n')],
  ['an entry that is not a mapping', ledger('version: 1\nmarks:\n  bcdf: words\n')],
  ['a later version', ledger('version: 7\nmarks:\n  bcdf: {by: ada, at: x, wobble: 1}\n')],
  ['a key the reader does not know', ledger('version: 1\nwobble: 1\n')],
  ['an alias that names a value before it', ledger('version: 1\npeople: &p [ada]\nwobble: *p\n')],
  // An alias inside the node it names: a value that holds itself, which no reading ends on (#2224).
  ['an entry that holds itself', ledger('version: 1\nmarks:\n  bcdf: &x {by: ada, self: *x}\n')],
  ['an unknown key that holds itself', ledger('version: 1\nwobble: &x [*x]\n')],
  ['a value that holds itself further down', ledger('version: 1\nwobble: &x [[*x]]\n')],
  [
    'a map that is its own key, read with the key as text',
    ledger('version: 1\nwobble: &x {? *x : 1}\n'),
  ],
  ['a map whose key holds it', ledger('version: 1\nwobble: &x {? [*x] : 1}\n')],
  // A value that holds itself through an anchor set in a key (the review of #2224, round 2).
  ...HOLDS_ITSELF_THROUGH_A_KEY.map(([name, yaml]): [string, string] => [name, ledger(yaml)]),
  // A value that holds itself where the reader takes only text: it is never read, and the ledger
  // reads as before.
  ['a setting that holds itself', ledger('version: 1\ntracking: &x [*x]\n')],
  ['a version that holds itself', ledger('version: &x [*x]\n')],
  ['a note that holds itself', ledger('version: 1\nmarks:\n  bcdf: &x {by: ada, note: [*x]}\n')],
  [
    'aliases that expand to a tree too large to read',
    ledger(
      `version: 1\nwobble:\n  a: &a [x, x, x, x, x, x, x, x, x, x]\n${Array.from(
        { length: 9 },
        (_, n) =>
          `  b${n}: &b${n} [${Array(10)
            .fill(n === 0 ? '*a' : `*b${n - 1}`)
            .join(', ')}]\n`,
      ).join('')}`,
    ),
  ],
  [
    'CRs alone for line breaks',
    `Hello.\r\r<!-- redlines\rversion: 1\rmarks:\r  bcdf: {by: ada}\r-->\r`,
  ],
];

describe('spanReadable', () => {
  it.each(CASES)('answers as reading the whole ledger does: %s', (_name, text) => {
    const span = findLedger(text);
    expect(span).not.toBeNull();
    expect(spanReadable(span!)).toBe(readSpan(span!).valid);
  });

  it('reads a ledger that holds itself as one that cannot be read, and writes nothing over it', () => {
    for (const yaml of [
      'version: 1\nmarks:\n  bcdf: {by: ada}\n  bcdg: &x {by: ada, self: *x}\n',
      'version: 1\nmarks:\n  bcdf: {by: ada}\nwobble: &x [*x]\n',
      ...HOLDS_ITSELF_THROUGH_A_KEY.map(([, yaml]) => yaml),
    ]) {
      const text = ledger(yaml);
      const span = findLedger(text)!;
      expect(spanReadable(span)).toBe(false);
      expect(readSpan(span).valid).toBe(false);
      // Reading the file gives the damaged-ledger warning: it no longer throws.
      expect(parse(text).warnings.map((warning) => warning.code)).toContain('bad-ledger');
      const next: Ledger[] = [
        { version: 1, people: [], marks: { bcdf: { by: 'ada', at: '' } }, comments: [] },
        { version: 1, people: [], marks: {}, comments: [] },
      ];
      for (const ledger of next) {
        expect(() => setLedger(text, ledger)).toThrow(UNREADABLE_LEDGER);
      }
    }
  });

  it('holds what setLedger refuses: a ledger that cannot be read is not written over', () => {
    const text = ledger('marks:\n  bcdf: {by: ada\n');
    expect(() => setLedger(text, { version: 1, people: [], marks: {}, comments: [] })).toThrow(
      UNREADABLE_LEDGER,
    );
    // With leave to replace it, it is written over.
    expect(
      setLedger(
        text,
        { version: 1, people: [], marks: {}, comments: [] },
        { replaceUnreadable: true },
      ),
    ).not.toEqual([]);
  });
});

/** A small seeded generator, so that a failure names its case. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** Lines a ledger may hold, written well or not. */
const LINES = [
  'version: 1',
  'version: 7',
  'tracking: everyone',
  'view: clean',
  'history: full',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo',
  'marks:',
  '  bcdf: {by: ada, at: 2026-10-13T22:30Z}',
  '  bcdf: {by: bo}',
  '  bcdg: words',
  '  zz: {by: ada}',
  'marks: words',
  'comments:',
  '  bcdh:',
  '    by: ada',
  '    text: |',
  '      A comment.',
  '- an item',
  'just words',
  '  : nothing',
  '{',
  '[one, two',
  "'unclosed",
  '"also',
  '&anchor value',
  '*alias',
  // Aliases that resolve: on one line, in an entry, in an unknown key, nested, or naming the node
  // they stand in (#2224).
  'wobble: &w [a, b]',
  'wibble: *w',
  '  bcdj: &e {by: ada}',
  '  bcdk: *e',
  '  bcdm: &c {by: ada, self: *c}',
  'wobble: &s [*s]',
  'wobble: &n [[a, *n]]',
  'wobble: &k {? *k : 1}',
  'wobble: {a: &i [x], b: *i}',
  'people: &p [ada]',
  // An anchor set in a key and named in a value, the value holding itself through it, and values
  // that hold themselves where the reader takes only text (#2224).
  'wobble: &a {? &b {v: *a} : 1, other: *b}',
  '  bcdn: &f {by: ada, ? &g [*f] : 1, self: *g}',
  'wobble: &d {? {a: {b: &q [*d]}} : 1, other: [[*q]]}',
  '--- &r {? &t [*r] : 1, other: *t}',
  'tracking: &u [*u]',
  'people: &v {ada: {name: A, me: *v}}',
  '  bcdp: &h {by: ada, note: [*h]}',
  '!tag thing',
  '%YAML 1.2',
  '---',
  '...',
  '# a comment',
  '\t tab: x',
  'key: [a, b]',
  'wobble: 1',
  'frontmatter: x',
  '',
  '\uFEFF',
  '\uFEFFversion: 1',
];

describe('spanReadable on random ledgers', () => {
  it('answers as reading the whole ledger does, on 3,000 ledgers', () => {
    let found = 0;
    let invalid = 0;
    let holdsItself = 0;
    for (let seed = 1; seed <= 3_000; seed++) {
      const random = generator(seed);
      const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!;
      const lines = Array.from({ length: Math.floor(random() * 8) }, () => pick(LINES));
      const yaml = lines.map((line) => `${line}\n`).join('');
      if (/&(\w) [^\n]*\*\1\b/.test(yaml)) holdsItself++;
      let text = `${random() < 0.2 ? '\uFEFF' : ''}Hello world.\n\n<!-- redlines\n${yaml}-->\n`;
      const breaks = random();
      if (breaks < 0.15) text = text.replaceAll('\n', '\r\n');
      else if (breaks < 0.3) text = text.replaceAll('\n', '\r');
      for (const span of findLedgers(text)) {
        found++;
        const valid = readSpan(span).valid;
        if (!valid) invalid++;
        expect(spanReadable(span), `seed ${seed}: ${JSON.stringify(text)}`).toBe(valid);
      }
    }
    // The cases reach both answers, often.
    expect(found).toBeGreaterThan(2_500);
    expect(invalid).toBeGreaterThan(500);
    expect(found - invalid).toBeGreaterThan(500);
    expect(holdsItself).toBeGreaterThan(200);
  });
});

const R = 'bcdfghjkmnpqrstvwxz23456789';
const idOf = (n: number) =>
  `b${R[Math.floor(n / 729) % 27]}${R[Math.floor(n / 27) % 27]}${R[n % 27]}`;

describe('the cost of writing a ledger of many marks', () => {
  // A timing test: it runs with REDLINES_COST set, as the other cost tests do. Every tracked write
  // asks whether the ledger it replaces can be read. Reading its 5,000 entries for that made the
  // write 1.85 times what writing them costs; asking only of its YAML, 1.05 (#2194).
  it.skipIf(!process.env['REDLINES_COST'])(
    'setLedger over 5,000 marks costs at most 1.4 times writing them',
    { timeout: 60_000 },
    () => {
      const marks = Object.fromEntries(Array.from({ length: 5_000 }, (_, n) => [idOf(n), 'ada']));
      const text = file('Hello world.', marks);
      const { ledger } = readSpan(findLedger(text)!);
      ledger.marks[idOf(5_001)] = { by: 'ada', at: '2026-12-22T10:00Z' };
      const time = (run: () => void) => {
        const start = performance.now();
        run();
        return performance.now() - start;
      };
      const set: number[] = [];
      const write: number[] = [];
      // In turns, so that a busy moment slows both.
      for (let round = 0; round < 15; round++) {
        set.push(time(() => setLedger(text, ledger)));
        write.push(time(() => serializeLedger(ledger)));
      }
      expect(Math.min(...set)).toBeLessThan(1.4 * Math.min(...write));
    },
  );
});
