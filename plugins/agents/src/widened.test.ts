import { describe, expect, it } from 'vitest';
import { forgetting, readableAgain, readableAgainText } from './widened.ts';

const consent = {
  '*|/a': 'everything',
  '*|/b': 'folder',
  '*|/c': 'document',
  '*|/d': 'no',
  'moby|/e': 'folder',
} as const;

describe('what a wider setting brings back', () => {
  it('counts the answers wider than the old level, held to the new one', () => {
    expect(readableAgain(consent, 'document', 'folder')).toEqual(['*|/a', '*|/b', 'moby|/e']);
    // Its folder is narrower than the project an answer for the folder is for: both read more.
    expect(readableAgain(consent, 'folder', 'project')).toEqual(['*|/a', '*|/b', 'moby|/e']);
    // Project to the home folder: only an answer that allowed the home folder reads more.
    expect(readableAgain(consent, 'project', 'everything')).toEqual(['*|/a']);
    expect(readableAgain(consent, 'document', 'everything')).toEqual(['*|/a', '*|/b', 'moby|/e']);
  });

  it('counts what Ask the first time gives back: an answer is held by nothing there', () => {
    expect(readableAgain(consent, 'document', 'ask')).toEqual(['*|/a', '*|/b', 'moby|/e']);
    expect(readableAgain(consent, 'project', 'ask')).toEqual(['*|/a']);
    // And nothing when a level narrows it, or when the answers were held by nothing before.
    expect(readableAgain(consent, 'ask', 'project')).toEqual([]);
    expect(readableAgain(consent, 'ask', 'everything')).toEqual([]);
  });

  it('counts nothing when the level is narrowed or unchanged, or for a no', () => {
    expect(readableAgain(consent, 'everything', 'folder')).toEqual([]);
    expect(readableAgain(consent, 'folder', 'folder')).toEqual([]);
    expect(readableAgain({ '*|/x': 'no' }, 'document', 'everything')).toEqual([]);
  });

  it('leaves out an agent that is not held to the level', () => {
    expect(readableAgain(consent, 'document', 'folder', (agent) => agent !== 'moby')).toEqual([
      '*|/a',
      '*|/b',
    ]);
  });

  it('says how many, in the singular too', () => {
    expect(readableAgainText(3)).toBe('3 folders you allowed before are readable again.');
    expect(readableAgainText(1)).toBe('1 folder you allowed before is readable again.');
  });

  it('forgets exactly the keys given', () => {
    expect(forgetting(consent, ['*|/a', '*|/b'])).toEqual({
      '*|/c': 'document',
      '*|/d': 'no',
      'moby|/e': 'folder',
    });
  });
});
