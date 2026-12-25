// The command line has the fitting of grid tables from the start (#2237): the format library leaves
// it to its host, and an agent's edit in a cell of a `.qmd` file's grid table is fitted to the cell.
import { describe, expect, it, vi } from 'vitest';

const AS_CLAUDE = ['--as', 'claude-ada', '--name', 'Claude', '--for', 'ada'];
const QMD = [
  'Before.',
  '',
  '+-----+-----+',
  '| a   | b   |',
  '+-----+-----+',
  '',
  'After.',
  '',
].join('\n');

describe('grid tables in the command line (#2237)', () => {
  it('fits an edit in a cell, with no other module registering the fitting', async () => {
    // A fresh library, whose slot is empty, as the program's bundle starts.
    vi.resetModules();
    const { useGridTables } = await import('@redlines/format');
    expect(useGridTables(null), 'the library alone has none').toBeNull();
    vi.resetModules();
    const { redlines } = await import('./test-helpers.ts');
    const result = await redlines(
      ['str-replace', 'talk.qmd', '--old', '| a   |', '--new', '| apple |', ...AS_CLAUDE],
      { 'talk.qmd': QMD },
    );
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const { newestView } = await import('@redlines/format');
    // The column is made wider on every line, the cell's padding kept: the fitting's work.
    expect(newestView(result.files['talk.qmd']!).text).toBe(
      [
        'Before.',
        '',
        '+--------+-----+',
        '| apple  | b   |',
        '+--------+-----+',
        '',
        'After.',
        '',
      ].join('\n'),
    );
  });
});
