// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSpellingNow, createEditor, type SpellChecker } from '@redlines/editor';
import {
  bundledSpellChecker,
  hunspellChecks,
  stopSharedWorker,
  type Answer,
  type Question,
} from '@redlines/spelling';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import { systemSpellChecker } from './system-spelling.ts';

afterEach(() => {
  invoke.mockReset();
  stopSharedWorker();
});

const TEH = { from: 6, to: 9, kind: 'spelling' as const, suggestions: ['the'] };

function bundled() {
  const learn = vi.fn();
  const checker: SpellChecker = {
    check: vi.fn((texts: readonly string[]) => Promise.resolve(texts.map(() => [TEH]))),
    learn,
  };
  return { checker, learn, start: vi.fn(() => checker) };
}

describe('the app’s spell checker', () => {
  it('asks the system’s checker about the blocks, and gives its answer', async () => {
    const issues = [[TEH], []];
    invoke.mockResolvedValue(issues);
    const { start } = bundled();
    const checker = systemSpellChecker(start);
    expect(await checker.check(['I saw teh cat.', 'Fine.'])).toEqual(issues);
    expect(invoke).toHaveBeenCalledWith('spelling_check', { texts: ['I saw teh cat.', 'Fine.'] });
    expect(start).not.toHaveBeenCalled();
  });

  it('asks the system’s checker for a word’s guesses apart, with the text before it', async () => {
    invoke.mockResolvedValue(['the', 'ten']);
    const { start } = bundled();
    expect(await systemSpellChecker(start).suggest?.('teh', 'I saw ')).toEqual(['the', 'ten']);
    expect(invoke).toHaveBeenCalledWith('spelling_guesses', { word: 'teh', before: 'I saw ' });
  });

  it('adds a learned word to the system’s dictionary', async () => {
    invoke.mockResolvedValue(undefined);
    const { start } = bundled();
    await systemSpellChecker(start).learn?.('wrold');
    expect(invoke).toHaveBeenCalledWith('spelling_learn', { word: 'wrold' });
  });

  it('uses the bundled dictionary from then on where the system has no checker', async () => {
    invoke.mockResolvedValue(null);
    const { learn, start } = bundled();
    const checker = systemSpellChecker(start);
    expect(await checker.check(['I saw teh cat.'])).toEqual([[TEH]]);
    expect(await checker.check(['Again teh.'])).toEqual([[TEH]]);
    expect(invoke).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
    await checker.learn?.('wrold');
    expect(learn).toHaveBeenCalledWith('wrold');
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('fails a check the app couldn’t make, which the editor asks again later', async () => {
    invoke.mockRejectedValue(new Error('no'));
    const { start } = bundled();
    await expect(systemSpellChecker(start).check(['x'])).rejects.toThrow('no');
    expect(start).not.toHaveBeenCalled();
  });
});

/** The bundled checker, its worker answering in the page with a speller that knows "teh". */
function bundledInPage(): SpellChecker {
  const checks = hunspellChecks({
    correct: (word) => word !== 'teh',
    suggest: () => ['ten', 'the'],
    add: () => {},
  });
  const worker = {
    onmessage: null as ((event: MessageEvent<Answer>) => void) | null,
    onerror: null,
    terminate: () => {},
    postMessage(question: Question) {
      if (question.kind !== 'check') return;
      const issues = checks.check(question.texts);
      queueMicrotask(() =>
        worker.onmessage?.({ data: { id: question.id, issues } } as MessageEvent<Answer>),
      );
    },
  };
  return bundledSpellChecker(() => worker as unknown as Worker);
}

describe('one behavior on every system', () => {
  /** What the editor draws and offers for "teh" with `spelling`. */
  async function underlined(spelling: SpellChecker) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: 'I saw teh cat.',
      author: { handle: 'ada', name: 'Ada' },
      typing: { spellCheck: true, smartPunctuation: false, closePairs: false },
      spelling,
    });
    await checkSpellingNow(editor.view, 0, editor.view.state.doc.length);
    // The guesses asked for apart have come.
    await editor.spellingSuggestions(7);
    const drawn = [...parent.querySelectorAll('.rl-spelling')].map((node) => node.textContent);
    const flag = editor.spellingAt(7);
    editor.destroy();
    parent.remove();
    return { drawn, flag };
  }

  it('draws the same underline and offers the same suggestions from macOS’s checker and the bundled one', async () => {
    // What spelling.rs sends for "I saw teh cat." (its serialization is held in its own tests): the
    // word without its guesses, which the editor asks for apart.
    invoke.mockImplementation((command: string) =>
      Promise.resolve(
        command === 'spelling_check'
          ? [[{ from: 6, to: 9, kind: 'spelling' }]]
          : command === 'spelling_guesses'
            ? ['the', 'ten']
            : null,
      ),
    );
    const mac = await underlined(systemSpellChecker(bundledInPage));
    invoke.mockReset();
    // Off the Mac the app answers nothing, and the bundled dictionary checks.
    invoke.mockResolvedValue(null);
    const elsewhere = await underlined(systemSpellChecker(bundledInPage));
    expect(mac.drawn).toEqual(['teh']);
    expect(elsewhere).toEqual(mac);
    expect(mac.flag).toMatchObject({ word: 'teh', from: 6, to: 9, suggestions: ['the', 'ten'] });
  });
});
