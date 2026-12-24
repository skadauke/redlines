// A key in a callout, with another person's pending change in it (#2383, #2448): where the write
// as typed takes their change into a replacement's old text (format §3.12), the same insertion
// placed where it gives the same text, across the line break and prefix it repeats, or the unit
// alone, is written beside their change (`keptOut`). It is kept only where it folds nothing, reads
// as its newest view and gives one text in every order of decisions. Where none does, the first
// write stands, and the card of the change says what it holds (#2325). A differential against the
// writes before it (`withoutKeptOut`): no write that was sound is anything else now, and every
// write reads as the one before it.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { readHtmlExactly } from './micromark-read.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { withoutKeptOut } from './kept-out.ts';
import { bodyOf, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';
import { readsOtherMicromark } from './widen.ts';

const ctx = () => {
  let n = 0;
  return {
    author: { handle: 'ada', name: 'Ada' },
    time: '2026-12-23T10:00Z',
    dialect: 'pandoc' as const,
    random: (k: number) => new Uint8Array(k).map(() => (n++ * 37 + 11) % 256),
  };
};

type Class = 'none' | 'refused' | 'wrong' | 'fold' | 'sound';

/** What `edit` writes, and how it reads: `fold` where Bo's marks are in the old text of Ada's
 * replacement, `sound` where they aren't, `wrong` where some order reads otherwise. */
function classOf(text: string, edit: TextChange): { cls: Class; after: string } {
  return withDialect('pandoc', () => {
    let after: string;
    try {
      after = applyChanges(text, trackedEdit(text, edit, ctx()));
    } catch {
      return { cls: 'refused' as const, after: text };
    }
    if (after === text) return { cls: 'none' as const, after };
    try {
      expectSound('', after);
    } catch {
      return { cls: 'wrong' as const, after };
    }
    if (originalView(after).text !== originalView(text).text)
      return { cls: 'wrong' as const, after };
    const held = parse(after).payloads.some((site) => site.marks.some((m) => m.entry.by === 'bo'));
    return { cls: held ? ('fold' as const) : ('sound' as const), after };
  });
}

/** How the judge reads the newest view (format §12). */
const reads = (text: string) => withDialect('pandoc', () => readHtmlExactly(newestView(text).text));

/** Bo's marks, in a line of the callout's paragraph. */
const BOS = [
  'Alpha <!--ins b2cd-->bo <!--/b2cd-->beta gamma.',
  'Alpha <!--del b2cd bo -->beta gamma.',
  'Alpha <!--sub b2cd old -->bo beta gamma.<!--/b2cd-->',
];
const PLAIN = 'Alpha beta gamma.';

/** A callout `depth` items deep, with Bo's line first, second or third of its paragraph. */
function shapes(depth: number): string[] {
  const indent = '  '.repeat(depth);
  const item = '  '.repeat(Math.max(0, depth - 1));
  const outer = Array.from(
    { length: Math.max(0, depth - 1) },
    (_, i) => `${'  '.repeat(i)}- Top ${i}.\n\n`,
  ).join('');
  const found: string[] = [];
  const paragraphs = BOS.flatMap((bo) =>
    [0, 1, 2].map((place) => {
      const lines = ['Zero line here.', PLAIN, 'Last line here.'];
      lines[place] = bo;
      return lines;
    }),
  );
  // Bo's inserted paragraph, its opener alone on a line (#2383).
  paragraphs.push(['First line.', '', '<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.']);
  for (const lines of paragraphs) {
    const body = ['::: {.callout-note}', ...lines, ':::']
      .map((line) => (line ? indent + line : ''))
      .join('\n');
    if (depth === 0) found.push(`Intro.\n\n${body}\n\nAfter.`);
    else {
      // Loose, and tight, where a blank line typed makes the list loose (#2383).
      found.push(`${outer}${item}- Intro.\n\n${body}\n\nAfter.`);
      found.push(`${outer}${item}- Intro.\n${body}\n${item}- Next.`);
    }
  }
  return found;
}

/** The keys at `at` on a line whose container prefix is `prefix`. */
function keys(text: string, at: number, prefix: string): [string, TextChange][] {
  return [
    ['letter', { from: at, to: at, insert: 'x' }],
    ['bare Return', { from: at, to: at, insert: '\n' }],
    ['Return', { from: at, to: at, insert: `\n${prefix}` }],
    ['Backspace', { from: at - 1, to: at, insert: '' }],
    ['Delete', { from: at, to: at + 1, insert: '' }],
  ].filter(
    ([, edit]) => (edit as TextChange).from >= 0 && (edit as TextChange).to <= text.length,
  ) as [string, TextChange][];
}

describe('a key in a callout leaves another person’s change out of a replacement where it can (#2448)', () => {
  it('Return at a line’s end in a callout in a list item is a split beside Bo’s insertion', () => {
    const text = file(
      '- Intro.\n\n  ::: {.callout-note}\n  Zero line here.\n  Alpha <!--ins b2cd-->bo <!--/b2cd-->beta gamma.\n  :::\n\nAfter.',
      { b2cd: 'bo' },
    );
    const at = text.indexOf('here.') + 5;
    const edit = { from: at, to: at, insert: '\n  ' };
    expect(withoutKeptOut(() => classOf(text, edit)).cls, 'before: Bo’s insertion held').toBe(
      'fold',
    );
    const { cls, after } = classOf(text, edit);
    expect(cls).toBe('sound');
    // The line break after the line is the replacement, and the split beside it; Bo's insertion
    // stands where it was.
    expect(bodyOf(after)).toMatch(
      /^- Intro\.\n\n {2}::: \{\.callout-note\}\n {2}Zero line here\.<!--sub (\w{4}) \\n {2}-->\n {2}<!--\/\1--><!--split \w{4}-->\n {2}Alpha <!--ins b2cd-->bo <!--\/b2cd-->beta gamma\.\n {2}:::\n\nAfter\.\n*$/,
    );
  });

  it('a line break that loosens a tight item leaves Bo’s inserted paragraph out of the replacement (#2383)', () => {
    const text = file(
      '- Intro.\n  ::: {.callout-note}\n  First line.\n\n  <!--ins b2cd-->\n\n  Hi<!--/b2cd--> there.\n  :::\n- Next.',
      { b2cd: 'bo' },
    );
    const at = text.indexOf('First line.');
    const edit = { from: at, to: at, insert: '\n' };
    expect(withoutKeptOut(() => classOf(text, edit)).cls, 'before: Bo’s insertion held').toBe(
      'fold',
    );
    const { cls, after } = classOf(text, edit);
    expect(cls).toBe('sound');
    // The item's first lines are the replacement; Bo's insertion stands below it as it was.
    expect(bodyOf(after)).toMatch(
      /^- <!--sub (\w{4}) Intro\.\\n {2}::: \{\.callout-note\}\\n {2}First line\.-->\n[^]*<!--\/\1-->\n\n {2}<!--ins b2cd-->\n\n {2}Hi<!--\/b2cd--> there\.\n {2}:::\n- Next\.\n*$/,
    );
  });

  for (const eol of ['\n', '\r\n']) {
    it(`in a long file, writes what it writes in a short one, read on the blocks around it alone${eol === '\n' ? '' : ', CRLF'}`, () => {
      const shape =
        '- Intro.\n\n  ::: {.callout-note}\n  Zero line here.\n  Alpha <!--ins b2cd-->bo <!--/b2cd-->beta gamma.\n  :::';
      const filler = (n: number, id: string) =>
        Array.from({ length: n }, (_, i) =>
          i === 7
            ? `Para ${i} of ${id}, with <!--ins ${id}-->Bo's words<!--/${id}--> in it.`
            : `Para ${i} of the long file, which goes on for a while to be long enough.`,
        ).join('\n\n');
      const short = file(`${shape}\n\nAfter.`, { b2cd: 'bo' }).replaceAll('\n', eol);
      const long = file(`${filler(300, 'bz2q')}\n\n${shape}\n\nAfter.\n\n${filler(300, 'bz3q')}`, {
        bz2q: 'bo',
        b2cd: 'bo',
        bz3q: 'bo',
      }).replaceAll('\n', eol);
      const returnIn = (text: string) => {
        const at = text.indexOf('here.') + 5;
        return withDialect('pandoc', () =>
          trackedEdit(text, { from: at, to: at, insert: `${eol}  ` }, ctx()),
        );
      };
      const near = (text: string) => {
        const body = bodyOf(text);
        const from = body.indexOf('- Intro.');
        return body.slice(from, body.indexOf('After.', from));
      };
      const one = applyChanges(short, returnIn(short));
      expect(
        classOf(short, {
          from: short.indexOf('here.') + 5,
          to: short.indexOf('here.') + 5,
          insert: `${eol}  `,
        }).cls,
      ).toBe('sound');
      const changes = returnIn(long);
      const many = applyChanges(long, changes);
      expect(near(many)).toBe(near(one));
      // Every mark of the file stands, with its entry, and Ada's new marks have theirs.
      const read = parse(many);
      expect(read.marks.map((mark) => mark.id).sort()).toEqual(
        [...parse(one).marks.map((mark) => mark.id), 'bz2q', 'bz3q'].sort(),
      );
      for (const mark of read.marks) expect(read.ledger.marks[mark.id], mark.id).toBeDefined();
      expect(withDialect('pandoc', () => readsOtherMicromark(long, changes))).toBe(false);
      // Read on the blocks around it: no change reaches the filler.
      const ledger = parse(long).ledgerRange!.from;
      const body = changes.filter((change) => change.from < ledger);
      expect(Math.min(...body.map((change) => change.from))).toBeGreaterThan(
        long.indexOf('- Intro.') - 2,
      );
    });
  }

  it(
    'no write that was sound is anything else, and every write reads as before',
    () => {
      const counts: Record<string, number> = {};
      const worse: string[] = [];
      // Every shape at REDLINES_FUZZ=300 (about 6 minutes); a seeded sample of them by default.
      const all = [0, 1, 2, 3].flatMap((depth) => shapes(depth).map((body) => ({ depth, body })));
      const random = seeded(2448);
      const sample = all
        .map((one) => ({ one, key: random() }))
        .sort((a, b) => a.key - b.key)
        .slice(0, Math.min(all.length, fuzzCount(8)))
        .map(({ one }) => one);
      for (const { depth, body } of sample) {
        {
          const text = file(body, { b2cd: 'bo' });
          const prefix = '  '.repeat(depth);
          let off = 0;
          for (const line of body.split('\n')) {
            const inCallout = line.startsWith(prefix) && line.length > prefix.length;
            const from = off + (line.startsWith(prefix) ? prefix.length : 0);
            const carets = [...new Set([from, from + 3, off + line.length])].filter(
              (at) => at <= off + line.length,
            );
            if (inCallout) {
              for (const at of carets) {
                for (const [name, edit] of keys(text, at, prefix)) {
                  const before = withoutKeptOut(() => classOf(text, edit));
                  const now = classOf(text, edit);
                  const key = `${before.cls}->${now.cls}`;
                  counts[key] = (counts[key] ?? 0) + 1;
                  const written = (c: Class) => c !== 'refused' && c !== 'none';
                  const asked =
                    !written(before.cls) ||
                    !written(now.cls) ||
                    reads(before.after) === reads(now.after);
                  if (
                    (before.cls === 'sound' && now.cls !== 'sound') ||
                    (before.cls !== now.cls && !(before.cls === 'fold' && now.cls === 'sound')) ||
                    !asked
                  ) {
                    worse.push(`${key} ${name} at ${at}: ${JSON.stringify(body)}`);
                  }
                }
              }
            }
            off += line.length + 1;
          }
        }
      }
      expect(worse).toEqual([]);
      expect(counts['fold->sound'] ?? 0).toBeGreaterThan(0);
    },
    fuzzTimeout(120_000, 8),
  );
});

// A timing test, run with REDLINES_COST set as the others are: a busy machine can't time it. The
// same key in the same long file costs in CRLF what it costs in LF: the blocks around it are found
// by their blank lines in both (`blankBefore`, `blankAfter`), and only they are read (#2483's review:
// read from the file's start, `*` after Bo's insertion took 919 ms at 0.5 MB against 64 ms in LF).
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a key beside Bo’s insertions', () => {
  it('is the same in CRLF as in LF', () => {
    const filler = (n: number, id: string) =>
      Array.from({ length: n }, (_, i) =>
        i % 40 === 7
          ? `Para ${i} of ${id}, with <!--ins ${id}${i}-->Bo's words<!--/${id}${i}--> in it.`
          : `Para ${i} of the long file, which goes on for a while to be long enough.`,
      ).join('\n\n');
    const marks: Record<string, string> = { bc2d: 'bo', bd2d: 'bo' };
    const above = filler(3000, 'bz');
    for (const m of above.matchAll(/<!--ins (bz\d+)-->/g)) marks[m[1]!] = 'bo';
    const lf = file(
      `${above}\n\nword <!--ins bc2d-->X<!--/bc2d--> word <!--ins bd2d-->X<!--/bd2d--> end.\n\nAfter.`,
      marks,
    );
    const time = (text: string) => {
      const end = text.indexOf('end.') + 4;
      const at = end + (text.startsWith('\r\n', end) ? 2 : 1);
      const runs: number[] = [];
      for (let i = 0; i < 6; i++) {
        const t = performance.now();
        withDialect('pandoc', () => trackedEdit(text, { from: at, to: at, insert: '*' }, ctx()));
        runs.push(performance.now() - t);
      }
      return runs.slice(1).sort((a, b) => a - b)[2]!;
    };
    const one = time(lf);
    const two = time(lf.replaceAll('\n', '\r\n'));
    expect(two).toBeLessThan(one * 1.5 + 20);
  }, 300_000);
});
