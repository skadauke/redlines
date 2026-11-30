import { describe, expect, it, vi } from 'vitest';
import type { SpellChecker, SpellingIssue } from '@redlines/editor';
import { fieldSpelling } from './field-spelling.ts';

/** A checker that flags `words`, each as the whole of its text, with the guesses given. */
function checker(
  flagged: Record<string, string[] | undefined>,
  over: Partial<SpellChecker> = {},
): SpellChecker {
  const issuesOf = (text: string): SpellingIssue[] =>
    text in flagged
      ? [
          {
            from: 0,
            to: text.length,
            kind: 'spelling',
            ...(flagged[text] ? { suggestions: flagged[text] } : {}),
          },
        ]
      : [];
  return {
    check: vi.fn((texts: readonly string[]) => Promise.resolve(texts.map(issuesOf))),
    ...over,
  };
}

function make(spell: SpellChecker, on = () => true) {
  const ignore = vi.fn<(word: string) => void>();
  const learn = vi.fn<(word: string) => void>();
  return { spelling: fieldSpelling({ checker: spell, on, ignore, learn }), ignore, learn };
}

describe('the text fields’ spelling (#1627)', () => {
  it('says a flagged word is misspelled, with the checker’s guesses that came with it', async () => {
    const { spelling } = make(checker({ teh: ['the', 'tech'] }, { learn: () => {} }));
    expect(await spelling.check('teh')).toEqual({ suggestions: ['the', 'tech'], learnable: true });
  });

  it('asks the checker apart for the guesses where it gives them apart', async () => {
    const suggest = vi.fn<(word: string, before: string) => Promise<readonly string[]>>(() =>
      Promise.resolve(['the']),
    );
    const { spelling } = make(checker({ teh: undefined }, { suggest }));
    expect(await spelling.check('teh')).toEqual({ suggestions: ['the'], learnable: false });
    expect(suggest).toHaveBeenCalledWith('teh', '');
  });

  it('says a word with no guess has none, and a checker that cannot guess has none', async () => {
    expect(await make(checker({ qzx: [] })).spelling.check('qzx')).toEqual({
      suggestions: [],
      learnable: false,
    });
    expect(await make(checker({ qzx: undefined })).spelling.check('qzx')).toEqual({
      suggestions: [],
      learnable: false,
    });
  });

  it('has no verdict on a word the checker does not flag, or flags only in part, or as grammar', async () => {
    expect(await make(checker({})).spelling.check('the')).toBeNull();
    const part: SpellChecker = {
      check: () => Promise.resolve([[{ from: 1, to: 3, kind: 'spelling', suggestions: ['x'] }]]),
    };
    expect(await make(part).spelling.check('abcd')).toBeNull();
    const grammar: SpellChecker = {
      check: () => Promise.resolve([[{ from: 0, to: 3, kind: 'grammar', message: 'No.' }]]),
    };
    expect(await make(grammar).spelling.check('the')).toBeNull();
  });

  it('has no verdict, and no error, where the checker fails', async () => {
    const fails: SpellChecker = { check: () => Promise.reject(new Error('no dictionary')) };
    expect(await make(fails).spelling.check('teh')).toBeNull();
  });

  it('follows Preferences’ spell check', () => {
    let on = false;
    const { spelling } = make(checker({}), () => on);
    expect(spelling.on()).toBe(false);
    on = true;
    expect(spelling.on()).toBe(true);
  });

  it('has no verdict on a word that was ignored, as the document underlines it no more', async () => {
    const { spelling, ignore } = make(checker({ teh: ['the'], recieve: ['receive'] }));
    spelling.ignore('teh');
    expect(ignore).toHaveBeenCalledWith('teh');
    expect(await spelling.check('teh')).toBeNull();
    // Another word is still asked about.
    expect(await spelling.check('recieve')).not.toBeNull();
  });

  it('ignores and learns a word through the document’s editor', () => {
    const { spelling, ignore, learn } = make(checker({}));
    spelling.ignore('teh');
    spelling.learn('Zorbl');
    expect(ignore).toHaveBeenCalledWith('teh');
    expect(learn).toHaveBeenCalledWith('Zorbl');
  });
});
