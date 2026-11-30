// @vitest-environment happy-dom
// Tab and Shift-Tab on an item whose text has a bare marker's line under it (#1566, build 23's Test
// Drive). `- And if⏎  -` is, to Markdown, an item whose text is a heading: the `-` is a setext
// underline. Tab was refused, "A marker can't go at the end of this line", with Track Changes off
// too, where the indentation is all the edit writes. Now it is indented with its underline, and
// with Track Changes on the list is replaced (format §3.12), as the file and the view read alike.
import { describe } from 'vitest';
import { type Script, scriptRows } from './script.ts';

/** At the end of the file, with Track Changes on, the replacement's closer stands on a line of its
 * own after a blank line (a closer after the underline would make it text): the newest view ends in
 * those line breaks, which draw nothing. */
const both = (
  name: string,
  doc: string,
  key: 'Tab' | 'Shift-Tab',
  newest: string,
  tracked = newest,
): Script[] => [
  { name: `${name}, Track Changes off`, doc, keys: [key], tc: false, expect: { file: newest } },
  { name: `${name}, Track Changes on`, doc, keys: [key], tc: true, expect: { newest: tracked } },
];

describe('Tab on an item whose text is underlined by a bare marker', () => {
  scriptRows([
    ...both(
      'Tab under a nested item',
      '- a⏎  - b⏎- ‸And if⏎  -⏎- Other',
      'Tab',
      '- a⏎  - b⏎  - And if⏎    -⏎- Other',
    ),
    ...both(
      'Tab, the last item',
      '- a⏎- ‸And if⏎  -',
      'Tab',
      '- a⏎  - And if⏎    -',
      '- a⏎  - And if⏎    -⏎⏎',
    ),
    ...both(
      'Shift-Tab',
      '- a⏎  - ‸And if⏎    -',
      'Shift-Tab',
      '- a⏎- And if⏎  -',
      '- a⏎- And if⏎  -⏎⏎',
    ),
  ]);
});
