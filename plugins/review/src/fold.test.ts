// Which notes fold into a badge (#1377): the cards of a block, when even compact cards can't sit
// within a third of a screen of their text. The rule works on the page as laid out from its top, so
// that it doesn't change with the scroll or with the note the others stack around.
import { describe, expect, it } from 'vitest';
import { foldCrowds, type CrowdNote } from './fold.ts';

/** A compact card 60 px high, level with `top`, in `block`. */
const card = (top: number, block: number, over: Partial<CrowdNote> = {}): CrowdNote => ({
  top,
  height: 60,
  block,
  ...over,
});

const OPTIONS = { gap: 8, limit: 200, badge: 24 };

describe('which cards fold into a badge', () => {
  it('folds none where every card can sit near its text', () => {
    // Three paragraphs, a card each, far enough apart that no card has to move.
    const notes = [card(0, 0), card(200, 1), card(400, 2)];
    expect(foldCrowds(notes, OPTIONS)).toEqual([]);
  });

  it('folds none where cards move but stay within the limit', () => {
    // Three cards at one line stack at 0, 68 and 136: the last is 136 px from its text.
    const notes = [card(0, 0), card(0, 0), card(0, 0)];
    expect(foldCrowds(notes, OPTIONS)).toEqual([]);
  });

  it('folds the cards of a block when one would sit past the limit', () => {
    // Four at one line: the fourth would be 204 px from its text, past 200.
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0)];
    expect(foldCrowds(notes, OPTIONS)).toEqual([[0, 1, 2, 3]]);
  });

  it('is not past the limit at the limit', () => {
    // The limit is the distance a card may sit from its text: at it, it stays.
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0)];
    expect(foldCrowds(notes, { ...OPTIONS, limit: 204 })).toEqual([]);
    expect(foldCrowds(notes, { ...OPTIONS, limit: 203 })).toEqual([[0, 1, 2, 3]]);
  });

  it('folds a block of one card that the cards before it pushed down', () => {
    // A block of three stacks at 0, 68, 136, and ends at 196 (+8). The card of the next block, level
    // with 20, would be at 204: 184 px from its text, which is within the limit.
    const near = [card(0, 0), card(0, 0), card(0, 0), card(20, 1)];
    expect(foldCrowds(near, OPTIONS)).toEqual([]);
    // With the limit lower, it is the lone card that folds, and the three before it stay.
    expect(foldCrowds(near, { ...OPTIONS, limit: 150 })).toEqual([[3]]);
  });

  it('folds only the blocks whose cards are past the limit', () => {
    // Block 0 is fine at 0 and 68. Block 1, level with 30, has three cards, which would be at 136,
    // 204 and 272: the last is 242 px from its text, so block 1 folds, and block 0 doesn't.
    const notes = [card(0, 0), card(0, 0), card(30, 1), card(30, 1), card(30, 1)];
    expect(foldCrowds(notes, OPTIONS)).toEqual([[2, 3, 4]]);
  });

  it('puts a folded block’s badge in the stack, which the cards after it clear', () => {
    // Block 0 folds (four cards at one line). Its badge is 24 px: the card of block 1, level with
    // 40, goes at 40 (the badge ends at 24 + 8), and is not pushed down by the four cards it replaces.
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0), card(40, 1)];
    expect(foldCrowds(notes, OPTIONS)).toEqual([[0, 1, 2, 3]]);
    // Without the fold, the four cards' stack would end at 272 and push block 1 down by 232.
  });

  it('puts a badge below the cards before it when it is lower than its text', () => {
    // A block of two cards ends at 128 (and its gap, 136). The four cards of the next block are
    // judged from there (126, 194, 262 and 330 px from their text) and fold; their badge sits at 136
    // and ends at 168, so the card after, level with 150, is 18 px from its text, not 190.
    const notes = [
      card(0, 0),
      card(0, 0),
      card(10, 1),
      card(10, 1),
      card(10, 1),
      card(10, 1),
      card(150, 2),
    ];
    expect(foldCrowds(notes, OPTIONS)).toEqual([[2, 3, 4, 5]]);
  });

  it('never folds a note that is fixed, and keeps the block it is in as cards', () => {
    // The fourth card is being written in: its block stays as cards, however far they sit.
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0, { fixed: true })];
    expect(foldCrowds(notes, OPTIONS)).toEqual([]);
    // It still takes its place, so the next block is judged by the stack it makes.
    const after = [...notes, card(0, 1), card(0, 1)];
    expect(foldCrowds(after, OPTIONS)).toEqual([[4, 5]]);
  });

  it('keeps blocks apart that are not neighbors, and a note alone in its block is a block', () => {
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 1), card(0, 1), card(0, 1)];
    // Block 0: 0, 68, 136 (fine). Block 1: 204, 272, 340: 340 from its text, past the limit.
    expect(foldCrowds(notes, OPTIONS)).toEqual([[3, 4, 5]]);
  });

  it('is the same from any place the page is scrolled to, as it knows nothing of the view', () => {
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0)];
    const lower = notes.map((note) => ({ ...note, top: note.top + 5000 }));
    expect(foldCrowds(lower, OPTIONS)).toEqual(foldCrowds(notes, OPTIONS));
  });

  it('has nothing to fold with no notes, or with no limit to hold them to', () => {
    expect(foldCrowds([], OPTIONS)).toEqual([]);
    const notes = [card(0, 0), card(0, 0), card(0, 0), card(0, 0)];
    expect(foldCrowds(notes, { ...OPTIONS, limit: Infinity })).toEqual([]);
  });
});
