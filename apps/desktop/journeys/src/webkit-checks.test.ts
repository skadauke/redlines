import { describe, expect, it } from 'vitest';
import {
  CHECKS,
  DETAIL_MAX,
  KNOWN_RED,
  capped,
  judge,
  readLine,
  type Line,
} from './webkit-checks.ts';

const lines = (prefix: string, texts: string[]): Line[] =>
  texts.flatMap((text) => readLine(prefix, text) ?? []);

describe('pnpm checks reads a check’s console lines', () => {
  it('runs the six checks a plain page can run, and not the zoom check', () => {
    expect(CHECKS.map((check) => check.env)).toEqual([
      'VITE_BLOCK_CHECK',
      'VITE_TABLE_CHECK',
      'VITE_STRUCK_CHECK',
      'VITE_PALETTE_CHECK',
      'VITE_SIMPLE_CHECK',
      'VITE_PRINT_CHECK',
    ]);
  });

  it('reads pass, FAIL and done lines, and leaves other checks’ lines alone', () => {
    expect(readLine('TABLE-CHECK', 'TABLE-CHECK a-row pass')).toEqual({
      kind: 'pass',
      row: 'a-row',
    });
    expect(readLine('TABLE-CHECK', 'TABLE-CHECK a-row FAIL {"x":1}')).toEqual({
      kind: 'fail',
      row: 'a-row',
      detail: '{"x":1}',
    });
    expect(readLine('TABLE-CHECK', 'TABLE-CHECK done 3 passed, 1 failed')).toEqual({
      kind: 'done',
      passed: 3,
      failed: 1,
    });
    expect(readLine('TABLE-CHECK', 'BLOCK-CHECK a-row pass')).toBeUndefined();
    expect(readLine('PRINT-CHECK', 'PRINT-CHECK {"documentLines":1599}')?.kind).toBe('other');
  });

  it('passes a check whose rows all pass', () => {
    const outcome = judge(
      'table',
      lines('TABLE-CHECK', ['TABLE-CHECK a pass', 'TABLE-CHECK done 1 passed, 0 failed']),
    );
    expect(outcome.failures).toEqual([]);
  });

  it('fails a check with a red row, and names it', () => {
    const outcome = judge(
      'table',
      lines('TABLE-CHECK', ['TABLE-CHECK a FAIL {}', 'TABLE-CHECK done 0 passed, 1 failed']),
    );
    expect(outcome.red.map((red) => red.row)).toEqual(['a']);
    expect(outcome.failures).toEqual(['1 red row']);
  });

  it('fails a check that never printed its done line', () => {
    expect(judge('table', lines('TABLE-CHECK', ['TABLE-CHECK a pass'])).failures).toEqual([
      'no done line',
    ]);
  });

  it('fails a done line that counts more failures than it named (PRINT names none)', () => {
    const outcome = judge('print', lines('PRINT-CHECK', ['PRINT-CHECK done 0 passed, 1 failed']));
    expect(outcome.unnamed).toBe(1);
    expect(outcome.failures).toEqual(['1 failed row with no name']);
  });

  it('reports a known-red row without failing, and fails when it passes or is gone', () => {
    // A list of the test's own: the real one is empty while no row is known to be red.
    const [row, issue] = ['a-row-of-the-check', '#1'];
    const known = { struck: { [row]: issue } };
    const red = judge(
      'struck',
      lines('STRUCK-CHECK', [
        `STRUCK-CHECK ${row} FAIL {}`,
        'STRUCK-CHECK done 0 passed, 1 failed',
      ]),
      known,
    );
    expect(red.knownRed).toEqual([{ row, issue }]);
    expect(red.failures).toEqual([]);

    const passed = judge(
      'struck',
      lines('STRUCK-CHECK', [`STRUCK-CHECK ${row} pass`, 'STRUCK-CHECK done 1 passed, 0 failed']),
      known,
    );
    expect(passed.stale).toEqual([{ row, issue, seen: 'passed' }]);
    expect(passed.failures).toEqual(['1 known-red row not red']);

    const gone = judge(
      'struck',
      lines('STRUCK-CHECK', ['STRUCK-CHECK done 0 passed, 0 failed']),
      known,
    );
    expect(gone.stale).toEqual([{ row, issue, seen: 'not run' }]);
  });

  it('knows no red row now: the struck check’s heading row is green since #2153', () => {
    expect(KNOWN_RED).toEqual({});
  });
});

describe('a red row’s detail (#2195)', () => {
  it('prints whole up to its cap, and past it the start and how much is left', () => {
    expect(capped('short')).toBe('short');
    const whole = 'x'.repeat(DETAIL_MAX);
    expect(capped(whole)).toBe(whole);
    const long = 'y'.repeat(20_000);
    expect(capped(long)).toBe(
      `${'y'.repeat(DETAIL_MAX)}… (${20_000 - DETAIL_MAX} more characters)`,
    );
  });
});
