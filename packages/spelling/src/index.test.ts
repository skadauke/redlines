// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hunspellChecks } from './hunspell.ts';
import {
  type Answer,
  bundledSpellChecker,
  LEARNED_KEY,
  type Question,
  stopSharedWorker,
  watchLearned,
} from './index.ts';

afterEach(() => {
  stopSharedWorker();
  localStorage.clear();
});

/** A worker that answers as the real one does, with a speller that knows "teh" is misspelled. */
function fakeWorker() {
  const told: Question[] = [];
  const learned = new Set<string>();
  const checks = hunspellChecks({
    correct: (word) => word !== 'teh' || learned.has(word),
    suggest: () => ['the'],
    add: (word) => learned.add(word),
  });
  const worker = {
    onmessage: null as ((event: MessageEvent<Answer>) => void) | null,
    onerror: null as ((event: Event) => void) | null,
    terminated: false,
    terminate() {
      worker.terminated = true;
    },
    postMessage(question: Question) {
      told.push(question);
      if (question.kind === 'learn') for (const word of question.words) checks.learn(word);
      else
        queueMicrotask(() =>
          worker.onmessage?.({
            data: { id: question.id, issues: checks.check(question.texts) },
          } as MessageEvent<Answer>),
        );
    },
  };
  return { worker, told };
}

describe('the checker the editor is given', () => {
  it('starts one worker when first asked, shared by every editor of the page', async () => {
    const { worker, told } = fakeWorker();
    const start = vi.fn(() => worker as unknown as Worker);
    const one = bundledSpellChecker(start);
    const two = bundledSpellChecker(start);
    expect(start).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([
      one.check(['I saw teh cat.']),
      two.check(['Nothing wrong.']),
    ]);
    expect(start).toHaveBeenCalledOnce();
    expect(first[0]).toEqual([{ from: 6, to: 9, kind: 'spelling', suggestions: ['the'] }]);
    expect(second).toEqual([[]]);
    expect(told.filter((q) => q.kind === 'check')).toHaveLength(2);
  });

  it('teaches the worker a word learned, and keeps it for the page', async () => {
    const { worker } = fakeWorker();
    const checker = bundledSpellChecker(() => worker as unknown as Worker);
    await checker.learn?.('teh');
    expect(await checker.check(['I saw teh cat.'])).toEqual([[]]);
    expect(JSON.parse(localStorage.getItem(LEARNED_KEY) ?? '[]')).toEqual(['teh']);
  });

  it('keeps the words another window learned when it learns one, and teaches them too', async () => {
    // Another window learned "wrold" after this one read the storage.
    localStorage.setItem(LEARNED_KEY, JSON.stringify(['first']));
    const { worker, told } = fakeWorker();
    const checker = bundledSpellChecker(() => worker as unknown as Worker);
    await checker.check(['x']);
    localStorage.setItem(LEARNED_KEY, JSON.stringify(['first', 'teh']));
    await checker.learn?.('mine');
    expect(JSON.parse(localStorage.getItem(LEARNED_KEY) ?? '[]')).toEqual(['first', 'teh', 'mine']);
    // The next check tells the worker what the other window learned first.
    expect(await checker.check(['I saw teh cat.'])).toEqual([[]]);
    expect(told.filter((q) => q.kind === 'learn').flatMap((q) => q.words)).toEqual([
      'first',
      'mine',
      'teh',
    ]);
  });

  it('fails the checks waiting on a worker that fails, and starts another for the next', async () => {
    const broken = fakeWorker();
    broken.worker.postMessage = () => {};
    const working = fakeWorker();
    const start = vi
      .fn<() => Worker>()
      .mockReturnValueOnce(broken.worker as unknown as Worker)
      .mockReturnValueOnce(working.worker as unknown as Worker);
    const checker = bundledSpellChecker(start);
    const waiting = checker.check(['I saw teh cat.']);
    broken.worker.onerror?.(new Event('error'));
    await expect(waiting).rejects.toThrow('The dictionary could not be read.');
    expect(broken.worker.terminated).toBe(true);
    expect(await checker.check(['I saw teh cat.'])).toHaveLength(1);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('tells of the words another window learns', () => {
    const learned = vi.fn();
    const stop = watchLearned(learned);
    localStorage.setItem(LEARNED_KEY, JSON.stringify(['teh']));
    window.dispatchEvent(new StorageEvent('storage', { key: LEARNED_KEY }));
    expect(learned).toHaveBeenCalledWith('teh');
    stop();
  });
});
