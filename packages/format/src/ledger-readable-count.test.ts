// `setLedger` asks `spanReadable` whether the ledger it replaces can be read, and never reads its
// entries for that (#2194): a count of the calls, which no busy machine changes, beside the timing
// row in ledger-readable.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { findLedger, readSpan } from './ledger-read.ts';
import { setLedger } from './ledger-write.ts';
import { file } from './test-helpers.ts';

vi.mock('./ledger-read.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ledger-read.ts')>();
  return { ...real, readSpan: vi.fn(real.readSpan) };
});

describe('setLedger on a file of one ledger', () => {
  it('reads none of the entries of the ledger it replaces', () => {
    const marks = Object.fromEntries(
      Array.from({ length: 100 }, (_, n) => [
        `bc${'dfghjkmnpq'[Math.floor(n / 10)]}${'dfghjkmnpq'[n % 10]}`,
        'ada',
      ]),
    );
    const text = file('Hello world.', marks);
    const { ledger } = readSpan(findLedger(text)!);
    ledger.marks['bzzz'] = { by: 'ada', at: '2026-12-22T10:00Z' };
    vi.mocked(readSpan).mockClear();
    expect(setLedger(text, ledger)).not.toEqual([]);
    expect(vi.mocked(readSpan)).toHaveBeenCalledTimes(0);
  });
});
