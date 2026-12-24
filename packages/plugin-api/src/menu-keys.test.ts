import { describe, expect, it } from 'vitest';
import { movedEntry, openingEntry } from './menu-keys.ts';

describe('the keys of a menu from a button (#2391)', () => {
  it('opens at the first entry with ↓ and at the last with ↑, and leaves other keys', () => {
    expect(openingEntry('ArrowDown', 3)).toBe(0);
    expect(openingEntry('ArrowUp', 3)).toBe(2);
    expect(openingEntry('ArrowUp', 1)).toBe(0);
    expect(openingEntry('Enter', 3)).toBeNull();
    expect(openingEntry('ArrowUp', 0)).toBe(-1);
  });

  it('moves round with the arrows, to the ends with Home and End, from no entry too', () => {
    expect(movedEntry('ArrowDown', 0, 3)).toBe(1);
    expect(movedEntry('ArrowDown', 2, 3)).toBe(0);
    expect(movedEntry('ArrowUp', 0, 3)).toBe(2);
    expect(movedEntry('ArrowUp', 2, 3)).toBe(1);
    expect(movedEntry('ArrowDown', -1, 3)).toBe(0);
    expect(movedEntry('ArrowUp', -1, 3)).toBe(2);
    expect(movedEntry('Home', 2, 3)).toBe(0);
    expect(movedEntry('End', 0, 3)).toBe(2);
    expect(movedEntry('Tab', 0, 3)).toBeNull();
    expect(movedEntry('ArrowDown', -1, 0)).toBeNull();
  });
});
