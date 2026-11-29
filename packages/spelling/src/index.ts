// The editor's spell checker where the system has none (#1391): in the desktop app's dev page, and
// in the app off the Mac (docs/platforms.md). An English Hunspell dictionary (dictionary-en, MIT and
// BSD) read by nspell (MIT), in a worker, which is started, and reads the dictionary, only when an
// editor first asks: nothing of it is in the page's bundle, and the editors of a page share it.
// Learned words are kept in the page's storage, where there is any, and shared by every window of
// the same origin. The licenses are in licenses/, and the app shows them in About Redlines.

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
export const LEARNED_KEY = 'redlines.spelling.learned';

/** The words learned before, in this window or another, from the page's storage, or none. */
function learnedBefore(): string[] {
  try {
    const kept: unknown = JSON.parse(globalThis.localStorage?.getItem(LEARNED_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

/** Adds `word` to the learned words, read again first: another window may have learned some. */
function keepLearned(word: string): void {
  try {
    const words = learnedBefore();
    if (words.includes(word)) return;
    globalThis.localStorage?.setItem(LEARNED_KEY, JSON.stringify([...words, word]));
  } catch {
    // No storage: the word is learned for as long as the page is open.
  }
}

/** The worker, shared by the page's editors, and what it was told. */
interface Shared {
  worker: Worker;
  waiting: Map<number, (issues: SpellingIssue[][] | null) => void>;
  taught: Set<string>;
}

let shared: Shared | null = null;
let next = 0;

function started(start: () => Worker): Shared {
  if (shared) return shared;
  const worker = start();
  const waiting = new Map<number, (issues: SpellingIssue[][] | null) => void>();
  worker.onmessage = (event: MessageEvent<Answer>) => {
    const { id, issues } = event.data;
    waiting.get(id)?.(issues);
    waiting.delete(id);
  };
  // A worker that fails, as one whose script can't load, fails every check waiting for it; the
  // next check starts another.
  worker.onerror = () => {
    for (const fail of waiting.values()) fail(null);
    waiting.clear();
    if (shared?.worker === worker) shared = null;
    worker.terminate();
  };
  const learned = learnedBefore();
  if (learned.length) worker.postMessage({ kind: 'learn', words: learned } satisfies Question);
  shared = { worker, waiting, taught: new Set(learned) };
  return shared;
}

/** Tells the worker the words learned in other windows since. */
function teach(to: Shared): void {
  const words = learnedBefore().filter((word) => !to.taught.has(word));
  if (!words.length) return;
  for (const word of words) to.taught.add(word);
  to.worker.postMessage({ kind: 'learn', words } satisfies Question);
}

/**
 * The bundled checker. `start` makes the worker; the default is the package's own, which the
 * bundler finds by its URL. Every checker of a page shares one worker.
 */
export function bundledSpellChecker(
  start: () => Worker = () =>
    new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
): SpellChecker {
  return {
    check: (texts) =>
      new Promise((resolve, reject) => {
        const to = started(start);
        teach(to);
        const id = next++;
        to.waiting.set(id, (issues) =>
          issues ? resolve(issues) : reject(new Error('The dictionary could not be read.')),
        );
        to.worker.postMessage({ kind: 'check', id, texts } satisfies Question);
      }),
    learn: (word) => {
      keepLearned(word);
      const to = started(start);
      to.taught.add(word);
      to.worker.postMessage({ kind: 'learn', words: [word] } satisfies Question);
    },
  };
}

/**
 * Calls `learned` with each word another window learns, as the page's storage tells. Returns a
 * function that stops.
 */
export function watchLearned(learned: (word: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let known = new Set(learnedBefore());
  const onStorage = (event: StorageEvent) => {
    if (event.key !== LEARNED_KEY) return;
    const now = learnedBefore();
    for (const word of now) if (!known.has(word)) learned(word);
    known = new Set(now);
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/** Forgets the shared worker: for the tests, each of which starts its own. */
export function stopSharedWorker(): void {
  shared?.worker.terminate();
  shared = null;
}

export { hunspellChecks } from './hunspell.ts';
