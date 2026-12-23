// #2342, build 25's Test Drive, step 4.6 (the owner's decision on #1876): two list items and the
// sentence after them, copied and pasted into a new item in the middle of another list. The pasted
// block stays together: the items go in as items, the sentence comes right after the last of them
// as a paragraph of its own, and the items that were below the caret go on after it as a list. The
// same with Track Changes on and off, and one ⌘Z takes it all back.

import { expect, test } from '../src/journey.ts';

const DOC = `## Crew

- Pier crew
  - Ines, evening shift
    - Lamp oil
    - Spare wicks
  - Joao, morning shift
- Harbor office
- Visitors

To order, from the shed list:

- Glass chimneys
- Cotton wicks
- Two cans of oil

Order them by Friday.
`;

const COPIED = '- Cotton wicks\n- Two cans of oil\n\nOrder them by Friday.';

const WANT = `- Harbor office
- Cotton wicks
- Two cans of oil

Order them by Friday.

- Visitors

To order, from the shed list:`;

const newest = (text: string) => text.split('<!-- redlines')[0]!.replace(/<!--[^]*?-->/g, '');

test.describe('a sentence pasted with its bullets stays right after them (#2342) @lists', () => {
  for (const tracking of [false, true]) {
    test(`Return at the end of an item and a paste, Track Changes ${tracking ? 'on' : 'off'}`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking, view: 'redlines' });
      await j.caretAfter('Harbor office');
      await j.press('Enter');
      await j.paste(COPIED);
      await j.shotWithCaret(`paste-sentence-${tracking ? 'tracked' : 'untracked'}`);
      expect(
        newest(await j.text()),
        'the sentence between the pasted items and Visitors',
      ).toContain(WANT);
      expect((await j.caret()).lineText.replace(/<!--[^]*?-->/g, '')).toBe('- Two cans of oil');
      // One ⌘Z takes the whole paste back: the crew list holds nothing of it, and the shed list
      // below, which it was copied from, is as it was.
      await j.press('Meta+z');
      const back = newest(await j.text());
      const crew = back.slice(0, back.indexOf('To order'));
      expect(crew).not.toContain('Cotton');
      expect(crew).not.toContain('Friday');
      // (The blank line in front of the list of changes at the file's end, with Track Changes on, aside.)
      expect(back.slice(back.indexOf('To order')).trimEnd()).toBe(
        DOC.slice(DOC.indexOf('To order')).trimEnd(),
      );
    });
  }
});
