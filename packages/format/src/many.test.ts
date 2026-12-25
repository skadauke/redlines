// The calls over arrays as long as a document (#2258): each gives what the spread it replaces gives,
// and takes any length, where the spread overflows the stack.

import { describe, expect, it } from 'vitest';
import { maxOf, minOf, pushAll, spliceAll } from './many.ts';

const MILLION = Array.from({ length: 1_000_000 }, (_, i) => (i * 7919) % 1_000_003);

function* counting(to: number): Generator<number> {
  for (let i = 1; i <= to; i++) yield i;
}

describe('minOf and maxOf', () => {
  it('give what Math.min and Math.max give for none, one, NaN and both zeros', () => {
    const cases: number[][] = [
      [],
      [5],
      [3, NaN, 1],
      [NaN],
      [0, -0],
      [-0, 0],
      [-0],
      [Infinity, -Infinity],
    ];
    for (const values of cases) {
      expect(Object.is(minOf(values), Math.min(...values)), `min ${String(values)}`).toBe(true);
      expect(Object.is(maxOf(values), Math.max(...values)), `max ${String(values)}`).toBe(true);
    }
    expect(minOf([])).toBe(Infinity);
    expect(maxOf([])).toBe(-Infinity);
  });

  it('take a Set and a generator', () => {
    expect(minOf(new Set([4, 2, 9]))).toBe(2);
    expect(maxOf(new Set([4, 2, 9]))).toBe(9);
    expect(minOf(counting(5))).toBe(1);
    expect(maxOf(counting(5))).toBe(5);
  });

  it('take a million values, where the spread overflows the stack', () => {
    expect(() => Math.max(...MILLION)).toThrow(RangeError);
    expect(minOf(MILLION)).toBe(0);
    expect(maxOf(MILLION)).toBe(1_000_002);
  });
});

describe('pushAll', () => {
  it('appends what push with a spread appends: none, one, a Set and a generator, in order', () => {
    for (const items of [[], ['a'], ['a', 'b', 'c']]) {
      const spread = ['x'];
      spread.push(...items);
      const all = ['x'];
      pushAll(all, items);
      expect(all).toEqual(spread);
    }
    const target = [0];
    pushAll(target, new Set([1, 2]));
    pushAll(target, counting(2));
    expect(target).toEqual([0, 1, 2, 1, 2]);
  });

  it('doubles an array pushed onto itself, as the spread does, and ends', () => {
    const spread = [1, 2, 3];
    spread.push(...spread);
    const all = [1, 2, 3];
    pushAll(all, all);
    expect(all).toEqual(spread);
  });

  it('takes a million items, where the spread overflows the stack', () => {
    expect(() => [].push(...(MILLION as never[]))).toThrow(RangeError);
    const target: number[] = [];
    pushAll(target, MILLION);
    expect(target.length).toBe(1_000_000);
    expect(target.at(-1)).toBe(MILLION.at(-1));
  });
});

describe('spliceAll', () => {
  it('does what splice with a spread does: at the start, the middle, the end, from the end, past it', () => {
    const cases: [number, number, string[]][] = [
      [0, 0, ['a']],
      [1, 2, ['a', 'b', 'c']],
      [2, 1, []],
      [5, 0, ['z']],
      [9, 3, ['z']],
      [-2, 1, ['y']],
      [-9, 1, ['y']],
      [1, -1, ['n']],
      // Fractions, cut toward zero as splice cuts them (-1.5 is -1).
      [-1.5, 1, ['f']],
      [1.7, 1.9, ['g']],
      [-0.5, 2, ['h']],
      [Number.NaN, 1, ['i']],
    ];
    for (const [start, count, items] of cases) {
      const spread = ['p', 'q', 'r', 's', 't'];
      const took = spread.splice(start, count, ...items);
      const all = ['p', 'q', 'r', 's', 't'];
      expect(spliceAll(all, start, count, items), `${start} ${count}`).toEqual(took);
      expect(all, `${start} ${count}`).toEqual(spread);
    }
  });

  it('puts an array into itself as the spread does', () => {
    const spread = [1, 2, 3];
    spread.splice(1, 1, ...spread);
    const all = [1, 2, 3];
    spliceAll(all, 1, 1, all);
    expect(all).toEqual(spread);
  });

  it('puts in a million items, where the spread overflows the stack', () => {
    expect(() => [0, 1].splice(1, 0, ...MILLION)).toThrow(RangeError);
    const target = [-1, -2];
    spliceAll(target, 1, 0, MILLION);
    expect(target.length).toBe(1_000_002);
    expect(target[1]).toBe(MILLION[0]);
    expect(target.at(-1)).toBe(-2);
  });
});
