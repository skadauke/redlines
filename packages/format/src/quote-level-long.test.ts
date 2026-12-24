// A quote level in a long file (#2423's round 3): written and checked on the blocks around the
// caret alone, with a ledger of their own marks (`excerptOf`), so that a key costs what it costs in
// a short file. The section is written byte for byte as in a file of that section alone, every mark
// of the file stands with its entry, and the new marks' entries are in the file's ledger.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { excerptOf } from './excerpt.ts';
import { trackedFormat, untrackedFormat, withoutQuoteExcerpts } from './formatting.ts';
import { parse } from './parse.ts';
import { ada, context, problemsOf } from './test-helpers.ts';
import { payloadMarksOf } from './payload-marks.ts';
import type { FormatOp } from './formatting.ts';

const F = 'bcdfghjkmnpqrstvwxz';
const R = 'bcdfghjkmnpqrstvwxz23456789';
const idOf = (k: number) =>
  `${F[k % 19]}${R[Math.floor(k / 19) % 27]}${R[Math.floor(k / 513) % 27]}q`;
const section = (k: number, a: string, b: string) =>
  `## Section ${k}\n\nIntro words for this part of the file.\n\n> Quote line one here.\n> Quote line <!--ins ${a}-->bo<!--/${a}--> two.\n> Quote line three.\n\n- item one\n- item <!--ins ${b}-->bo<!--/${b}--> two\n  - nested item\n\n`;
const ledger = (ids: string[]) =>
  `<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo}\nmarks:\n${ids.map((id) => `  ${id}: {by: bo, at: 2026-10-13T22:40Z}\n`).join('')}-->\n`;

/** A file of `sections` sections, Bo's two insertions in each; and the section `mid` alone. */
function files(sections: number, mid: number, crlf: boolean): { long: string; short: string } {
  let body = '';
  const ids: string[] = [];
  for (let k = 0; k < sections; k++) {
    ids.push(idOf(2 * k), idOf(2 * k + 1));
    body += section(k, idOf(2 * k), idOf(2 * k + 1));
  }
  const a = idOf(2 * mid);
  const b = idOf(2 * mid + 1);
  const eol = (text: string) => (crlf ? text.replaceAll('\n', '\r\n') : text);
  return {
    long: eol(body + ledger(ids)),
    short: eol(`Before.\n\n${section(mid, a, b)}After.\n\n${ledger([a, b])}`),
  };
}

const OPS: [string, FormatOp][] = [
  ['Tab', { kind: 'quote', on: true, deeper: true }],
  ['Shift-Tab', { kind: 'quote', on: false }],
  ['Quote on', { kind: 'quote', on: true }],
];
const IDS = ['k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc', 'q4wn', 'z8tk', 'f3hm', 'j6ry', 'b9dx'];

/** The file after the op at the start of section `mid`'s quote, or the refusal's words. */
function written(text: string, mid: number, op: FormatOp, tracking: boolean): string {
  const at =
    text.indexOf(
      '> Quote line one',
      text.indexOf(`## Section ${mid}\r`) + 1 || text.indexOf(`## Section ${mid}\n`),
    ) + 3;
  try {
    const changes = tracking
      ? trackedFormat(text, { from: at, to: at }, op, context(ada, IDS)).changes
      : untrackedFormat(text, { from: at, to: at }, op, { author: ada });
    return applyChanges(text, changes);
  } catch (error) {
    return `refused: ${String(error)}`;
  }
}

/** Section `mid` of a file, up to the next section or the end of the short file's body. */
function sectionOf(text: string, mid: number): string {
  const from = text.indexOf(`## Section ${mid}`);
  const next = text.indexOf('## Section', from + 1);
  return text.slice(from, next >= 0 ? next : text.indexOf('After.'));
}

describe('a quote level in a long file: on its blocks alone, as in a short one', () => {
  for (const crlf of [false, true]) {
    for (const tracking of [true, false]) {
      for (const [name, op] of OPS) {
        const label = `${name}, Track Changes ${tracking ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
        it(
          label,
          () => {
            const mid = 50;
            const { long, short } = files(100, mid, crlf);
            const big = written(long, mid, op, tracking);
            const small = written(short, mid, op, tracking);
            if (small.startsWith('refused')) {
              expect(big, label).toBe(small);
              return;
            }
            expect(sectionOf(big, mid), label).toBe(sectionOf(small, mid));
            // And the whole file the same as the whole-file path writes it.
            expect(big, label).toBe(withoutQuoteExcerpts(() => written(long, mid, op, tracking)));
            const read = parse(big);
            expect(read.warnings, label).toEqual([]);
            const before = parse(long);
            const standing = new Set(read.marks.map((mark) => mark.id));
            // Every mark outside the section stands (in it, the bytes are the short file's: Quote on
            // takes Bo's insertion into its replacement there too, the Epic's write); every mark has
            // its entry, and each new one is Ada's.
            const inSection = sectionOf(long, mid);
            for (const mark of before.marks.filter((m) => !inSection.includes(m.id))) {
              expect(standing.has(mark.id), label).toBe(true);
            }
            for (const mark of read.marks) expect(read.ledger.marks[mark.id], label).toBeDefined();
            for (const mark of read.marks.filter((m) => !before.ledger.marks[m.id])) {
              expect(read.ledger.marks[mark.id]?.by, label).toBe('ada');
            }
          },
          120_000,
        );
      }
    }
  }
});

describe('a quote level in a long file, beside marks of two people and across the excerpt’s edge', () => {
  /** The long file with section `mid`'s intro and list changed by `edit`. */
  const edited = (crlf: boolean, edit: (text: string) => string) => {
    const { long } = files(100, 50, false);
    const text = edit(long);
    return crlf ? text.replaceAll('\n', '\r\n') : text;
  };
  const cy = (text: string, id: string) =>
    text
      .replace('marks:\n', `marks:\n  ${id}: {by: cy, at: 2026-10-13T22:40Z}\n`)
      .replace('people:\n', 'people:\n  cy: {name: Cy}\n');
  for (const crlf of [false, true]) {
    for (const tracking of [true, false]) {
      for (const [name, op] of OPS) {
        const label = `${name}, Track Changes ${tracking ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
        it(`${label}: Bo's insertion in the paragraph above, Cy's deletion in the list below`, () => {
          const text = edited(crlf, (long) => {
            const at = long.indexOf('## Section 50\n');
            const next = long.indexOf('## Section 51\n');
            const mid = long
              .slice(at, next)
              .replace('Intro words', 'Intro <!--ins bzz7-->more <!--/bzz7-->words')
              .replace('- item one', '- item <!--del czz7 one-->');
            return cy(long.slice(0, at) + mid + long.slice(next), 'czz7').replace(
              'marks:\n',
              'marks:\n  bzz7: {by: bo, at: 2026-10-13T22:40Z}\n',
            );
          });
          expect(parse(text).warnings, label).toEqual([]);
          expect(written(text, 50, op, tracking), label).toBe(
            withoutQuoteExcerpts(() => written(text, 50, op, tracking)),
          );
        }, 120_000);
        for (const start of [48, 40]) {
          it(`${label}: Bo's insertion from section ${start} into the quote's section`, () => {
            const text = edited(crlf, (long) => {
              const from = long.indexOf('Intro words', long.indexOf(`## Section ${start}\n`));
              const to = long.indexOf('\n\n## Section 50\n');
              // Bo's insertion holds whole blocks, from that section's intro to the end of section 49.
              return (
                long.slice(0, from) +
                `<!--ins bzz7-->\n${long.slice(from, to)}<!--/bzz7-->` +
                long.slice(to)
              ).replace('marks:\n', 'marks:\n  bzz7: {by: bo, at: 2026-10-13T22:40Z}\n');
            });
            expect(parse(text).warnings, label).toEqual([]);
            const at = text.indexOf('> Quote line one', text.indexOf('## Section 50')) + 3;
            const part = excerptOf(text, parse(text), [{ from: at, to: at, insert: '' }], {
              blocks: 3,
            });
            // The excerpt holds the whole of Bo's mark, or there is none and the file is read whole.
            const open = text.indexOf('<!--ins bzz7-->');
            const close = text.indexOf('<!--/bzz7-->');
            if (part) {
              expect(part.toExcerpt(open), label).toBeGreaterThanOrEqual(0);
              expect(part.toFile(part.toExcerpt(close)), label).toBe(close);
              expect(part.text.includes('<!--ins bzz7-->'), label).toBe(true);
            }
            if (start === 40) expect(part, label).toBeUndefined();
            expect(written(text, 50, op, tracking), label).toBe(
              withoutQuoteExcerpts(() => written(text, 50, op, tracking)),
            );
          }, 120_000);
        }
      }
    }
  }
});

// The excerpt's write once lost the blank line after its last block: a change of the line breaks
// in front of its ledger was taken for one of its body (#2423's round 3, found by the differential
// of the row grid run both ways).
describe('a quote level in a long file, its excerpt ending a block after the quote', () => {
  const filler = Array.from(
    { length: 200 },
    (_, k) => `Filler paragraph ${k} with plain words in it, and more words.`,
  ).join('\n\n');
  const body = `${filler}\n\nIntro text here.\n\n> Cotton wicks\n> burn slow today.\n>\n> Oil lamps glow.\n\nAfter text here.\n\n${filler}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n-->\n`;
  for (const crlf of [false, true]) {
    for (const tracking of [true, false]) {
      for (const [name, op] of OPS) {
        const label = `${name}, Track Changes ${tracking ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
        it(
          label,
          () => {
            const text = crlf ? body.replaceAll('\n', '\r\n') : body;
            const at = text.indexOf('Cotton') + 1;
            const run = () => {
              const changes = tracking
                ? trackedFormat(text, { from: at, to: at }, op, context(ada, IDS)).changes
                : untrackedFormat(text, { from: at, to: at }, op, { author: ada });
              return applyChanges(text, changes);
            };
            const after = run();
            expect(after, label).toContain(`After text here.${crlf ? '\r\n\r\n' : '\n\n'}Filler`);
            expect(after, label).toBe(withoutQuoteExcerpts(run));
          },
          120_000,
        );
      }
    }
  }
});

// Another person's marks far from the key keep their entries, in a short file and through the
// excerpt in a long one (#2598's rule: the shared oracle doesn't read the ledger's problems yet).
// Bo's insertion in the quote is parted around (Tab) or asked about; his marks a block before and a
// block after the quote, and in the long file fifty blocks away, keep their entries as they were.
describe("a quote level beside Bo's insertion, his marks far from it keeping their entries", () => {
  const filler = (n: number, mark: string | null) =>
    Array.from(
      { length: n },
      (_, k) =>
        `Filler paragraph ${k}${mark && k === n >> 1 ? ` <!--ins ${mark}-->far<!--/${mark}-->` : ''} with plain words.`,
    ).join('\n\n');
  const quote =
    '> Cotton wicks\n> burn <!--ins m2bd-->slow<!--/m2bd--> today.\n>\n> Oil lamps glow.';
  const entries = (ids: string[]) =>
    ids.map((id) => `  ${id}: {by: bo, at: 2026-10-13T22:40Z}\n`).join('');
  const make = (n: number) =>
    `${filler(n, 'bf27')}\n\nBefore <!--ins bh27-->near<!--/bh27--> it.\n\n${quote}\n\nAfter <!--del bj27 old-->it.\n\n${filler(n, 'bg27')}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo}\nmarks:\n${entries(['bf27', 'bg27', 'bh27', 'bj27', 'm2bd'])}-->\n`;
  const KEYS: [string, FormatOp][] = [OPS[0]!, OPS[1]!];
  for (const [size, n] of [
    ['a short file', 2],
    ['a long file', 400],
  ] as const) {
    for (const crlf of [false, true]) {
      for (const [name, op] of KEYS) {
        const label = `${name} in ${size}${crlf ? ', CRLF' : ''}`;
        it(
          label,
          () => {
            const lf = make(n);
            const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
            const at = text.indexOf('Cotton') + 1;
            if (n > 2) {
              expect(
                excerptOf(lf, parse(lf), [{ from: at, to: at, insert: '' }], { blocks: 3 }),
                label,
              ).toBeDefined();
            }
            let after: string;
            try {
              after = applyChanges(
                text,
                trackedFormat(text, { from: at, to: at }, op, context(ada, IDS)).changes,
              );
            } catch (error) {
              // Asked: nothing written, nothing lost.
              expect(name, `${label}: ${String(error)}`).toBe('Shift-Tab');
              return;
            }
            const read = parse(after.replaceAll('\r\n', '\n'));
            const had = new Set(problemsOf(parse(lf)));
            expect(
              problemsOf(read).filter((found) => !had.has(found)),
              label,
            ).toEqual([]);
            for (const id of ['bf27', 'bg27', 'bh27', 'bj27', 'm2bd']) {
              expect(read.ledger.marks[id], `${label}: ${id}`).toEqual(parse(lf).ledger.marks[id]);
            }
            expect(after.includes('<!--ins bf27-->far<!--/bf27-->'), label).toBe(true);
            expect(after.includes('<!--ins bg27-->far<!--/bg27-->'), label).toBe(true);
            // Parted: Bo's insertion stands live, in no payload.
            expect(
              payloadMarksOf(read).map((found) => found.mark.id),
              label,
            ).not.toContain('m2bd');
            expect(read.marks.find((mark) => mark.id === 'm2bd')?.kind, label).toBe('ins');
          },
          120_000,
        );
      }
    }
  }
});

// A mark far from the key changes nothing of its write: only a mark in the key's blocks parts them
// (#2423's round 3: the whole file's write parted the blocks wherever the file had a mark, and the
// write on the excerpt, which has none, didn't; found by the row grid's differential).
describe('a quote level with no mark in its blocks, beside a mark far from them', () => {
  const quote = '> Needs:\n>\n> - wicks\n>   > Cotton, forty.';
  const make = (far: boolean, fillers: number) => {
    const filler = Array.from(
      { length: fillers },
      (_, k) => `Filler ${k} plain words, and more words here.\n\n`,
    ).join('');
    return `${far ? 'Far <!--ins bf27-->x<!--/bf27--> para.\n\n' : ''}${filler}Intro text here.\n\n${quote}\n\nAfter text here.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo}\n${far ? 'marks:\n  bf27: {by: bo, at: 2026-10-13T22:30Z}\n' : ''}-->\n`;
  };
  for (const [name, op] of OPS) {
    for (const fillers of [0, 600]) {
      for (const crlf of [false, true]) {
        const label = `${name}, ${fillers ? 'a long file' : 'a short file'}${crlf ? ', CRLF' : ''}`;
        it(
          label,
          () => {
            const write = (far: boolean, whole: boolean) => {
              const lf = make(far, fillers);
              const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
              const at = text.indexOf('Cotton') + 2;
              const run = () => {
                try {
                  const done = trackedFormat(text, { from: at, to: at }, op, context(ada, IDS));
                  const after = applyChanges(text, done.changes);
                  return after.slice(after.indexOf('Intro text'), after.indexOf('After text'));
                } catch (error) {
                  return `refused: ${String(error)}`;
                }
              };
              return whole ? withoutQuoteExcerpts(run) : run();
            };
            const alone = write(false, false);
            expect(write(true, false), label).toBe(alone);
            expect(write(true, true), label).toBe(alone);
          },
          120_000,
        );
      }
    }
  }
});
