// @vitest-environment happy-dom
// A right-click in a comment's card (#1575). The system's menu showed Reload there. Your own comment
// and replies have a ⋯ (Edit, Delete, #1375); a right-click on one of them offers those two rows,
// where the pointer is, to the app that draws its menus (`offerContextMenu`), and one on anybody
// else's offers nothing, which the app answers with no menu at all.
import type { Editor } from '@redlines/editor';
import {
  CONTEXT_MENU_EVENT,
  type ContextMenuEntry,
  type ContextMenuOffer,
} from '@redlines/plugin-api/context-menu';
import type { Parsed } from '@redlines/format';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { button, file, mount, PEOPLE, thread, tick, unmountAll } from './test-helpers.ts';

/** What the app was offered, in order. */
let offers: ContextMenuOffer[] = [];
let stop = new AbortController();

beforeEach(() => {
  offers = [];
  stop = new AbortController();
  // The app: it takes every offer, as the desktop's does by drawing the menu.
  document.addEventListener(
    CONTEXT_MENU_EVENT,
    (offer) => {
      offers.push((offer as CustomEvent<ContextMenuOffer>).detail);
      offer.preventDefault();
    },
    { signal: stop.signal },
  );
});

afterEach(() => {
  stop.abort();
  unmountAll();
});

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

const notes = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')];
const item = (note: HTMLElement, id: string) =>
  note.querySelector<HTMLElement>(`.rl-note-item[data-entry="${id}"]`)!;
const threadOf = (editor: { getParsed(): Parsed }, id: string) =>
  editor.getParsed().ledger.comments.find((each) => each.id === id);

/** A right-click on `target`, as WebKit sends it. */
function rightClick(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 70,
    clientY: 90,
    button: 2,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const labels = (offer: ContextMenuOffer | undefined) =>
  offer?.entries.map((entry) => (entry === 'divider' ? entry : entry.label));

/** Chooses the row called `name` of an offer. */
function choose(offer: ContextMenuOffer | undefined, name: 'Edit' | 'Delete'): void {
  const row = offer?.entries.find(
    (entry): entry is Exclude<ContextMenuEntry, 'divider'> =>
      entry !== 'divider' && entry.label === name,
  );
  if (!row) throw new Error(`no ${name} row`);
  row.run();
}

describe('a right-click in a note on the page', () => {
  it('on your own comment offers its ⋯, Edit and Delete, where the pointer is', () => {
    const { editor } = mount(doc);
    const text = item(notes(editor)[0]!, 'c2dk').querySelector<HTMLElement>('.rl-note-text')!;
    const event = rightClick(text, { clientX: 130, clientY: 210 });
    expect(event.defaultPrevented, 'the system’s menu does not show').toBe(true);
    expect(offers).toHaveLength(1);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
    expect([offers[0]?.x, offers[0]?.y]).toEqual([130, 210]);
  });

  it('on your own reply offers the reply’s: Delete takes it, and not the thread', async () => {
    const { editor } = mount(doc);
    rightClick(item(notes(editor)[0]!, 'r6tw').querySelector('.rl-note-text')!);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
    choose(offers[0], 'Delete');
    await tick();
    expect(threadOf(editor, 'c2dk')?.replies.map((reply) => reply.id)).toEqual(['r5tw']);
  });

  it('chooses Edit to open the entry’s text in place, as the ⋯’s Edit does', () => {
    const { editor } = mount(doc);
    const note = () => notes(editor)[0]!;
    rightClick(item(note(), 'c2dk').querySelector('.rl-note-text')!);
    choose(offers[0], 'Edit');
    expect(item(note(), 'c2dk').querySelector('textarea')?.value).toBe('Which importer?');
  });

  it('on somebody else’s reply offers nothing, and leaves the right-click to the app', () => {
    const { editor } = mount(doc);
    const event = rightClick(item(notes(editor)[0]!, 'r5tw').querySelector('.rl-note-text')!);
    expect(offers).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('in somebody else’s thread offers yours alone: Mira’s reply, and not Bo’s comment', () => {
    const { editor } = mount(doc);
    const bos = notes(editor)[1]!;
    rightClick(item(bos, 'c3fm').querySelector('.rl-note-text')!);
    expect(offers).toEqual([]);
    rightClick(item(bos, 'r7tw').querySelector('.rl-note-text')!);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
  });

  it('on your card, away from its entries, offers the comment’s menu', () => {
    const { editor } = mount(doc);
    const event = rightClick(notes(editor)[0]!);
    expect(event.defaultPrevented).toBe(true);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
    // It is the comment's: Delete asks before it takes a thread that others replied to.
    choose(offers[0], 'Delete');
    expect(notes(editor)[0]?.querySelector('.rl-note-question')).not.toBeNull();
    expect(threadOf(editor, 'c2dk')).toBeDefined();
  });

  it('in a text box of the card is the field’s, and offers nothing', () => {
    const { editor } = mount(doc);
    const note = notes(editor)[0]!;
    button(note, 'Reply').click();
    const box = note.querySelector('textarea')!;
    const event = rightClick(box);
    expect(offers).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('a right-click in the toolbar’s card', () => {
  const at = (editor: Editor, needle: string) =>
    editor.view.state.doc.toString().indexOf(needle) + 1;
  const cardAt = (needle: string) => {
    const mounted = mount(doc);
    const card = mounted.review.bubbleAt({ pos: at(mounted.editor, needle) + 1 })!;
    const panel = document.createElement('div');
    panel.className = 'rl-toolbar';
    panel.append(card);
    document.body.append(panel);
    return { ...mounted, card };
  };

  it('on your comment offers Edit and Delete; on somebody else’s reply, nothing', () => {
    const { card } = cardAt('importer');
    const event = rightClick(card.querySelector('.rl-bubble-text')!);
    expect(event.defaultPrevented).toBe(true);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
    offers = [];
    const [bos] = card.querySelectorAll('.rl-bubble-reply');
    expect(rightClick(bos!.querySelector('.rl-bubble-text')!).defaultPrevented).toBe(false);
    expect(offers).toEqual([]);
  });

  it('on your reply offers the reply’s: Delete takes it, and not the thread', async () => {
    const { card, editor } = cardAt('importer');
    const replies = card.querySelectorAll('.rl-bubble-reply');
    rightClick(replies[1]!.querySelector('.rl-bubble-text')!);
    choose(offers[0], 'Delete');
    await tick();
    expect(threadOf(editor, 'c2dk')?.replies.map((reply) => reply.id)).toEqual(['r5tw']);
  });

  it('on the card’s own buttons, which are its comment’s too, is the comment’s menu', () => {
    const { card } = cardAt('importer');
    rightClick(card.querySelector('.rl-bubble-actions')!);
    expect(labels(offers[0])).toEqual(['Edit', 'Delete']);
  });
});
