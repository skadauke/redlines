import { afterEach, describe, expect, it, vi } from 'vitest';
import { fuzzCount, fuzzTimeout } from './random-docs.ts';

describe('the draw count and the time limit of a random suite', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps the default count and limit without REDLINES_FUZZ', () => {
    vi.stubEnv('REDLINES_FUZZ', '');
    expect(fuzzCount(50)).toBe(50);
    expect(fuzzTimeout(600_000, 50)).toBe(600_000);
  });

  it('lengthens the limit in proportion at depth, so a depth run that passes is not cut (#438)', () => {
    vi.stubEnv('REDLINES_FUZZ', '3000');
    expect(fuzzCount(50)).toBe(3000);
    expect(fuzzTimeout(600_000, 50)).toBe(36_000_000);
  });

  it('never shortens the limit for a shallower run', () => {
    vi.stubEnv('REDLINES_FUZZ', '10');
    expect(fuzzTimeout(600_000, 50)).toBe(600_000);
  });
});
