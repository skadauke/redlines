// #2532: a deletion from the start of a heading's text, across blocks that hold other people's text,
// to the start of a quote's or a list's line. #2471 wrote such a deletion in pieces on the blocks'
// lines (`othersTextWithin` at the top level), and the last piece took the break with the quote's
// `> `: the heading kept its `## ` and took the quote's first line. Where the range ends at a
// container's line, the blocks are deleted as blocks again, the heading with its `## `, and the
// quote stays a quote (format §3.4).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { fineEdit, trackedEdit } from './track.ts';
import type { EditContext, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { readsOtherMicromark } from './widen.ts';

const IDS = ['vsbr', 'vsbs', 'vsbt', 'vsbu'];
const viewOf = (text: string) => newestView(text).text.replace(/\s+$/, '');

describe('a deletion from a heading’s text to a quote’s line, over other people’s text (#2532)', () => {
  const shapes: [string, string, Record<string, string>, string][] = [
    [
      'a quote',
      '## Head <!--ins k3x9-->new<!--/k3x9--> words\n\n> Quote line.',
      { k3x9: 'bo' },
      '> Quote line.',
    ],
    [
      'a list',
      '## Head <!--ins k3x9-->new<!--/k3x9--> words\n\n- Item line.',
      { k3x9: 'bo' },
      '- Item line.',
    ],
    [
      'a paragraph between',
      '## Head <!--ins k3x9-->new<!--/k3x9--> words\n\nPara <!--ins k3x8-->more<!--/k3x8--> text.\n\n> Quote line.',
      { k3x9: 'bo', k3x8: 'bo' },
      '> Quote line.',
    ],
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const [name, body, marks, kept] of shapes) {
      for (const write of [trackedEdit, fineEdit]) {
        it(`${name}, ${write.name}${eol === '\n' ? '' : ', CRLF'}`, () => {
          const text = file(`Before.\n\n${body}`, marks).replaceAll('\n', eol);
          const from = text.indexOf('Head');
          const to = text.indexOf(kept);
          const after = applyChanges(
            text,
            write(text, { from, to, insert: '' }, context(ada, IDS)),
          );
          expect(viewOf(after)).toBe(`Before.${eol}${eol}${kept}`);
          for (const id of Object.keys(marks)) {
            expect(parse(after).marks.find((mark) => mark.id === id)?.kind).toBe('ins');
          }
          expectSound(name, after);
        });
      }
    }
  }

  it('at the body’s start: the heading goes as a block, Bo’s mark stays his', () => {
    // Every order reads alike but for blank lines left at the body's start in some, which Markdown
    // reads as nothing: #2487's, as at #2507.
    const text = file('## Head <!--ins k3x9-->new<!--/k3x9--> words\n\n> Quote line.', {
      k3x9: 'bo',
    });
    const changes = trackedEdit(
      text,
      { from: text.indexOf('Head'), to: text.indexOf('> Quote'), insert: '' },
      context(ada, IDS),
    );
    const after = applyChanges(text, changes);
    expect(viewOf(after)).toBe('> Quote line.');
    expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.kind).toBe('ins');
    expect(readsOtherMicromark(text, changes)).toBe(false);
  });

  it('the random suite’s document at seed 206: a heading under front matter, then a paragraph', () => {
    // `track.test.ts` at REDLINES_SEED=206, step 1: Delete from the heading's text, over Bo's and
    // Cy's marks, to the paragraph under it; the paragraph stays a paragraph.
    const seed = JSON.parse(
      readFileSync(new URL('./fixtures/track-seed-206.json', import.meta.url), 'utf8'),
    ) as {
      text: string;
      edit: TextChange;
      author: string;
      view: string;
      wanted: { blocks: TextChange };
    };
    const ctx: EditContext = {
      author: { handle: seed.author, name: seed.author },
      time: '2026-11-01T10:00Z',
    };
    const changes = trackedEdit(seed.text, seed.edit, ctx);
    const after = applyChanges(seed.text, changes);
    expect(viewOf(after)).toBe(applyChanges(seed.view, [seed.wanted.blocks]).replace(/\s+$/, ''));
    // The write before #2471, byte for byte but for its id: the heading is deleted with its `## `,
    // and the marks in it stand on blocks of their own.
    expect(after).toMatch(/\.\.\.\n<!--del [a-z0-9]{4} ## gamma -->\n\n<!--ins j9v2-->\n\n/);
  });

  it('a heading, Bo’s text, and the paragraph under it: the paragraph is no heading', () => {
    const text = file('## Head <!--ins k3x9-->new<!--/k3x9--> words\n\nUnder line.', {
      k3x9: 'bo',
    });
    const changes = trackedEdit(
      text,
      { from: text.indexOf('Head'), to: text.indexOf('Under'), insert: '' },
      context(ada, IDS),
    );
    const after = applyChanges(text, changes);
    expect(viewOf(after)).toBe('Under line.');
    expect(readsOtherMicromark(text, changes)).toBe(false);
  });

  it('the random suite’s document at seed 73: the heading goes with its `## `', () => {
    // `track.test.ts` at REDLINES_SEED=73: a heading, a callout and a quote, with pending marks of
    // three people in every block; Delete from the heading's text to the quote's line.
    const seed = JSON.parse(
      readFileSync(new URL('./fixtures/track-seed-73.json', import.meta.url), 'utf8'),
    ) as { text: string; edit: TextChange; view: string; wanted: { blocks: TextChange } };
    const ctx: EditContext = { author: ada, time: '2026-11-01T10:00Z' };
    const changes = fineEdit(seed.text, seed.edit, ctx);
    const after = applyChanges(seed.text, changes);
    const want = applyChanges(seed.view, [seed.wanted.blocks]);
    expect(viewOf(after)).toBe(want.replace(/\s+$/, ''));
    expect(readsOtherMicromark(seed.text, changes)).toBe(false);
  });
});
