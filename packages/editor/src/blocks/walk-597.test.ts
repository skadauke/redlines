// @vitest-environment happy-dom
// Walk seed 597 of the deep run at `REDLINES_FUZZ=600` (#1321), the walks of Tab over lists side by
// side: Return before a soft line break in an item, Tab, Return at the start of the item, Shift-Tab,
// with Track Changes on. Tab wrote the list's replacement, the author's own substitution; Shift-Tab
// in its new text wrote another replacement inside it, of the empty item and the item, and an order
// of decisions read `* plan* ` where the others read `* plan` (rejecting the split joined the empty
// item's bullet to the text). The new text of your own substitution is typed text, as your own
// insertion is (format §2.6, "Your own pending changes don't count"): a block change there edits it.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe("walk seed 597: Tab and Shift-Tab in the new text of the author's own substitution", () => {
  scriptRows([
    {
      name: 'Shift-Tab edits the new text, with the split and the empty item above',
      doc: '<sub * plan⏎  delta>⏎* plan<split>⏎⏎  * ⏎  * ‸delta</sub>',
      keys: ['Shift-Tab'],
      tc: true,
      expect: { file: '<sub * plan⏎  delta>⏎* plan<split>⏎⏎  * ⏎* delta</sub>' },
    },
    {
      // A pending change to a line break was in the way: the text is all the author's own.
      name: 'Shift-Tab right under the first item, no longer refused',
      doc: '<sub * plan⏎  delta>⏎* plan⏎  * ‸delta</sub>',
      keys: ['Shift-Tab'],
      tc: true,
      expect: { file: '<sub * plan⏎  delta>⏎* plan⏎* delta</sub>' },
    },
    {
      name: 'Shift-Tab under a sibling edits it in place, with no replacement inside',
      doc: '<sub * plan⏎  delta>⏎* plan⏎  * gamma⏎  * ‸delta</sub>',
      keys: ['Shift-Tab'],
      tc: true,
      expect: { file: '<sub * plan⏎  delta>⏎* plan⏎  * gamma⏎* delta</sub>' },
    },
    {
      name: 'the walk',
      doc: '* plan‸⏎  delta',
      keys: ['Enter', 'Tab', 'Enter', 'Shift-Tab'],
      tc: true,
      expect: {},
    },
    {
      name: "the walk's own keys, with the list and paragraphs around it",
      doc: 'plan delta delta⏎⏎* code plan‸⏎  ship delta⏎* note beta⏎  review plan⏎⏎review plan beta',
      keys: ['Tab', 'Enter', 'Tab', 'Enter', 'Shift-Tab'],
      tc: true,
      expect: { refusal: "The first item of a list can't be indented: there is no item to put it under." },
    },
  ]);
});
