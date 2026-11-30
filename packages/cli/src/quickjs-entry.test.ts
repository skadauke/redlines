import { describe, expect, it } from 'vitest';
import './quickjs-entry.ts';

const PLAIN = '# Plan\n\nWe will ship the importer in March.\n';

/** A host over files in memory, as the program supplies one. */
function host(files: Record<string, string>, out: string[]) {
  return {
    readFile(path: string) {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      if (text === 'BAD') throw Object.assign(new Error('bad'), { name: 'NotUtf8' });
      return text;
    },
    writeFile: (path: string, text: string) => void (files[path] = text),
    stdout: (s: string) => void out.push(s),
    stderr: (s: string) => void out.push(s),
    nowMs: () => Date.parse('2026-10-31T23:30:45.678Z'),
    realpath: (path: string) => Promise.resolve(path),
    modeOf: () => 0o644,
    canWrite: () => true,
    rename(from: string, to: string) {
      files[to] = files[from] ?? '';
      delete files[from];
    },
    remove: (path: string) => void delete files[path],
    readStdin: () => '',
    randomHex: () => 'abababab',
  };
}

describe('redlinesMain', () => {
  it('runs a command over the host', async () => {
    const files = { 'plan.md': PLAIN };
    const out: string[] = [];
    Object.assign(globalThis, { __host: host(files, out) });
    const code = await globalThis.redlinesMain([
      ...['str-replace', 'plan.md', '--old', 'March', '--new', 'April'],
      ...['--as', 'claude-ada', '--for', 'ada'],
    ]);
    expect(code).toBe(0);
    expect(files['plan.md']).toContain('<!--sub ');
    expect(Object.keys(files)).toEqual(['plan.md']);
  });

  it('says that a file is not UTF-8 text, and exits 1', async () => {
    const out: string[] = [];
    Object.assign(globalThis, { __host: host({ 'bad.md': 'BAD' }, out) });
    expect(await globalThis.redlinesMain(['view', 'bad.md'])).toBe(1);
    expect(out.join('')).toBe(
      "bad.md isn't UTF-8 text, so redlines can't change it without damaging it.\n",
    );
  });
});

describe('a file open in the running Redlines (#1351)', () => {
  it('asks the app over the host, and hands it the edit instead of writing the file', async () => {
    const files = { '/docs/plan.md': PLAIN };
    const out: string[] = [];
    const lines: unknown[] = [];
    const shown = PLAIN.replace('importer', 'new importer');
    const appCall = (line: string) => {
      const asked = JSON.parse(line) as { open?: string; apply?: string };
      lines.push(asked);
      if (asked.open !== undefined) return JSON.stringify({ text: shown });
      return JSON.stringify({ ok: true, dropped: 0 });
    };
    Object.assign(globalThis, { __host: { ...host(files, out), appCall } });
    const code = await globalThis.redlinesMain([
      ...['str-replace', '/docs/plan.md', '--old', 'March', '--new', 'April'],
      ...['--as', 'claude-ada', '--name', 'Claude', '--for', 'ada'],
    ]);
    expect(code).toBe(0);
    expect(files['/docs/plan.md']).toBe(PLAIN);
    expect(lines[0]).toEqual({ open: '/docs/plan.md' });
    expect(lines[1]).toMatchObject({ agent: 'Claude' });
    expect((lines[1] as { apply: string }).apply).toContain('new importer');
  });

  it('writes the file when the app has it not open, or isn’t running', async () => {
    for (const answer of [JSON.stringify({ open: false }), null]) {
      const files = { 'plan.md': PLAIN };
      const out: string[] = [];
      Object.assign(globalThis, { __host: { ...host(files, out), appCall: () => answer } });
      const code = await globalThis.redlinesMain([
        ...['str-replace', 'plan.md', '--old', 'March', '--new', 'April'],
        ...['--as', 'claude-ada', '--for', 'ada'],
      ]);
      expect(code).toBe(0);
      expect(files['plan.md']).toContain('April');
    }
  });

  it('fails, and writes nothing, when the window holding the file doesn’t answer', async () => {
    const files = { 'plan.md': PLAIN };
    const out: string[] = [];
    const appCall = () => JSON.stringify({ error: 'The window is busy.' });
    Object.assign(globalThis, { __host: { ...host(files, out), appCall } });
    const code = await globalThis.redlinesMain([
      ...['str-replace', 'plan.md', '--old', 'March', '--new', 'April'],
      ...['--as', 'claude-ada', '--for', 'ada'],
    ]);
    expect(code).toBe(1);
    expect(out.join('')).toBe('The window is busy. Run the command again.\n');
    expect(files['plan.md']).toBe(PLAIN);
  });

  it('fails when the app answers the edit with why it can’t take it', async () => {
    const files = { 'plan.md': PLAIN };
    const out: string[] = [];
    const appCall = (line: string) =>
      line.startsWith('{"open"')
        ? JSON.stringify({ text: PLAIN })
        : JSON.stringify({ error: 'The window closed.' });
    Object.assign(globalThis, { __host: { ...host(files, out), appCall } });
    const code = await globalThis.redlinesMain([
      ...['str-replace', 'plan.md', '--old', 'March', '--new', 'April'],
      ...['--as', 'claude-ada', '--for', 'ada'],
    ]);
    expect(code).toBe(1);
    expect(out.join('')).toContain("Redlines didn't take the edit: The window closed.");
    expect(files['plan.md']).toBe(PLAIN);
  });
});
