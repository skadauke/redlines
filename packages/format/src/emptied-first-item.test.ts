// The first item of a list right under a line of text, emptied by a tracked deletion (#1509).
// Markdown has no empty item there: an empty bullet is the setext underline of the text above
// (`- Alpha⏎  - ` is `<h2>Alpha</h2>`), and an empty number is more of its text. A deletion that
// empties such an item takes the item, with the line break in front of it, whatever deleted the
// text before it (a selection, one character at a time); and a deletion that leaves a decision
// emptying it, where the file reads an item and the newest view none, is widened to its unit.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { EditContext } from './types.ts';
import { newestView } from './views.ts';

/** The file after `who` deletes `word`, the first match in the body after `from`. */
function deleted(text: string, word: string, ctx: EditContext = context(bo, ['bbbb']), from = 0) {
  const at = text.indexOf(word, from);
  expect(at, word).toBeGreaterThanOrEqual(0);
  const edit = { from: at, to: at + word.length, insert: '' };
  return applyChanges(text, trackedEdits(text, [edit], ctx).changes);
}

describe('a deletion that empties the first item under a line of text (#1509)', () => {
  const rows: [label: string, body: string, newest: string][] = [
    [
      'the Test Drive section',
      '## Outdent\n\n- Alpha\n  - Gamma\n\n## Owners',
      '## Outdent\n\n- Alpha\n\n## Owners',
    ],
    ['an item of the outer list after it', '- Alpha\n  - Gamma\n- Beta', '- Alpha\n- Beta'],
    ['a numbered first child', '1. Alpha\n   1. Gamma\n2. Beta', '1. Alpha\n2. Beta'],
    ['a numbered child of a bullet', '- Alpha\n  1. Gamma\n- Beta', '- Alpha\n- Beta'],
    ['in a quote', '> - Alpha\n>   - Gamma\n> - Beta', '> - Alpha\n> - Beta'],
    ['an item of its own under it', '- Alpha\n  - Gamma\n    - Delta', '- Alpha\n    - Delta'],
    ['the first item under a paragraph', 'Intro.\n- Gamma\n\nAfter.', 'Intro.\n\nAfter.'],
  ];
  for (const [label, body, newest] of rows) {
    it(`${label}: selected`, () => {
      const out = deleted(file(body), 'Gamma');
      expect(newestView(out).text.trimEnd()).toBe(newest);
      expectSound(label, out);
    });
    it(`${label}: one character, then the rest`, () => {
      let text = deleted(file(body), 'G', context(ada, ['k3x9']));
      text = deleted(text, 'amma', context(ada, ['m2bd']));
      expect(newestView(text).text.trimEnd()).toBe(newest);
      expectSound(label, text);
    });
  }

  it('a CRLF file', () => {
    const out = deleted(file('- Alpha\r\n  - Gamma\r\n- Beta'), 'Gamma');
    expect(bodyOf(out).trimEnd()).toBe('- Alpha<!--del bbbb \\n  - Gamma-->\r\n- Beta');
    expectSound('crlf', out);
  });

  it("another person's insertion in the text above", () => {
    let text = file('- Alpha\n  - Gamma\n- Beta');
    const at = text.indexOf('Alpha') + 5;
    text = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at, insert: ' x' }], context(ada, ['k3x9'])).changes,
    );
    const out = deleted(text, 'Gamma');
    expect(newestView(out).text.trimEnd()).toBe('- Alpha x\n- Beta');
    expectSound('beside', out);
  });

  it('an item that holds more than the deleted text keeps it (#1510)', () => {
    for (const [body, newest] of [
      // A second line of its text.
      ['- Alpha\n  - Gamma\n    more\n- Beta', '- Alpha\n  - more\n- Beta'],
      // A paragraph after a blank line, which comes up to the marker.
      ['- Alpha\n  - Gamma\n\n    Three.', '- Alpha\n  - Three.'],
    ] as const) {
      const out = deleted(file(body), 'Gamma');
      expect(newestView(out).text.trimEnd(), body).toBe(newest);
      expectSound(body, out);
    }
  });

  it('an empty item under a heading stays, which Markdown holds', () => {
    const out = deleted(file('## Head\n- Gamma\n- Beta'), 'Gamma');
    expectSound('heading', out);
    expect(newestView(out).text.trimEnd()).toBe('## Head\n- Beta');
  });
});

describe('a deletion that leaves a decision emptying the item (#1509)', () => {
  // Tab on `two`, `new ` typed, then `two` deleted (the review of #1503): rejecting the insertion
  // alone would leave the item empty under `one`, which the file reads as an item and the newest
  // view as the underline of `one`. The change is written as a replacement of its unit.
  const body =
    '- one\n  - <!--fmt zbb9 was=indent=0-->\n    <!--ins zcb9-->\n    new <!--/zcb9--><!--del zdb9 tw-->o<!--/zbb9-->\n- three';
  for (const [who, by] of [
    ['her own insertion', 'ada'],
    ["another person's insertion", 'bo'],
  ] as const) {
    it(`beside ${who}`, () => {
      const text = file(body, { zbb9: 'ada', zcb9: by, zdb9: 'ada' });
      const at = text.indexOf('-->o') + 3;
      const out = deleted(text, 'o', context(ada, ['k3x9']), at);
      expect(newestView(out).text.trimEnd()).toBe('- one\n  - new \n- three');
      expectSound(who, out);
    });
  }

  for (const eol of ['\n', '\r\n']) {
    it(`another person's insertion after the text, deleted in two steps (${JSON.stringify(eol)})`, () => {
      let text = file('1. Alpha\n   * Gamma').replace(/\n/g, eol);
      const end = text.indexOf('Gamma') + 5;
      const typed = { from: end, to: end, insert: ' zz' };
      text = applyChanges(text, trackedEdits(text, [typed], context(bo, ['bbbb'])).changes);
      text = deleted(text, 'G', context(ada, ['k3x9']));
      const out = deleted(text, 'amma', context(ada, ['kzzz']));
      expect(newestView(out).text.replace(/\r/g, '').trimEnd()).toBe('1. Alpha\n   *  zz');
      expectSound('two steps', out);
    });
  }

  it('in a longer file, with marks in other blocks', () => {
    // The block of the list is read on its own: the marks of the paragraphs around it are in the
    // ledger only.
    const text = file(
      `Intro <!--ins cccc-->x<!--/cccc-->.\n\n${body}\n\nAfter <!--del dddd y-->.`,
      { zbb9: 'ada', zcb9: 'ada', zdb9: 'ada', cccc: 'bo', dddd: 'bo' },
    );
    const at = text.indexOf('-->o') + 3;
    const out = deleted(text, 'o', context(ada, ['k3x9']), at);
    expect(newestView(out).text).toContain('- one\n  - new \n- three');
    expectSound('longer', out);
  });
});
