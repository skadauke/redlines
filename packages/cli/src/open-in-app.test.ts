// An agent's edit to a file open in Redlines goes to the app's window, not to the file (#1351):
// the window shows it at once among the person's unsaved edits, and the file is written when it is
// saved there. A file that isn't open, or an app that isn't running, is written as before.

import { newestView, parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { IN_THE_APP } from './run.ts';
import { redlines, type FakeApp } from './test-helpers.ts';

const PLAIN = '# Plan\n\nWe will ship the importer in March.\n';
const AS_CLAUDE = ['--as', 'claude-ada', '--name', 'Claude', '--for', 'ada'];
const SUGGEST = ['str-replace', 'plan.md', '--old', 'March', '--new', 'April', ...AS_CLAUDE];

function app(open: Record<string, string> = {}, more: Partial<FakeApp> = {}): FakeApp {
  return { open, asked: [], applied: [], ...more };
}

describe('a file open in Redlines', () => {
  it('hands the edit to the window, made from what it shows, and leaves the file', async () => {
    // The person typed in the window and hasn't saved.
    const shown = PLAIN.replace('importer', 'new importer');
    const running = app({ 'plan.md': shown });
    const result = await redlines(
      [...SUGGEST, '--note', 'Moved'],
      { 'plan.md': PLAIN },
      { app: running },
    );
    expect(result.code).toBe(0);
    expect(result.files['plan.md']).toBe(PLAIN);
    expect(result.operations).toEqual([]);
    expect(running.applied).toHaveLength(1);
    const { next, agent } = running.applied[0]!;
    expect(agent).toBe('Claude');
    expect(newestView(next).text).toBe('# Plan\n\nWe will ship the new importer in April.\n');
    expect(parse(next).marks.map((mark) => mark.entry.by)).toEqual(['claude-ada']);
    expect(result.stdout).toMatch(/^Suggested 1 change: /);
    expect(result.stderr).toBe(`${IN_THE_APP}\n`);
  });

  it('views what the window shows', async () => {
    const shown = PLAIN.replace('March', 'May');
    const result = await redlines(
      ['view', 'plan.md'],
      { 'plan.md': PLAIN },
      { app: app({ 'plan.md': shown }) },
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(shown);
    expect(result.operations).toEqual([]);
  });

  it('asks the app by the file’s real path', async () => {
    const running = app({ '/docs/plan.md': PLAIN });
    const result = await redlines(
      SUGGEST,
      { '/docs/plan.md': PLAIN },
      {
        app: running,
        links: { 'plan.md': '/docs/plan.md' },
      },
    );
    expect(result.code).toBe(0);
    expect(running.asked).toEqual(['/docs/plan.md']);
    expect(running.applied).toHaveLength(1);
    expect(result.files['/docs/plan.md']).toBe(PLAIN);
  });

  it('says so when some of the edit couldn’t be placed', async () => {
    const running = app({ 'plan.md': PLAIN }, { dropped: 1 });
    const result = await redlines(SUGGEST, { 'plan.md': PLAIN }, { app: running });
    expect(result.code).toBe(0);
    expect(result.stderr).toContain('1 of its changes were left out');
  });

  it('fails, and writes nothing, when the window doesn’t take the edit', async () => {
    const running = app({ 'plan.md': PLAIN }, { refuse: 'The document was closed.' });
    const result = await redlines(SUGGEST, { 'plan.md': PLAIN }, { app: running });
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      "Redlines didn't take the edit: The document was closed. Run the command again.\n",
    );
    expect(result.files['plan.md']).toBe(PLAIN);
    expect(result.operations).toEqual([]);
  });

  it('fails, and writes nothing, when the window holding the file doesn’t answer', async () => {
    const busy =
      'The window that has the file open in Redlines didn’t answer. Run the command again.';
    const running = app({ 'plan.md': PLAIN }, { busy });
    const result = await redlines(SUGGEST, { 'plan.md': PLAIN }, { app: running });
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(`${busy}\n`);
    expect(result.operations).toEqual([]);
  });

  it('names the command line for a decision, which names nobody', async () => {
    const suggested = await redlines(SUGGEST, { 'plan.md': PLAIN });
    const text = suggested.files['plan.md']!;
    const id = parse(text).marks[0]!.id;
    const running = app({ 'plan.md': text });
    const result = await redlines(['accept', 'plan.md', id], { 'plan.md': text }, { app: running });
    expect(result.code).toBe(0);
    expect(running.applied.map(({ agent }) => agent)).toEqual(['Command Line']);
    expect(result.files['plan.md']).toBe(text);
  });
});

describe('a file not open in Redlines', () => {
  it('is written as before, when the app holds other files', async () => {
    const running = app({ 'other.md': PLAIN });
    const result = await redlines(SUGGEST, { 'plan.md': PLAIN }, { app: running });
    expect(result.code).toBe(0);
    expect(running.asked).toEqual(['plan.md']);
    expect(running.applied).toEqual([]);
    expect(result.writes).toEqual(['plan.md']);
    expect(result.stderr).toBe('');
  });

  it('is written as before, when the app can’t be reached', async () => {
    const result = await redlines(
      SUGGEST,
      { 'plan.md': PLAIN },
      { app: app({}, { unreachable: true }) },
    );
    expect(result.code).toBe(0);
    expect(result.writes).toEqual(['plan.md']);
  });

  it('is never asked about for a text or code file, which holds no marks', async () => {
    const running = app({ 'notes.txt': 'Other\n' });
    const result = await redlines(
      ['view', 'notes.txt'],
      { 'notes.txt': 'Notes\n' },
      { app: running },
    );
    expect(result.stdout).toBe('Notes\n');
    expect(running.asked).toEqual([]);
  });
});
