// The editor's spell checker in the app (#1391): the system's, through the app (spelling.rs), on the
// Mac, with grammar and the person's learned words. The app checks off its main thread and for a
// short time at most, answering the blocks it reached, and gives a misspelled word's guesses apart,
// as the editor asks for them. Where the app has none to ask (Windows and Linux, for now:
// docs/platforms.md), it answers nothing, and the page checks with the bundled dictionary instead,
// from then on.

import type { SpellChecker, SpellingIssue } from '@redlines/editor';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/** The app's event that a word was learned, in any window (`LEARNED_EVENT` in spelling.rs). */
export const LEARNED_EVENT = 'spelling-learned';

export function systemSpellChecker(bundled: () => SpellChecker): SpellChecker {
  /** The bundled checker, once the app said it has no checker of the system's. */
  let instead: SpellChecker | null = null;
  return {
    check: async (texts) => {
      if (instead) return instead.check(texts);
      const found = await invoke<SpellingIssue[][] | null>('spelling_check', { texts });
      if (found) return found;
      instead = bundled();
      return instead.check(texts);
    },
    suggest: async (word, before) => {
      if (instead) return (await instead.suggest?.(word, before)) ?? [];
      return (await invoke<string[] | null>('spelling_guesses', { word, before })) ?? [];
    },
    learn: (word) => (instead ? instead.learn?.(word) : invoke<void>('spelling_learn', { word })),
  };
}

/** Calls `learned` with each word learned in any window of the app. Returns a function that stops. */
export async function watchLearnedWords(learned: (word: string) => void): Promise<() => void> {
  return listen<string>(LEARNED_EVENT, (event) => {
    if (typeof event.payload === 'string') learned(event.payload);
  });
}
