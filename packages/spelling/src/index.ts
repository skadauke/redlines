// The editor's spell checker where the system has none (#1391): in the website's embed, in the
// desktop app's dev page, and in the app off the Mac (docs/platforms.md). An English Hunspell
// dictionary (dictionary-en, MIT and BSD) read by nspell (MIT), in a worker, which is started, and
// reads the dictionary, only when the editor first asks: nothing of it is in the page's bundle.
// Learned words are kept in the page's storage, where there is any.

import type { SpellChecker, SpellingIssue } from '@redlines/editor';

/** What the page asks the worker. */
export type Question =
  | { kind: 'check'; id: number; texts: readonly string[] }
  | { kind: 'learn'; words: readonly string[] };

/** What the worker answers a check: null when the dictionary couldn't be read. */
export interface Answer {
  id: number;
  issues: SpellingIssue[][] | null;
}

/** Where learned words are kept. */
const LEARNED_KEY = 'redlines.spelling.learned';

/** The words learned before, from the page's storage, or none. */
function learnedBefore(): string[] {
  try {
    const kept: unknown = JSON.parse(globalThis.localStorage?.getItem(LEARNED_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

function keepLearned(words: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(LEARNED_KEY, JSON.stringify(words));
  } catch {
    // No storage: the word is learned for as long as the page is open.
  }
}

/**
 * The bundled checker. `start` makes the worker; the default is the package's own, which the
 * bundler finds by its URL.
 */
export function bundledSpellChecker(
  start: () => Worker = () =>
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
): SpellChecker {
  let worker: Worker | null = null;
  let next = 0;
  const waiting = new Map<number, (issues: SpellingIssue[][] | null) => void>();
  const learned = learnedBefore();

  const started = (): Worker => {
    if (worker) return worker;
    worker = start();
    worker.onmessage = (event: MessageEvent<Answer>) => {
      const { id, issues } = event.data;
      waiting.get(id)?.(issues);
      waiting.delete(id);
    };
    if (learned.length) worker.postMessage({ kind: 'learn', words: learned } satisfies Question);
    return worker;
  };

  return {
    check: (texts) =>
      new Promise((resolve, reject) => {
        const id = next++;
        waiting.set(id, (issues) =>
          issues ? resolve(issues) : reject(new Error('The dictionary could not be read.')),
        );
        started().postMessage({ kind: 'check', id, texts } satisfies Question);
      }),
    learn: (word) => {
      if (!learned.includes(word)) {
        learned.push(word);
        keepLearned(learned);
      }
      started().postMessage({ kind: 'learn', words: [word] } satisfies Question);
    },
  };
}

export { hunspellChecks } from './hunspell.ts';
