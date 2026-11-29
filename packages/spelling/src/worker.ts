// The bundled dictionary's worker: the English Hunspell dictionary (dictionary-en) is part of the
// worker's own code, so nothing is fetched, and it is read, off the page's main thread, the first
// time the worker is started (index.ts).

import nspell from 'nspell';
import aff from '../node_modules/dictionary-en/index.aff?raw';
import dic from '../node_modules/dictionary-en/index.dic?raw';
import { hunspellChecks } from './hunspell.ts';
import type { Answer, Question } from './index.ts';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Question>) => void) | null;
  postMessage(answer: Answer): void;
};

/** Read when the first question comes, which is when the worker starts. */
let checks: ReturnType<typeof hunspellChecks> | null = null;

scope.onmessage = (event) => {
  const question = event.data;
  try {
    checks ??= hunspellChecks(nspell(aff, dic));
  } catch {
    if (question.kind === 'check') scope.postMessage({ id: question.id, issues: null });
    return;
  }
  if (question.kind === 'learn') {
    for (const word of question.words) checks.learn(word);
    return;
  }
  scope.postMessage({ id: question.id, issues: checks.check(question.texts) });
};
