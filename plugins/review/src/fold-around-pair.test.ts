// @vitest-environment happy-dom
// A deletion of a line's first word in front of another person's closer is written as a pair (#2472):
// the line break and the word deleted inside their text, and a split after their closer. The two
// are one suggestion: decided alone, either would leave a line that reads as neither the old text
// nor the new, so the review bar and a card decide them together.
import { currentChange, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { applyChanges, parse, suggestionOf, trackedEdits } from '@redlines/format';
import { randomIds } from '../../../packages/format/src/test-helpers.ts';
import { button, file, mount, PEOPLE, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

const bo = { handle: 'bo', name: 'Bo Chen' };
const BODY = '- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n- third';
const DOC = file(BODY, [...PEOPLE, 'marks:', '  n8fx: {by: ada, at: 2026-10-31T09:30Z}']);

/** Bo deletes `bee`, written by the format. */
function written(): string {
  const at = DOC.indexOf('bee');
  const { changes } = trackedEdits(DOC, [{ from: at, to: at + 3, insert: '' }], {
    author: bo,
    time: '2026-11-01T10:00Z',
    random: randomIds('p2bd', 'g4tz', 'k3x7', 'k3x8', 'k3xa'),
  });
  return applyChanges(DOC, changes);
}

const body = (text: string) => text.slice(0, parse(text).ledgerRange?.from ?? text.length);
const bar = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-review-panel')!;

describe('the pair written around another person’s closer (#2472)', () => {
  it('is one suggestion: its deletion and its split share a group', () => {
    const after = written();
    const pair = parse(after).marks.filter((mark) => mark.entry.by === 'bo');
    expect(pair.map((mark) => mark.kind).toSorted()).toEqual(['del', 'split']);
    expect(pair[0]!.entry.group).toBeDefined();
    expect(pair[1]!.entry.group).toBe(pair[0]!.entry.group);
    for (const mark of pair)
      expect(suggestionOf(parse(after), mark.id).toSorted()).toEqual(
        pair.map((m) => m.id).toSorted(),
      );
  });

  for (const how of ['Reject', 'Accept'] as const)
    it(`is decided whole by the review bar’s ${how}`, () => {
      const after = written();
      const { editor, review } = mount(after, { real: true });
      review.startReview();
      // The review stops at Cy's insertion or Bo's pair; on to the pair.
      const pairIds = parse(after)
        .marks.filter((mark) => mark.entry.by === 'bo')
        .map((mark) => mark.id)
        .toSorted();
      for (let n = 0; n < 3; n++) {
        const ids = [...(editor.view.state.field(currentChange)?.ids ?? [])].toSorted();
        if (ids.join() === pairIds.join()) break;
        review.next();
      }
      expect([...(editor.view.state.field(currentChange)?.ids ?? [])].toSorted()).toEqual(pairIds);
      button(bar(editor), how).click();
      const now = editor.getDoc();
      const left = parse(now).marks.map((mark) => mark.id);
      expect(left).toEqual(['n8fx']);
      expect(body(now)).toBe(
        how === 'Reject' ? body(DOC) : '- a <!--ins n8fx-->is<!--/n8fx-->\n-  cat\n- third\n\n',
      );
    });
});
