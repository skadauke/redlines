// @vitest-environment happy-dom
// Editing and deleting your own comments and replies (#1375): a ⋯ on each of yours, and on nobody
// else's, with Edit (in place, Save writes the text and `edited`) and Delete (a reply; or the
// thread, asking first when others replied). Neither is tracked, and each is one step to undo.
import { type Editor, redo, undo } from '@redlines/editor';
import { applyChanges, parse, reply } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostedComment } from './index.ts';
import { button, file, mount, PEOPLE, press, thread, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

/** Mira's thread with a reply from Bo and one of hers; Bo's thread with a reply of Mira's. */
const doc = file(
  'The <!--cmt c2dk-->importer<!--/c2dk--> ships in <!--cmt c3fm-->April<!--/c3fm-->.\n\nMore.',
  [
    ...PEOPLE,
    '  mira: {name: Mira Ek}',
    'comments:',
    ...thread('c2dk', 'mira', 'Which importer?', [
      { id: 'r5tw', by: 'bo', text: 'The new one.' },
      { id: 'r6tw', by: 'mira', text: 'Thanks.' },
    ]),
    ...thread('c3fm', 'bo', 'Or May?', [{ id: 'r7tw', by: 'mira', text: 'April.' }]),
  ],
);

/** Mira's thread alone, with only her own reply. */
const alone = file('The <!--cmt c2dk-->importer<!--/c2dk--> ships.', [
  ...PEOPLE,
  '  mira: {name: Mira Ek}',
  'comments:',
  ...thread('c2dk', 'mira', 'Which importer?', [{ id: 'r6tw', by: 'mira', text: 'Thanks.' }]),
]);

const notes = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')];
/** The entries' texts, without the "(edited)" after an edited one. */
const texts = (note: HTMLElement) =>
  [...note.querySelectorAll<HTMLElement>('.rl-note-text')].map((text) =>
    [...text.childNodes]
      .filter((node) => !(node instanceof HTMLElement && node.matches('.rl-note-edited')))
      .map((node) => node.textContent)
      .join(''),
  );
const item = (note: HTMLElement, id: string) =>
  note.querySelector<HTMLElement>(`.rl-note-item[data-entry="${id}"]`)!;
const threadOf = (editor: Editor, id: string) =>
  editor.getParsed().ledger.comments.find((each) => each.id === id);

/** Opens the ⋯ of an entry and chooses `name`. */
function choose(entry: HTMLElement, name: 'Edit' | 'Delete'): void {
  const more = entry.querySelector<HTMLButtonElement>('.rl-note-more-button')!;
  more.click();
  expect(more.getAttribute('aria-expanded')).toBe('true');
  button(entry.querySelector('.rl-note-menu')!, name).click();
}

/** Types `text` into the open edit box of `entry` and saves it with ⌘↩. */
function save(entry: HTMLElement, text: string): void {
  const box = entry.querySelector('textarea')!;
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  press(box, 'Enter', { metaKey: true });
}

describe('your own comments and replies', () => {
  it('have a ⋯, and nobody else’s does', () => {
    const { editor } = mount(doc);
    const [mine, bos] = notes(editor);
    const has = (note: HTMLElement, id: string) =>
      !!item(note, id).querySelector('.rl-note-more-button');
    expect(has(mine!, 'c2dk')).toBe(true);
    expect(has(mine!, 'r5tw')).toBe(false);
    expect(has(mine!, 'r6tw')).toBe(true);
    expect(has(bos!, 'c3fm')).toBe(false);
    expect(has(bos!, 'r7tw')).toBe(true);
    // The comment's ⋯ is the last of its note's actions, after Reply and Resolve.
    const actions = item(mine!, 'c2dk').querySelector('.rl-note-actions')!;
    expect(
      [...actions.querySelectorAll('button.rl-note-icon')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Reply', 'Resolve', 'More']);
    // Its menu has Edit and Delete.
    item(mine!, 'c2dk').querySelector<HTMLButtonElement>('.rl-note-more-button')!.click();
    const menu = item(mine!, 'c2dk').querySelector<HTMLElement>('.rl-note-menu')!;
    expect(menu.hidden).toBe(false);
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual([
      'Edit',
      'Delete',
    ]);
    // Escape puts it away.
    press(menu.querySelector('[role="menuitem"]')!, 'Escape');
    expect(menu.hidden).toBe(true);
  });

  it('leave an open note out of Tab, so that Tab goes straight to Reply, Resolve and the ⋯', () => {
    const { editor } = mount(doc);
    const mine = () => notes(editor)[0]!;
    expect(mine().classList).toContain('rl-note-compact');
    expect(mine().tabIndex).toBe(0);
    const at = editor.getDoc().indexOf('importer');
    editor.view.dispatch({ selection: { anchor: at + 2 } });
    expect(mine().classList).not.toContain('rl-note-compact');
    expect(mine().tabIndex).toBe(-1);
  });

  it('edit a comment in place: Save writes the text and `edited`, and the card says edited', () => {
    const posted = vi.fn<(comment: PostedComment) => void>();
    const { editor } = mount(doc, { review: { onPosted: posted } });
    const before = editor.getDoc();
    choose(item(notes(editor)[0]!, 'c2dk'), 'Edit');
    const entry = item(notes(editor)[0]!, 'c2dk');
    const box = entry.querySelector('textarea')!;
    expect(box.value).toBe('Which importer?');
    expect(entry.querySelector<HTMLElement>('.rl-note-text')!.hidden).toBe(true);
    expect(button(entry, 'Save')).toBeTruthy();
    save(entry, 'Which importer, the old or the new?');
    const edited = threadOf(editor, 'c2dk')!;
    expect(edited.text).toBe('Which importer, the old or the new?');
    expect(edited.edited).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
    // Only the ledger changed, and only the comment's text and `edited`: not tracked.
    const body = (text: string) => text.slice(0, text.indexOf('<!-- redlines'));
    expect(body(editor.getDoc())).toBe(body(before));
    expect(Object.keys(editor.getParsed().ledger.marks)).toEqual([]);
    expect(edited.replies).toEqual(parse(before).ledger.comments[0]!.replies);
    // The card shows the new text and "edited"; the box is gone; a save is no new post.
    const note = notes(editor)[0]!;
    expect(texts(note)[0]).toBe('Which importer, the old or the new?');
    expect(item(note, 'c2dk').querySelector('.rl-note-text .rl-note-edited')?.textContent).toBe(
      '(edited)',
    );
    expect(item(note, 'c2dk').querySelector('textarea')).toBeNull();
    expect(posted).not.toHaveBeenCalled();
    // One step to undo, and to redo.
    undo(editor.view);
    expect(editor.getDoc()).toBe(before);
    redo(editor.view);
    expect(threadOf(editor, 'c2dk')?.text).toBe('Which importer, the old or the new?');
  });

  it('edit a reply in place, and Escape leaves it as it was', () => {
    const { editor } = mount(doc);
    const before = editor.getDoc();
    choose(item(notes(editor)[0]!, 'r6tw'), 'Edit');
    press(item(notes(editor)[0]!, 'r6tw').querySelector('textarea')!, 'Escape');
    expect(editor.getDoc()).toBe(before);
    expect(item(notes(editor)[0]!, 'r6tw').querySelector('textarea')).toBeNull();
    expect(texts(notes(editor)[0]!)).toEqual(['Which importer?', 'The new one.', 'Thanks.']);

    choose(item(notes(editor)[0]!, 'r6tw'), 'Edit');
    save(item(notes(editor)[0]!, 'r6tw'), 'Thanks, Bo.');
    const replies = threadOf(editor, 'c2dk')!.replies;
    expect(replies.map((r) => [r.id, r.text, r.edited !== undefined])).toEqual([
      ['r5tw', 'The new one.', false],
      ['r6tw', 'Thanks, Bo.', true],
    ]);
    expect(threadOf(editor, 'c2dk')!.edited).toBeUndefined();
    expect(item(notes(editor)[0]!, 'r6tw').querySelector('.rl-note-edited')).not.toBeNull();
    expect(item(notes(editor)[0]!, 'c2dk').querySelector('.rl-note-edited')).toBeNull();
    undo(editor.view);
    expect(editor.getDoc()).toBe(before);
  });

  it('keep the keyboard and the caret in an edit box when a reply arrives meanwhile', () => {
    const { editor } = mount(doc);
    choose(item(notes(editor)[0]!, 'r6tw'), 'Edit');
    const box = () => item(notes(editor)[0]!, 'r6tw').querySelector('textarea')!;
    box().focus();
    box().value = 'Thanks. X';
    box().dispatchEvent(new Event('input', { bubbles: true }));
    box().setSelectionRange(6, 6);
    // Bo replies in another window: the note is drawn again.
    const text = editor.getDoc();
    const later = applyChanges(
      text,
      reply(text, 'c2dk', 'One more thing.', {
        author: { handle: 'bo', name: 'Bo Chen' },
        time: '2026-11-02T10:00Z',
        random: () => Uint8Array.from([7, 7, 7, 7, 7, 7, 7, 7]),
      }),
    );
    editor.view.dispatch({ changes: { from: 0, to: text.length, insert: later } });
    expect(texts(notes(editor)[0]!)).toContain('One more thing.');
    // The same box, with what was typed, the keyboard and the caret where they were.
    expect(box().value).toBe('Thanks. X');
    expect(document.activeElement).toBe(box());
    expect([box().selectionStart, box().selectionEnd]).toEqual([6, 6]);
  });

  it('delete a reply at once, as one step to undo', () => {
    const { editor } = mount(doc);
    const before = editor.getDoc();
    choose(item(notes(editor)[1]!, 'r7tw'), 'Delete');
    expect(threadOf(editor, 'c3fm')?.replies).toEqual([]);
    expect(texts(notes(editor)[1]!)).toEqual(['Or May?']);
    undo(editor.view);
    expect(editor.getDoc()).toBe(before);
  });

  it('delete a thread nobody else replied to at once, and the text stays', () => {
    const { editor } = mount(alone);
    choose(item(notes(editor)[0]!, 'c2dk'), 'Delete');
    expect(editor.getDoc()).toBe('The importer ships.\n');
    expect(notes(editor)).toHaveLength(0);
    undo(editor.view);
    expect(editor.getDoc()).toBe(alone);
  });

  it('delete a thread that others replied to after a question, which Cancel answers no', () => {
    const { editor } = mount(doc);
    const before = editor.getDoc();
    choose(item(notes(editor)[0]!, 'c2dk'), 'Delete');
    const question = notes(editor)[0]!.querySelector<HTMLElement>('.rl-note-question')!;
    expect(question.textContent).toContain('Delete this comment and its 2 replies?');
    expect(editor.getDoc()).toBe(before);
    button(question, 'Cancel').click();
    expect(notes(editor)[0]!.querySelector('.rl-note-question')).toBeNull();
    expect(editor.getDoc()).toBe(before);

    choose(item(notes(editor)[0]!, 'c2dk'), 'Delete');
    button(notes(editor)[0]!.querySelector('.rl-note-question')!, 'Delete').click();
    expect(threadOf(editor, 'c2dk')).toBeUndefined();
    expect(editor.getDoc()).not.toContain('c2dk');
    expect(editor.getDoc()).toContain('The importer ships in');
    expect(notes(editor).map((note) => texts(note)[0])).toEqual(['Or May?']);
    undo(editor.view);
    expect(editor.getDoc()).toBe(before);
  });
});
