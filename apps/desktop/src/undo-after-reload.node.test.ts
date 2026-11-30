// @vitest-environment happy-dom
// Undo after an agent changed the open file from the command line (design: Changes from outside,
// and Tests › Stage 3). The real `redlines` commands write the file, and the watcher fires. A change
// on disk is a step that ⌘Z takes back exactly, while the file keeps it until ⌘S (#1352), named for
// Ada's agents when it is nothing but their work. Under unsaved edits, it comes in beneath them.

import { parse, resolve, applyChanges, reviewView, type Parsed } from '@redlines/format';
import { run, type CliIo } from 'redlines';
import { afterEach, describe, expect, it } from 'vitest';
import { mergedFromDisk } from './document.ts';
import sample from './sample.md?raw';
import { ada, openWindow, PATH, type Window } from './undo-harness.ts';

const CLAUDE_ADA = ['--as', 'claude-ada', '--name', 'Claude', '--for', 'ada'];
const CLAUDE_BO = ['--as', 'claude-bo', '--name', 'Claude', '--for', 'bo'];

const windows: Window[] = [];
afterEach(() => {
  for (const window of windows.splice(0)) window.editor.destroy();
  document.body.replaceChildren();
});

/** The welcome document, open in a window as the app has it. */
async function open(doc = sample) {
  const w = await openWindow(doc);
  windows.push(w);

  /** An agent runs a command on the file, as `agent` says; the watcher hasn't fired yet. */
  const command = async (agent: string[], ...args: string[]) => {
    let stderr = '';
    const io: CliIo = {
      readFile: (path) => Promise.resolve(w.files.get(path) ?? ''),
      writeFile: (path, text) => Promise.resolve(void w.files.set(path, text)),
      stdout: () => {},
      stderr: (s) => (stderr += s),
      now: () => new Date('2026-11-01T10:05:00Z'),
      realpath: (path) => Promise.resolve(path),
      modeOf: () => Promise.resolve(0o644),
      canWrite: () => Promise.resolve(true),
      rename: (from, to) => {
        w.files.set(to, w.files.get(from) ?? '');
        w.files.delete(from);
        return Promise.resolve();
      },
      remove: (path) => Promise.resolve(void w.files.delete(path)),
      readStdin: () => Promise.resolve(''),
      randomHex: (n) => 'ab'.repeat(n),
    };
    const [name = '', ...rest] = args;
    expect(await run([name, PATH, ...rest, ...agent], io), stderr).toBe(0);
    return w.files.get(PATH)!;
  };
  /** An agent runs a command on the file, and the watcher fires. */
  const runs = async (agent: string[], ...args: string[]) => {
    const written = await command(agent, ...args);
    await w.changeOnDisk(written);
    return written;
  };
  /** Claude for Ada runs a command, and the window takes the file. */
  const claudeRuns = async (...args: string[]) => {
    const theirs = await runs(CLAUDE_ADA, ...args);
    expect(w.editor.getDoc()).toBe(theirs);
    expect(w.controller.state.dirty).toBe(false);
    return theirs;
  };

  return { w, command, runs, claudeRuns };
}

/** The file is sound: no warnings, and nothing after the ledger. */
function expectSound(text: string): Parsed {
  const parsed = parse(text);
  expect(parsed.warnings).toEqual([]);
  expect(text.slice(text.lastIndexOf('-->') + 3).trim()).toBe('');
  return parsed;
}

/** ⌘Z gives back `before` exactly, unsaved, while the file keeps `theirs`; ⇧⌘Z brings it back,
 * saved again; ⌘Z once more, and ⌘S writes `before`. */
async function expectTakenBack(w: Window, before: string, theirs: string) {
  w.undoKey();
  expect(w.editor.getDoc()).toBe(before);
  expect(w.controller.state.dirty).toBe(true);
  expect(w.files.get(PATH)).toBe(theirs);
  w.redoKey();
  expect(w.editor.getDoc()).toBe(theirs);
  expect(w.controller.state.dirty).toBe(false);
  w.undoKey();
  expect(await w.controller.save()).toBe(true);
  expect(w.files.get(PATH)).toBe(before);
  expect(w.overwriteAsked()).toBe(0);
  expect(w.notices).toEqual([]);
  expectSound(before);
}

describe('undo after your agent changed the file from the command line', () => {
  it('takes back Claude’s reply from the command line with ⌘Z, exactly, and the file keeps it until ⌘S', async () => {
    const { w, claudeRuns } = await open();
    const before = w.editor.getDoc();
    const theirs = await claudeRuns('reply', 'c8d2', '--text', 'Thanks, Ada.');
    const thread = expectSound(theirs).ledger.comments.find(({ id }) => id === 'c8d2');
    expect(thread?.replies.at(-1)).toMatchObject({ by: 'claude-ada', text: 'Thanks, Ada.' });
    await expectTakenBack(w, before, theirs);
  });

  it('takes back Claude’s suggestion from the command line with ⌘Z, exactly', async () => {
    const { w, claudeRuns } = await open();
    const before = w.editor.getDoc();
    const theirs = await claudeRuns(
      'str-replace',
      '--old',
      'Try it',
      '--new',
      'Try this now',
      '--note',
      'Clearer',
    );
    const suggestion = expectSound(theirs).marks.find((mark) => mark.entry.note === 'Clearer');
    expect(suggestion?.entry.by).toBe('claude-ada');
    await expectTakenBack(w, before, theirs);
  });

  it('takes back Claude’s comment from the command line with ⌘Z, exactly', async () => {
    const { w, claudeRuns } = await open();
    const before = w.editor.getDoc();
    const theirs = await claudeRuns(
      'comment',
      '--quote',
      'Try it',
      '--text',
      'Should this be a heading?',
    );
    expect(expectSound(theirs).ledger.comments.map(({ by, text }) => `${by}: ${text}`)).toContain(
      'claude-ada: Should this be a heading?',
    );
    await expectTakenBack(w, before, theirs);
  });

  it('takes back Claude’s change to a CRLF file exactly', async () => {
    const { w, claudeRuns } = await open(sample.replaceAll('\n', '\r\n'));
    const before = w.editor.getDoc();
    expect(before).not.toMatch(/[^\r]\n/);
    const theirs = await claudeRuns('str-replace', '--old', 'Try it', '--new', 'Try it now');
    expect(theirs).not.toMatch(/[^\r]\n/);
    await expectTakenBack(w, before, theirs);
  });

  it('takes back Claude’s change after your own edit, then your edit', async () => {
    const { w, claudeRuns } = await open();
    const start = w.editor.getDoc();
    w.editor.accept('k3x9');
    await w.controller.save();
    const mine = w.editor.getDoc();
    await claudeRuns('reply', 'c8d2', '--text', 'Thanks, Ada.');
    w.undoKey();
    expect(w.editor.getDoc()).toBe(mine);
    w.undoKey();
    expect(w.editor.getDoc()).toBe(start);
  });

  it('makes three commands in a row three steps', async () => {
    const { w, claudeRuns } = await open();
    const texts = [w.editor.getDoc()];
    texts.push(await claudeRuns('str-replace', '--old', 'Try it', '--new', 'Try it now'));
    texts.push(await claudeRuns('comment', '--quote', 'Open this', '--text', 'Which document?'));
    texts.push(await claudeRuns('reply', 'c8d2', '--text', 'Thanks, Ada.'));
    for (let i = texts.length - 2; i >= 0; i--) {
      w.undoKey();
      expect(w.editor.getDoc()).toBe(texts[i]);
    }
    for (let i = 1; i < texts.length; i++) {
      w.redoKey();
      expect(w.editor.getDoc()).toBe(texts[i]);
    }
    expect(w.notices).toEqual([]);
  });

  it('takes back Claude’s revision of its own suggestion, then the suggestion', async () => {
    const { w, claudeRuns } = await open();
    const before = w.editor.getDoc();
    const first = await claudeRuns('str-replace', '--old', 'Try it', '--new', 'Try it now');
    const id = parse(first).marks.find(
      (mark) => mark.entry.by === 'claude-ada' && mark.id !== 'p7qd',
    )?.id;
    expect(id).toBeDefined();
    const second = await claudeRuns(
      'str-replace',
      '--old',
      'Try it now',
      '--new',
      'Try it right now',
      '--note',
      'Sooner',
    );
    // The same suggestion, grown, with its note replaced: no new mark.
    expect(parse(second).marks.map((mark) => mark.id)).toEqual(
      parse(first).marks.map((mark) => mark.id),
    );
    expect(parse(second).ledger.marks[id!]?.note).toBe('Sooner');
    w.undoKey();
    expect(w.editor.getDoc()).toBe(first);
    w.undoKey();
    expect(w.editor.getDoc()).toBe(before);
  });

  it('takes back Claude’s reply in a resolved thread, and gives the thread back resolved', async () => {
    const { w, claudeRuns } = await open();
    // Ada resolved the thread in another window: a change of hers, which starts the history over.
    const mine = w.editor.getDoc();
    const resolved = applyChanges(
      mine,
      resolve(mine, 'c8d2', { author: ada, time: '2026-11-01T10:00Z' }),
    );
    await w.changeOnDisk(resolved);
    expect(w.editor.getDoc()).toBe(resolved);
    const theirs = await claudeRuns('reply', 'c8d2', '--text', 'One more thing.');
    expect(parse(theirs).ledger.comments.find(({ id }) => id === 'c8d2')?.resolved).toBeUndefined();
    w.undoKey();
    expect(w.editor.getDoc()).toBe(resolved);
    expect(w.editor.getParsed().ledger.comments.find(({ id }) => id === 'c8d2')?.resolved).toEqual({
      by: 'ada',
      at: '2026-11-01T10:00Z',
    });
  });

  it('brings Claude’s newer change in under your ⌘Z of its last one, which ⌘Z takes back too', async () => {
    const { w, runs, claudeRuns } = await open();
    const before = w.editor.getDoc();
    await claudeRuns('reply', 'c8d2', '--text', 'Thanks, Ada.');
    w.undoKey();
    expect(w.editor.getDoc()).toBe(before);
    const newer = await runs(CLAUDE_ADA, 'str-replace', '--old', 'Try it', '--new', 'Try it now');
    // Its suggestion is in, and its reply stays taken back: the ⌘Z is an unsaved edit of yours.
    const merged = w.editor.getDoc();
    const parsed = expectSound(merged);
    expect(parsed.marks.filter((mark) => mark.entry.by === 'claude-ada')).toHaveLength(
      parse(newer).marks.filter((mark) => mark.entry.by === 'claude-ada').length,
    );
    const thread = parsed.ledger.comments.find(({ id }) => id === 'c8d2');
    expect(thread?.replies.map(({ text }) => text)).not.toContain('Thanks, Ada.');
    expect(w.controller.state).toMatchObject({ dirty: true, notice: mergedFromDisk('Claude', 1) });
    // ⌘Z takes the change on disk back, ⇧⌘Z brings it again.
    w.undoKey();
    expect(w.editor.getDoc()).toBe(before);
    w.redoKey();
    expect(w.editor.getDoc()).toBe(merged);
    // ⌘S writes it, with nothing to ask: the file's change is in it.
    expect(await w.controller.save()).toBe(true);
    expect(w.overwriteAsked()).toBe(0);
    expect(w.files.get(PATH)).toBe(w.editor.getDoc());
    expect(w.controller.state).toMatchObject({ dirty: false });
  });
});

describe('undo after anyone else changed the file', () => {
  it('takes back Claude for Bo’s change with ⌘Z, exactly, as one step (#1352)', async () => {
    // Your reply, then Claude for Bo's reply.
    {
      const { w, runs } = await open();
      w.replyIn('c8d2', 'Agreed.');
      expect(w.controller.state.dirty).toBe(true);
      await w.controller.save();
      const before = w.editor.getDoc();
      const theirs = await runs(CLAUDE_BO, 'reply', 'c8d2', '--text', 'Thanks, Ada.');
      expect(w.editor.getDoc()).toBe(theirs);
      const thread = expectSound(theirs).ledger.comments.find(({ id }) => id === 'c8d2');
      expect(thread?.replies.map(({ by, text }) => `${by}: ${text}`)).toEqual([
        'claude-ada: Yes. Mention me in a comment and I answer in its thread, and I can suggest changes to the text it is about.',
        'ada: Agreed.',
        'claude-bo: Thanks, Ada.',
      ]);
      await expectTakenBack(w, before, theirs);
    }
    // Your tracked typing, then its suggestion.
    {
      const { w, runs } = await open();
      w.editor.setTracking(true);
      w.type(w.editor.view.state.doc.toString().indexOf('Each person'), 'Hello ');
      await w.controller.save();
      const before = w.editor.getDoc();
      const theirs = await runs(
        CLAUDE_BO,
        'str-replace',
        '--old',
        'Try it',
        '--new',
        'Try this now',
        '--note',
        'Clearer',
      );
      expect(w.editor.getDoc()).toBe(theirs);
      const parsed = expectSound(theirs);
      const suggestion = parsed.marks.find((mark) => mark.entry.note === 'Clearer');
      expect(suggestion?.entry.by).toBe('claude-bo');
      expect(reviewView(theirs)).toContain(
        `## Try {~~it~>this now~~}[${suggestion?.id} claude-bo]`,
      );
      await expectTakenBack(w, before, theirs);
    }
    // Your decision, then its comment.
    {
      const { w, runs } = await open();
      w.editor.accept('k3x9');
      await w.controller.save();
      const before = w.editor.getDoc();
      const theirs = await runs(CLAUDE_BO, 'comment', '--quote', 'Try it', '--text', 'A heading?');
      expect(w.editor.getDoc()).toBe(theirs);
      expect(expectSound(theirs).ledger.comments.map(({ by, text }) => `${by}: ${text}`)).toContain(
        'claude-bo: A heading?',
      );
      await expectTakenBack(w, before, theirs);
    }
  });

  it('takes back a change of Claude’s with one plain character more as one step', async () => {
    const { w, command } = await open();
    w.editor.accept('k3x9');
    await w.controller.save();
    const before = w.editor.getDoc();
    const theirs = await command(CLAUDE_ADA, 'reply', 'c8d2', '--text', 'Thanks, Ada.');
    const more = theirs.replace('# Welcome to Redlines', '# Welcome to Redlines!');
    await w.changeOnDisk(more);
    expect(w.editor.getDoc()).toBe(more);
    await expectTakenBack(w, before, more);
  });
});
