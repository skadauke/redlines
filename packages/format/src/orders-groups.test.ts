// The every-order reading by groups (#2589): marks in blocks that read apart, or in a table's
// cells apart, are decided group by group. That they are apart is proven in every state read; the
// reading by groups must never say 'alike' where deciding every mark together says 'otherwise'.
// The rows here plant pairs that do interact, and draw files whose marks are made by Bo's own
// tracked edits, each read both ways, the joint walk with its bounds lifted.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { markGroups, stands } from './orders-groups.ts';
import { parse } from './parse.ts';
import { ordersReadNear } from './widen.ts';
import type { EditContext } from './types.ts';

const LIFTED = { grouped: false, marks: 12, states: 100_000 } as const;
const bo: EditContext['author'] = { handle: 'bo', name: 'Bo' };

/** Both readings of the whole body of `text`. */
function both(text: string): { grouped: string; joint: string } {
  const end = text.indexOf('\n<!-- redlines');
  const last = end < 0 ? text.length : end;
  return { grouped: ordersReadNear(text, 0, last), joint: ordersReadNear(text, 0, last, LIFTED) };
}

const REST = 'bcdfghjkmnpqrstvwxz23456789';
const IDS = ['b2c3', 'b2c4', 'b2c5', 'b2c6', 'b2c7', 'b2c8', 'b2c9', 'b2cb', 'b2cc', 'b2cd'];

describe('marks that interact are never read apart (#2589)', () => {
  /** The ids of each group of the body of `text`, or undefined where it is read as one. */
  const groupsIn = (text: string) => {
    const end = text.indexOf('\n<!-- redlines');
    const stretch = text.slice(0, end);
    const marks = parse(text).marks;
    const ids = new Set(marks.map((mark) => mark.id));
    return markGroups(stretch, marks, ids)?.map((group) => [...group.ids].sort().join(' '));
  };
  const two = { b2c3: 'bo', b2c4: 'bo', b2c5: 'bo' };
  it('two marks in one cell are one group', () => {
    const text = file(
      '| a | b |\n| - | - |\n| <!--ins b2c3-->*<!--/b2c3-->one<!--ins b2c4-->*<!--/b2c4--> | two <!--ins b2c5-->x<!--/b2c5--> |',
      two,
    );
    expect(groupsIn(text)).toEqual(['b2c3 b2c4', 'b2c5']);
  });
  // Its old text holds a pipe: deciding it changes the table's shape, so the cells' groups give up
  // and every mark is read together, as before.
  it('a mark across a cell edge: read as every mark together', () => {
    const text = file(
      '| a | b | c |\n| - | - | - |\n| o<!--sub b2c3 ne | t-->x<!--/b2c3-->wo | <!--ins b2c4-->y<!--/b2c4--> | <!--ins b2c5-->z<!--/b2c5--> |',
      two,
    );
    const { grouped, joint } = both(text);
    expect(grouped).toBe(joint);
  });
  it('a split joins the blocks it parts', () => {
    const text = file('One words<!--split b2c3-->\n\nhere <!--ins b2c4-->x<!--/b2c4--> more.\n\nTwo <!--ins b2c5-->y<!--/b2c5-->.', two);
    expect(groupsIn(text)).toEqual(['b2c3 b2c4', 'b2c5']);
  });
  it('a move’s two halves are one group', () => {
    const text = file(
      '<!--ins b2c3-->Moved words.<!--/b2c3-->\n\nMiddle <!--ins b2c5-->y<!--/b2c5-->.\n\nOld <!--del b2c4 Moved words.--> place.',
      { b2c3: 'bo', b2c4: 'bo', b2c5: 'bo' },
    ).replace('b2c3: {by: bo', 'b2c3: {move: b2c4, by: bo').replace('b2c4: {by: bo', 'b2c4: {move: b2c3, by: bo');
    const groups = groupsIn(text);
    expect(groups === undefined || groups.some((group) => group.includes('b2c3') && group.includes('b2c4'))).toBe(true);
  });
  // A block whose state leaves something open that a later block would read on, or reads on an
  // earlier one, never stands apart.
  for (const [name, block] of [
    ['a fence whose closer is gone', '```\ncode'],
    ['a list a later block would go on', '- one item'],
    ['an indented block an item above would take in', '  Indented words.'],
    ['a reference definition', '[r]: /url'],
    ['an open comment', '<!-- open comment'],
    ['indented code a later one would go on', '    code'],
  ] as const) {
    it(`${name} doesn't stand apart`, () => expect(stands(block)).toBe(false));
  }
  for (const block of ['Plain words.', '> A quote.', '| a |\n| - |\n| b |', '```\ncode\n```', '# Heading']) {
    it(`${JSON.stringify(block)} stands apart`, () => expect(stands(block)).toBe(true));
  }
  // The whole reading: as deciding every mark together, with its bounds lifted (the inserted `- `
  // reads otherwise in an order: the indented paragraph goes into the new item).
  for (const [name, body] of [
    ['a fence closer deleted above two marked paragraphs', '```\ncode\n<!--del b2c3 ```-->\n\nText <!--ins b2c4-->x<!--/b2c4--> one.\n\nMore <!--ins b2c5-->y<!--/b2c5-->.'],
    ['an inserted `- ` in front of the block above', '<!--ins b2c3-->- <!--/b2c3-->Above words.\n\n  Indented <!--ins b2c4-->x<!--/b2c4--> words.\n\nMore <!--ins b2c5-->y<!--/b2c5-->.'],
    ['a deleted reference definition', 'See [r] <!--ins b2c4-->x<!--/b2c4--> here.\n\n<!--del b2c3 [r]: /u-->\n\nMore <!--ins b2c5-->y<!--/b2c5-->.'],
  ] as const) {
    it(name, () => {
      const { grouped, joint } = both(file(body, two));
      expect(grouped).toBe(joint);
    });
  }
});

describe('files with up to eight marks of Bo’s, read by groups and together', () => {
  const BLOCKS = [
    'Plain words in a paragraph here.',
    'Text with *emphasis* and more words.',
    '- one item\n- two item',
    '> quoted words here\n> more quoted',
    '```\ncode line\n```',
    '| a | b |\n| - | - |\n| one | two |\n| three | four |',
    '[r]: /url',
    'A [r] reference in words.',
    '    indented code',
    'Setext words\n---',
  ];
  const KEYS = ['x', ' ', '*', '\n', '\n\n', '- ', '|', '```', '', ''];
  const draws = Number(process.env.REDLINES_FUZZ ?? 40);
  let s = 2589;
  const rand = (n: number) => {
    s = (s * 1103515245 + 12345) >>> 0;
    return (s >>> 16) % n;
  };
  it(`${draws} draws`, () => {
    let compared = 0;
    let costs = 0;
    for (let draw = 0; draw < draws; draw++) {
      const body = Array.from({ length: 3 + rand(4) }, () => BLOCKS[rand(BLOCKS.length)]!).join('\n\n');
      let text = file(body);
      const count = 2 + rand(7);
      for (let k = 0; k < count; k++) {
        const end = text.indexOf('\n<!-- redlines');
        const at = rand(Math.max(1, end));
        const key = KEYS[rand(KEYS.length)]!;
        const back = key === '' ? Math.min(at, 1 + rand(3)) : 0;
        try {
          text = applyChanges(
            text,
            trackedEdits(text, [{ from: at - back, to: at, insert: key }], context(bo, IDS.map((id, i) => `b${REST[k]}${REST[i]}z`))).changes,
          );
        } catch {
          // refused: the next key
        }
      }
      const { grouped, joint } = both(text);
      compared++;
      if (joint === 'otherwise') expect(grouped, JSON.stringify(text)).not.toBe('alike');
      if (joint === 'alike' && grouped !== 'alike') costs++;
    }
    console.log(`${compared} files; by groups not alike where together alike: ${costs}`);
  }, 3_600_000);
});
