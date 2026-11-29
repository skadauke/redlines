// A widened outdent whose new text ends in indented code (#1482): the code is read with the item's
// new indent, not the unit's old prefix, so the replacement's closer never ends the code's line,
// where micromark shows it as code. It stands alone on the next line, at the item's content column,
// as after a fence (format §3.12), where a blank line follows to take that line; with text right
// after the code, no closer has a place there, and nothing is written that reads otherwise.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import { expectWidened } from './oracle.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import { ada, context } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const IDS = ['zbb9', 'n8fx', 'p5qm', 'q6rs'];

const outdent = (text: string, word: string) => {
  const at = text.indexOf(word);
  return trackedFormat(text, { from: at, to: at }, { kind: 'indent', by: -1 }, context(ada, IDS));
};

const LIST = ['1. alpha', '   - one', '     > quoted', '   - two', '', '         code here'];

describe('a widened outdent that ends in indented code (#1482)', () => {
  it('stands its closer on the line after the code, and reads alike in every order', () => {
    const text = [...LIST, '', '2. next', ''].join('\n');
    const done = outdent(text, 'two');
    const after = applyChanges(text, done.changes);
    expect(after).not.toMatch(/code here<!--\//);
    expect(after).toContain('      code here\n  <!--/zbb9-->\n\n2. next');
    expectWidened('outdent over indented code', text, done.changes, 'ada');
  });

  it('is written where text follows the code directly, by the list at the top, and at the end of the document', () => {
    for (const text of [[...LIST, '2. next', ''].join('\n'), [...LIST, ''].join('\n')]) {
      const changes = outdent(text, 'two').changes;
      expect(applyChanges(text, changes)).not.toMatch(/code here<!--\//);
      expectWidened(`outdent over indented code: ${JSON.stringify(text)}`, text, changes, 'ada');
    }
  });
});

describe('the shapes the first review found (#1482)', () => {
  it('reads every marker of a line of items, so code moved out of the item is no code', () => {
    // `- - note`: the inner item's content starts after both markers. Deleting a space of the
    // code's indent leaves a paragraph line, which the write ends as text, as the base did.
    const text = '- - note\n\n        code alpha\n';
    const at = text.indexOf('code alpha') - 1;
    const done = trackedEdits(text, [{ from: at, to: at + 1, insert: '' }], context(ada, IDS));
    expectWidened('a space of the code taken out', text, done.changes, 'ada');
  });

  it('counts the columns after the quote markers, in a quote', () => {
    const text = [
      '> 1. alpha',
      '>    - one',
      '>    - two',
      '>',
      '>          code here',
      '> 2. next',
      '',
    ].join('\n');
    let changes: ReturnType<typeof outdent>['changes'] | undefined;
    try {
      changes = outdent(text, 'two').changes;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    expect(changes, 'written').toBeDefined();
    if (changes !== undefined) {
      expect(applyChanges(text, changes)).not.toMatch(/code here<!--\//);
      expectWidened('outdent over indented code in a quote', text, changes, 'ada');
    }
  });
});

describe('the shapes the second review found (#1482)', () => {
  const QUOTED = [
    '> 1. alpha',
    '>    - one',
    '>    - two',
    '>',
    '>          code here',
    '> 2. next',
    '',
  ];

  it('reads a quote’s blank line with a CRLF break as blank', () => {
    const text = QUOTED.join('\r\n');
    const changes = outdent(text, 'two').changes;
    expect(applyChanges(text, changes)).not.toMatch(/code here<!--\//);
    expectWidened('outdent in a quote, CRLF', text, changes, 'ada');
  });

  it('writes no list that a closer at the margin would split (seed 2925)', () => {
    const text = [
      '* note note',
      'plan beta',
      '',
      '        code note',
      '        beta',
      '+ ship alpha',
      '  1. plan beta',
      '  code code',
      '',
      '        ship plan',
      '          note',
      '2. beta note',
      '',
    ].join('\n');
    // At each "plan beta", the lazy line's and the nested item's.
    for (const at of [text.indexOf('plan beta'), text.lastIndexOf('plan beta')]) {
      let changes: ReturnType<typeof outdent>['changes'] | undefined;
      try {
        changes = trackedFormat(
          text,
          { from: at, to: at },
          { kind: 'indent', by: -1 },
          context(ada, IDS),
        ).changes;
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
      if (changes !== undefined) expectWidened(`seed 2925 at ${at}`, text, changes, 'ada');
    }
  });

  it('reads a thematic break in an item as no marker: the moved item’s code is still code', () => {
    const text = [
      '1. alpha',
      '   - one',
      '   - * * *',
      '',
      '         code here',
      '2. next',
      '',
    ].join('\n');
    const at = text.indexOf('* * *');
    let changes: ReturnType<typeof outdent>['changes'] | undefined;
    try {
      changes = trackedFormat(
        text,
        { from: at, to: at },
        { kind: 'indent', by: -1 },
        context(ada, IDS),
      ).changes;
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
    }
    if (changes !== undefined) {
      expect(applyChanges(text, changes)).not.toMatch(/code here<!--\//);
      expectWidened('thematic break item', text, changes, 'ada');
    }
  });
});

describe('random lists whose nested item ends in indented code (#1482)', () => {
  const WORDS = ['alpha', 'beta', 'plan', 'ship', 'note', 'code'];

  /** An outer list whose item holds a nested list, the last item of which ends in indented code,
   * with a blank line, a quote or nothing between, and text, a blank line or the end after it. */
  function document(random: () => number): string {
    const below = (n: number) => Math.floor(random() * n);
    const pick = <T>(items: readonly T[]): T => items[below(items.length)] as T;
    const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
    const outer = pick(['1. ', '- ', '* ']);
    const pad = ' '.repeat(outer.length);
    const inner = pick(['- ', '+ ', '1. ']);
    const deep = pad + ' '.repeat(inner.length);
    const lines = [`${outer}${words(2)}`];
    for (let i = 0; i < 1 + below(3); i++) {
      lines.push(`${pad}${inner}${words(2)}`);
      if (below(3) === 0) lines.push(`${deep}> ${words(2)}`);
    }
    lines.push('', `${deep}    ${words(2)}`);
    if (below(2) === 0) lines.push(`${deep}    ${words(1)}`);
    const after = below(3);
    if (after === 0) lines.push(`${outer === '1. ' ? '2. ' : outer}${words(2)}`);
    if (after === 1) lines.push('', `${outer === '1. ' ? '2. ' : outer}${words(2)}`);
    // A quote around it all, at times: the columns count after its markers.
    const quoted = below(4) === 0;
    return `${lines.map((line) => (quoted ? (line === '' ? '>' : `> ${line}`) : line)).join('\n')}\n`;
  }

  it('indents and outdents each nested item: never a closer in code, every order alike', () => {
    let written = 0;
    for (let seed = 1; seed <= fuzzCount(60); seed++) {
      const text = document(seeded(seed * 11 + 5));
      const starts = [...text.matchAll(/^(?:> )? +(?:[-+*]|\d+[.)]) +(?=\S)/gm)].map(
        (found) => found.index + found[0].length,
      );
      for (const at of starts)
        for (const by of [-1, 1] as const) {
          let changes;
          try {
            changes = trackedFormat(
              text,
              { from: at, to: at },
              { kind: 'indent', by },
              context(ada, IDS),
            ).changes;
          } catch (error) {
            if (error instanceof EditError) continue;
            throw error;
          }
          written++;
          const label = `seed ${seed} indent ${by} at ${at}`;
          expectWidened(label, text, changes, 'ada');
        }
    }
    expect(written).toBeGreaterThan(0);
  }, 60_000);
});
