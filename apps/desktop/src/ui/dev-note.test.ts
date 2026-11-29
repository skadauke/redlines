// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MarkImage } from '../dev-log.ts';
import { askDevNote, readImage } from './dev-note.ts';

afterEach(() => document.body.replaceChildren());

const SHOT: MarkImage = { type: 'image/png', base64: 'iVBORw0K' };

const open = (options: Partial<Parameters<typeof askDevNote>[0]> = {}) => {
  const restoreFocus = vi.fn();
  const answer = askDevNote({ container: document.body, restoreFocus, ...options });
  const sheet = document.querySelector<HTMLElement>('.rl-dev-note')!;
  const field = sheet.querySelector('textarea')!;
  const button = (text: string) =>
    Array.from(sheet.querySelectorAll('button')).find((b) => b.textContent === text);
  return { answer, sheet, field, button, restoreFocus };
};

const key = (target: Element, init: KeyboardEventInit) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));

describe('Write to Log’s sheet (#1387)', () => {
  it('takes a note of several lines, and writes it with ⌘↩', async () => {
    const { answer, field, restoreFocus } = open();
    expect(document.activeElement).toBe(field);
    field.value = 'The caret jumped\nto the top';
    key(field, { key: 'Enter' });
    expect(document.querySelector('.rl-dev-note')).not.toBeNull();
    key(field, { key: 'Enter', metaKey: true });
    expect(await answer).toEqual({ note: 'The caret jumped\nto the top', images: [] });
    expect(document.querySelector('.rl-sheet-backdrop')).toBeNull();
    expect(restoreFocus).toHaveBeenCalledOnce();
  });

  it('is cancelled with Escape', async () => {
    const { answer, field } = open();
    key(field, { key: 'Escape' });
    expect(await answer).toBeNull();
  });

  it('adds the window’s screenshot once, from its button, and a screenshot can be removed', async () => {
    const { answer, sheet, button } = open({ windowShot: SHOT });
    const add = button('Add Screenshot of Window')!;
    add.click();
    expect(add.disabled).toBe(true);
    expect(sheet.querySelectorAll('.rl-dev-note-shot img')).toHaveLength(1);
    sheet.querySelector<HTMLButtonElement>('.rl-dev-note-remove')!.click();
    expect(sheet.querySelectorAll('.rl-dev-note-shot')).toHaveLength(0);
    expect(add.disabled).toBe(false);
    add.click();
    button('Write')!.click();
    expect(await answer).toEqual({ note: '', images: [SHOT] });
  });

  it('has no window screenshot button where none can be taken', () => {
    const { button } = open();
    expect(button('Add Screenshot of Window')).toBeUndefined();
    expect(button('Cancel')).toBeDefined();
  });

  it('takes the pictures of a drop on the window while it is open, and lets go when it closes', async () => {
    let add: ((images: MarkImage[]) => void) | null = null;
    const stop = vi.fn();
    const { answer, sheet, button } = open({
      takeDrops: (given) => {
        add = given;
        return stop;
      },
    });
    add!([SHOT, { type: 'image/jpeg', base64: '/9j/' }]);
    expect(sheet.querySelectorAll('.rl-dev-note-shot')).toHaveLength(2);
    button('Write')!.click();
    expect((await answer)?.images).toHaveLength(2);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('reads a pasted picture as base64, and nothing else as one', async () => {
    const picture = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    expect(await readImage(picture)).toEqual({ type: 'image/png', base64: 'iVBORw==' });
    expect(await readImage(new Blob(['text'], { type: 'text/plain' }))).toBeNull();
  });
});
