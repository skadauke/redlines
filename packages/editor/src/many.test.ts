// The editor's calls over long arrays are the format library's own (#2258): one of each, tested
// there (`packages/format/src/many.test.ts`).

import {
  maxOf as formatMax,
  minOf as formatMin,
  pushAll as formatPush,
  spliceAll as formatSplice,
} from '@redlines/format';
import { expect, it } from 'vitest';
import { maxOf, minOf, pushAll, spliceAll } from './many.ts';

it('are the format library’s functions', () => {
  expect(pushAll).toBe(formatPush);
  expect(minOf).toBe(formatMin);
  expect(maxOf).toBe(formatMax);
  expect(spliceAll).toBe(formatSplice);
});
