// @vitest-environment happy-dom
import { EditorView } from '@codemirror/view';
import type { Parsed } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { click, file, mount, PEOPLE, tick, thread, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

/** A change, a comment with a reply, and a highlight, each on its own word. */
const doc = file(
  'The <!--ins k3x9-->new <!--/k3x9-->importer <!--cmt c2dk-->ships<!--/c2dk--> in <!--hl h4kz-->April<!--/h4kz-->.\n\nMore.',
  [
    ...PEOPLE,
    'marks:',
    '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
    '  h4kz: {by: bo, at: 2026-10-31T09:41Z}',
    'comments:',
    ...thread('c2dk', 'bo', 'Which importer?', [
      { id: 'r5tw', by: 'claude-ada', text: 'The new one.' },
    ]),
  ],
);

const at = (editor: { view: { state: { doc: { toString(): string } } } }, needle: string) =>
  editor.view.state.doc.toString().indexOf(needle) + 1;

describe('the review card of a place, for the toolbar', () => {
  it('is the change’s card at a change: who, what it did, Accept and Reject', () => {
    const { review, editor } = mount(doc);
    const card = review.bubbleAt({ pos: at(editor, 'new ') + 1 });
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-bubble-name')?.textContent).toBe('Ada Lovelace');
    // A long name is cut with an ellipsis, so the whole of it is its hint.
    expect(card?.querySelector<HTMLElement>('.rl-bubble-name')?.title).toBe('Ada Lovelace');
    expect(card?.querySelector('.rl-bubble-what')?.textContent).toBe('Inserted “new”');
    expect([...(card?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Accept',
      'Reject',
    ]);
  });

  it('decides the change from its button, and says it is done', async () => {
    const { review, editor, decided } = mount(doc);
    const card = review.bubbleAt({ pos: at(editor, 'new ') + 1 })!;
    document.body.append(card);
    let told = 0;
    card.addEventListener('rl-bubble-done', () => told++);
    card.querySelector<HTMLButtonElement>('.rl-bubble-action')?.click();
    await tick();
    expect(decided).toEqual([{ id: 'k3x9', how: 'accept' }]);
    expect(told).toBe(1);
  });

  it('says it is done though the toolbar redrew without the card at the decision', async () => {
    const { review, editor } = mount(doc);
    const card = review.bubbleAt({ pos: at(editor, 'new ') + 1 })!;
    const panel = document.createElement('div');
    panel.className = 'rl-toolbar';
    panel.append(card);
    document.body.append(panel);
    // The toolbar draws again without its card when the text changes, as a decision changes it.
    editor.addExtension(
      EditorView.updateListener.of((update) => {
        if (update.docChanged) card.remove();
      }),
    );
    let told = 0;
    panel.addEventListener('rl-bubble-done', () => told++);
    card.querySelector<HTMLButtonElement>('.rl-bubble-action')?.click();
    await tick();
    expect(card.isConnected).toBe(false);
    expect(told).toBe(1);
  });

  it('is the comment’s at a comment: its text and replies, Resolve and Reply', () => {
    const { review, editor } = mount(doc);
    const card = review.bubbleAt({ pos: at(editor, 'ships') + 2 });
    expect(card?.querySelector('.rl-bubble-name')?.textContent).toBe('Bo Chen');
    const texts = [...(card?.querySelectorAll('.rl-bubble-text') ?? [])].map((t) => t.textContent);
    expect(texts).toEqual(['Which importer?', 'The new one.']);
    expect([...(card?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Resolve',
      'Reply',
    ]);
  });

  it('resolves the comment from its button', async () => {
    const { review, editor } = mount(doc);
    const card = review.bubbleAt({ pos: at(editor, 'ships') + 2 })!;
    document.body.append(card);
    card.querySelector<HTMLButtonElement>('.rl-bubble-action')?.click();
    await tick();
    expect(editor.getParsed().ledger.comments[0]?.resolved).toBeDefined();
  });

  it('is the highlight’s at a highlight, with Remove where the caret is in it', async () => {
    const { review, editor } = mount(doc);
    const pos = at(editor, 'April') + 2;
    editor.view.dispatch({ selection: { anchor: pos } });
    const card = review.bubbleAt({ pos })!;
    expect(card.querySelector('.rl-bubble-what')?.textContent).toBe('Highlighted');
    document.body.append(card);
    card.querySelector<HTMLButtonElement>('.rl-bubble-action')?.click();
    await tick();
    expect(editor.getParsed().marks.some((mark) => mark.kind === 'hl')).toBe(false);
  });

  it('is none where there is no change, comment or highlight', () => {
    const { review, editor } = mount(doc);
    expect(review.bubbleAt({ pos: editor.view.state.doc.length - 2 })).toBeNull();
  });

  it('puts away a change’s card that was open: it is the same card', async () => {
    const { review, editor } = mount(doc);
    const target = editor.view.contentDOM.querySelector('.rl-ins');
    expect(target).not.toBeNull();
    click(target!, editor.view.contentDOM);
    await tick();
    expect(editor.view.dom.querySelector('.rl-card')).not.toBeNull();
    review.bubbleAt({ pos: at(editor, 'new ') + 1 });
    expect(editor.view.dom.querySelector('.rl-card')).toBeNull();
  });
});

describe('holding the cards', () => {
  it('puts away a change’s card when the toolbar takes over, and keeps the next from hovering', async () => {
    const { review, editor } = mount(doc);
    click(editor.view.contentDOM.querySelector('.rl-ins')!, editor.view.contentDOM);
    await tick();
    expect(editor.view.dom.querySelector('.rl-card')).not.toBeNull();
    review.holdCards(true);
    expect(editor.view.dom.querySelector('.rl-card')).toBeNull();
    review.holdCards(false);
  });
});

describe('a left click on a highlight', () => {
  it('opens its card alone', async () => {
    const { editor } = mount(doc);
    const pos = at(editor, 'April') + 2;
    const content = editor.view.contentDOM;
    const init = { bubbles: true, cancelable: true, button: 0 };
    // The press puts the caret where the pointer is (a page with a layout does; here it is set).
    content.dispatchEvent(new MouseEvent('mousedown', init));
    editor.view.dispatch({ selection: { anchor: pos } });
    content.dispatchEvent(new MouseEvent('mouseup', init));
    await tick();
    const card = editor.view.dom.querySelector('.rl-bubble-card');
    expect(card?.querySelector('.rl-bubble-what')?.textContent).toBe('Highlighted');
    expect(card?.textContent).toContain('Remove Highlight');
  });

  it('opens nothing on text with no highlight', async () => {
    const { editor } = mount(doc);
    const content = editor.view.contentDOM;
    const init = { bubbles: true, cancelable: true, button: 0 };
    content.dispatchEvent(new MouseEvent('mousedown', init));
    editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length - 2 } });
    content.dispatchEvent(new MouseEvent('mouseup', init));
    await tick();
    expect(editor.view.dom.querySelector('.rl-card, .rl-bubble-card')).toBeNull();
  });
});

describe('your own comment and replies in the toolbar’s card (#1465)', () => {
  /** Mira's thread with a reply from Bo and one of hers; Bo's thread with a reply of Mira's. */
  const mine = file(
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
  const cardAt = (needle: string, doc = mine) => {
    const mounted = mount(doc);
    const card = mounted.review.bubbleAt({ pos: at(mounted.editor, needle) + 1 })!;
    const panel = document.createElement('div');
    panel.className = 'rl-toolbar';
    panel.append(card);
    document.body.append(panel);
    let told = 0;
    panel.addEventListener('rl-bubble-done', () => told++);
    return { ...mounted, card, told: () => told };
  };
  const threadOf = (editor: { getParsed(): Parsed }, id: string) =>
    editor.getParsed().ledger.comments.find((each) => each.id === id);
  /** Whether the comment (in its first line) and each reply (in its own) have a ⋯. */
  const mores = (card: HTMLElement) => ({
    comment: card.querySelector(':scope > .rl-bubble-head .rl-bubble-more') !== null,
    replies: [...card.querySelectorAll('.rl-bubble-reply')].map(
      (reply) => reply.querySelector('.rl-bubble-head .rl-bubble-more') !== null,
    ),
  });
  /** Opens a ⋯ and chooses `name`. */
  const choose = (more: HTMLButtonElement, name: 'Edit' | 'Delete') => {
    more.click();
    const menu = more.closest('.rl-note-more')!.querySelector<HTMLElement>('.rl-note-menu')!;
    expect(menu.hidden).toBe(false);
    [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((item) => item.textContent === name)!
      .click();
  };
  const commentMore = (card: HTMLElement) =>
    card.querySelector<HTMLButtonElement>(':scope > .rl-bubble-head .rl-bubble-more')!;

  it('has a ⋯ on yours alone, at the right of the header of its own entry, which the arrow keys reach', () => {
    const { card } = cardAt('importer');
    expect(mores(card)).toEqual({ comment: true, replies: [false, true] });
    // The comment's ⋯ is not among the actions: Resolve and Reply, the card's last row, have it no more.
    const actions = [...card.querySelectorAll('.rl-bubble-actions .rl-bubble-action')];
    expect(actions.map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual([
      'Resolve',
      'Reply',
    ]);
    // The toolbar's arrow keys walk the card's `.rl-bubble-action` buttons, top to bottom: the
    // comment's ⋯, the reply's, then Resolve and Reply.
    expect(
      [...card.querySelectorAll('.rl-bubble-action')].map(
        (b) => b.textContent || b.getAttribute('aria-label'),
      ),
    ).toEqual(['More', 'More', 'Resolve', 'Reply']);
    const { card: bos } = cardAt('April');
    expect(mores(bos)).toEqual({ comment: false, replies: [true] });
  });

  it('ends the header row of each of your entries with its ⋯, the comment’s as a reply’s (#1577)', () => {
    const { card } = cardAt('importer');
    /** The header's parts in order, by class. */
    const parts = (head: Element) =>
      [...head.children].map((el) =>
        el.classList.contains('rl-note-more') ? 'more' : el.className,
      );
    const heads = [...card.querySelectorAll('.rl-bubble-head')];
    // The comment's header, then Bo's reply's, then yours: the ⋯ after the time, last.
    expect(heads).toHaveLength(3);
    expect(parts(heads[0]!).at(-1)).toBe('more');
    expect(parts(heads[0]!)).toContain('rl-bubble-time');
    expect(parts(heads[1]!)).not.toContain('more');
    expect(parts(heads[2]!).at(-1)).toBe('more');
    // Nothing of the actions row holds a ⋯.
    expect(card.querySelector('.rl-bubble-actions .rl-note-more')).toBeNull();
  });

  it('edits your comment in place: Save writes it, and the card is done', async () => {
    const { card, editor, told } = cardAt('importer');
    choose(commentMore(card), 'Edit');
    const box = card.querySelector('textarea')!;
    expect(box.value).toBe('Which importer?');
    box.value = 'Which importer, the old or the new?';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await tick();
    const edited = threadOf(editor, 'c2dk')!;
    expect(edited.text).toBe('Which importer, the old or the new?');
    expect(edited.edited).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
    expect(told()).toBe(1);
  });

  it('closes its open menu or question on Escape, before the toolbar, and stays', () => {
    const { card } = cardAt('importer');
    /** What the toolbar sends the card on Escape: cancelled when the card had something open. */
    const escape = () => !card.dispatchEvent(new Event('rl-bubble-escape', { cancelable: true }));
    expect(escape(), 'nothing open: the toolbar has the key').toBe(false);
    const more = commentMore(card);
    more.click();
    const menu = more.closest('.rl-note-more')!.querySelector<HTMLElement>('.rl-note-menu')!;
    expect(menu.hidden).toBe(false);
    expect(escape()).toBe(true);
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(more);
    choose(more, 'Delete');
    expect(card.querySelector('.rl-note-question')).not.toBeNull();
    expect(escape()).toBe(true);
    expect(card.querySelector('.rl-note-question')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(escape()).toBe(false);
  });

  it('draws each reply’s dot in its author’s color', () => {
    const { card } = cardAt('importer');
    const colors = [card, ...card.querySelectorAll<HTMLElement>('.rl-bubble-reply')].map((el) =>
      el.style.getPropertyValue('--rl-color'),
    );
    // Mira's comment, Bo's reply, Mira's reply.
    expect(colors[1]).not.toBe(colors[0]);
    expect(colors[2]).toBe(colors[0]);
  });

  it('deletes your reply at once, and asks before your comment that others replied to', async () => {
    const reply = cardAt('importer');
    choose(
      reply.card.querySelector<HTMLButtonElement>('.rl-bubble-reply .rl-bubble-more')!,
      'Delete',
    );
    await tick();
    expect(threadOf(reply.editor, 'c2dk')!.replies.map((each) => each.id)).toEqual(['r5tw']);
    expect(reply.told()).toBe(1);

    const comment = cardAt('importer');
    choose(commentMore(comment.card), 'Delete');
    const question = comment.card.querySelector<HTMLElement>('.rl-note-question')!;
    expect(question.textContent).toContain('Delete this comment and its 2 replies?');
    expect(threadOf(comment.editor, 'c2dk')).toBeDefined();
    question.querySelector<HTMLButtonElement>('.rl-note-delete')!.click();
    await tick();
    expect(threadOf(comment.editor, 'c2dk')).toBeUndefined();
    expect(comment.told()).toBe(1);
  });

  it('says “(edited)” after an edited comment and reply, with when as its hint', () => {
    const edited = mine
      .replace(
        '    text: |-\n      Which importer?',
        '    edited: 2026-11-01T10:00Z\n    text: |-\n      Which importer?',
      )
      .replace(
        '        text: |-\n          Thanks.',
        '        edited: 2026-11-01T10:05Z\n        text: |-\n          Thanks.',
      );
    expect(edited).not.toBe(mine);
    const { card } = cardAt('importer', edited);
    const marks = [...card.querySelectorAll<HTMLElement>('.rl-bubble-text .rl-note-edited')];
    expect(marks.map((mark) => mark.textContent)).toEqual(['(edited)', '(edited)']);
    expect(marks[0]!.title).toMatch(/^Edited /);
  });
});
