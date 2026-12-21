// #1961: Return twice at the end of a `*` list's last item, with Track Changes on, then a letter. The
// letter is a paragraph under the list, written as one insertion at the end of the last item, whose
// Return's break is a split: never a replacement of the whole list with the caret in front of its
// last bullet.

import { expect, test } from '../src/journey.ts';

test.describe('Return twice at the end of a list @blocks', () => {
  for (const [name, doc] of [
    ['star', '* one\n* two\n'],
    ['star-intro', 'Intro.\n\n* one\n* [ ] two\n'],
    ['star-quote', '> * one\n> * two\n'],
    ['dash', '- one\n- two\n'],
  ] as const) {
    for (const tracking of [true, false]) {
      const kind = tracking ? 'tracked' : 'plain';
      test(`${name}: a paragraph under the list, Track Changes ${tracking ? 'on' : 'off'} (#1961)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines' });
        await j.page.evaluate((doc) => window.__redlines!.editor.setDoc(doc), doc);
        if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
        const file = () => j.page.evaluate(() => window.__redlines!.editor.getDoc());
        await j.caretAfter('two');
        await j.press('Enter');
        await j.settle();
        await j.press('Enter');
        await j.settle();
        // The paragraph the second Return opens is the editor's until it is typed in.
        const opened = await j.cmText();
        await j.type('x');
        await j.settle();
        await j.shotWithCaret(`list-end-return-${name}-${kind}`);
        const text = await file();
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('raw'));
        await j.settle();
        await j.shot(`list-end-return-${name}-${kind}-file`);
        const lines = doc.trimEnd();
        const quoted = lines.startsWith('>');
        const open = quoted ? '\n>\n>' : '\n\n';
        if (tracking) {
          const escaped = lines.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          expect(
            text.split('\n\n<!-- redlines')[0],
            'one insertion at the end of the list',
          ).toMatch(
            new RegExp(`^${escaped}<!--ins (\\w+)--><!--split \\w+-->${open}x<!--/\\1-->$`),
          );
        } else {
          // With Track Changes off the paragraph's line in a quote is `> `, as the quote writes it.
          expect(text, 'a paragraph under the list').toBe(
            `${lines}${quoted ? '\n>\n> ' : open}x\n`,
          );
        }
        // Backspace takes back exactly the letter: the text as the two Returns left it, the empty
        // paragraph open under the list, byte for byte.
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('redlines'));
        await j.settle();
        await j.press('Backspace');
        await j.settle();
        // The split's id is drawn again: the take-back rejects the insertion and types the Return's
        // breaks again (#1826), on every list.
        const ids = (text: string) =>
          text
            .replace(/(<!--(?:split |ins |\/))[a-z0-9]{4}/g, '$1id')
            .replace(/^ {2}[a-z0-9]{4}:/gm, '  id:');
        expect(ids(await j.cmText()), 'Backspace takes the letter back').toBe(ids(opened));
      });
    }
  }
});
