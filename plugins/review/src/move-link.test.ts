// @vitest-environment happy-dom
// A move's link whose partner is gone is ignored (format §3.14): the half that names it is drawn,
// listed and named as the plain insertion or deletion it is, not as a move (#2193, from #2263's
// review). The editor never writes such a link; a file from another tool or a hand edit can hold one.
import { parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { describeChanges } from './cards.ts';
import { file, mount, PEOPLE, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

const BODY = 'One.\n\n<!--del h6nb Two.\\n\\n-->\n\nThree.\n\n<!--ins j7nb-->Two.<!--/j7nb-->';
const entries = (del: string, ins: string) =>
  file(BODY, [
    ...PEOPLE,
    'marks:',
    `  h6nb: {by: bo, at: 2026-10-31T09:30Z${del}}`,
    `  j7nb: {by: bo, at: 2026-10-31T09:30Z${ins}}`,
  ]);

/** Both halves linked to each other, in one group: a move. */
const MOVED = entries(', group: g4tz, move: j7nb', ', group: g4tz, move: h6nb');
/** Each half names a mark that isn't in the file, and no group joins them. */
const DANGLING = entries(', move: x2x2', ', move: z9z9');

describe('a move whose partner is gone (format §3.14)', () => {
  it('a move is drawn as one: a double underline at its new place, one change', () => {
    const { editor } = mount(MOVED);
    editor.setViewMode('redlines');
    expect(editor.view.contentDOM.querySelector('.rl-ins.rl-moved')?.textContent).toContain('Two.');
    expect(
      editor
        .getUiState()
        .changes.map((change) => change.id)
        .sort(),
    ).toEqual(['h6nb', 'j7nb']);
    const read = parse(MOVED);
    expect(describeChanges(read, read.marks)).toBe('Moved block');
  });

  it('is drawn as an insertion, with no double underline', () => {
    const { editor } = mount(DANGLING);
    editor.setViewMode('redlines');
    expect(editor.view.contentDOM.querySelector('.rl-moved')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.rl-ins')?.textContent).toContain('Two.');
  });

  it('is listed as two changes, the deletion too, each decided on its own', () => {
    const { editor } = mount(DANGLING);
    expect(
      editor
        .getUiState()
        .changes.map((change) => change.id)
        .sort(),
    ).toEqual(['h6nb', 'j7nb']);
  });

  it('is not named a moved block', () => {
    const read = parse(DANGLING);
    expect(describeChanges(read, read.marks)).not.toBe('Moved block');
    // Two halves that each name a mark that is there, but not each other, are no move either.
    const crossed = parse(entries(', group: g4tz, move: j7nb', ', group: g4tz, move: x2x2'));
    expect(describeChanges(crossed, crossed.marks)).not.toBe('Moved block');
  });
});
