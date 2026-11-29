// The editor's spell checker in the app (#1391): the system's, through the app (spelling.rs), on the
// Mac, with grammar and the person's learned words. Where the app has none to ask (Windows and
// Linux, for now: docs/platforms.md), it answers nothing, and the page checks with the bundled
// dictionary instead, from then on.

import type { SpellChecker, SpellingIssue } from '@redlines/editor';
import { invoke } from '@tauri-apps/api/core';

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
    learn: (word) => (instead ? instead.learn?.(word) : invoke<void>('spelling_learn', { word })),
  };
}
