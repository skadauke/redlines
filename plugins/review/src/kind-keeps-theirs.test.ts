// @vitest-environment happy-dom
// #2252: a change of kind that keeps another person's change a change of its own is two changes in
// the review: the review bar counts both, each has its own card, and Ada's card says nothing of
// Bo's change (it holds none), where a replacement that took his change in says it holds it.
import { activateHover } from '@codemirror/view';
import { describe, expect, it, afterEach } from 'vitest';
import type { Editor } from '@redlines/editor';
import { encodePayload, parse } from '@redlines/format';
import { file, mount, PEOPLE, unmountAll } from './test-helpers.ts';
import { heldLineOf } from './shared.ts';

afterEach(unmountAll);

const LEDGER = [
  ...PEOPLE,
  'marks:',
  '  m7w2: {by: ada, at: 2026-12-21T10:00Z}',
  '  k3x9: {by: bo, at: 2026-12-21T09:00Z}',
];
const bar = (editor: Editor) => editor.view.dom.querySelector<HTMLElement>('.rl-review-panel');
const count = (editor: Editor) => bar(editor)?.querySelector('.rl-bar-count')?.textContent;
const what = (editor: Editor) =>
  editor.view.dom.querySelector('.rl-card')?.querySelector('.rl-card-what')?.textContent;

describe('a change of kind beside Bo’s change in the review (#2252)', () => {
  const body =
    'Above.\n\n<!--fmt m7w2 was=p-->\n\n## a1 one <!--ins k3x9-->Z<!--/k3x9--> three.<!--/m7w2-->\n\nBelow.';
  const doc = file(body, LEDGER);

  it('counts two changes, and gives each its own card', () => {
    const { editor, review } = mount(doc);
    review.openBar();
    expect(count(editor)).toBe('2 changes');
    activateHover(editor.view, doc.indexOf('Z'), 1);
    expect(what(editor)).toBe('Inserted “Z”');
  });

  it('says nothing of Bo’s change on Ada’s card; a replacement that holds it says so', () => {
    const { editor } = mount(doc);
    const ctx = { editor, author: { handle: 'ada', name: 'Ada Lovelace' } } as never;
    const parsed = parse(doc);
    const ada = parsed.marks.filter((mark) => mark.id === 'm7w2');
    expect(heldLineOf(ctx, parsed, ada)).toBe('');
    const old = 'a1 one <!--ins k3x9-->Z<!--/k3x9--> three.';
    const folded = file(
      `Above.\n\n<!--sub m7w2 ${encodePayload(old)}-->\n\n## a1 one Z three.<!--/m7w2-->\n\nBelow.`,
      LEDGER,
    );
    const held = parse(folded);
    expect(
      heldLineOf(
        ctx,
        held,
        held.marks.filter((mark) => mark.id === 'm7w2'),
      ),
    ).toBe('Also holds 1 pending change by Bo Chen');
  });
});
