// @vitest-environment happy-dom
// An empty item right under the text of an item, in the file (`  - t⏎    - ‸`): the editor reads an
// empty item at depth 3, and Markdown the setext underline of `t` (#1652). With Track Changes on,
// a word typed in it was refused ("A line that is only Markdown syntax takes no change."). It is
// written as the item's line typed again after `t`, in a replacement of the unit that holds both,
// which reads alike in every order of decisions.
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe('typing in an empty item the file reads as an underline (#1652)', () => {
  scriptRows([
    {
      name: 'a word, Track Changes on',
      doc: '- o⏎  - t⏎    - ‸⏎- z',
      keys: [{ type: 'x' }],
      tc: true,
      expect: { newest: '- o⏎  - t⏎    - x⏎- z', original: '- o⏎  - t⏎    - ⏎- z' },
    },
    {
      name: 'a word, Track Changes off',
      doc: '- o⏎  - t⏎    - ‸⏎- z',
      keys: [{ type: 'x' }],
      tc: false,
      expect: { file: '- o⏎  - t⏎    - x⏎- z' },
    },
  ]);
});
