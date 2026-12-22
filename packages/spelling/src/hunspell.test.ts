// @whole-tree: reads the installed dictionary, which changes with the lockfile
import { readFileSync } from 'node:fs';
import nspell from 'nspell';
import { describe, expect, it } from 'vitest';
import { hunspellChecks } from './hunspell.ts';

const file = (name: string) =>
  readFileSync(new URL(`../node_modules/dictionary-en/${name}`, import.meta.url), 'utf8');

describe('the bundled dictionary', () => {
  // Reading the dictionary takes a moment, once.
  const checks = hunspellChecks(nspell(file('index.aff'), file('index.dic')));

  it('flags a misspelled word with suggestions, by its place in the text', () => {
    const [issues] = checks.check(['I saw teh cat, and I recieve it.']);
    expect(issues?.map((i) => [i.from, i.to, i.kind])).toEqual([
      [6, 9, 'spelling'],
      [21, 28, 'spelling'],
    ]);
    // Two keys swapped come first: Hunspell alone puts "ten" and "eh" before "the".
    expect(issues?.[0]?.suggestions?.[0]).toBe('the');
    expect(issues?.[1]?.suggestions).toContain('receive');
    expect(issues?.[0]?.suggestions?.length).toBeLessThanOrEqual(5);
  });

  it('reads a curly apostrophe as a straight one', () => {
    expect(checks.check(["I don’t know, and you don't either."])).toEqual([[]]);
  });

  it('spells a learned word right', () => {
    expect(checks.check(['Redlines works.'])[0]).toHaveLength(1);
    checks.learn('Redlines');
    expect(checks.check(['Redlines works.'])).toEqual([[]]);
  }, 60_000);
});
