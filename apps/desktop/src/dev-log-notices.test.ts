// @vitest-environment happy-dom
// What the dev log makes of what the window tells the person (#1561): a refusal, whoever says it,
// is an entry with the text around it (#1388); an edit that was widened to keep the file and the
// document alike (#1188) is a `note` line, with no entry; any other notice is a line alone (an
// alert). A release build keeps the refusals as entries, with no keys, and no line (#1562). The
// editor and the Format plugin here are the real ones, wired as `main.ts` wires them.

import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor, type ViewMode } from '@redlines/editor';
import { createFormatting } from '@redlines/formatting';
import { UNREADABLE_LEDGER } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDevLog,
  documentHash,
  type DevLogEntryKind,
  type DevLogKind,
  type DevLogLink,
  type EntryFile,
} from './dev-log.ts';
import { eventContext, logNotices } from './dev-log-notices.ts';
import type { Notice } from './ui/notice.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/**
 * Waits for the entries to land. An entry is written after the document's hash, which is a digest
 * and takes as long as the machine lets it: a wait of a fixed time failed under load.
 */
const landed = (entries: unknown[], count = 1) =>
  vi.waitFor(() => expect(entries).toHaveLength(count), { timeout: 4000, interval: 5 });

/**
 * An editor and the Format plugin, as `main.ts` wires them to the dev log: the logged notice, the
 * editor's `onNotice` and the plugin's `refuse` from `logNotices`. What the link is asked to write
 * is kept: `lines` for the log's lines, `entries` for its folders; `shown` is what the person saw.
 * An entry is written only after the app has read where it was (`reads`, the times it did, which
 * is at the moment of the refusal): a notice that asks for none writes none, and no waiting shows it.
 */
async function mount(
  doc: string,
  {
    tracking = false,
    view,
    log = true,
    card,
  }: {
    tracking?: boolean;
    view?: ViewMode;
    log?: boolean;
    card?: (message: string) => boolean;
  } = {},
) {
  const lines: [DevLogKind, string][] = [];
  const entries: { kind: DevLogEntryKind; summary: string; files: EntryFile[] }[] = [];
  const link: DevLogLink = {
    // A release build keeps the refusals and the questions, and not the log (#1562).
    enabled: () => Promise.resolve(log),
    refusals: () => Promise.resolve(true),
    write: (kind, detail) => {
      lines.push([kind, detail]);
      return Promise.resolve();
    },
    reveal: () => Promise.resolve(),
    entry: (kind, summary, files) => {
      entries.push({ kind, summary, files });
      return Promise.resolve(`/logs/dev/entries/${entries.length}`);
    },
    snapshot: null,
    dropped: null,
  };
  const devLog = await createDevLog(link);
  const shown: string[] = [];
  const notice: Notice = {
    flash: (text) => shown.push(text),
    column: document.createElement('div'),
    destroy: () => {},
  };
  // The editor says its notices to `notices`, which reads the editor: as `main.ts` is written.
  let reads = 0;
  const notices = logNotices(
    notice,
    devLog,
    () => {
      reads++;
      return eventContext(editor, 'notes.md');
    },
    card,
  );
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author,
    tracking,
    ...(view ? { view } : {}),
    onNotice: notices.fromEditor,
  });
  open.push(editor);
  createFormatting(editor, {
    author,
    notice: (message) => notice.flash(message),
    refuse: notices.refuse,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  return { editor, notice, shown, lines, entries, reads: () => reads };
}

const select = (editor: Editor, anchor: number, head = anchor) =>
  editor.view.dispatch({ selection: { anchor, head } });

const parsed = (files: EntryFile[], name: string) =>
  JSON.parse(files.find((file) => file.name === name)?.text ?? 'null') as Record<string, unknown>;

const NO_HEADING_CODE =
  "A heading can't become a code block while Track Changes is on. Make it body text first.";
const HEADING = 'Intro.\n\n# Head\n\nEnd.\n';

const LEDGER = '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n';
/** Bo's inserted row crosses the rectangle that Bold formats: the format library can't write the
 * bold finely, and the table is replaced (the case of widen-notice.test.ts in the editor). */
const CROSSING = `| a | b | c |
| - | - | - |
| 11 | 12 | 13 |
| <!--ins m2bd row--> 21 | 22 | 23 |
| 31 | 32 | 33 |${LEDGER}  m2bd: {by: bo, at: 2026-11-01T10:00Z}\n-->\n`;
const WIDENED =
  'Tracked as a replacement of the whole table, so that the file and the document read alike.';

describe('a refusal that a command says (#1561)', () => {
  it('is an entry, with the text around it, as the editor’s own refusals are', async () => {
    const { editor, shown, lines, entries } = await mount(HEADING, {
      tracking: true,
      view: 'redlines',
    });
    select(editor, 10, 14);
    // Format ▸ Paragraph ▸ Code Block: the plugin refuses, and says why in its own words.
    expect(editor.commands.run('block.code')).toBe(false);
    await landed(entries);
    expect(shown).toEqual([NO_HEADING_CODE]);
    expect(entries.map(({ kind, summary }) => [kind, summary])).toEqual([
      ['refusal', NO_HEADING_CODE],
    ]);
    const entry = parsed(entries[0]!.files, 'refusal.json');
    expect(entry).toMatchObject({
      message: NO_HEADING_CODE,
      document: { name: 'notes.md', length: HEADING.length },
      selection: { anchor: 10, head: 14 },
      tracking: true,
      view: 'redlines',
      around: { from: 0, to: HEADING.length, text: HEADING },
    });
    expect(entry['hash']).toBe(await documentHash(editor.getDoc()));
    // What the person was told is a line as ever; the entry's own line is the app's to write.
    expect(lines).toEqual([['alert', NO_HEADING_CODE]]);
  });

  it('is read where the selection was when it was refused, not where it is when the entry lands', async () => {
    const { editor, entries } = await mount(HEADING, { tracking: true });
    select(editor, 10, 14);
    editor.commands.run('block.code');
    select(editor, 0);
    await landed(entries);
    expect(parsed(entries[0]!.files, 'refusal.json')['selection']).toEqual({
      anchor: 10,
      head: 14,
    });
  });

  it('is an entry when the editor says it too, as before', async () => {
    // Plain is read-only while Track Changes is on: the registry says why Bold is grayed.
    const { editor, entries } = await mount('One two three.\n', { tracking: true, view: 'raw' });
    select(editor, 4, 7);
    expect(editor.commands.run('format.bold')).toBe(false);
    await landed(entries);
    expect(entries.map(({ kind }) => kind)).toEqual(['refusal']);
    expect(parsed(entries[0]!.files, 'refusal.json')).toMatchObject({
      view: 'raw',
      tracking: true,
      selection: { anchor: 4, head: 7 },
    });
  });

  it('is an entry in a release build too, with no keys and no line, and the person is still told', async () => {
    const { editor, shown, lines, entries } = await mount(HEADING, { tracking: true, log: false });
    select(editor, 10, 14);
    editor.commands.run('block.code');
    expect(shown).toEqual([NO_HEADING_CODE]);
    await landed(entries);
    expect(entries.map(({ kind, summary }) => [kind, summary])).toEqual([
      ['refusal', NO_HEADING_CODE],
    ]);
    const entry = parsed(entries[0]!.files, 'refusal.json');
    expect(entry).toMatchObject({
      message: NO_HEADING_CODE,
      selection: { anchor: 10, head: 14 },
      around: { text: HEADING },
    });
    // The last keys and commands are the dev log's, and so are the document's name, length and
    // hash: a release entry holds the words and the text around them (#1562).
    expect(entry).not.toHaveProperty('recent');
    expect(entry).not.toHaveProperty('document');
    expect(entry).not.toHaveProperty('hash');
    expect(JSON.stringify(entry)).not.toContain('notes.md');
    // No `alert` line for what the person was told, and no line for the entry.
    expect(lines).toEqual([]);
  });
});

describe('a notice that refuses nothing (#1561)', () => {
  it('is no line and no entry in a release build', async () => {
    const { editor, notice, shown, lines, entries, reads } = await mount(CROSSING, {
      tracking: true,
      log: false,
    });
    notice.flash('Copied the answer.');
    select(editor, CROSSING.indexOf('12'), CROSSING.indexOf('33') + 2);
    // The widen notice is told from a refusal there too.
    editor.commands.run('format.bold');
    expect(shown).toEqual(['Copied the answer.', WIDENED]);
    expect(reads()).toBe(0);
    expect(lines).toEqual([]);
    expect(entries).toEqual([]);
  });

  it('is an alert line and no entry, whoever says it', async () => {
    const doc = 'Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n';
    const { editor, notice, shown, lines, entries, reads } = await mount(doc, { tracking: true });
    // The app's own notices: "Copied the answer.", "Couldn’t open the image.".
    notice.flash('Copied the answer.');
    notice.flash('Couldn’t open the image.');
    // A command's: an alert over a table goes below it, and says so (not a refusal).
    select(editor, 2, doc.indexOf('| 1') + 4);
    expect(editor.commands.run('block.alert')).toBe(true);
    expect(shown).toHaveLength(3);
    expect(shown[2]).toMatch(/put below it/);
    expect(lines).toEqual(shown.map((text) => ['alert', text]));
    // An entry begins by reading where the window is: none was asked for, so none will land.
    expect(reads()).toBe(0);
    expect(entries).toEqual([]);
  });

  it('is a note line, and no entry, when an edit was widened to keep the file and the document alike', async () => {
    const { editor, shown, lines, entries, reads } = await mount(CROSSING, { tracking: true });
    select(editor, CROSSING.indexOf('12'), CROSSING.indexOf('33') + 2);
    editor.commands.run('format.bold');
    expect(editor.getDoc()).not.toBe(CROSSING);
    // The person still sees it, once; the log calls it a note, which is not a refusal to study.
    expect(shown).toEqual([WIDENED]);
    expect(lines.filter(([kind]) => kind === 'note')).toEqual([['note', WIDENED]]);
    expect(reads()).toBe(0);
    expect(entries).toEqual([]);
  });
});

describe('a refusal that offers a button (#1601)', () => {
  const DAMAGED = 'a b\n\n<!-- redlines\nversion: 1\npeople: {ada: {name: Ada\n-->\n';

  it('is shown as a card, not as passing words, and is an entry and a line of the log', async () => {
    const cards: string[] = [];
    const { editor, shown, lines, entries } = await mount(DAMAGED, {
      tracking: true,
      view: 'redlines',
      card: (message) => {
        cards.push(message);
        return true;
      },
    });
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    await landed(entries);
    expect(cards).toEqual([UNREADABLE_LEDGER]);
    expect(shown).toEqual([]);
    expect(lines).toContainEqual(['alert', UNREADABLE_LEDGER]);
    expect(entries.map(({ kind, summary }) => [kind, summary])).toEqual([
      ['refusal', UNREADABLE_LEDGER],
    ]);
  });

  it('is passing words when no card is made for it', async () => {
    const { editor, shown, entries } = await mount(DAMAGED, { tracking: true, view: 'redlines' });
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    await landed(entries);
    expect(shown).toEqual([UNREADABLE_LEDGER]);
  });
});
