// @vitest-environment happy-dom

import { describe, expect, it, vi } from 'vitest';
import {
  createDevLog,
  documentHash,
  imageExtension,
  keyName,
  KEYS_KEPT,
  type DevLogEntryKind,
  type DevLogKind,
  type DevLogLink,
  type EntryFile,
  type MarkState,
} from './dev-log.ts';
import type { KeptEntry } from './kept-refusals.ts';

function link(
  enabled: boolean,
  snapshot: string | null = null,
  { refusals, kept }: { refusals?: boolean; kept?: KeptEntry[] } = {},
) {
  const lines: [DevLogKind, string][] = [];
  const entries: { kind: DevLogEntryKind; summary: string; files: EntryFile[] }[] = [];
  const made: DevLogLink = {
    enabled: () => Promise.resolve(enabled),
    write: (kind, detail) => {
      lines.push([kind, detail]);
      return Promise.resolve();
    },
    reveal: vi.fn(() => Promise.resolve()),
    entry: (kind, summary, files) => {
      entries.push({ kind, summary, files });
      return Promise.resolve(`/logs/dev/entries/${entries.length}`);
    },
    snapshot: snapshot === null ? null : () => Promise.resolve(snapshot),
    dropped: (id) => Promise.resolve([{ type: 'image/jpeg', base64: `drop${id}` }]),
    // A release build keeps the refusals alone (#1562): `refusals` says the app does.
    ...(refusals === undefined ? {} : { refusals: () => Promise.resolve(refusals) }),
    ...(kept ? { recent: (count: number) => Promise.resolve(kept.slice(0, count)) } : {}),
  };
  return { made, lines, entries };
}

const STATE: MarkState = {
  text: '# Notes\n\nSecret words\n',
  name: 'notes.md',
  path: '/docs/notes.md',
  dirty: true,
  selection: [{ anchor: 11, head: 14, from: 11, to: 14 }],
  caret: { line: 3, column: 5 },
  view: 'redlines',
  tracking: true,
  textSize: 0.5,
  zoom: 1.25,
  window: { width: 1200, height: 800, scale: 2, scrollTop: 40 },
  open: { sheets: [], notice: 'Can’t track a change in code', notifications: ['Updated'] },
  runs: ['thread c1 Claude running'],
};

const file = (files: EntryFile[], name: string) => files.find((f) => f.name === name);
const parsed = (files: EntryFile[], name: string) =>
  JSON.parse(file(files, name)?.text ?? 'null') as Record<string, unknown>;

describe('the dev log (#1205)', () => {
  it('does nothing in a release build, which the app says has no log, and in a tab with none', async () => {
    const { made, lines, entries } = link(false);
    for (const log of [await createDevLog(made), await createDevLog(null)]) {
      expect(log.enabled).toBe(false);
      log.log('alert', 'anything');
      await log.writeMark('odd', [], STATE);
      await log.writeRefusal('No', {});
      await log.writeQuestion('Make edit?', 'Cancel', {});
      expect(await log.snapshot()).toBeNull();
      log.watchKeys(document)();
    }
    expect(lines).toEqual([]);
    expect(entries).toEqual([]);
  });

  it('keeps lines in a dev build', async () => {
    const { made, lines } = link(true);
    const log = await createDevLog(made);
    expect(log.enabled).toBe(true);
    log.log('alert', 'Saved the PDF.');
    expect(lines).toEqual([['alert', 'Saved the PDF.']]);
  });

  it('names a key, never the character typed, and keeps the last fifty keys and commands', async () => {
    expect(keyName({ key: 'a' })).toBe('char');
    expect(keyName({ key: 'A', shiftKey: true })).toBe('char');
    expect(keyName({ key: 'Backspace' })).toBe('Backspace');
    expect(keyName({ key: 'k', ctrlKey: true, shiftKey: true })).toBe('⌃⇧K');
    expect(KEYS_KEPT).toBe(50);
    const { made } = link(true);
    const log = await createDevLog(made);
    const stop = log.watchKeys(document);
    for (let i = 0; i < 60; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true }));
    log.noteCommand('save');
    stop();
    const recent = log.recent();
    expect(recent).toHaveLength(50);
    expect(recent.slice(-3)).toEqual(['key char', 'key ⌘Z', 'command save']);
  });
});

describe('a mark (#1387)', () => {
  it('is a folder of the note, the whole document, the state and the screenshots', async () => {
    const { made, entries } = link(true);
    const log = await createDevLog(made);
    const stop = log.watchKeys(document);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    log.noteCommand('toggleTracking');
    stop();
    const images = [
      { type: 'image/png', base64: 'iVBORw0K' },
      { type: 'image/jpeg', base64: '/9j/4AAQ' },
    ];
    await log.writeMark('The caret jumped\nafter I pressed Return', images, STATE);
    expect(entries).toHaveLength(1);
    const [{ kind, summary, files }] = entries as [(typeof entries)[number]];
    expect(kind).toBe('mark');
    expect(summary).toBe('The caret jumped');
    expect(files.map((f) => f.name)).toEqual([
      'note.txt',
      'document.md',
      'state.json',
      'screenshot-1.png',
      'screenshot-2.jpg',
    ]);
    expect(file(files, 'note.txt')?.text).toBe('The caret jumped\nafter I pressed Return\n');
    // The whole document, as the window holds it, marks and ledger and all.
    expect(file(files, 'document.md')?.text).toBe(STATE.text);
    expect(file(files, 'screenshot-2.jpg')?.base64).toBe('/9j/4AAQ');
    const state = parsed(files, 'state.json');
    expect(state).toMatchObject({
      name: 'notes.md',
      path: '/docs/notes.md',
      selection: [{ anchor: 11, head: 14, from: 11, to: 14 }],
      caret: { line: 3, column: 5 },
      view: 'redlines',
      tracking: true,
      textSize: 0.5,
      zoom: 1.25,
      window: { width: 1200, height: 800, scale: 2, scrollTop: 40 },
      open: { notice: 'Can’t track a change in code', notifications: ['Updated'] },
      runs: ['thread c1 Claude running'],
      hash: await documentHash(STATE.text),
      length: STATE.text.length,
      recent: ['key Return', 'command toggleTracking'],
      screenshots: ['screenshot-1.png', 'screenshot-2.jpg'],
    });
    // The text is in document.md alone.
    expect(state['text']).toBeUndefined();
  });

  it('takes a screenshot of the window where the app can, and the pictures of a drop', async () => {
    const withShot = await createDevLog(link(true, 'iVBOR').made);
    expect(withShot.canSnapshot).toBe(true);
    expect(await withShot.snapshot()).toEqual({ type: 'image/png', base64: 'iVBOR' });
    expect(await withShot.dropped(7)).toEqual([{ type: 'image/jpeg', base64: 'drop7' }]);
    const without = await createDevLog(link(true).made);
    expect(without.canSnapshot).toBe(false);
    expect(await without.snapshot()).toBeNull();
  });

  it('keeps a line when the folder can’t be written', async () => {
    const { made, lines } = link(true);
    made.entry = () => Promise.reject(new Error('disk full'));
    const log = await createDevLog(made);
    await log.writeMark('odd', [], STATE);
    expect(lines).toEqual([['mark', 'odd (no entry: Error: disk full)']]);
  });

  it('saves a picture by its type', () => {
    expect(imageExtension('image/png')).toBe('png');
    expect(imageExtension('image/jpeg')).toBe('jpg');
    expect(imageExtension('image/svg+xml')).toBe('svg');
    expect(imageExtension('image/heic')).toBe('heic');
    expect(imageExtension('text/plain')).toBe('png');
  });
});

describe('a refusal and a question (#1388)', () => {
  it('are each an entry with their words, the last keys and where they happened', async () => {
    const { made, entries } = link(true);
    const log = await createDevLog(made);
    const stop = log.watchKeys(document);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    stop();
    const context = { hash: '3f9a8c1b2d4e', tracking: true, around: { text: 'Some text' } };
    await log.writeRefusal('Can’t track a change in code.', context);
    await log.writeQuestion('Make edit without tracking?', 'Make Edit', context);
    expect(entries.map((e) => [e.kind, e.summary])).toEqual([
      ['refusal', 'Can’t track a change in code.'],
      ['question', 'Make edit without tracking? → Make Edit'],
    ]);
    expect(parsed(entries[0]!.files, 'refusal.json')).toEqual({
      message: 'Can’t track a change in code.',
      recent: ['key Backspace'],
      ...context,
    });
    expect(parsed(entries[1]!.files, 'question.json')).toEqual({
      question: 'Make edit without tracking?',
      answer: 'Make Edit',
      recent: ['key Backspace'],
      ...context,
    });
  });
});

describe('a release build keeps the refusals and the questions, and nothing else (#1562)', () => {
  const context = { hash: '3f9a8c1b2d4e', tracking: true, around: { text: 'Some text' } };
  // What an entry holds of the document that says which one: its file's name, and a hash of its text.
  const identity = { document: { name: 'Merger plan.md', length: 9 }, hash: '3f9a8c1b2d4e' };

  it('writes them as entries with no keys, and no line, mark or screenshot', async () => {
    const { made, lines, entries } = link(false, 'iVBOR', { refusals: true });
    const log = await createDevLog(made);
    // The whole dev log is not kept, and the refusals are.
    expect(log.enabled).toBe(false);
    expect(log.keepsRefusals).toBe(true);
    expect(log.canSnapshot).toBe(false);
    // The keys and commands are not noted, so that none can go into an entry.
    const stop = log.watchKeys(document);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    stop();
    log.noteCommand('save');
    expect(log.recent()).toEqual([]);
    log.log('alert', 'Saved the PDF.');
    await log.writeMark('odd', [], STATE);
    expect(await log.snapshot()).toBeNull();
    expect(await log.dropped(1)).toEqual([]);
    expect(lines).toEqual([]);
    expect(entries).toEqual([]);
    await log.writeRefusal('Can’t track a change in code.', context);
    await log.writeQuestion('Make edit without tracking?', 'Cancel', context);
    expect(entries.map((e) => [e.kind, e.summary])).toEqual([
      ['refusal', 'Can’t track a change in code.'],
      ['question', 'Make edit without tracking? → Cancel'],
    ]);
    expect(parsed(entries[0]!.files, 'refusal.json')).toEqual({
      message: 'Can’t track a change in code.',
      tracking: true,
      around: { text: 'Some text' },
    });
    expect(parsed(entries[1]!.files, 'question.json')).toEqual({
      question: 'Make edit without tracking?',
      answer: 'Cancel',
      tracking: true,
      around: { text: 'Some text' },
    });
    // No line for a folder it couldn't write, either.
    made.entry = () => Promise.reject(new Error('disk full'));
    await log.writeRefusal('Again.', context);
    expect(lines).toEqual([]);
  });

  it('leaves the document’s name, length and hash out of an entry, which a dev build keeps', async () => {
    const release = link(false, null, { refusals: true });
    const log = await createDevLog(release.made);
    await log.writeRefusal('Can’t track a change in code.', { ...context, ...identity });
    await log.writeQuestion('Make edit without tracking?', 'Cancel', { ...context, ...identity });
    for (const [entry, file] of [
      [release.entries[0]!, 'refusal.json'],
      [release.entries[1]!, 'question.json'],
    ] as const) {
      const written = parsed(entry.files, file);
      expect(written).not.toHaveProperty('document');
      expect(written).not.toHaveProperty('hash');
      // The words around it are what an entry is for.
      expect(written['around']).toEqual({ text: 'Some text' });
      expect(JSON.stringify(written)).not.toContain('Merger');
    }
    const dev = link(true);
    await (await createDevLog(dev.made)).writeRefusal('No.', { ...context, ...identity });
    expect(parsed(dev.entries[0]!.files, 'refusal.json')).toMatchObject(identity);
  });

  it('is kept by a link that says so, and by none that does not: a tab, or an app that has none', async () => {
    for (const none of [link(false).made, link(false, null, { refusals: false }).made, null]) {
      const log = await createDevLog(none);
      expect(log.keepsRefusals).toBe(false);
      await log.writeRefusal('No.', context);
    }
    const broken = link(false, null, { refusals: true }).made;
    broken.refusals = () => Promise.reject(new Error('no app'));
    expect((await createDevLog(broken)).keepsRefusals).toBe(false);
    // A dev build keeps them as ever, with the keys.
    const dev = await createDevLog(link(true).made);
    expect(dev.keepsRefusals).toBe(true);
  });

  it('reads the newest back for a report, and leaves out what is no refusal', async () => {
    const kept: KeptEntry[] = [
      { name: '2026-11-30T03-02-26Z-main-refusal', text: JSON.stringify({ message: 'No.' }) },
      { name: '2026-11-30T03-02-20Z-main-refusal', text: 'not json' },
      { name: '2026-11-30T03-02-10Z-main-question', text: JSON.stringify({ question: 'Q?' }) },
    ];
    for (const build of [false, true]) {
      const log = await createDevLog(link(build, null, { refusals: true, kept }).made);
      expect((await log.recentRefusals(5)).map((each) => each.message)).toEqual(['No.', 'Q?']);
      expect(await log.recentRefusals(1)).toHaveLength(1);
    }
    // None where the app can't be asked, or isn't there.
    const none = await createDevLog(link(false, null, { refusals: true }).made);
    expect(await none.recentRefusals(5)).toEqual([]);
    const failing = link(false, null, { refusals: true, kept });
    failing.made.recent = () => Promise.reject(new Error('no app'));
    expect(await (await createDevLog(failing.made)).recentRefusals(5)).toEqual([]);
    expect(await (await createDevLog(null)).recentRefusals(5)).toEqual([]);
  });
});
