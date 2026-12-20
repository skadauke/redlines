// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { historyIsDocuments, routeHistory, type HistoryRoute } from './undo-target.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function page() {
  document.body.innerHTML = `
    <div id="editor"><div id="content" contenteditable="true" tabindex="0"></div></div>
    <textarea id="comment"></textarea>
    <input id="find" type="text" />
    <input id="box" type="checkbox" />
    <div id="note" contenteditable="true" tabindex="0"></div>
    <button id="button">Go</button>`;
  const get = (id: string) => document.getElementById(id) as HTMLElement;
  return { editor: get('editor'), get };
}

describe('whose history Undo and Redo take back', () => {
  it("is the document's while its editor has the focus, or nothing does", () => {
    const { editor, get } = page();
    expect(historyIsDocuments(editor, document.body, true)).toBe(true);
    expect(historyIsDocuments(editor, null, true)).toBe(true);
    expect(historyIsDocuments(editor, get('content'), true)).toBe(true);
    expect(historyIsDocuments(editor, get('button'), true)).toBe(true);
    expect(historyIsDocuments(editor, get('box'), true)).toBe(true);
  });

  it("is a text field's while one outside the editor has the focus", () => {
    const { editor, get } = page();
    expect(historyIsDocuments(editor, get('comment'), true)).toBe(false);
    expect(historyIsDocuments(editor, get('find'), true)).toBe(false);
    expect(historyIsDocuments(editor, get('note'), true)).toBe(false);
  });

  it("is a text field's inside the editor's element too: a comment's box in the rail (#1716)", () => {
    // The rail is in the editor's scroller (plugins/review), so its boxes are inside the editor's
    // element; the find bar's field is, in a panel. Each keeps its own history.
    const { editor } = page();
    const rail = document.createElement('div');
    const box = document.createElement('textarea');
    const reply = document.createElement('input');
    rail.append(box, reply);
    editor.append(rail);
    expect(historyIsDocuments(editor, box, true)).toBe(false);
    expect(historyIsDocuments(editor, reply, true)).toBe(false);
    // The document's own text, and what isn't a text field, stay the document's.
    const check = document.createElement('input');
    check.type = 'checkbox';
    rail.append(check);
    expect(historyIsDocuments(editor, check, true)).toBe(true);
    const nested = document.createElement('div');
    nested.contentEditable = 'true';
    editor.append(nested);
    expect(historyIsDocuments(editor, nested, true)).toBe(true);
  });

  it("is another window's field when this window doesn't have the keys (Preferences)", () => {
    const { editor, get } = page();
    expect(historyIsDocuments(editor, get('content'), false)).toBe(false);
    expect(historyIsDocuments(editor, document.body, false)).toBe(false);
  });
});

describe("routing the menu's Undo and Redo", () => {
  const route = (overrides: Partial<HistoryRoute> = {}) => {
    const { editor, get } = page();
    const made = {
      editor: { dom: editor, undo: vi.fn(() => true), redo: vi.fn(() => true) },
      active: () => get('content'),
      windowHasKeys: () => true,
      askApp: vi.fn(() => Promise.resolve(true)),
      pageUndo: vi.fn(),
      beep: vi.fn(),
      fail: vi.fn(),
      ...overrides,
    } satisfies HistoryRoute;
    return { made, get };
  };

  it('calls the editor in the document, and nothing else', () => {
    const { made } = route();
    routeHistory(made, false);
    routeHistory(made, true);
    expect(made.editor.undo).toHaveBeenCalledOnce();
    expect(made.editor.redo).toHaveBeenCalledOnce();
    expect(made.askApp).not.toHaveBeenCalled();
    expect(made.pageUndo).not.toHaveBeenCalled();
  });

  it("asks the app for a field's own undo, and beeps when nothing took it", async () => {
    const { get } = route();
    const taken = route({ active: () => get('comment') });
    routeHistory(taken.made, true);
    expect(taken.made.askApp).toHaveBeenCalledWith(true);
    await Promise.resolve();
    expect(taken.made.beep).not.toHaveBeenCalled();
    expect(taken.made.editor.redo).not.toHaveBeenCalled();

    const refused = route({
      windowHasKeys: () => false,
      askApp: vi.fn(() => Promise.resolve(false)),
    });
    routeHistory(refused.made, false);
    await vi.waitFor(() => expect(refused.made.beep).toHaveBeenCalledOnce());
    expect(refused.made.editor.undo).not.toHaveBeenCalled();
  });

  it("asks the app in a comment's box in the rail, and beeps with nothing left there: the document's history is never touched (#1716)", async () => {
    // ⌘Z and ⇧⌘Z in the app: the page leaves the key, the menu bar's Undo or Redo runs, and the
    // field's own history has nothing left (`undo_in_field` answers false).
    const box = document.createElement('textarea');
    const askApp = vi.fn<(redo: boolean) => Promise<boolean>>(() => Promise.resolve(false));
    const made = route({ active: () => box, askApp }).made;
    made.editor.dom.append(box);
    for (const redo of [false, true, false, false]) routeHistory(made, redo);
    expect(askApp.mock.calls).toEqual([[false], [true], [false], [false]]);
    await vi.waitFor(() => expect(made.beep).toHaveBeenCalledTimes(4));
    expect(made.editor.undo).not.toHaveBeenCalled();
    expect(made.editor.redo).not.toHaveBeenCalled();
  });

  it("says when the app can't be asked", async () => {
    const error = new Error('no');
    const { get } = route();
    const failing = route({
      active: () => get('find'),
      askApp: vi.fn(() => Promise.reject(error)),
    });
    routeHistory(failing.made, false);
    await vi.waitFor(() => expect(failing.made.fail).toHaveBeenCalledWith(error));
    expect(failing.made.beep).not.toHaveBeenCalled();
  });

  it("uses the page's own undo where there is no app", () => {
    const { get } = route();
    const browser = route({ active: () => get('find'), askApp: null });
    routeHistory(browser.made, true);
    expect(browser.made.pageUndo).toHaveBeenCalledWith(true);
    expect(browser.made.editor.redo).not.toHaveBeenCalled();
  });
});
