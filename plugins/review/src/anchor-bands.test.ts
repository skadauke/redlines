// @vitest-environment happy-dom
// The tint of a selected note's anchor is a band over the text of each line (#1570): over list
// items it began at each line's start and was a darker box over the indent and the marker, beside
// the lighter one of the comment's own tint.
import { afterEach, describe, expect, it } from 'vitest';
import { file, mount, PEOPLE, thread, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

const doc = file(
  'A paragraph.\n\n- OpenClaw<!--cmt c2dk-->\n  - Connection worked!\n  - Another item<!--/c2dk-->\n  - After it',
  [...PEOPLE, 'comments:', ...thread('c2dk', 'bo', 'Is this the default?')],
);

describe('the tint of a selected note’s anchor over list items', () => {
  it('is a band over the text of each line, and none over an indent or a marker', () => {
    const { editor } = mount(doc);
    // The caret inside the second item selects the comment's note.
    const at = editor.view.state.doc.toString().indexOf('Connection') + 3;
    editor.view.dispatch({ selection: { anchor: at } });
    const bands = [...editor.view.dom.querySelectorAll('.rl-anchor')].map(
      (band) => band.textContent ?? '',
    );
    expect(bands.length, 'the anchor is tinted').toBeGreaterThan(0);
    for (const band of bands) {
      expect(band).not.toMatch(/^(?:[ \t]|(?:[-*+]|\d+[.)])[ \t])/);
    }
    expect(bands.some((band) => band.includes('Connection worked!'))).toBe(true);
    expect(bands.some((band) => band.includes('Another item'))).toBe(true);
  });
});
