// Typing into a new item at the end of a nested list (#2331): Return at the end of the innermost
// list's last item, under siblings that hold pictures (one alone in its item, one on a continuation
// line) and a long item that wraps, with an item two levels up after it. Each letter typed goes
// after the one before, and the caret with it.

import { expect, test, type ViewName } from '../src/journey.ts';

const PICTURE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#c9b79c"/></svg>',
  );

const LONG =
  'A long note on the lantern keeper’s rounds, which runs on past the column’s edge at this width, with more words about the cotton wicks, the oil and the brass of the lamp, until it wraps twice.';

const DOC = `# Harbor office

- Lamps
  - The lantern keeper’s log.
    - Evening entries, one a night.
      - Wick: <img src="${PICTURE}" width="40">
      - The two wicks side by side (cotton, braided):\\
        <img src="${PICTURE}" width="40">
      - The wick that burned (half an hour):
      - <img src="${PICTURE}" width="40">
      - A short line about the lamp, and the keeper’s note.
      - ${LONG}
  - The next item, two levels up, about the Harbor office’s ledger.
`;

const WORD = 'Dragging';

for (const textSize of [1, 1.24]) {
  for (const view of ['clean', 'redlines'] as const satisfies readonly ViewName[]) {
    for (const tracking of [false, true]) {
      test(`a word typed into a new last item of a nested list reads forwards: ${view}, Track Changes ${tracking ? 'on' : 'off'}, text ${Math.round(textSize * 100)}% (#2331)`, async ({
        start,
      }) => {
        const j = await start({ doc: DOC, tracking, view, textSize });
        await j.caretAfter(LONG);
        await j.press('Enter');
        await j.type(WORD);
        await j.shotWithCaret(`nested-item-${view}-${tracking ? 'on' : 'off'}-${textSize}`);
        const caret = await j.caret();
        expect(caret.lineText.replace(/<!--[^]*?-->/g, ''), 'the new item').toBe(`      - ${WORD}`);
        expect(caret.lineText.endsWith(WORD) || caret.lineText.includes(`${WORD}<!--`)).toBe(true);
        const before = caret.lineText.slice(0, caret.column).replace(/<!--[^]*?-->/g, '');
        expect(before, 'the caret after the word').toBe(`      - ${WORD}`);
      });
    }
  }
}
