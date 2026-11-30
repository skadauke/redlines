// @vitest-environment happy-dom
// Return in a list item never makes indented code (#1565, build 23's Test Drive). Return after
// `     -    two`, then a space and a word, wrote `     -     word`: a dash with five spaces after
// it, which Markdown reads as an item whose text is indented code. A space at the start of an
// item's text shows in no view, and each one moves the column the item's text starts at, so after a
// marker with a space they are left out (format §3.2).
//
// The random part draws lists (bullets and numbers, one to four spaces after each marker, nested
// to the content column of the item above, tight and loose, lines of only spaces after an item, as
// the tester's file had), puts the caret at the end of an item, presses Return and types nothing,
// one space, two or five, then a word, a letter at a time, with Track Changes on and off. After it:
// micromark reads no code in the newest view, no item has five spaces after its marker, the word
// is whole after the new item's marker, and the caret right after its last letter. Seeded;
// `REDLINES_FUZZ` for more seeds.

import { newestView } from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { fuzzCount, seeded } from '../../../format/src/random-docs.ts';
import { invariantProblems, runScript, settle, type Step } from './script.ts';

/** The body of the file, with its markers taken out. */
const bare = (file: string) => file.split('\n\n<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');

const typing = (text: string): Step[] => [...text].map((type) => ({ type }));

describe('Return at the end of an item, then a space and a word', () => {
  for (const tc of [false, true]) {
    it(`the shape of the Test Drive, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const doc = '-    Parent\n\n     -    one\n     -    two‸\n          \n\n- next';
      const result = runScript({
        name: 'return, space, word',
        doc,
        keys: ['Enter', ...typing(' three')],
        tc,
        expect: {},
      });
      expect(bare(result.file)).toContain('     -    two\n     -    three\n');
      expect(result.caret).toMatch(/three‸/);
      expect(result.refusals).toEqual([]);
      // The line of spaces under the item is the starting file's own, a stray blank line already.
      const problems = Object.entries(invariantProblems(result)).filter(
        ([invariant, found]) => found.length && invariant !== 'stray-blank-line',
      );
      expect(problems, result.file).toEqual([]);
    });
  }
});

interface Drawn {
  doc: string;
  /** The marker and spaces of the item whose end the caret is at, with its indentation. */
  prefix: string;
}

function generate(seed: number): Drawn {
  const random = seeded(seed * 4099 + 7);
  const below = (n: number) => Math.floor(random() * n);
  const words = ['alpha', 'beta', 'gamma', 'plan', 'ship', 'note'];
  const lines: string[] = [];
  const prefixes: { line: number; prefix: string }[] = [];
  const loose = below(2) === 0;
  const list = (indent: number, depth: number) => {
    const numbered = below(3) === 0;
    const spaces = ' '.repeat(1 + below(4));
    const count = 1 + below(3);
    for (let i = 0; i < count; i++) {
      const marker = numbered ? `${i + 1}.` : '-';
      const prefix = ' '.repeat(indent) + marker + spaces;
      if (loose && lines.length > 0) lines.push('');
      prefixes.push({ line: lines.length, prefix });
      lines.push(prefix + words[below(words.length)]!);
      if (below(4) === 0) lines.push(' '.repeat(below(12)));
      if (depth < 3 && below(2) === 0) list(prefix.length, depth + 1);
    }
  };
  list(0, 1);
  if (below(2) === 0) lines.push('', '- after');
  const chosen = prefixes[below(prefixes.length)]!;
  lines[chosen.line] += '‸';
  return { doc: lines.join('\n'), prefix: chosen.prefix };
}

describe('Return in a list item never makes indented code', () => {
  const seeds = fuzzCount(24);
  it(
    `${seeds} random lists, Track Changes on and off`,
    async () => {
      const failures: string[] = [];
      for (let seed = 0; seed < seeds; seed++) {
        const { doc } = generate(seed);
        for (const tc of [false, true]) {
          await settle();
          const spaces = ' '.repeat([0, 1, 2, 5][seed % 4]!);
          const name = `seed ${seed}, Track Changes ${tc ? 'on' : 'off'}, ${spaces.length} spaces`;
          const result = runScript(
            {
              name,
              doc,
              keys: ['Enter', ...typing(`${spaces}word`)],
              tc,
              expect: {},
            },
            { light: true },
          );
          const view = newestView(result.file).text;
          const say = (what: string) =>
            failures.push(
              `${name}: ${what}\n${JSON.stringify(doc)}\n${JSON.stringify(result.file)}`,
            );
          if (micromark(view).includes('<pre>')) say('code in the newest view');
          if (/^[ >]*(?:[-*+]|\d{1,9}[.)]) {5,}\S/m.test(bare(result.file))) say('five spaces');
          if (!/^ *(?:-|\d+\.) {1,4}word$/m.test(view)) say('the word is not an item of its own');
          if (!/word‸/.test(result.caret)) say(`the caret: ${result.caret}`);
          if (result.refusals.length > 0) say(`refused: ${result.refusals.join(' ')}`);
        }
      }
      expect(failures).toEqual([]);
      // 60 s for the default size, and 2 s a seed beyond it (a deep run's 300 take minutes).
    },
    Math.max(60_000, seeds * 2_000),
  );
});

// #1639: the first word of an item's text selected and deleted, with Track Changes off and on: the
// space after it goes too, so that the rest doesn't start past the marker's spaces, as code.
describe('deleting the first word of an item’s text (#1639)', () => {
  const rows: [doc: string, want: string][] = [
    ['-    Parent⏎     -    ⟦two⟧ words', '-    Parent⏎     -    words'],
    ['-    ⟦two⟧ words⏎-    three', '-    words⏎-    three'],
    ['- ⟦two⟧ words', '- words'],
    // A lazy line is the item's text, however far it is indented.
    ['- ⟦one⏎⟧        lazy', '- lazy'],
  ];
  for (const tc of [false, true]) {
    for (const [doc, want] of rows) {
      for (const key of ['Backspace', 'Delete'] as const) {
        it(`${doc}, ${key}, Track Changes ${tc ? 'on' : 'off'}`, () => {
          const result = runScript(
            { name: doc, doc, keys: [key], tc, expect: {} },
            { light: true },
          );
          const view = newestView(result.file).text;
          expect(micromark(view)).not.toContain('<pre>');
          expect(view.trimEnd()).toBe(want.replaceAll('⏎', '\n'));
          expect(result.refusals).toEqual([]);
        });
      }
    }
  }
});
