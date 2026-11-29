// @vitest-environment happy-dom
// Compact cards (#1377): a card at rest shows the comment's first lines and how many replies it has,
// so that cards stay near their text when there are many. The selected card is whole, and so are a
// card being written in, a new comment's, one shown from its dot and one with a footer. The pointer
// opens a compact card over its neighbors: the rail keeps laying it out at its height at rest.
import type { Editor } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import {
  button,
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

afterEach(unmountAll);

const doc = file(
  'The <!--cmt c2dk-->importer<!--/c2dk--> ships in <!--cmt c3fm-->April<!--/c3fm-->.\n\nMore text.',
  [
    ...PEOPLE,
    'comments:',
    ...thread('c2dk', 'bo', 'Which importer?', [
      { id: 'r5tw', by: 'claude-ada', text: 'The new one.' },
      { id: 'r6tw', by: 'ada', text: 'Thanks.' },
    ]),
    ...thread('c3fm', 'ada', 'Or May?', [{ id: 'r7tw', by: 'bo', text: 'April.' }]),
  ],
);

const notes = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')];
const noteFor = (editor: Editor, id: string) =>
  editor.view.dom.querySelector<HTMLElement>(`.rl-note[data-note="${id}"]`)!;
const compact = (note: HTMLElement) => note.classList.contains('rl-note-compact');
const caretIn = (editor: Editor, word: string) => {
  const at = editor.getDoc().indexOf(word);
  editor.view.dispatch({ selection: { anchor: at + 2 } });
};

describe('compact cards', () => {
  it('are compact at rest, with the newest reply’s first line and how many there are', () => {
    const { editor } = mount(doc);
    expect(notes(editor).map(compact)).toEqual([true, true]);
    const replies = (id: string) =>
      noteFor(editor, id).querySelector('.rl-note-replies')?.textContent;
    expect(replies('c2dk')).toBe('Ada Lovelace: Thanks. · 2 replies');
    expect(replies('c3fm')).toBe('Bo Chen: April. · 1 reply');
    // The line comes right after the comment, before the replies, which are still in the card.
    const items = noteFor(editor, 'c2dk').querySelector('.rl-note-items')!;
    expect([...items.children].map((el) => el.className.split(' ')[0])).toEqual([
      'rl-note-item',
      'rl-note-replies',
      'rl-note-item',
      'rl-note-item',
    ]);
  });

  it('opens the selected card, and closes it when another is selected', () => {
    const { editor } = mount(doc);
    caretIn(editor, 'importer');
    expect(compact(noteFor(editor, 'c2dk'))).toBe(false);
    expect(compact(noteFor(editor, 'c3fm'))).toBe(true);
    caretIn(editor, 'April');
    expect(compact(noteFor(editor, 'c2dk'))).toBe(true);
    expect(compact(noteFor(editor, 'c3fm'))).toBe(false);
  });

  it('keeps a card whole while a reply is written in it', () => {
    const { editor } = mount(doc);
    button(noteFor(editor, 'c3fm'), 'Reply').click();
    caretIn(editor, 'importer');
    expect(compact(noteFor(editor, 'c3fm'))).toBe(false);
  });

  it('keeps a card with a footer whole, and a new comment’s', () => {
    const live = document.createElement('div');
    const { editor, review } = mount(doc, {
      review: { extras: { footer: (id) => (id === 'c3fm' ? live : null) } },
    });
    expect(compact(noteFor(editor, 'c3fm'))).toBe(false);
    expect(compact(noteFor(editor, 'c2dk'))).toBe(true);
    const at = editor.getDoc().indexOf('More');
    editor.view.dispatch({ selection: { anchor: at, head: at + 4 } });
    review.startComment();
    const fresh = notes(editor).find((note) => note.querySelector('textarea'));
    expect(fresh && compact(fresh)).toBe(false);
  });

  it('shows only the first line of the newest reply, and an agent’s by its name', () => {
    const answered = file('The <!--cmt c2dk-->importer<!--/c2dk--> ships.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which importer?', [
        { id: 'r5tw', by: 'claude-ada', text: 'CRLF handled in importer.ts:42.' },
      ]),
    ]);
    const { editor } = mount(answered);
    const line = noteFor(editor, 'c2dk').querySelector('.rl-note-replies')!;
    expect(line.querySelector('.rl-note-replies-name')?.textContent).toBe('Claude:');
    expect(line.textContent).toBe('Claude: CRLF handled in importer.ts:42. · 1 reply');
  });

  it('shows a card with a run under way over the page where the rail is dots, until it ends', async () => {
    let live: HTMLElement | null = document.createElement('div');
    const { editor, review } = mount(doc, {
      review: { extras: { footer: (id) => (id === 'c3fm' ? live : null) } },
    });
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    expect(editor.view.dom.querySelector('.rl-rail-compact')).not.toBeNull();
    expect(noteFor(editor, 'c3fm').classList).toContain('rl-note-open');
    expect(noteFor(editor, 'c2dk').classList).not.toContain('rl-note-open');
    // A dot's card shown and put away leaves the live one open.
    review.closePopovers();
    expect(noteFor(editor, 'c3fm').classList).toContain('rl-note-open');
    // The run ends: back to a dot.
    live = null;
    review.refreshThread('c3fm');
    expect(noteFor(editor, 'c3fm').classList).not.toContain('rl-note-open');
  });

  it('shows a reply written in Markdown as plain text', () => {
    const marked = file('The <!--cmt c2dk-->importer<!--/c2dk--> ships.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which importer?', [
        {
          id: 'r5tw',
          by: 'claude-ada',
          text: '- See [the docs](https://example.org) for **this**.',
        },
      ]),
    ]);
    const { editor } = mount(marked);
    expect(noteFor(editor, 'c2dk').querySelector('.rl-note-replies')?.textContent).toBe(
      'Claude: See the docs for this. · 1 reply',
    );
  });

  it('is a stop for Tab, and Return selects it', () => {
    const { editor } = mount(doc);
    const note = noteFor(editor, 'c3fm');
    expect(note.tabIndex).toBe(0);
    note.focus();
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(compact(noteFor(editor, 'c3fm'))).toBe(false);
  });

  it('moves a card it opened over its neighbors up by what would run past the window', async () => {
    const { editor } = mount(doc);
    const note = noteFor(editor, 'c2dk');
    const matches = note.matches.bind(note);
    Object.defineProperty(note, 'matches', {
      configurable: true,
      value: (selector: string) => (selector === ':hover' ? true : matches(selector)),
    });
    const bottom = window.innerHeight + 40;
    note.getBoundingClientRect = () =>
      ({ top: bottom - 200, bottom, left: 0, right: 0, width: 0, height: 200 }) as DOMRect;
    note.dispatchEvent(new MouseEvent('mouseenter'));
    await frame();
    expect(note.style.transform).toBe('translateY(-48px)');
    note.getBoundingClientRect = () =>
      ({ top: 100, bottom: 300, left: 0, right: 0, width: 0, height: 200 }) as DOMRect;
    note.dispatchEvent(new MouseEvent('mouseleave'));
    await frame();
    expect(note.style.transform).toBe('');
  });

  it('opens over its neighbors on hover: the rail keeps its height at rest', async () => {
    const restore = stubHeights({ 'rl-note': 60 });
    try {
      const { editor } = mount(doc);
      await frame();
      const [first, second] = notes(editor);
      const top = (note: HTMLElement) => parseFloat(note.style.top);
      expect(top(second!)).toBe(top(first!) + 60 + 8);
      // The pointer opens the first: it is taller now, and the second stays where it was.
      let hover = true;
      const matches = first!.matches.bind(first!);
      Object.defineProperty(first!, 'matches', {
        configurable: true,
        value: (selector: string) =>
          selector === ':hover' || selector === ':focus-within' ? hover : matches(selector),
      });
      Object.defineProperty(first!, 'offsetHeight', { configurable: true, get: () => 140 });
      // Something asks the rail to lay out again: a caret that moves in text with no comment.
      caretIn(editor, 'More');
      await frame();
      expect(top(second!)).toBe(top(first!) + 60 + 8);
      // Selected, it is whole in the rail, and the second makes room.
      hover = false;
      caretIn(editor, 'importer');
      await frame();
      expect(compact(first!)).toBe(false);
      expect(top(second!)).toBe(top(first!) + 140 + 8);
    } finally {
      restore();
    }
  });
});
