// The cost of a key in a fence in a quote that starts a list item (#2385), which is written as
// before the scan read that fence where those bytes were sound: the reads made each way are kept
// apart (`read-change.ts`), so a key costs about what it does in a fence the scan read before.
// A timing test: it runs with REDLINES_COST set, as the others do (AGENTS.md).
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { parse } from './parse.ts';
import { bo, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import type { TextChange } from './types.ts';

/** A file of about `size` bytes: paragraphs with Bo's insertions, and one fence in the middle,
 * opened by `opener` (`- > ` or `- `), whose code has a few lines. */
function document(size: number, opener: string, crlf: boolean): string {
  const prefix = opener === '- > ' ? '  > ' : '  ';
  const block = [
    `${opener}\`\`\`js`,
    ...['let a = 1;', 'let b = 2;', 'let c = 3;'].map((line) => `${prefix}${line}`),
    `${prefix}\`\`\``,
  ].join('\n');
  const paragraphs: string[] = [];
  const ids: Record<string, string> = {};
  let length = 0;
  for (let i = 0; length < size; i++) {
    const id = `k${(i % 26).toString(36)}${Math.floor(i / 26) % 10}x`;
    const pending = i % 20 === 0 && !ids[id] ? `<!--ins ${id}-->new <!--/${id}-->` : '';
    if (pending) ids[id] = 'bo';
    const paragraph = `Paragraph ${i} has ${pending}some words in it, and a few more to make a line.`;
    paragraphs.push(paragraph);
    length += paragraph.length + 2;
  }
  paragraphs.splice(Math.floor(paragraphs.length / 2), 0, block);
  const text = file(paragraphs.join('\n\n'), ids);
  return crlf ? text.replace(/\n/g, '\r\n') : text;
}

type Key = 'letter' | 'Return' | 'Backspace';

/** The key at `at` in `text`, as the editor makes it: the tracked write, then the file read. */
function press(text: string, at: number, key: Key, crlf: boolean, ids: string[]): void {
  const prefix = text.includes('- > ```') ? '  > ' : '  ';
  const edit: TextChange =
    key === 'letter'
      ? { from: at, to: at, insert: 'x' }
      : key === 'Return'
        ? { from: at, to: at, insert: `${crlf ? '\r\n' : '\n'}${prefix}` }
        : { from: at - 1, to: at, insert: '' };
  let after = text;
  try {
    after = applyChanges(text, trackedEdits(text, [edit], context(bo, ids)).changes);
  } catch {
    // An asked or refused key costs its reads all the same.
  }
  parse(after);
  newestView(after);
}

/** The median of seven keys (two before them unmeasured), each in the file as it was, on the
 * three lines of the fence's code in turn or in a paragraph, the files taking turns. */
function medians(texts: string[], key: Key, crlf: boolean, where: 'code' | 'paragraph'): number[] {
  const times: number[][] = texts.map(() => []);
  for (let step = 0; step < 9; step++) {
    texts.forEach((text, i) => {
      const line = ['let a = 1;', 'let b = 2;', 'let c = 3;'][step % 3]!;
      const at =
        where === 'code'
          ? text.indexOf(line) + 4 + (key === 'Backspace' ? 1 : 0)
          : text.indexOf(`Paragraph ${7 + step} has`) + 10;
      const ids = Array.from({ length: 12 }, (_, n) => `n${step}${i}${n.toString(36)}`);
      const start = performance.now();
      press(text, at, key, crlf, ids);
      if (step >= 2) times[i]!.push(performance.now() - start);
    });
  }
  return times.map((list) => list.toSorted((a, b) => a - b)[3]!);
}

describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a key in a fence in a quote that starts an item (#2385)',
  () => {
    for (const crlf of [false, true]) {
      for (const key of ['letter', 'Return', 'Backspace'] as const) {
        it(`${key}, ${crlf ? 'CRLF' : 'LF'}: at most 1.5 times a key in an item's fence, and linear`, () => {
          const ratios: number[] = [];
          const quoted: number[] = [];
          for (const size of [20_000, 50_000, 500_000]) {
            const [inQuote, inItem] = medians(
              [document(size, '- > ', crlf), document(size, '- ', crlf)],
              key,
              crlf,
              'code',
            );
            ratios.push(inQuote! / inItem!);
            quoted.push(inQuote!);
          }
          expect(Math.max(...ratios), ratios.join(' ')).toBeLessThanOrEqual(1.5);
          // Linear: ten times the file, at most about ten times the time (and some for the reads
          // that don't grow with it).
          expect(quoted[2]! / quoted[1]!, quoted.join(' ')).toBeLessThanOrEqual(15);
        });
      }
      it(`a letter outside such a fence, ${crlf ? 'CRLF' : 'LF'}: as in a file without one`, () => {
        for (const size of [20_000, 50_000, 500_000]) {
          const [inQuote, inItem] = medians(
            [document(size, '- > ', crlf), document(size, '- ', crlf)],
            'letter',
            crlf,
            'paragraph',
          );
          expect(inQuote! / inItem!, `${size}: ${inQuote} ${inItem}`).toBeLessThanOrEqual(1.1);
        }
      });
    }
  },
);
