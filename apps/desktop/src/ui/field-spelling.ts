// The spell checker of the document, as a text field's menu asks it (#1627). The menu of a comment's
// or reply's box has the guesses for a misspelled word, with Ignore Spelling and Learn Spelling, as
// the document's own menu has: the same checker answers, and ignoring or learning a word is the
// document editor's, so that the word is underlined no more in the document either.

import type { SpellChecker } from '@redlines/editor';
import type { FieldSpelling } from './context-menu.ts';

export interface FieldSpellingOptions {
  /** The checker the document's editor has. */
  checker: SpellChecker;
  /** Whether spell checking is on (Preferences), asked at each right-click. */
  on: () => boolean;
  /** The document editor's Ignore Spelling. */
  ignore: (word: string) => void;
  /** The document editor's Learn Spelling, which asks the checker to keep the word. */
  learn: (word: string) => void;
}

export function fieldSpelling(options: FieldSpellingOptions): FieldSpelling {
  const { checker } = options;
  /** The words ignored from a text field's menu, as the editor ignores them: by their letters. */
  const ignored = new Set<string>();
  return {
    on: options.on,
    check: async (word) => {
      if (ignored.has(word)) return null;
      // A checker that cannot answer, a dictionary that cannot be read: the menu goes without.
      const issues = (await checker.check([word]).catch(() => []))[0] ?? [];
      // The word as a whole is flagged as misspelled: what a replacement can take the place of.
      const flagged = issues.find(
        (issue) => issue.kind === 'spelling' && issue.from <= 0 && issue.to >= word.length,
      );
      if (!flagged) return null;
      const suggestions =
        flagged.suggestions ?? (await checker.suggest?.(word, '').catch(() => [])) ?? [];
      return { suggestions, learnable: checker.learn !== undefined };
    },
    ignore: (word) => {
      ignored.add(word);
      options.ignore(word);
    },
    learn: options.learn,
  };
}
