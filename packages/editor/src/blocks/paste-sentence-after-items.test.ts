// @vitest-environment happy-dom
// A sentence pasted with the bullets above it goes right after them (#2342, the owner's decision
// on #1876, build 25's Test Drive, step 4.6): the pasted block stays together. The items go in as
// items, the sentence comes right after the last of them as a paragraph of its own, outside the
// list, and the items that were below the caret go on after it as a list. The same with Track
// Changes on and off, and one ⌘Z takes it all back. With Track Changes on, where splitting the list
// has no fine form, the list's replacement is written; where that would write another person's
// change again, the sentence goes after the whole list, as before, and nothing of his is touched.

import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';
import { newestView } from '@redlines/format';
import { checkInvariants, notation, runScript } from './script.ts';

const CREW =
  '## Crew⏎⏎- Pier crew⏎  - Ines, evening shift⏎    - Lamp oil⏎    - Spare wicks⏎  - Joao, morning shift⏎- Harbor office‸⏎- Visitors⏎⏎To order, from the shed list:⏎';

/** What the Test Drive's selection copies: from "Cotton wicks" to the end of the sentence, the
 * item's marker with it, as a copy from an item's first letter past its line takes it (#1360). */
const COPIED = '- Cotton wicks\n- Two cans of oil\n\nOrder them by Friday.';

const html = (markdown: string) =>
  micromark(markdown, {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });

describe('the Test Drive selection: Return at the end of an item, then the paste (#2342)', () => {
  for (const tc of [false, true]) {
    it(`the sentence right after the pasted items, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({
        name: 'crew',
        doc: CREW,
        keys: ['Enter', { paste: COPIED }],
        tc,
        expect: {},
      });
      const newest = notation(newestView(result.file).text);
      expect(newest).toBe(
        '## Crew⏎⏎- Pier crew⏎  - Ines, evening shift⏎    - Lamp oil⏎    - Spare wicks⏎  - Joao, morning shift⏎- Harbor office⏎- Cotton wicks⏎- Two cans of oil⏎⏎Order them by Friday.⏎⏎- Visitors⏎⏎To order, from the shed list:⏎',
      );
      // The sentence is a paragraph of its own, and both lists stay tight.
      const read = html(newestView(result.file).text);
      expect(read).toContain('<p>Order them by Friday.</p>');
      expect(read).not.toMatch(/<li>\s*<p>/);
      // The caret stays after the last pasted item.
      expect(result.caret.replace(/<[^>]*>/g, '')).toContain('Two cans of oil‸');
      checkInvariants(result);
    });

    it(`one ⌘Z takes the paste back, Track Changes ${tc ? 'on' : 'off'}`, () => {
      const result = runScript({
        name: 'crew undo',
        doc: CREW,
        keys: ['Enter', { paste: COPIED }, 'Mod-z'],
        tc,
        expect: {},
      });
      const newest = notation(newestView(result.file).text);
      expect(newest).not.toContain('Cotton');
      expect(newest).not.toContain('Friday');
      checkInvariants(result);
    });
  }
});

describe("with Track Changes on, beside another person's change: never written again (#2342)", () => {
  const rows = [
    // Splitting the list at the start of an item has no fine form: the list's replacement would
    // hold his insertion, so the sentence goes after the whole list.
    { doc: '- one<ins>bob</ins>⏎- ‸two⏎', paste: '- pqa⏎- pqb⏎⏎pqc' },
    { doc: '- one⏎- t‸wo⏎- three<del zz>⏎', paste: '- pqa⏎- pqb⏎⏎pqc' },
    // A fine form: right after the items, beside his change.
    { doc: '- one<ins>bob</ins>⏎- ‸⏎- three⏎', paste: '- pqa⏎- pqb⏎⏎pqc' },
  ];
  for (const row of rows) {
    it(row.doc, () => {
      const result = runScript({
        name: row.doc,
        doc: row.doc,
        keys: [{ paste: row.paste.replaceAll('⏎', '\n') }],
        tc: true,
        others: 'bo',
        expect: {},
      });
      // His marks are as they were: none of them inside a change of Ada's.
      expect(result.file).not.toMatch(/<!--sub [a-z0-9]+-->[^]*?<!--(?:ins|del) [a-z0-9]+-->/);
      const newest = newestView(result.file).text;
      expect(newest).toContain('pqa\n- pqb');
      expect(newest).toContain('\n\npqc');
      checkInvariants(result);
    });
  }
});
