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
import { acceptAll, applyChanges, newestView } from '@redlines/format';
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

// The review of #2395: each row failed at its first head.
describe('the review of #2395', () => {
  const run = (doc: string, paste: string, tc: boolean, others?: 'bo') =>
    runScript({
      name: doc,
      doc,
      keys: [{ paste: paste.replaceAll('⏎', '\n') }],
      tc,
      ...(others ? { others } : {}),
      expect: {},
    });
  const CODE = '- pqa⏎⏎```⏎pqk⏎```';
  const SENTENCE = '- pqa⏎- pqb⏎⏎pqc';

  // 1. Track Changes off, Bo's insertion round the caret's item: never a refusal where the base
  // wrote soundly; the code or the sentence goes where it reads right, else after the list.
  for (const doc of [
    '- one<ins>⏎- two‸⏎- three</ins>⏎',
    '1. one<ins>⏎2. two‸⏎3. three</ins>⏎',
    '- [ ] one<ins>⏎- [ ] two‸⏎- [ ] three</ins>⏎',
    '> - one<ins>⏎> - two‸⏎> - three</ins>⏎',
  ]) {
    for (const paste of [CODE, SENTENCE]) {
      it(`1. Track Changes off: ${doc} ← ${paste}`, () => {
        const result = run(doc, paste, false, 'bo');
        expect(result.refusals).toEqual([]);
        expect(newestView(result.file).text).toContain('pq');
        checkInvariants(result);
      });
    }
  }

  // 2. The list after the sentence goes on from the last pasted number.
  for (const [doc, next] of [
    ['1. one⏎2. two‸⏎3. three⏎', 5],
    ['1. one⏎2. ‸⏎3. three⏎', 4],
  ] as const) {
    for (const tc of [false, true]) {
      it(`2. ${doc}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const result = run(doc, SENTENCE, tc);
        const newest = newestView(result.file).text;
        expect(newest).toContain(`pqb\n\npqc\n\n${next}. three`);
        expect(html(newest)).toContain(`<ol start="${next}">`);
        checkInvariants(result);
      });
    }
  }

  // 3. Bo's comment over a list in a quote: every order decides what the paste wrote.
  it('3. Bo’s comment over the list, Track Changes on', () => {
    const doc =
      '> - one<!--cmt zb2c-->⏎> - two‸⏎> - three<!--/zb2c-->⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  zb2c:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';
    const result = run(doc, CODE, true);
    expect(result.refusals).toEqual([]);
    checkInvariants(result);
  });

  // 4. Track Changes on writes the same newest text as off, with no replacement of the list where a
  // fine insertion exists, and beside Bo's marks too.
  for (const [doc, others] of [
    ['- one⏎- ‸two⏎- three⏎', undefined],
    ['- one⏎- t‸wo⏎- three⏎', undefined],
    ['1. one⏎2. t‸wo⏎3. three⏎', undefined],
    ['- o⟦ne⏎- tw⟧o⏎- three⏎', undefined],
    ['- one⏎- <ins>bob </ins>t‸wo⏎- three⏎', 'bo'],
    ['- one<ins>bob</ins>⏎- two‸⏎- three⏎', 'bo'],
  ] as const) {
    it(`4. ${doc}: on as off`, () => {
      const on = run(doc, SENTENCE, true, others);
      const off = run(doc, SENTENCE, false, others);
      expect(newestView(on.file).text).toBe(newestView(off.file).text);
      if (!others) expect(on.file).not.toContain('<!--sub');
      checkInvariants(on);
    });
  }

  // 5. Accepting the pasted code gives the Track Changes off file, with no blank line more.
  it('5. code after the items, accepted', () => {
    const doc = '- one⏎- two‸⏎- three⏎';
    const on = run(doc, CODE, true);
    const off = run(doc, CODE, false);
    const accepted = applyChanges(on.file, acceptAll(on.file));
    expect(newestView(accepted).text).toBe(newestView(off.file).text);
    checkInvariants(on);
  });

  // Round 2. Bo's comment on the item below the caret, or in the list: every order decides what the
  // paste wrote, and the list after the sentence reads as a list.
  const COMMENTS =
    '⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  zb2c:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';
  it('6. Bo’s comment on the item below, code after the items, in a quote', () => {
    const doc = '> - one⏎> - two‸⏎> - <!--cmt zb2c-->th<!--/zb2c-->ree' + COMMENTS;
    const result = run(doc, CODE, true);
    expect(result.refusals).toEqual([]);
    expect(newestView(result.file).text).toContain('pqk');
    checkInvariants(result);
  });
  for (const doc of [
    '1. one⏎2. ‸⏎3. <!--cmt zb2c-->th<!--/zb2c-->ree⏎4. four',
    '1. <!--cmt zb2c-->one⏎2. ‸⏎3. th<!--/zb2c-->ree⏎4. four',
  ]) {
    it(`7. tasks into an empty numbered item, Bo’s comment in the list: ${doc}`, () => {
      const result = run(doc + COMMENTS, '- [ ] pqa⏎- [x] pqb⏎⏎pqc', true);
      const newest = newestView(result.file).text;
      expect(html(newest)).toContain('<p>pqc</p>');
      expect(html(newest)).toMatch(/<li>th(?:<!--[^>]*-->)*ree<\/li>/);
      checkInvariants(result);
    });
  }

  // 8. Accepting the pasted code gives the Track Changes off file at an item's start, in its middle,
  // over a selection, nested, and in a numbered list.
  for (const doc of [
    '- one⏎- ‸two⏎- three⏎',
    '- one⏎- t‸wo⏎- three⏎',
    '- o⟦ne⏎- tw⟧o⏎- three⏎',
    '- one⏎  - x‸y⏎- three⏎',
    '1. one⏎2. ‸two⏎3. three⏎',
  ]) {
    it(`8. code after the items, accepted: ${doc}`, () => {
      const on = run(doc, CODE, true);
      const off = run(doc, CODE, false);
      const accepted = applyChanges(on.file, acceptAll(on.file));
      expect(newestView(accepted).text).toBe(newestView(off.file).text);
      checkInvariants(on);
    });
  }
});
