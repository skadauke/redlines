// White space at the start of a heading's text (format §3.2, #1608). Markdown shows none of the
// white space between a heading's `#`s and its text; a tracked change's marker there is the first
// thing of the text to a reader of the file, and a space after it is text. An agent's edit that
// deleted the first word and left its space (`## gamma 42` to `##  42`) was written as a
// substitution of `gamma ` by a space, which micromark reads as ` 42` where the newest view reads
// `42`; a person's deletion of the word alone read so too. A deletion right in front of a closing
// run of `#`s leaves the white space the run needs to close the heading, and a word typed against a
// deletion that took the space gets it back (the review of #1982).

import { describe, expect, it } from 'vitest';
import { suggestReplace } from './agent.ts';
import { applyChanges } from './changes.ts';
import { expectSound, readAs, readsAsNewest } from './oracle.ts';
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

describe('a closing run of `#`s after a deletion (the review of #1982)', () => {
  it("keeps the white space in front of the run, by a person's keys and an agent's edit", () => {
    for (const [text, from, to, written] of [
      ['## gamma ##', 3, 8, '## <!--del m2bd gamma--> ##'],
      ['## gamma ##', 3, 9, '## <!--del m2bd gamma--> ##'],
      ['## gamma #', 3, 8, '## <!--del m2bd gamma--> #'],
      ['# gamma  ##', 2, 7, '# <!--del m2bd gamma-->  ##'],
      ['## gamma ##   ', 3, 8, '## <!--del m2bd gamma--> ##   '],
      ['> ## gamma ##', 5, 10, '> ## <!--del m2bd gamma--> ##'],
      ['- ## gamma ##', 5, 10, '- ## <!--del m2bd gamma--> ##'],
      // The last word, with the space after it.
      ['## gamma 42 ##', 9, 12, '## gamma <!--del m2bd 42--> ##'],
    ] as const) {
      const before = file(text);
      const person = edited(before, { from, to, insert: '' });
      expect(body(person), text).toBe(written);
      expectSound(text, person);
      const newLine = text.slice(0, from) + text.slice(to);
      const agent = replaced(before, text, newLine);
      expect(readsAsNewest(agent), `${text}: ${body(agent)}`).toBe(true);
      expect(readAs(newestView(agent).text), text).toBe(readAs(newLine));
      expectSound(`${text} (agent)`, agent);
    }
  });

  it('reads alike for every level, container, run, word and edit, through both paths', () => {
    let written = 0;
    for (let level = 1; level <= 6; level++) {
      for (const container of ['', '> ', '- ']) {
        for (const closing of ['', ' #', ' ##', ' ##  ', '  ##']) {
          for (const words of [['gamma'], ['gamma', '42'], ['gamma', 'beta', '42']]) {
            const lead = `${container}${'#'.repeat(level)} `;
            const text = `${lead}${words.join(' ')}${closing}`;
            const starts = words.map(
              (_, i) => lead.length + words.slice(0, i).join(' ').length + (i && 1),
            );
            // The first word, the last and the only one.
            for (const i of new Set([0, words.length - 1])) {
              const from = starts[i]!;
              const to = from + words[i]!.length;
              const after = /^[ \t]*/.exec(text.slice(to))![0].length;
              const edits = [
                { from, to, insert: '' },
                { from, to, insert: 'x' },
                ...(after > 0 ? [{ from, to: to + after, insert: '' }] : []),
                ...(i > 0 ? [{ from: from - 1, to, insert: '' }] : []),
              ];
              for (const edit of edits) {
                const before = file(text);
                const newLine = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
                for (const [path, after] of [
                  ['person', edited(before, edit)],
                  ['agent', replaced(before, text, newLine)],
                ] as const) {
                  const label = `${path} ${JSON.stringify(text)} ${JSON.stringify(edit)}: ${body(after)}`;
                  expect(readsAsNewest(after), label).toBe(true);
                  expect(originalView(after).text, label).toBe(originalView(before).text);
                  // A heading's only word deleted is the heading's deletion (format §3.12).
                  if (words.length > 1 || closing !== '' || edit.insert !== '') {
                    expect(readAs(newestView(after).text), label).toBe(readAs(newLine));
                  }
                  expectSound(label, after);
                  written++;
                }
              }
            }
          }
        }
      }
    }
    expect(written).toBe(2952);
  }, 60_000);
});

describe('a word typed against a deletion that took the space (the review of #1982)', () => {
  it('gets the space back, after the deletion or in front of it, by Ada or Bo', () => {
    for (const [text, at, insert, written, marks] of [
      [
        '## <!--del m2bd gamma -->42',
        25,
        'del',
        '## <!--del m2bd gamma --><!--ins n8fx-->del <!--/n8fx-->42',
        { m2bd: 'ada' },
      ],
      [
        '## <!--del m2bd gamma -->42',
        3,
        'del',
        '## <!--ins n8fx-->del <!--/n8fx--><!--del m2bd gamma -->42',
        { m2bd: 'ada' },
      ],
      [
        '## <!--del k3x9 gamma -->42',
        25,
        'de',
        '## <!--del k3x9 gamma --><!--ins n8fx-->de <!--/n8fx-->42',
        { k3x9: 'bo' },
      ],
      [
        '> ## <!--del m2bd gamma -->42 ##',
        27,
        'd',
        '> ## <!--del m2bd gamma --><!--ins n8fx-->d <!--/n8fx-->42 ##',
        { m2bd: 'ada' },
      ],
      // Typed with its space, which is left out and written after it.
      [
        '## <!--del m2bd gamma -->42',
        25,
        ' d',
        '## <!--del m2bd gamma --><!--ins n8fx-->d <!--/n8fx-->42',
        { m2bd: 'ada' },
      ],
      // Nothing after the deletion: no space.
      [
        '## <!--del m2bd gamma -->',
        25,
        'd',
        '## <!--del m2bd gamma --><!--ins n8fx-->d<!--/n8fx-->',
        { m2bd: 'ada' },
      ],
    ] as const) {
      const before = file(text, marks);
      const after = applyChanges(
        before,
        trackedEdits(before, [{ from: at, to: at, insert }], context(ada, ['n8fx'])).changes,
      );
      expect(body(after), text).toBe(written);
      expect(originalView(after).text, text).toBe(originalView(before).text);
      expectSound(text, after);
    }
  });
});

describe('a word typed after deleting the last word of a heading in a quote (#2010)', () => {
  /** The file after `insert` typed right after the deletion `k3x9`, by Ada. */
  const typed = (text: string, by: string, insert = 'x') => {
    const before = file(text, { k3x9: by });
    const at = text.indexOf('<!--del k3x9');
    return applyChanges(
      before,
      trackedEdits(before, [{ from: at, to: at, insert }], context(ada, ['v8gh'])).changes,
    );
  };

  it('replaces the heading with its quote, as outside the quote', () => {
    const del = '<!--del k3x9 gamma-->';
    for (const [text, by, written] of [
      [`> ## ${del} ##`, 'ada', '<!--sub v8gh > ## gamma ##-->\n\n> ## x ##\n<!--/v8gh-->'],
      [
        `> ## alpha ${del} ##`,
        'ada',
        '<!--sub v8gh > ## alpha gamma ##-->\n\n> ## alpha x ##\n<!--/v8gh-->',
      ],
      // Another person's deletion stays pending in the old text.
      [
        `> ## alpha ${del} ##`,
        'bo',
        '<!--sub v8gh > ## alpha <!-\\-del k3x9 gamma-\\-> ##-->\n\n> ## alpha x ##\n<!--/v8gh-->',
      ],
      [
        `Intro.\n\n> ## alpha ${del} ##\n\nEnd.`,
        'ada',
        'Intro.\n\n<!--sub v8gh > ## alpha gamma ##-->\n\n> ## alpha x ##\n<!--/v8gh-->\n\nEnd.',
      ],
      [
        `> > ## alpha ${del} ##`,
        'ada',
        '<!--sub v8gh > > ## alpha gamma ##-->\n\n> > ## alpha x ##\n<!--/v8gh-->',
      ],
      // A quote in an item: the list is replaced.
      [
        `- > ## alpha ${del} ##`,
        'ada',
        '<!--sub v8gh - > ## alpha gamma ##-->\n- > ## alpha x ##\n<!--/v8gh-->',
      ],
      [
        `> - ## alpha ${del} ##`,
        'ada',
        '<!--sub v8gh > - ## alpha gamma ##-->\n\n> - ## alpha x ##\n<!--/v8gh-->',
      ],
    ] as const) {
      const after = typed(text, by);
      expect(body(after), text).toBe(written);
      expect(readsAsNewest(after), text).toBe(true);
      expectSound(text, after);
    }
  });

  it('writes the word, for every level, container, run and author', () => {
    let written = 0;
    for (let level = 1; level <= 6; level++) {
      for (const container of ['> ', '> > ', '- > ', '> - ', '1. > ']) {
        for (const closing of [' #', ' ##', ' ##  ', '  ##', '']) {
          for (const lead of ['', 'alpha ']) {
            for (const by of ['ada', 'bo']) {
              const head = `${container}${'#'.repeat(level)} ${lead}`;
              const text = `${head}<!--del k3x9 gamma-->${closing}`;
              const after = typed(text, by);
              const label = `${JSON.stringify(text)} by ${by}: ${body(after)}`;
              expect(readsAsNewest(after), label).toBe(true);
              expect(view(after), label).toBe(`${head}x${closing}`);
              expectSound(label, after);
              written++;
            }
          }
        }
      }
    }
    expect(written).toBe(600);
  }, 60_000);
});
