// @vitest-environment happy-dom
// A refusal with a way out says it in a card with a button (#1601): no author, and a ledger that
// can't be read. The editor and the format say the words, and the card is made from them; every
// other refusal is passing words. The editor here is the real one, wired as `main.ts` wires it.

import { createEditor, type Editor, NEEDS_AUTHOR } from '@redlines/editor';
import { UNREADABLE_LEDGER } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkedNotice } from './linked-notices.ts';
import { createNotifications } from './ui/notifications.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const DAMAGED = 'a b\n\n<!-- redlines\nversion: 1\npeople: {ada: {name: Ada\n-->\n';
const ADA = { handle: 'ada', name: 'Ada Lovelace' };

function mount(doc: string, author: typeof ADA) {
  const messages: string[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    view: 'redlines',
    onNotice: (message) => messages.push(message),
  });
  open.push(editor);
  return { editor, messages };
}

describe('the words of the refusals that offer a button', () => {
  it('say what to do, and where', () => {
    expect(NEEDS_AUTHOR).toBe('Add your name in Preferences to track changes.');
    expect(UNREADABLE_LEDGER).toBe(
      "The list of changes at the end of this file is damaged, so Redlines can't record changes. Open it in Plain to fix it.",
    );
  });

  it('are what the editor says when the ledger can’t be read', () => {
    const { editor, messages } = mount(DAMAGED, ADA);
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    expect(messages).toEqual([UNREADABLE_LEDGER]);
    expect(editor.getDoc()).toBe(DAMAGED);
  });
});

describe('linkedNotice', () => {
  const none = { openPreferences: () => {}, openInPlain: () => {} };

  it('makes no card for any other message', () => {
    expect(linkedNotice("A heading can't become a code block.", none)).toBeNull();
  });

  it('offers Open Preferences with the name’s words, as a refusal card', () => {
    const openPreferences = vi.fn();
    const card = linkedNotice(NEEDS_AUTHOR, { ...none, openPreferences });
    expect(card).toMatchObject({ kind: 'refusal', text: NEEDS_AUTHOR });
    expect(card?.action?.label).toBe('Open Preferences');
    const host = document.createElement('div');
    document.body.append(host);
    const shown = createNotifications(host, { top: host }).show(card!);
    const button = [...shown.element.querySelectorAll('button')].find(
      (b) => b.textContent === 'Open Preferences',
    );
    button!.click();
    expect(openPreferences).toHaveBeenCalledOnce();
    expect(host.querySelector('.rl-notification')).toBeNull();
  });

  it('offers Open in Plain with the ledger’s words', () => {
    const openInPlain = vi.fn();
    const card = linkedNotice(UNREADABLE_LEDGER, { ...none, openInPlain });
    expect(card).toMatchObject({ kind: 'refusal', text: UNREADABLE_LEDGER });
    expect(card?.action?.label).toBe('Open in Plain');
    const closed = vi.fn();
    card!.action!.run({ close: closed } as never);
    expect(closed).toHaveBeenCalledOnce();
    expect(openInPlain).toHaveBeenCalledOnce();
  });
});
