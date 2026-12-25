// @vitest-environment happy-dom
// Cards stay near their text when there are many (#1377): a block whose cards can't sit within a
// third of a screen of their text has them folded into one badge, in its first author's color,
// which opens them over the page; and a card that had to move has a faint line back to its text.
import type { Editor } from '@redlines/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  button,
  click,
  file,
  frame,
  mount,
  PEOPLE,
  stubHeights,
  stubWidth,
  thread,
  tick,
  unmountAll,
} from './test-helpers.ts';

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
  vi.restoreAllMocks();
  unmountAll();
});

/** The five comments of a paragraph, and one in the next. */
const IDS = ['c2dk', 'c3fm', 'c4gp', 'c5hq', 'c6jr'];
const doc = (ids: string[]) =>
  file(
    `A paragraph, ${ids.map((id, i) => `<!--cmt ${id}-->word${i}<!--/${id}-->`).join(' ')} and more.\n\nA second paragraph with <!--cmt c9nx-->one<!--/c9nx--> comment.`,
    [
      ...PEOPLE,
      'comments:',
      ...ids.flatMap((id, i) => thread(id, i === 0 ? 'bo' : 'ada', `Comment ${i}`)),
      ...thread('c9nx', 'ada', 'The lone one'),
    ],
  );

/**
 * Lays the page out as happy-dom doesn't: the first paragraph's comments are on a line at 100, the
 * second's at 700, and every note is 80 px high. A third of the window's 768 px is 256.
 */
function layOut(editor: Editor): void {
  const second = editor.getDoc().indexOf('\n\nA second');
  vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) =>
    pos < second
      ? { left: 0, right: 5, top: 100, bottom: 120 }
      : { left: 0, right: 5, top: 700, bottom: 720 },
  );
  restore = stubHeights({ 'rl-note': 80 });
}

const noteFor = (editor: Editor, id: string) =>
  editor.view.dom.querySelector<HTMLElement>(`.rl-note[data-note="${id}"]`)!;
const badges = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-badge')];
const links = (editor: Editor) => [...editor.view.dom.querySelectorAll<SVGPathElement>('.rl-link')];
const top = (el: HTMLElement) => parseFloat(el.style.top);
const folded = (el: HTMLElement) => el.classList.contains('rl-note-folded');
const open = (el: HTMLElement) => el.classList.contains('rl-note-open');
const compact = (el: HTMLElement) => el.classList.contains('rl-note-compact');
const caretIn = (editor: Editor, word: string) => {
  const at = editor.getDoc().indexOf(word);
  editor.view.dispatch({ selection: { anchor: at + 2 } });
};
/** The numbers of a path's `d`, in order. */
const numbers = (path: SVGPathElement) =>
  (path.getAttribute('d') ?? '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];

describe('a crowded block’s badge', () => {
  it('folds the cards of a paragraph that can’t sit near its text into one badge', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    // Five cards of 80 px, 8 apart, at one line: the fourth would be 264 px from it.
    expect(badges(editor)).toHaveLength(1);
    const [badge] = badges(editor);
    expect(badge!.textContent).toBe('5');
    expect(badge!.getAttribute('aria-label')).toBe('5 notes, the first by Bo Chen');
    // Level with where the first card would be.
    expect(top(badge!)).toBe(95);
    for (const id of IDS) expect(folded(noteFor(editor, id))).toBe(true);
    // The next paragraph's one comment stays a card, at its text.
    expect(folded(noteFor(editor, 'c9nx'))).toBe(false);
    expect(top(noteFor(editor, 'c9nx'))).toBe(695);
  });

  it('takes the first author’s color, whoever wrote the others', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const colorOf = (el: HTMLElement) =>
      [...el.classList].filter((name) => /^rl-author-/.test(name));
    const first = colorOf(noteFor(editor, 'c2dk'));
    const second = colorOf(noteFor(editor, 'c3fm'));
    expect(first.length).toBeGreaterThan(0);
    expect(first).not.toEqual(second);
    expect(colorOf(badges(editor)[0]!)).toEqual(first);
  });

  it('folds none where the cards sit near their text', async () => {
    const { editor } = mount(doc(IDS.slice(0, 3)));
    layOut(editor);
    await frame();
    // Three cards at one line: 0, 88 and 176 px from it, within 256.
    expect(badges(editor)).toHaveLength(0);
    expect(IDS.slice(0, 3).map((id) => top(noteFor(editor, id)))).toEqual([95, 183, 271]);
    expect(noteFor(editor, 'c2dk').classList).not.toContain('rl-note-folded');
  });

  it('shows the cards over the page while the pointer is on the badge, and not after', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const [badge] = badges(editor);
    badge!.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    expect(IDS.map((id) => open(noteFor(editor, id)))).toEqual([true, true, true, true, true]);
    // Stacked under the badge (95, and 24 high) on a panel with 8 around them, 4 below the badge:
    // 95 + 24 + 4 + 8 = 131, each clear of the one above, and compact as they are at rest.
    expect(IDS.map((id) => top(noteFor(editor, id)))).toEqual([131, 219, 307, 395, 483]);
    // The badge stays where it was, in view and not covered.
    expect(top(badge!)).toBe(95);
    const panel = editor.view.dom.querySelector<HTMLElement>('.rl-badge-panel')!;
    expect(panel.hidden).toBe(false);
    expect(top(panel)).toBe(123);
    // From the first card's top less 8 to the last's bottom plus 8: 123 to 483 + 80 + 8.
    expect(parseFloat(panel.style.height)).toBe(483 + 80 + 8 - 123);
    expect(IDS.map((id) => compact(noteFor(editor, id)))).toEqual([true, true, true, true, true]);
    expect(badge!.getAttribute('aria-expanded')).toBe('true');
    badge!.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(300);
    expect(IDS.map((id) => open(noteFor(editor, id)))).toEqual([false, false, false, false, false]);
    expect(badge!.getAttribute('aria-expanded')).toBe('false');
    expect(editor.view.dom.querySelector<HTMLElement>('.rl-badge-panel')!.hidden).toBe(true);
  });

  it('keeps the cards open while the pointer is on the panel between them', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const [badge] = badges(editor);
    badge!.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    const panel = editor.view.dom.querySelector<HTMLElement>('.rl-badge-panel')!;
    // Off the badge and into the gap, within a moment: still open. Off the panel: away.
    badge!.dispatchEvent(new MouseEvent('mouseleave'));
    panel.dispatchEvent(new MouseEvent('mouseenter'));
    await tick(300);
    expect(open(noteFor(editor, 'c4gp'))).toBe(true);
    panel.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(300);
    expect(open(noteFor(editor, 'c4gp'))).toBe(false);
  });

  it('keeps the cards open after a click, and puts them away with a second', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const [badge] = badges(editor);
    click(badge!);
    await frame();
    expect(open(noteFor(editor, 'c4gp'))).toBe(true);
    badge!.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(300);
    expect(open(noteFor(editor, 'c4gp'))).toBe(true);
    click(badge!);
    await frame();
    expect(open(noteFor(editor, 'c4gp'))).toBe(false);
  });

  it('opens the block with the selected card whole while the selection is in it', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    caretIn(editor, 'word2');
    await frame();
    expect(IDS.map((id) => open(noteFor(editor, id)))).toEqual([true, true, true, true, true]);
    // The selected one is whole, the others compact, and the badge says which block it is.
    expect(IDS.map((id) => compact(noteFor(editor, id)))).toEqual([true, true, false, true, true]);
    expect(badges(editor)[0]!.classList).toContain('rl-badge-selected');
    // Selecting a card elsewhere puts the block away, and folds nothing else.
    caretIn(editor, 'one');
    await frame();
    expect(IDS.map((id) => open(noteFor(editor, id)))).toEqual([false, false, false, false, false]);
    expect(badges(editor)).toHaveLength(1);
    expect(badges(editor)[0]!.classList).not.toContain('rl-badge-selected');
    expect(compact(noteFor(editor, 'c9nx'))).toBe(false);
  });

  it('shows the block of the badge the pointer is on, and the selected block again after', async () => {
    const B = ['c7kt', 'c8mw', 'c9nx', 'c3qz'];
    const words = (ids: string[], tag: string) =>
      ids.map((id, i) => `<!--cmt ${id}-->${tag}${i}<!--/${id}-->`).join(' ');
    const crowded = file(`First ${words(IDS, 'a')}.\n\nSecond ${words(B, 'b')}.`, [
      ...PEOPLE,
      'comments:',
      ...[...IDS, ...B].flatMap((id, i) => thread(id, i < 5 ? 'bo' : 'ada', `Comment ${i}`)),
    ]);
    const { editor } = mount(crowded);
    const second = editor.getDoc().indexOf('\n\nSecond');
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) =>
      pos < second
        ? { left: 0, right: 5, top: 100, bottom: 120 }
        : { left: 0, right: 5, top: 700, bottom: 720 },
    );
    restore = stubHeights({ 'rl-note': 80 });
    await frame();
    expect(badges(editor)).toHaveLength(2);
    caretIn(editor, 'a2');
    await frame();
    const opened = (ids: string[]) => ids.map((id) => open(noteFor(editor, id)));
    expect(opened(IDS)).toEqual([true, true, true, true, true]);
    expect(opened(B)).toEqual([false, false, false, false]);
    // The pointer on the other badge shows its block, and not the selected one at the same time.
    const [, other] = badges(editor);
    other!.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    expect(opened(IDS)).toEqual([false, false, false, false, false]);
    expect(opened(B)).toEqual([true, true, true, true]);
    // One panel, under the open cards.
    expect(editor.view.dom.querySelectorAll('.rl-badge-panel:not([hidden])')).toHaveLength(1);
    other!.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(300);
    expect(opened(IDS)).toEqual([true, true, true, true, true]);
    expect(opened(B)).toEqual([false, false, false, false]);
  });

  it('folds the same blocks whichever card is selected', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const before = badges(editor).length;
    caretIn(editor, 'one');
    await frame();
    caretIn(editor, 'word4');
    await frame();
    caretIn(editor, 'word0');
    await frame();
    expect(badges(editor)).toHaveLength(before);
    expect(IDS.every((id) => folded(noteFor(editor, id)))).toBe(true);
  });

  it('keeps a block as cards while a reply is written in one of them', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    caretIn(editor, 'word1');
    await frame();
    button(noteFor(editor, 'c3fm'), 'Reply').click();
    caretIn(editor, 'one');
    await frame();
    expect(badges(editor)).toHaveLength(0);
    expect(IDS.some((id) => folded(noteFor(editor, id)))).toBe(false);
  });

  it('keeps the panel open when the first card of the block is resolved', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    click(badges(editor)[0]!);
    await frame();
    expect(open(noteFor(editor, 'c4gp'))).toBe(true);
    button(noteFor(editor, 'c2dk'), 'Resolve').click();
    await frame();
    await tick();
    // The badge is keyed by the block's new first note, and the others are still shown.
    expect(badges(editor)).toHaveLength(1);
    expect(badges(editor)[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(open(noteFor(editor, 'c4gp'))).toBe(true);
    expect(editor.view.dom.querySelector<HTMLElement>('.rl-badge-panel')!.hidden).toBe(false);
  });

  it('moves the keyboard to the first card after the badge is opened from the keyboard', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    const [badge] = badges(editor);
    // A click with no pointer, as Enter or Space on a button makes.
    badge!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await frame();
    expect(noteFor(editor, 'c2dk').contains(document.activeElement)).toBe(true);
    // A pointer's click leaves the keyboard where it was.
    badge!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    await frame();
    (document.activeElement as HTMLElement | null)?.blur();
    badge!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await frame();
    expect(noteFor(editor, 'c2dk').contains(document.activeElement)).toBe(false);
  });

  it('has no badges where the rail is dots', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    expect(editor.view.dom.querySelector('.rl-rail-compact')).not.toBeNull();
    expect(badges(editor)).toHaveLength(0);
    expect(IDS.some((id) => folded(noteFor(editor, id)))).toBe(false);
    expect(editor.view.dom.querySelectorAll('.rl-note-dot')).toHaveLength(6);
  });
});

describe('the line of a card that had to move', () => {
  it('runs from the card back to its text, for each card that is not level with it', async () => {
    const { editor } = mount(doc(IDS.slice(0, 3)));
    layOut(editor);
    await frame();
    // The first card is level with its text; the second is 88 px and the third 176 below it.
    const lines = links(editor);
    expect(lines).toHaveLength(2);
    const [near, far] = lines.map(numbers);
    // From the card's left edge, at its first line, to the text's line: the middle of 100 to 120.
    expect(near![0]).toBe(0);
    expect(near![1]).toBe(183 + 17);
    expect(near!.at(-1)).toBe(110);
    expect(far![1]).toBe(271 + 17);
    expect(far!.at(-1)).toBe(110);
    // It ends left of the rail, at the text's edge.
    expect(near!.at(-2)!).toBeLessThan(0);
  });

  it('has none for a card at its text, a folded one, or in dots', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    await frame();
    // The block is folded into a badge and the one card elsewhere is level with its text.
    expect(links(editor)).toHaveLength(0);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    expect(links(editor)).toHaveLength(0);
  });

  it('has one for a badge that is not level with the text of its first note', async () => {
    const A = IDS.slice(0, 3);
    const B = ['c5hq', 'c6jr', 'c7kt', 'c8mw'];
    const words = (ids: string[], tag: string) =>
      ids.map((id, i) => `<!--cmt ${id}-->${tag}${i}<!--/${id}-->`).join(' ');
    const crowded = file(`First ${words(A, 'a')}.\n\nSecond ${words(B, 'b')}.`, [
      ...PEOPLE,
      'comments:',
      ...[...A, ...B].flatMap((id, i) => thread(id, i < 3 ? 'ada' : 'bo', `Comment ${i}`)),
    ]);
    const { editor } = mount(crowded);
    const second = editor.getDoc().indexOf('\n\nSecond');
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) =>
      pos < second
        ? { left: 0, right: 5, top: 100, bottom: 120 }
        : { left: 0, right: 5, top: 120, bottom: 140 },
    );
    restore = stubHeights({ 'rl-note': 80 });
    await frame();
    // The first block's three cards (95, 183, 271) end at 351, with the gap 359; the second block's
    // four would sit 244 to 508 px below their text, so they fold, and the badge goes at 359.
    expect(badges(editor).map(top)).toEqual([359]);
    expect(A.map((id) => top(noteFor(editor, id)))).toEqual([95, 183, 271]);
    const badgeLine = links(editor).find((path) => numbers(path)[1] === 359 + 12);
    expect(badgeLine, 'the badge has a line back to its text').toBeDefined();
    // To the middle of the line of the first note of its block: 120 to 140.
    expect(numbers(badgeLine!).at(-1)).toBe(130);
  });

  it('is in the color of the card’s author', async () => {
    const { editor } = mount(doc(IDS.slice(0, 2)));
    layOut(editor);
    await frame();
    const [line] = links(editor);
    expect(line).toBeDefined();
    const colors = (el: Element) => [...el.classList].filter((name) => /^rl-author-/.test(name));
    expect(colors(line!)).toEqual(colors(noteFor(editor, 'c3fm')));
  });
});

describe('Plain and Clean (#2336)', () => {
  it('leave no badge, line or panel drawn, with a badge open, and Redlines brings them back', async () => {
    const { editor } = mount(doc(IDS));
    layOut(editor);
    // The first paragraph folds into a badge, which is opened.
    caretIn(editor, 'word0');
    await frame();
    const [badge] = badges(editor);
    expect(badge).toBeDefined();
    click(badge!);
    await frame();
    const panel = editor.view.dom.querySelector<HTMLElement>('.rl-badge-panel')!;
    expect(panel.hidden).toBe(false);
    for (const mode of ['raw', 'clean'] as const) {
      editor.setViewMode(mode);
      await frame();
      expect(badges(editor), mode).toHaveLength(0);
      expect(links(editor), mode).toHaveLength(0);
      expect(panel.hidden, mode).toBe(true);
      expect(editor.view.dom.querySelectorAll('.rl-note:not([hidden])'), mode).toHaveLength(0);
      editor.setViewMode('redlines');
      await frame();
      expect(badges(editor), `${mode}, then Redlines`).toHaveLength(1);
    }
  });

  it('leave none of the lines that Redlines drew, and Redlines draws them again (#2193)', async () => {
    const { editor } = mount(doc(IDS.slice(0, 3)));
    layOut(editor);
    await frame();
    // Drawn in Redlines first, so that none after the switch is the switch's doing.
    expect(links(editor)).toHaveLength(2);
    for (const mode of ['raw', 'clean'] as const) {
      editor.setViewMode(mode);
      await frame();
      expect(links(editor), mode).toHaveLength(0);
      editor.setViewMode('redlines');
      await frame();
      expect(links(editor), `${mode}, then Redlines`).toHaveLength(2);
    }
  });
});
