// Delete in fenced code that starts a nested item of a loose list, Track Changes on (#2424). The
// code is written as a replacement whose closer stands alone on the line under the closing fence,
// an HTML block that draws nothing. micromark writes the item's end right after the code where
// nothing follows it (`</pre></li>`) and on a line of its own after that block (`</pre>\n</li>`):
// the same reading, which the oracle took for another one.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound, readAs, readsAsNewest } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';

const ROWS: [string, string][] = [
  ['a nested loose item', '- top\n  - ```\n    let a = 1;\n    ```\n\n  - [ ] amp; text\n'],
  [
    'with Bo’s replacement further on',
    '- top\n  - ```\n    let a = 1;\n    ```\n\n  - `b` <!--sub k3x9 old="was"-->is<!--/k3x9-->\n\n  - word text\n',
  ],
  [
    'CRLF, with Bo’s insertion further on',
    '- top\r\n  * ```\r\n    let a = 1;\r\n    ```\r\n\r\n  * b<!--ins k3x9-->q<!--/k3x9-->\r\n\r\n  * b_c text\r\n',
  ],
];

describe('Delete in the code of a nested loose item (#2424)', () => {
  for (const [name, body] of ROWS) {
    it(`${name}: reads as its newest view in every order`, () => {
      const doc = file(body, { k3x9: 'bo' });
      const at = doc.indexOf('let');
      const { changes } = trackedEdits(
        doc,
        [{ from: at, to: at + 1, insert: '' }],
        context(ada, ['n8fx']),
      );
      const after = applyChanges(doc, changes);
      expect(readsAsNewest(after)).toBe(true);
      expectSound(name, after);
    });
  }

  it('reads a line break between a block’s end and its item’s end as none', () => {
    expect(readAs('- top\n  - ```\n    a\n    ```\n    <!--x-->\n\n  - b\n')).toBe(
      readAs('- top\n  - ```\n    a\n    ```\n\n  - b\n'),
    );
    expect(readAs('- a\n\n  b\n')).not.toBe(readAs('- a\n  b\n'));
    // Inside a raw `<pre>` that runs to the item's end, the line break is the block's text.
    expect(readAs('> - b\n> - <pre>\n>   x</p>\n')).not.toBe(
      readAs('> - b\n> - <pre>\n>   x</p>\n>\n'),
    );
    expect(readAs('> - b\n> - x\n')).toBe(readAs('> - b\n> - x\n>\n'));
    // Every way a raw block opens: by name, whatever follows it, in any case (#2441's review).
    const RAW: [string, string][] = [
      ['- b\n- <pre/>\n  x</p>\n', '  <!--x-->\n'],
      ['> - b\n> - <pre\n>   class="a">x</p>\n', '>\n'],
      ['> - b\n> - <pre\tclass="a">\n>   x</p>\n', '>\n'],
      ['- b\n- <listing>\n  x</p>\n', '  <!--x-->\n'],
      ['- b\n- <xmp>\n  x</p>\n', '  <!--x-->\n'],
      ['> - b\n> - <PRE title="a>b">\n>   x</p>\n', '>\n'],
      ['> - b\n> - <pre>a</pre >\n> - <pre>\n>   x</p>\n', '>\n'],
    ];
    for (const [file, more] of RAW) expect(readAs(file), file).not.toBe(readAs(file + more));
    // A `<pre>` in a `<pre>`, and a `</pre>` that is text inside raw text in a `<pre>` (round 3).
    const nested: [string, string][] = [
      [
        '- <pre>\n  <pre>a</pre>\n  x</p>\n- b\n',
        '- <pre>\n  <pre>a</pre>\n  x</p>\n  <!--x-->\n- b\n',
      ],
      [
        '- <pre><script></pre></script>\n  x</p>\n- b\n',
        '- <pre><script></pre></script>\n  x</p>\n  <!--x-->\n- b\n',
      ],
      [
        '- <pre><textarea></pre></textarea>\n  x</p>\n- b\n',
        '- <pre><textarea></pre></textarea>\n  x</p>\n  <!--x-->\n- b\n',
      ],
    ];
    for (const [a, b] of nested) expect(readAs(a), a).not.toBe(readAs(b));
    // A raw block closed (`</PRE >`) before the item ends is no longer open.
    expect(readAs('- b\n- <pre>x</PRE >\n\n  ```\n  a\n  ```\n  <!--x-->\n\n- c\n')).toBe(
      readAs('- b\n- <pre>x</PRE >\n\n  ```\n  a\n  ```\n\n- c\n'),
    );
  });
});
