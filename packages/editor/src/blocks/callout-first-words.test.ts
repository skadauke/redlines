// @vitest-environment happy-dom
// Words typed into a new, empty callout, with Return between them (#2268, the review of #2286, I2):
// the first word is a plain insertion with its opener alone under the fence, and Return and the next
// word write a paragraph of their own in the callout. Nothing typed is lost, and the newest view is
// the file Track Changes off writes. (In a quote, Return then a letter above the closing fence joins
// the letter to the fence with Track Changes off too: an older key's bug, filed of its own.)
import { newestView } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { withDialect } from '../../../format/src/dialect.ts';
import { expectSound } from '../../../format/src/oracle.ts';
import { invariantProblems, runScript, type Step } from './script.ts';

const keys = (...words: string[]): Step[] =>
  words.flatMap((word, i) => [
    ...(i > 0 ? (['Enter'] as Step[]) : []),
    ...[...word].map((letter): Step => ({ type: letter })),
  ]);

describe('words typed into an empty callout, Return between them', () => {
  for (const [shape, doc] of [
    ['the top level', '::: {.callout-note}⏎‸⏎:::⏎⏎After.'],
    ['a nested div', ':::: {.columns}⏎::: {.callout-note}⏎‸⏎:::⏎::::⏎⏎After.'],
    // In a list item: the next word stays in the callout, as Track Changes off writes it, never
    // a new item outside it (#2286, second look). In a tight item Track Changes off writes a new
    // item there (the fence is a line of the item's first paragraph to the editor), and on does too.
    ['a loose item', '- Intro.⏎⏎  ::: {.callout-note}⏎  ‸⏎  :::⏎⏎- Next.'],
    ['a tight item', '- Intro.⏎  ::: {.callout-note}⏎  ‸⏎  :::⏎- Next.'],
    ['a nested item', '- A⏎⏎  - Intro.⏎⏎    ::: {.callout-note}⏎    ‸⏎    :::⏎⏎- Next.'],
    ['a task', '- [ ] Intro.⏎⏎  ::: {.callout-note}⏎  ‸⏎  :::⏎⏎- [ ] Next.'],
  ] as const) {
    for (const words of [
      ['Hi', 't'],
      ['Hi', 'there'],
      ['One', 'two', 'three'],
    ]) {
      it(`${shape}: ${words.join(' ⏎ ')}`, () => {
        const steps = keys(...words);
        const off = runScript({
          name: shape,
          doc,
          keys: steps,
          tc: false,
          dialect: 'pandoc',
          expect: {},
        });
        const on = runScript({
          name: shape,
          doc,
          keys: steps,
          tc: true,
          dialect: 'pandoc',
          expect: {},
        });
        expect(on.refusals).toEqual([]);
        // Every word, each a paragraph of its own in the callout.
        const view = newestView(on.file).text;
        for (const word of words) expect(view).toMatch(new RegExp(`(^|\\n)[> -]*${word}\\n`));
        // In a loose item, a nested one and a task, the words are the callout's, under its fence.
        if (shape !== 'a tight item') {
          for (const word of words)
            expect(view).toMatch(new RegExp(`\\n {2,4}${word}\\n|^${word}\\n|\\n${word}\\n`));
          expect(view).not.toMatch(/\n *- (?:\[ \] )?(?:t|there|two|three)\n/);
        }
        expect(view, 'the newest view is the file Track Changes off writes').toBe(off.file);
        // The suite's `render` invariant reads the file with micromark alone, for which a fence is
        // text: a plain preview of a `.qmd` reads these writes otherwise, as docs/hardening.md says.
        // The file is judged in pandoc's reading instead.
        withDialect('pandoc', () => expectSound(shape, on.file));
        const problems = Object.entries(invariantProblems(on)).filter(
          ([name, found]) => name !== 'render' && found.length > 0,
        );
        expect(problems, 'every invariant').toEqual([]);
      });
    }
  }
});
