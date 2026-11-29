// The checks of the bundled dictionary (#1391): each word of a text, as Hunspell reads it, and the
// suggestions for each misspelled one, which come with the verdict. No grammar: Hunspell has none.
// It runs in the worker (worker.ts), and in the tests in Node.

import type { SpellingIssue } from '@redlines/editor';

/** What the checks need of nspell's spelling context. */
export interface Speller {
  correct(word: string): boolean;
  suggest(word: string): string[];
  add(word: string): unknown;
}

/** A word: letters, with an apostrophe inside, as the editor reads it. */
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
/** The most suggestions for a word. */
const MAX_SUGGESTIONS = 5;
/** The longest word that is asked about: a longer run of letters is no word. */
const MAX_WORD = 60;
/** The most words whose suggestions are kept: `suggest` is the slow part. */
const MAX_KEPT = 5000;

/**
 * The edits from `a` to `b`: letters put in, taken out, changed, or two side by side swapped, each
 * one edit (the optimal string alignment distance), ignoring case.
 */
export function edits(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const rows: number[][] = Array.from({ length: x.length + 1 }, (_, i) =>
    Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const at = (i: number, j: number) => rows[i]?.[j] ?? 0;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let best = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        best = Math.min(best, at(i - 2, j - 2) + 1);
      }
      rows[i]![j] = best;
    }
  }
  return at(x.length, y.length);
}

const letters = (word: string) => [...word.toLowerCase()].sort().join('');

/**
 * Hunspell's suggestions, nearest first: fewest edits, then the same letters in another order (a
 * typo of two keys swapped, `teh`), then Hunspell's own order.
 */
function ranked(word: string, offered: readonly string[]): string[] {
  const same = letters(word);
  return offered
    .map((text, index) => ({
      text,
      index,
      edits: edits(word, text),
      swapped: letters(text) === same ? 0 : 1,
    }))
    .sort((a, b) => a.edits - b.edits || a.swapped - b.swapped || a.index - b.index)
    .map((entry) => entry.text);
}

/** Spell checks with `speller`, keeping the suggestions it has worked out. */
export function hunspellChecks(speller: Speller) {
  const suggestions = new Map<string, readonly string[]>();
  const known = new Map<string, boolean>();

  const correct = (word: string): boolean => {
    let right = known.get(word);
    if (right === undefined) {
      // The dictionary writes the apostrophe straight.
      const plain = word.replace(/’/g, "'");
      right = speller.correct(plain);
      if (known.size > MAX_KEPT) known.clear();
      known.set(word, right);
    }
    return right;
  };

  const suggest = (word: string): readonly string[] => {
    let found = suggestions.get(word);
    if (!found) {
      const curly = word.includes('’');
      found = ranked(
        word,
        speller
          .suggest(word.replace(/’/g, "'"))
          .map((s) => (curly ? s.replace(/'/g, '’') : s))
          .filter((s) => s !== word),
      ).slice(0, MAX_SUGGESTIONS);
      if (suggestions.size > MAX_KEPT) suggestions.clear();
      suggestions.set(word, found);
    }
    return found;
  };

  return {
    /** The misspelled words of each text, with their suggestions. */
    check(texts: readonly string[]): SpellingIssue[][] {
      return texts.map((text) => {
        const issues: SpellingIssue[] = [];
        for (const found of text.matchAll(WORD)) {
          const word = found[0];
          if (word.length > MAX_WORD || correct(word)) continue;
          issues.push({
            from: found.index,
            to: found.index + word.length,
            kind: 'spelling',
            suggestions: suggest(word),
          });
        }
        return issues;
      });
    },
    /** Adds a word, which is then spelled right. */
    learn(word: string): void {
      speller.add(word.replace(/’/g, "'"));
      known.delete(word);
    },
  };
}
