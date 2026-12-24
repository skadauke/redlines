import { describe, expect, it } from 'vitest';
import {
  assess,
  assign,
  displayKey,
  explain,
  keyOf,
  menuKey,
  ariaKey,
  normalizeKey,
  recordKey,
  type ShortcutEntry,
} from './shortcuts.ts';
import type { System } from './system.ts';

const entry = (id: string, key: string | null, extra: Partial<ShortcutEntry> = {}) => ({
  id,
  menu: 'Format',
  title: id,
  default: key === null ? null : normalizeKey(key),
  ...extra,
});

const entries = [
  entry('Italic', 'Mod-i'),
  entry('Bold', 'Mod-b'),
  entry('Palette', 'Mod-Shift-p'),
  entry('Accept', null),
  entry('Quit', 'Mod-q', { locked: true }),
];

describe('normalizeKey', () => {
  it('writes ⌘⇧P and ⇧⌘P as one key, in either notation', () => {
    expect(normalizeKey('Mod-Shift-P')).toBe('Shift-Mod-p');
    expect(normalizeKey('Shift-Mod-p')).toBe('Shift-Mod-p');
    expect(normalizeKey('Shift+CmdOrCtrl+P')).toBe('Shift-Mod-p');
    expect(normalizeKey('CmdOrCtrl+Shift+P')).toBe('Shift-Mod-p');
  });

  it('keeps a minus, a plus and named keys', () => {
    expect(normalizeKey('Mod--')).toBe('Mod--');
    expect(normalizeKey('CmdOrCtrl+-')).toBe('Mod--');
    expect(normalizeKey('Ctrl+Cmd+=')).toBe('Ctrl-Mod-=');
    expect(normalizeKey('Alt-Return')).toBe('Alt-Enter');
  });

  it('writes the menu bar’s notation and the Mac’s glyphs', () => {
    expect(menuKey('Shift-Mod-p')).toBe('Shift+CmdOrCtrl+P');
    expect(menuKey('Ctrl-ArrowUp')).toBe('Ctrl+ArrowUp');
    expect(ariaKey('Mod-Alt-1')).toBe('Alt+Meta+1');
    expect(ariaKey('Shift-Mod-e')).toBe('Shift+Meta+E');
    expect(displayKey('Mod-Shift-p')).toBe('⇧⌘P');
    expect(displayKey('Alt-Enter')).toBe('⌥↩');
  });
});

describe('assess', () => {
  it('says a free key is free, and a command’s own key is its own', () => {
    expect(assess(entries, {}, 'Bold', 'Mod-Alt-j').kind).toBe('free');
    expect(assess(entries, {}, 'Bold', 'Mod-b').kind).toBe('same');
  });

  it('asks about a key in use, in whatever order its modifiers are written', () => {
    const result = assess(entries, {}, 'Bold', 'Mod-i');
    expect(result).toMatchObject({ kind: 'conflict', with: { id: 'Italic' } });
    expect(explain(result, 'Mod-i')).toBe('⌘I is Italic’s.');
    expect(assess(entries, {}, 'Bold', 'Mod-P').kind).toBe('free');
    expect(assess(entries, {}, 'Bold', 'Shift-Mod-p').kind).toBe('conflict');
    expect(assess(entries, {}, 'Bold', 'Mod-Shift-p').kind).toBe('conflict');
  });

  it('refuses the keys macOS keeps, and the system’s Cut, Copy and Paste', () => {
    for (const key of ['Mod-q', 'Mod-h', 'Mod-m', 'Mod-Space', 'Ctrl-ArrowUp', 'Ctrl-ArrowDown']) {
      expect(assess(entries, {}, 'Bold', key, 'mac').kind).toBe('reserved');
    }
    expect(assess(entries, {}, 'Bold', 'Mod-c', 'mac').kind).toBe('reserved');
    // Edit › Select More and Select All (#2354).
    expect(assess(entries, {}, 'Bold', 'Mod-a', 'mac').kind).toBe('reserved');
    expect(assess(entries, {}, 'Bold', 'Shift-Mod-a', 'mac').kind).toBe('reserved');
    expect(explain(assess(entries, {}, 'Bold', 'Mod-h', 'mac'), 'Mod-h', 'mac')).toBe(
      '⌘H is kept by macOS for Hide.',
    );
  });

  it('refuses the keys each other system keeps, and leaves the Mac’s to them', () => {
    for (const system of ['windows', 'linux'] as const) {
      for (const key of ['Alt-F4', 'Alt-Tab', 'Alt-Space', 'Mod-q', 'Mod-w', 'Mod-c']) {
        expect(assess(entries, {}, 'Bold', key, system).kind).toBe('reserved');
      }
      // ⌘H is Hide on the Mac; with Ctrl it is free.
      expect(assess(entries, {}, 'Bold', 'Mod-h', system).kind).toBe('free');
      expect(assess(entries, {}, 'Bold', 'Ctrl-ArrowUp', system).kind).toBe('free');
    }
    expect(assess(entries, {}, 'Bold', 'Alt-F4', 'mac').kind).toBe('free');
    expect(assess(entries, {}, 'Bold', 'Alt-Mod-ArrowLeft', 'linux').kind).toBe('reserved');
    expect(
      explain(assess(entries, {}, 'Bold', 'Alt-Tab', 'windows'), 'Alt-Tab', 'windows'),
    ).toContain('is kept by Windows for the app switcher.');
    expect(explain({ kind: 'needs-modifier' }, 'k', 'linux')).toBe('A shortcut needs Ctrl or Alt.');
  });

  it('needs ⌘, ⌃ or ⌥', () => {
    expect(explain({ kind: 'needs-modifier' }, 'k', 'mac')).toBe('A shortcut needs ⌘, ⌃ or ⌥.');
    expect(assess(entries, {}, 'Bold', 'k').kind).toBe('needs-modifier');
    expect(assess(entries, {}, 'Bold', 'Shift-k').kind).toBe('needs-modifier');
    expect(assess(entries, {}, 'Bold', 'Alt-Shift-k').kind).toBe('free');
  });

  it('sees a key that was changed, not the default it left', () => {
    const overrides = { Italic: 'Mod-Alt-i' };
    expect(assess(entries, overrides, 'Bold', 'Mod-i').kind).toBe('free');
    expect(assess(entries, overrides, 'Bold', 'Mod-Alt-i').kind).toBe('conflict');
  });
});

describe('assign', () => {
  it('Replace leaves the other command with no key', () => {
    const next = assign(entries, {}, 'Bold', 'Mod-i');
    expect(next).toEqual({ Bold: 'Mod-i', Italic: '' });
    expect(keyOf(entries, next, 'Italic')).toBeNull();
    expect(keyOf(entries, next, 'Bold')).toBe('Mod-i');
  });

  it('a command given its own key back has no override', () => {
    const changed = assign(entries, {}, 'Bold', 'Mod-Alt-j');
    expect(assign(entries, changed, 'Bold', 'Mod-b')).toEqual({});
  });

  it('clears a key with "" and gives a keyless command one', () => {
    expect(assign(entries, {}, 'Bold', null)).toEqual({ Bold: '' });
    expect(assign(entries, {}, 'Accept', 'Mod-Alt-a')).toEqual({ Accept: 'Alt-Mod-a' });
    expect(assign(entries, { Accept: 'Mod-Alt-a' }, 'Accept', null)).toEqual({});
  });

  it('refuses reserved keys and locked commands, and changes nothing', () => {
    const none = {};
    expect(assign(entries, none, 'Bold', 'Mod-q')).toBe(none);
    expect(assign(entries, none, 'Quit', 'Mod-Alt-q')).toBe(none);
    expect(assign(entries, none, 'Bold', 'Mod-q')).toBe(none);
  });
});

describe('recordKey', () => {
  const press = (
    code: string,
    mods: Partial<Record<string, boolean>> = {},
    system: System = 'mac',
  ) =>
    recordKey(
      {
        code,
        metaKey: !!mods['meta'],
        ctrlKey: !!mods['ctrl'],
        altKey: !!mods['alt'],
        shiftKey: !!mods['shift'],
      },
      system,
    );

  it('reads a key by its position, whatever Option typed', () => {
    expect(press('KeyP', { meta: true, shift: true })).toEqual({ kind: 'key', key: 'Shift-Mod-p' });
    expect(press('Digit4', { meta: true, alt: true })).toEqual({ kind: 'key', key: 'Alt-Mod-4' });
    expect(press('Enter', { alt: true })).toEqual({ kind: 'key', key: 'Alt-Enter' });
    expect(press('BracketRight', { meta: true, alt: true })).toEqual({
      kind: 'key',
      key: 'Alt-Mod-]',
    });
  });

  it('Esc cancels, ⌫ clears, and a modifier alone waits', () => {
    expect(press('Escape')).toEqual({ kind: 'cancel' });
    expect(press('Backspace')).toEqual({ kind: 'clear' });
    expect(press('MetaLeft', { meta: true })).toEqual({ kind: 'wait' });
  });

  it('reads ⌃ as ⌃ on the Mac, and Ctrl as the command key elsewhere', () => {
    expect(press('KeyS', { ctrl: true })).toEqual({ kind: 'key', key: 'Ctrl-s' });
    expect(press('KeyS', { ctrl: true, meta: true })).toEqual({ kind: 'key', key: 'Ctrl-Mod-s' });
    for (const system of ['windows', 'linux'] as const) {
      expect(press('KeyS', { ctrl: true }, system)).toEqual({ kind: 'key', key: 'Mod-s' });
      expect(press('KeyP', { ctrl: true, shift: true }, system)).toEqual({
        kind: 'key',
        key: 'Shift-Mod-p',
      });
      // The Windows or Super key is the system's.
      expect(press('KeyS', { meta: true }, system)).toEqual({ kind: 'wait' });
      // AltGr, which Windows reports as Ctrl and Alt.
      expect(press('KeyQ', { ctrl: true, alt: true }, system)).toEqual({
        kind: 'key',
        key: 'Alt-Mod-q',
      });
    }
  });
});
