// White space at the start of a heading's text (format §3.2, #1608). Markdown shows none of the
// white space between a heading's `#`s and its text; a tracked change's marker there is the first
// thing of the text to a reader of the file, and a space after it is text. An agent's edit that
// deleted the first word and left its space (`## gamma 42` to `##  42`) was written as a
// substitution of `gamma ` by a space, which micromark reads as ` 42` where the newest view reads
// `42`; a person's deletion of the word alone read so too.

import { describe, expect, it } from 'vitest';
import { suggestReplace } from './agent.ts';
import { applyChanges } from './changes.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

const IDS = ['m2bd', 'n8fx'];
const body = (text: string) => bodyOf(text).replace(/\n+$/, '');
const view = (text: string) => newestView(text).text.replace(/\n+$/, '');

/** The file after an agent's `str_replace`. */
function replaced(before: string, oldStr: string, newStr: string): string {
  return applyChanges(before, suggestReplace(before, oldStr, newStr, context(ada, IDS)).changes);
}

/** The file after a person's edit. */
function edited(before: string, edit: TextChange): string {
  return applyChanges(before, trackedEdits(before, [edit], context(ada, IDS)).changes);
}

describe("an agent's edit that leaves a space at the start of a heading's text (#1608)", () => {
  it('is the deletion of the word with its space', () => {
    // The case of the issue.
    const before = '## gamma 42\n';
    const after = replaced(before, '## gamma 42', '##  42');
    expect(body(after)).toBe('## <!--del m2bd gamma -->42');
    expect(readsAsNewest(after)).toBe(true);
    expect(originalView(after).text).toBe(before);
    expectSound('the issue', after);
  });

  it('reads as its newest view in every heading, and gives the old text back', () => {
    for (const [text, oldStr, newStr, written, marks] of [
      // After another marker at the heading's start.
      [
        '## gamma <!--hl k3x9-->42<!--/k3x9-->',
        '## gamma 42',
        '##  42',
        '## <!--del m2bd gamma --><!--hl k3x9-->42<!--/k3x9-->',
        { k3x9: 'bo' },
      ],
      ['intro\n\n## gamma beta 42\n\nmore', '## gamma beta 42', '##  beta 42', undefined, {}],
      ['# gamma 42 #', '# gamma 42 #', '#  42 #', '# <!--del m2bd gamma -->42 #', {}],
      ['###### **gamma** 42', '###### **gamma** 42', '######  42', undefined, {}],
      // In a quote and in a list item.
      ['> ## gamma 42', '> ## gamma 42', '> ##  42', '> ## <!--del m2bd gamma -->42', {}],
      ['- ## gamma 42', '- ## gamma 42', '- ##  42', '- ## <!--del m2bd gamma -->42', {}],
      // A word in its place, after two spaces: one of them is the heading's own.
      [
        '## gamma 42',
        '## gamma 42',
        '##  delta 42',
        '## <!--sub m2bd gamma-->delta<!--/m2bd--> 42',
        {},
      ],
    ] as const) {
      const before = file(text, marks);
      const after = replaced(before, oldStr, newStr);
      if (written !== undefined) expect(body(after), text).toBe(written);
      expect(readsAsNewest(after), `${text}: ${body(after)}`).toBe(true);
      expect(originalView(after).text, text).toBe(originalView(before).text);
      expectSound(text, after);
    }
  });

  it('leaves the spaces of a line that is no heading', () => {
    const fenced = file('```\n## gamma 42\n```');
    expect(view(replaced(fenced, '## gamma 42', '##  42'))).toBe('```\n##  42\n```');
    const paragraph = file('gamma beta 42');
    expect(view(replaced(paragraph, 'gamma beta 42', 'gamma  42'))).toBe('gamma  42');
  });
});

describe("a person's edit at the start of a heading's text (#1608)", () => {
  it('takes the space after a deleted first word', () => {
    for (const [text, edit, written, marks] of [
      // The word selected and deleted, with its space or without, or replaced by a space.
      ['## gamma 42', { from: 3, to: 8, insert: '' }, '## <!--del m2bd gamma -->42', {}],
      ['## gamma 42', { from: 3, to: 9, insert: '' }, '## <!--del m2bd gamma -->42', {}],
      ['## gamma 42', { from: 3, to: 9, insert: ' ' }, '## <!--del m2bd gamma -->42', {}],
      // Under a paragraph, which a heading ends.
      [
        'para\n## gamma 42',
        { from: 8, to: 13, insert: '' },
        'para\n## <!--del m2bd gamma -->42',
        {},
      ],
      // After another person's deletion, which shows no text in front of it.
      [
        '## <!--del k3x9 alpha -->gamma 42',
        { from: 25, to: 30, insert: '' },
        '## <!--del k3x9 alpha --><!--del m2bd gamma -->42',
        { k3x9: 'bo' },
      ],
    ] as const) {
      const after = edited(file(text, marks), edit);
      expect(body(after), text).toBe(written);
      expect(readsAsNewest(after), text).toBe(true);
      expectSound(text, after);
    }
  });

  it('leaves out the white space an edit starts with', () => {
    const heading = file('## gamma 42');
    // A space or a tab typed there writes nothing.
    for (const insert of [' ', '\t', '  ']) {
      expect(
        trackedEdits(heading, [{ from: 3, to: 3, insert }], context(ada, IDS)).changes,
      ).toEqual([]);
    }
    const pasted = edited(heading, { from: 3, to: 3, insert: ' new ' });
    expect(body(pasted)).toBe('## <!--ins m2bd-->new <!--/m2bd-->gamma 42');
    expect(readsAsNewest(pasted)).toBe(true);
    const word = edited(heading, { from: 3, to: 8, insert: ' delta' });
    expect(body(word)).toBe('## <!--sub m2bd gamma-->delta<!--/m2bd--> 42');
    expect(readsAsNewest(word)).toBe(true);
  });

  it('writes an edit past the first text, or after bare `#`s, as it is typed', () => {
    // After their insertion, which is text in front of the edit.
    const after = edited(file('## <!--ins k3x9-->new <!--/k3x9-->gamma 42', { k3x9: 'bo' }), {
      from: 34,
      to: 39,
      insert: '',
    });
    expect(view(after)).toBe('## new  42');
    expect(readsAsNewest(after)).toBe(true);
    // In the middle of the text, and at its end.
    expect(view(edited(file('## gamma 42'), { from: 8, to: 8, insert: ' ' }))).toBe('## gamma  42');
    expect(view(edited(file('## gamma 42'), { from: 9, to: 11, insert: '' }))).toBe('## gamma ');
    // The space that makes `##` a heading is typed.
    expect(view(edited(file('##'), { from: 2, to: 2, insert: ' ' }))).toBe('## ');
  });

  it('reads as its newest view for every level, container and edit', () => {
    let written = 0;
    for (let level = 1; level <= 6; level++) {
      for (const container of ['', '> ', '- ', '1. ', '> - ']) {
        for (const space of [' ', '  ', '\t']) {
          for (const rest of ['gamma 42', 'gamma  42', 'gamma', '*gamma* 42', 'gamma 42 ##']) {
            const lead = `${container}${'#'.repeat(level)}${space}`;
            const text = `${lead}${rest}`;
            const word = /^\S+/.exec(rest)![0].length;
            for (const edit of [
              { from: lead.length, to: lead.length + word, insert: '' },
              { from: lead.length, to: lead.length + word, insert: ' ' },
              { from: lead.length, to: lead.length + word, insert: ' x' },
              { from: lead.length, to: lead.length, insert: ' ' },
              { from: lead.length, to: lead.length, insert: ' x ' },
              { from: lead.length - 1, to: lead.length + word, insert: `${space.at(-1)} ` },
            ]) {
              const before = file(text);
              const label = `${JSON.stringify(text)} ${JSON.stringify(edit)}`;
              const { changes } = trackedEdits(before, [edit], context(ada, IDS));
              if (changes.length === 0) continue;
              const after = applyChanges(before, changes);
              expect(readsAsNewest(after), `${label}: ${body(after)}`).toBe(true);
              expect(originalView(after).text, label).toBe(originalView(before).text);
              written++;
            }
          }
        }
      }
    }
    expect(written).toBeGreaterThan(1500);
  }, 60_000);
});
