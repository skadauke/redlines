import { readFileSync } from 'node:fs';
import nspell from 'nspell';
import { describe, expect, it, vi } from 'vitest';
import { bundledSpellChecker, type Answer, type Question } from './index.ts';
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
    expect(issues?.[0]?.suggestions[0]).toBe('the');
    expect(issues?.[1]?.suggestions).toContain('receive');
    expect(issues?.[0]?.suggestions.length).toBeLessThanOrEqual(5);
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

/** A worker that answers as the real one does, with a fake speller, and keeps what it was told. */
function fakeWorker() {
  const told: Question[] = [];
  const checks = hunspellChecks({
    correct: (word) => word !== 'teh' || learned.has(word),
    suggest: () => ['the'],
    add: (word) => learned.add(word),
  });
  const learned = new Set<string>();
  const worker = {
    onmessage: null as ((event: MessageEvent<Answer>) => void) | null,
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
  it('starts the worker only when first asked, and answers each check', async () => {
    const { worker, told } = fakeWorker();
    const start = vi.fn(() => worker as unknown as Worker);
    const checker = bundledSpellChecker(start);
    expect(start).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([
      checker.check(['I saw teh cat.']),
      checker.check(['Nothing wrong.']),
    ]);
    expect(start).toHaveBeenCalledOnce();
    expect(first[0]).toEqual([{ from: 6, to: 9, kind: 'spelling', suggestions: ['the'] }]);
    expect(second).toEqual([[]]);
    expect(told.filter((q) => q.kind === 'check')).toHaveLength(2);
  });

  it('teaches the worker a word learned', async () => {
    const { worker } = fakeWorker();
    const checker = bundledSpellChecker(() => worker as unknown as Worker);
    await checker.learn?.('teh');
    expect(await checker.check(['I saw teh cat.'])).toEqual([[]]);
  });
});
