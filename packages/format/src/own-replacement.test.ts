import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { idsIn } from './ids.ts';
import { ownReplacement } from './own-replacement.ts';
import { parse } from './parse.ts';
import type { EditContext } from './types.ts';

// The picture's own replacement in an item in a quote, parted from the caption (#2476), written in
// its blocks and the ledger alone and put back in the file (the cost of the review of #2525).

const drawn = (): EditContext['random'] => {
  let k = 0;
  return (n: number) => new Uint8Array(n).map(() => (k++ * 37) % 256);
};
const ctx = (): EditContext => ({
  author: { handle: 'ada', name: 'Ada Lovelace' },
  time: '2026-11-01T09:00Z',
  random: drawn(),
});
const NOW = '\n>\n>   <img src="b.png" alt="a" width="360">\n>\n>   ';
const PICTURE = '> - ![a](b.png)\n>   caption <!--ins q7c2-->words<!--/q7c2--> here';
const LETTERS = 'bcdfghjkmnpqrstvwxz';

/** Paragraphs, each with an insertion of Bo's, and the picture in the middle. */
function file(paras: number, around = (i: number) => `Paragraph ${i} with words.`): string {
  const out: string[] = [];
  const marks = ['  q7c2: {by: bo, at: 2026-10-31T09:00Z}'];
  for (let i = 0; i < paras; i++) {
    const id = `k${LETTERS[i % 19]}${LETTERS[Math.floor(i / 19) % 19]}${LETTERS[Math.floor(i / 361) % 19]}`;
    out.push(`${around(i)} <!--ins ${id}-->Bo's<!--/${id}--> text.`);
    marks.push(`  ${id}: {by: bo, at: 2026-10-31T09:00Z}`);
    if (i === Math.floor(paras / 2)) out.push(PICTURE);
  }
  return `${out.join('\n\n')}\n\n<!-- redlines\npeople:\n  bo: {name: Bo Chen}\nmarks:\n${marks.join('\n')}\n-->\n`;
}

const sized = (text: string, taken?: ReadonlySet<string>) => {
  const from = text.indexOf('![a]');
  const written = ownReplacement(text, from, text.indexOf('\n', from), NOW, ctx(), taken);
  return written && applyChanges(text, written.changes);
};

describe('the picture’s own replacement, in its blocks alone', () => {
  for (const crlf of [false, true]) {
    const twin = (text: string) => (crlf ? text.replaceAll('\n', '\r\n') : text);
    it(`writes what the whole file's check writes${crlf ? ', CRLF' : ''}`, () => {
      const text = twin(file(8));
      const local = sized(text);
      expect(local).toBeDefined();
      expect(local).toBe(sized(text, idsIn(text)));
      expect(local).toContain(twin('> - <!--sub '));
      expect(local).toContain(twin('>   caption <!--ins q7c2-->words<!--/q7c2--> here'));
      // (his marks far from the picture keep their entries)
      const marks = parse(local!).marks;
      expect(marks.filter((mark) => mark.entry.by === 'bo')).toHaveLength(9);
      expect(marks.every((mark) => mark.entry.by === 'bo' || mark.entry.by === 'ada')).toBe(true);
    }, 60_000);
    it(`beside a list, which could join it, checks the whole file${crlf ? ', CRLF' : ''}`, () => {
      const text = twin(file(6, (i) => (i === 3 ? '- An item' : `Paragraph ${i} with words.`)));
      expect(sized(text)).toBe(sized(text, idsIn(text)));
    }, 60_000);
  }

  it.runIf(process.env.REDLINES_COST === 'check')(
    'costs as much in a long file as in a short one',
    () => {
      for (const crlf of [false, true]) {
        const lf = file(5000);
        const text = crlf ? lf.replaceAll('\n', '\r\n') : lf;
        expect(text.length).toBeGreaterThan(500_000);
        const runs: number[] = [];
        for (let k = 0; k < 5; k++) {
          const t = performance.now();
          expect(sized(text)).toBeDefined();
          runs.push(performance.now() - t);
        }
        expect(runs.sort((a, b) => a - b)[2], crlf ? 'CRLF' : 'LF').toBeLessThan(300);
      }
    },
    120_000,
  );
});
