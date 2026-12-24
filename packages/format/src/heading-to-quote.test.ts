// #2532: a deletion from the start of a heading's text, across blocks that hold other people's text,
// to the start of a quote's or a list's line. #2471 wrote such a deletion in pieces on the blocks'
// lines (`othersTextWithin` at the top level), and the last piece took the break with the quote's
// `> `: the heading kept its `## ` and took the quote's first line. Where the range ends at a
// container's line, the blocks are deleted as blocks again, the heading with its `## `, and the
// quote stays a quote (format §3.4). That form is kept only where each of the author's new marks
// can be accepted and rejected alone (#2555's review): with another person's substitution or
// deletion in the heading it can't, and the deletion is written in pieces where they read as Track
// Changes off makes it, or else widened or refused, never joined.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { fineEdit, trackedEdit } from './track.ts';
import type { EditContext, TextChange } from './types.ts';
import { newestView } from './views.ts';
import { untrackedEdit } from './untracked.ts';
import { readsOtherMicromark } from './widen.ts';

const IDS = ['vsbr', 'vsbs', 'vsbt', 'vsbu'];
const viewOf = (text: string) => newestView(text).text.replace(/\s+$/, '');

/** The ledger `file` writes for these marks, after Ada's write (her mark first). */
const ledger = (marks: Record<string, 'ada' | 'bo'>, eol: string) =>
  [
    '<!-- redlines',
    "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    ...Object.entries(marks).map(
      ([id, by]) =>
        `  ${id}: {by: ${by}, at: ${by === 'ada' ? '2026-10-31T09:00Z' : '2026-10-13T22:30Z'}}`,
    ),
    '-->',
    '',
  ].join(eol);

/**
 * Each new mark of `after` (not in `before`; no comment) accepted alone and rejected alone, in the
 * file and after any one decision of another person's mark: none is refused. `expectSound` reads
 * every order that can be made, and so doesn't see a decision that throws.
 */
function expectEachDecidedAlone(label: string, before: string, after: string): void {
  const known = new Set(parse(before).marks.map((mark) => mark.id));
  const marks = parse(after).marks.filter((mark) => mark.kind !== 'cmt');
  const fresh = marks.filter((mark) => !known.has(mark.id)).map((mark) => mark.id);
  const states: [string, string][] = [['as written', after]];
  for (const mark of marks) {
    if (!known.has(mark.id) || mark.kind === 'hl') continue;
    for (const decide of [accept, reject]) {
      try {
        states.push([`${mark.id} ${decide.name}ed`, applyChanges(after, decide(after, mark.id))]);
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    }
  }
  for (const [state, text] of states) {
    const present = new Set(parse(text).marks.map((mark) => mark.id));
    for (const id of fresh.filter((one) => present.has(one))) {
      for (const decide of [accept, reject]) {
        expect(
          () => decide(text, id),
          `${label}: ${id} ${decide.name}ed alone, ${state}`,
        ).not.toThrow();
      }
    }
  }
}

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
    // `track.test.ts` at REDLINES_SEED=206, step 1: Delete from the heading, over Bo's and Cy's
    // marks, to the paragraph under it. The blocks deleted as blocks leave the author's deletion
    // undecidable alone while Ada's deletion in the heading is pending, and the pieces keep the
    // heading's `## ` on the paragraph, which has no prefix to keep (#2555's second review): refused,
    // and the editor asks.
    const seed = JSON.parse(
      readFileSync(new URL('./fixtures/track-seed-206.json', import.meta.url), 'utf8'),
    ) as { text: string; edit: TextChange; author: string };
    const ctx: EditContext = {
      author: { handle: seed.author, name: seed.author },
      time: '2026-11-01T10:00Z',
    };
    // Named by the mark the blocks couldn't be decided around: Ada's deletion inside the heading.
    for (const write of [trackedEdit, fineEdit]) {
      expect(() => write(seed.text, seed.edit, ctx)).toThrow(
        /^This deletion can't be tracked without joining the blocks after it to the text above, around Ada Lovelace's deletion\.$/,
      );
    }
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

  it('the random suite’s document at seed 73: refused, never the quote’s line on the heading', () => {
    // `track.test.ts` at REDLINES_SEED=73: a heading, a callout and a quote, with pending marks of
    // three people in every block; Delete all the heading's text to the quote's line. The blocks
    // can't be decided alone, and the pieces that keep the quote's `> ` keep the heading's `## `
    // too: an h2 whose text is the quote's line, where a deletion of all the text of a block takes
    // the block (§3.4, the suite's own check). Refused, naming the mark the blocks failed on.
    const seed = JSON.parse(
      readFileSync(new URL('./fixtures/track-seed-73.json', import.meta.url), 'utf8'),
    ) as { text: string; edit: TextChange };
    const ctx: EditContext = { author: ada, time: '2026-11-01T10:00Z' };
    for (const write of [trackedEdit, fineEdit]) {
      expect(() => write(seed.text, seed.edit, ctx)).toThrow(
        /^This deletion can't be tracked without joining the blocks after it to the text above, around Claude's insertion\.$/,
      );
    }
  });
});

describe('the same deletion over Bo’s substitution or deletion in the heading (#2555’s review)', () => {
  const marks: Record<string, string> = {
    sub: '<!--sub k3x9 old-->new<!--/k3x9-->',
    del: 'new<!--del k3x9  old-->',
    ins: '<!--ins k3x9-->new<!--/k3x9-->',
  };
  const between: Record<string, string> = {
    none: '',
    para: 'Para <!--ins k3x8-->more<!--/k3x8--> text.\n\n',
  };
  const next: Record<string, string> = {
    para: 'Under new line.',
    quote: '> Quote new line.',
    list: '- Item new line.',
    setext: 'Next line\n---',
  };
  for (const eol of ['\n', '\r\n']) {
    for (const [kind, mark] of Object.entries(marks)) {
      for (const [gap, para] of Object.entries(between)) {
        for (const [shape, block] of Object.entries(next)) {
          for (const write of [trackedEdit, fineEdit]) {
            const label = `${kind} in the heading, ${gap} between, then a ${shape}, ${write.name}${eol === '\n' ? '' : ', CRLF'}`;
            it(label, () => {
              const body = `## Head ${mark} words\n\n${para}${block}`;
              const text = file(body, { k3x9: 'bo', k3x8: 'bo' }).replaceAll('\n', eol);
              const from = text.indexOf('Head');
              const to = text.indexOf(block.slice(0, 4));
              let changes: TextChange[];
              try {
                changes = write(text, { from, to, insert: '' }, context(ada, IDS));
              } catch (error) {
                // Refused, in words: the editor asks to make it with Track Changes off.
                expect(error).toBeInstanceOf(EditError);
                return;
              }
              const after = applyChanges(text, changes);
              // Never the next block's line on the heading but as Track Changes off joins it.
              expect(readsOtherMicromark(text, changes)).toBe(false);
              for (const id of ['k3x9', 'k3x8']) {
                if (!text.includes(id)) continue;
                const held = parse(after).marks.find((one) => one.id === id);
                if (held) expect(held.entry.by).toBe('bo');
              }
              // (Every order is not read here: at the body's start some leave blank lines there,
              // #2487's, and Bo's deletion beside Ada's in pieces leaves a space in one order, as
              // on the Epic; #2555's review harness reads them.)
              expectEachDecidedAlone(label, text, after);
            });
          }
        }
      }
    }
  }
});

describe('a range that ends inside a setext underline', () => {
  // The underline's dashes are no item's marker (`inPrefix`): `--` in front of the end is no prefix.
  for (const eol of ['\n', '\r\n']) {
    it(`is not read as ending in a prefix${eol === '\n' ? '' : ', CRLF'}`, () => {
      const text = file('## Head <!--ins k3x9-->new<!--/k3x9--> words\n\nNext line\n---', {
        k3x9: 'bo',
      }).replaceAll('\n', eol);
      const to = text.indexOf(`${eol}---`) + eol.length + 2;
      const changes = trackedEdit(
        text,
        { from: text.indexOf('Head'), to, insert: '' },
        context(ada, IDS),
      );
      const after = applyChanges(text, changes);
      expect(readsOtherMicromark(text, changes)).toBe(false);
      expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
      expectEachDecidedAlone('underline', text, after);
    });
  }
});

describe('a setext heading over Bo’s substitution, to a quote’s line (#2555’s third review)', () => {
  // The pieces that keep the quote's `> ` would leave a marker at the start of a paragraph's line
  // when Ada's deletion is decided alone: they aren't kept, and the deletion is widened or refused.
  for (const eol of ['\n', '\r\n']) {
    for (const write of [trackedEdit, fineEdit]) {
      it(`${write.name}${eol === '\n' ? '' : ', CRLF'}`, () => {
        const text = file(
          'Head <!--sub k3x9 old-->new<!--/k3x9--> words\n===\n\n> Quote new line.',
          {
            k3x9: 'bo',
          },
        ).replaceAll('\n', eol);
        let changes: TextChange[];
        try {
          changes = write(
            text,
            { from: text.indexOf('Head'), to: text.indexOf('> Quote'), insert: '' },
            context(ada, IDS),
          );
        } catch (error) {
          expect(error).toBeInstanceOf(EditError);
          return;
        }
        const after = applyChanges(text, changes);
        expect(readsOtherMicromark(text, changes)).toBe(false);
        expectEachDecidedAlone('setext', text, after);
      });
    }
  }
});

describe('a CRLF range that ends between a line break’s `\\r` and its `\\n`', () => {
  // No caller makes one. The editor's document has LF line breaks only, and the file's CRLF are put
  // back on the way out (`packages/editor/src/line-breaks.ts`). The agents' tools and the command
  // line take text, never offsets (`suggestReplaceAsOne`): both texts go through `inEol`, to the
  // file's line breaks, and the ranges come from word hunks, where a line break's `\r\n` is one
  // token, or from the heads and tails of two such texts. Only a direct call can. Pinned as written,
  // from #2555's differential: the blocks deleted as blocks, Bo's insertion his, each of Ada's marks
  // decided alone.
  const written =
    '<!--del vsbr ## Head -->\r\n\r\n<!--ins k3x9-->\r\n\r\n<!--del vsbr new-->\r\n\r\n' +
    '<!--/k3x9--><!--del vsbr  words\\n\\n\\n\\n-->\r\n\r\nUnder new line.\r\n\r\n' +
    ledger({ vsbr: 'ada', k3x9: 'bo' }, '\r\n');
  for (const write of [trackedEdit, fineEdit]) {
    it(`a heading over blank lines, ${write.name}`, () => {
      const text = file('## Head <!--ins k3x9-->new<!--/k3x9--> words\n\n\n\nUnder new line.', {
        k3x9: 'bo',
      }).replaceAll('\n', '\r\n');
      const to = text.indexOf('\r\n\r\n') + 3;
      expect(text.slice(to - 1, to + 1)).toBe('\r\n');
      const changes = write(
        text,
        { from: text.indexOf('Head'), to, insert: '' },
        context(ada, IDS),
      );
      const after = applyChanges(text, changes);
      expect(after).toBe(written);
      expect(readsOtherMicromark(text, changes)).toBe(false);
      expectEachDecidedAlone('between CR and LF', text, after);
    });
  }
});

describe('Bo’s substitution in the heading, to a quote’s or a list’s line (C9, C13)', () => {
  // The range takes all the heading's text with its break, which takes the heading as a block
  // (§3.4). The blocks can't be decided alone, and the pieces that keep the next block's `> ` or
  // `- ` keep the `## ` too: an h2 whose text is the quote's line (#2555's third round). So
  // `fineEdit` refuses, naming Bo's replacement, and `trackedEdit` widens it to Ada's replacement
  // holding Bo's substitution, whose Accept asks first.
  const rows: [string, string, string][] = [
    ['a quote', '> Quote new line.', '> Quote'],
    ['a list', '- Item new line.', '- Item'],
  ];
  for (const eol of ['\n', '\r\n']) {
    for (const [name, block, end] of rows) {
      for (const write of [trackedEdit, fineEdit]) {
        it(`${name}, ${write.name}${eol === '\n' ? '' : ', CRLF'}`, () => {
          const text = file(`## Head <!--sub k3x9 old-->new<!--/k3x9--> words\n\n${block}`, {
            k3x9: 'bo',
          }).replaceAll('\n', eol);
          const edit = { from: text.indexOf('Head'), to: text.indexOf(end), insert: '' };
          if (write === fineEdit) {
            expect(() => write(text, edit, context(ada, IDS))).toThrow(
              /^This deletion can't be tracked without joining the blocks after it to the text above, around Bo Chen's replacement\.$/,
            );
            return;
          }
          const changes = write(text, edit, context(ada, IDS));
          const after = applyChanges(text, changes);
          // Ada's replacement from the heading's line, Bo's substitution held in its old text.
          expect(after.startsWith('<!--sub vsbr ## Head <!-\\-sub k3x9 old-\\->new')).toBe(true);
          expect(after).not.toMatch(/-->[>-] /);
          expect(readsOtherMicromark(text, changes)).toBe(false);
          expect(newestView(applyChanges(after, reject(after, 'vsbr'))).text).toBe(
            newestView(text).text,
          );
        });
      }
    }
  }
});

// A timing test, run with REDLINES_COST set as the others are: a busy machine can't time it. The
// check that each of the author's marks can be decided alone (`eachDecidable`) tries the other
// people's marks in the span the write covers, not every mark in the file: a long file with Bo's
// marks in many other paragraphs costs what it costs without them.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of the blocks form’s check', () => {
  it('does not grow with other people’s marks elsewhere in the file', () => {
    const make = (theirs: boolean) => {
      const marks: Record<string, string> = { k3x9: 'bo' };
      const above = Array.from({ length: 4000 }, (_, i) => {
        if (!theirs || i % 10 !== 3)
          return `Para ${i} of the long file, which goes on for a while.`;
        const id = `b${i.toString(36).padStart(3, '0')}`;
        marks[id] = 'bo';
        return `Para ${i} with <!--ins ${id}-->Bo's<!--/${id}--> words.`;
      }).join('\n\n');
      return file(
        `${above}\n\n## Head <!--sub k3x9 old-->new<!--/k3x9--> words\n\n- Item line.`,
        marks,
      );
    };
    const time = (text: string) => {
      const edit = { from: text.indexOf('Head'), to: text.indexOf('- Item'), insert: '' };
      const runs: number[] = [];
      for (let i = 0; i < 4; i++) {
        const t = performance.now();
        try {
          trackedEdit(text, edit, context(ada, IDS));
        } catch {
          // Refused or written: the time is what is held.
        }
        runs.push(performance.now() - t);
      }
      return runs.slice(1).sort((a, b) => a - b)[1]!;
    };
    const without = time(make(false));
    const withTheirs = time(make(true));
    expect(withTheirs).toBeLessThan(without * 1.5 + 50);
  }, 600_000);
});
