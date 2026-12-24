// A quote level in a long file (#2423's round 3): written and checked on the blocks around the
// caret alone, with a ledger of their own marks (`excerptOf`), so that a key costs what it costs in
// a short file. The section is written byte for byte as in a file of that section alone, every mark
// of the file stands with its entry, and the new marks' entries are in the file's ledger.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { parse } from './parse.ts';
import { ada, context } from './test-helpers.ts';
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
        it(label, () => {
          const mid = 70;
          const { long, short } = files(140, mid, crlf);
          const big = written(long, mid, op, tracking);
          const small = written(short, mid, op, tracking);
          if (small.startsWith('refused')) {
            expect(big, label).toBe(small);
            return;
          }
          expect(sectionOf(big, mid), label).toBe(sectionOf(small, mid));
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
        });
      }
    }
  }
});
