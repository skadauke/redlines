import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readNumbers, writeText, type Numbers } from './size-files.ts';

// The size report fails nothing (scripts/size-report.ts): a file it can't read or write is a
// sentence, never a throw.

const folder = mkdtempSync(join(tmpdir(), 'size-files-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const missing = join(folder, 'no-such-folder', 'numbers.json');

const NUMBERS: Numbers = {
  bytes: 30,
  gzipBytes: 20,
  lines: { 'packages/format': { bytes: 10, gzipBytes: 6 } },
};

describe('the numbers --against reads', () => {
  it('are read back as --json wrote them', () => {
    const file = join(folder, 'numbers.json');
    expect(writeText(file, `${JSON.stringify(NUMBERS, null, 2)}\n`)).toBeNull();
    expect(readNumbers(file)).toEqual(NUMBERS);
  });

  it('are a sentence, not a throw, when the file is missing', () => {
    const read = readNumbers(missing);
    expect(read).toBeTypeOf('string');
    expect(read).toContain(missing);
    expect(read).toContain("can't be read");
    expect(read).not.toContain('\n');
  });

  it('are a sentence when the file is something else', () => {
    const file = join(folder, 'other.json');
    writeFileSync(file, 'not json');
    expect(readNumbers(file)).toBe(`${file} isn't JSON`);
    for (const other of [
      '[]',
      'null',
      '{"bytes": 1}',
      '{"bytes": 1, "gzipBytes": 1, "lines": {"a": {"bytes": "1", "gzipBytes": 1}}}',
      '{"bytes": 1, "gzipBytes": 1, "lines": {"a": null}}',
    ]) {
      writeFileSync(file, other);
      expect(readNumbers(file), other).toBe(`${file} doesn't hold a size report's numbers`);
    }
  });
});

describe("GitHub's step summary, and --json", () => {
  it('is written at the end of what the step already wrote', () => {
    const file = join(folder, 'summary.md');
    writeFileSync(file, 'before\n');
    expect(writeText(file, '### table\n', true)).toBeNull();
    expect(readFileSync(file, 'utf8')).toBe('before\n### table\n');
  });

  it('is a sentence, not a throw, when the path can’t be written', () => {
    for (const append of [true, false]) {
      const wrote = writeText(missing, 'text', append);
      expect(wrote).toBeTypeOf('string');
      expect(wrote).toContain(missing);
      expect(wrote).toContain("can't be written");
      expect(wrote).not.toContain('\n');
    }
  });
});
