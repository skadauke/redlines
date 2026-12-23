// Typing into a new item at the end of a nested list (#2331): Return at the end of the innermost
// list's last item, under siblings that hold pictures (one alone in its item, one on a continuation
// line) and a long item that wraps, with an item two levels up after it. Each letter typed goes
// after the one before, and the caret with it. In both of the dev log's entries the item's line
// ended in a space after the caret, which Return moved to the start of the new item's text: the
// letters went in backwards there, at the same place, in front of the one before.

import { expect, test, type ViewName } from '../src/journey.ts';

const PICTURE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#c9b79c"/></svg>',
  );

const LONG =
  'A long note on the lantern keeper’s rounds, which runs on past the column’s edge at this width, with more words about the cotton wicks, the oil and the brass of the lamp, until it wraps twice.';

const docWith = (end: string) => `# Harbor office

- Lamps
  - The lantern keeper’s log.
    - Evening entries, one a night.
      - Wick: <img src="${PICTURE}" width="40">
      - The two wicks side by side (cotton, braided):\\
        <img src="${PICTURE}" width="40">
      - The wick that burned (half an hour):
      - <img src="${PICTURE}" width="40">
      - A short line about the lamp, and the keeper’s note.
      - ${LONG}${end}
  - The next item, two levels up, about the Harbor office’s ledger.
`;

const WORD = 'Dragging';

const clean = (line: string) => line.replace(/<!--[^]*?-->/g, '');

for (const [endName, end] of [
  ['', ''],
  [', the line ending in a space after the caret', ' '],
] as const) {
  // The space goes with the text after the caret: the new item's text starts with it.
  const want = `      - ${WORD}${end}`;
  for (const textSize of [1, 1.24]) {
    for (const view of ['clean', 'redlines'] as const satisfies readonly ViewName[]) {
      for (const tracking of [false, true]) {
        test(`a word typed into a new last item of a nested list reads forwards: ${view}, Track Changes ${tracking ? 'on' : 'off'}, text ${Math.round(textSize * 100)}%${endName} (#2331)`, async ({
          start,
        }) => {
          const j = await start({ doc: docWith(end), tracking, view, textSize });
          await j.caretAfter(LONG);
          await j.press('Enter');
          await j.type(WORD);
          await j.shotWithCaret(
            `nested-item-${view}-${tracking ? 'on' : 'off'}-${textSize}${end ? '-space' : ''}`,
          );
          const caret = await j.caret();
          expect(clean(caret.lineText), 'the new item').toBe(want);
          const before = clean(caret.lineText.slice(0, caret.column));
          expect(before, 'the caret after the word').toBe(`      - ${WORD}`);
        });
      }
    }
  }
}

// The cause (#2331): a space typed at the end of an item's text and then Return moves the space
// into the new item, whose text then starts with it. Typing there must go forwards, in every kind
// of list, nested or in a quote, in every view, with Track Changes on and off, and beside another
// person's mark.

const LEDGER = `

<!-- redlines
version: 1
people:
  bo: {name: Bo Chen}
marks:
  b7kq: {by: bo, at: 2026-12-20T10:00Z}
-->
`;

const KINDS = [
  ['bullets', ['- ', '- ', '- ']],
  ['numbers', ['1. ', '2. ', '3. ']],
  ['tasks', ['- [ ] ', '- [ ] ', '- [ ] ']],
] as const;

const PLACES = [
  ['flat', '', ''],
  ['nested', '- Lamps\n', '  '],
  ['in a quote', '', '> '],
] as const;

function shape(kind: readonly string[], head: string, lead: string, bo: boolean): string {
  const here = bo ? 'words <!--ins b7kq-->here<!--/b7kq-->' : 'words here';
  return (
    `${head}${lead}${kind[0]}one\n${lead}${kind[1]}two ${here}\n${lead}${kind[2]}three\n` +
    (bo ? LEDGER : '')
  );
}

for (const [kindName, kind] of KINDS) {
  for (const [placeName, head, lead] of PLACES) {
    for (const view of ['clean', 'redlines', 'raw'] as const satisfies readonly ViewName[]) {
      // Plain is read-only while Track Changes is on.
      for (const tracking of view === 'raw' ? [false] : [false, true]) {
        for (const bo of [false, true]) {
          test(`a word typed after a space and Return reads forwards: ${kindName}, ${placeName}, ${view}, Track Changes ${tracking ? 'on' : 'off'}${bo ? ', beside Bo’s insertion' : ''} (#2331)`, async ({
            start,
          }) => {
            const j = await start({ doc: shape(kind, head, lead, bo), tracking, view });
            await j.caretAfter('two');
            await j.type(' ');
            await j.press('Enter');
            await j.type('Click');
            const caret = await j.caret();
            const line = clean(caret.lineText);
            expect(line, 'the new item').toMatch(
              /^(?:> | {2})?(?:- |\d\. |- \[ \] )Click words here$/,
            );
            expect(
              clean(caret.lineText.slice(0, caret.column)),
              'the caret after the word',
            ).toMatch(/Click$/);
          });
        }
      }
    }
  }
}
