// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkSpellingNow,
  createEditor,
  type Editor,
  type EditorOptions,
  type SpellChecker,
  type SpellingIssue,
} from '../index.ts';
import { editSourceFacet } from '../tracked/typing.ts';
import { proseUnits } from './prose.ts';
import { parsed } from '../test-editors.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const NOW = new Date('2026-11-01T10:00:30Z');
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** Ids for new marks, from random bytes that spell them out. */
function randomIds(...ids: string[]): (n: number) => Uint8Array {
  const FIRST = 'bcdfghjkmnpqrstvwxz';
  const REST = 'bcdfghjkmnpqrstvwxz23456789';
  const bytes = ids.flatMap((id) => [...id].map((c, i) => (i === 0 ? FIRST : REST).indexOf(c)));
  let at = 0;
  return (n) => {
    const chunk = Uint8Array.from(bytes.slice(at, at + n));
    at += n;
    return chunk;
  };
}

/**
 * A checker that knows a few misspelled words, with their suggestions, and one grammar mistake ("a
 * apple"), and keeps what it was asked and what it learned.
 */
function fakeChecker(
  words: Record<string, string[]> = { teh: ['the', 'ten'], recieve: ['receive'] },
) {
  const asked: string[][] = [];
  const learned: string[] = [];
  const checker: SpellChecker = {
    check: (texts) => {
      asked.push([...texts]);
      return Promise.resolve(
        texts.map((text) => {
          const issues: SpellingIssue[] = [];
          for (const found of text.matchAll(/\p{L}+(?:['’]\p{L}+)*/gu)) {
            const suggestions = words[found[0]];
            if (suggestions && !learned.includes(found[0])) {
              const from = found.index;
              issues.push({ from, to: from + found[0].length, kind: 'spelling', suggestions });
            }
          }
          for (const found of text.matchAll(/\ba apple\b/g)) {
            issues.push({
              from: found.index,
              to: found.index + found[0].length,
              kind: 'grammar',
              suggestions: ['an apple'],
              message: 'Use “an” before a vowel.',
            });
          }
          return issues;
        }),
      );
    },
    learn: (word) => {
      learned.push(word);
    },
  };
  return { checker, asked, learned };
}

function load(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: ada,
      typing: { spellCheck: true, smartPunctuation: false, closePairs: false },
      ...options,
      extensions: [editSourceFacet.of({ now: () => NOW, random: randomIds('b2b2', 'c3c3') })],
    }),
  );
  open.push(editor);
  return editor;
}

/** Checks the whole document, as the plugin does in view, on a tree parsed to its end (#2113). */
const check = (editor: Editor) =>
  checkSpellingNow(parsed(editor).view, 0, editor.view.state.doc.length);
const drawn = (editor: Editor, kind = 'spelling') =>
  [...editor.view.contentDOM.querySelectorAll(`.rl-${kind}`)].map((node) => node.textContent);
const at = (editor: Editor, text: string) => editor.view.state.doc.toString().indexOf(text);

describe('the prose a checker reads', () => {
  it('is the text of paragraphs, headings and cells, without code, addresses, keys or math', () => {
    const doc = [
      '---',
      'title: Tehh',
      '---',
      '',
      '# A heding',
      '',
      'Some `cod` and **bol**d text, see https://exampel.com and [linx](http://foo.bar) @smiht2020 $x^2$ un**believ**able.',
      '',
      '```js',
      'const teh = 1;',
      '```',
      '',
      '| Hedr | Two |',
      '| --- | --- |',
      '| cel | b |',
      '',
    ].join('\n');
    const editor = load(doc);
    const texts = proseUnits(editor.view.state, 0, doc.length).map((unit) => unit.text);
    const all = texts.join('\n');
    for (const word of ['A heding', 'bold text', 'linx', 'unbelievable', 'Hedr', 'cel']) {
      expect(all).toContain(word);
    }
    for (const word of ['Tehh', 'cod', 'exampel', 'foo', 'smiht', 'x^2', 'teh', '**', '#', '|']) {
      expect(all).not.toContain(word);
    }
    // What was left out parts the words around it.
    expect(all).toMatch(/Some \s*and/);
  });

  it('is nothing in Plain', () => {
    const editor = load('I saw teh cat.', { view: 'raw' });
    expect(proseUnits(editor.view.state, 0, 14)).toEqual([]);
  });
});

describe('the underlines', () => {
  it('mark what the checker flags, with its suggestions at hand', async () => {
    const { checker } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: checker });
    await check(editor);
    expect(drawn(editor)).toEqual(['teh']);
    expect(editor.spellingAt(7)).toMatchObject({
      from: 6,
      to: 9,
      word: 'teh',
      kind: 'spelling',
      suggestions: ['the', 'ten'],
      learnable: true,
    });
    expect(editor.spellingAt(2)).toBeNull();
  });

  it('move with the text, and go from a word that an edit changes', async () => {
    const { checker } = fakeChecker();
    const editor = load('I saw teh cat. I recieve it.', { spelling: checker });
    await check(editor);
    editor.view.dispatch({ changes: { from: 0, insert: 'Yes, ' } });
    // No answer yet, and the underline is where the word went.
    expect(editor.spellingAt(at(editor, 'teh') + 1)?.word).toBe('teh');
    expect(editor.spellingAt(at(editor, 'recieve') + 2)?.word).toBe('recieve');
    // A letter typed into the word: that word's underline goes, the other's stays.
    editor.view.dispatch({ changes: { from: at(editor, 'teh') + 1, insert: 'x' } });
    expect(editor.spellingAt(at(editor, 'texh') + 1)).toBeNull();
    expect(editor.spellingAt(at(editor, 'recieve') + 2)?.word).toBe('recieve');
  });

  it('sit on the word a tracked insertion holds, across its markers', async () => {
    const { checker } = fakeChecker();
    const editor = load('Hello ', { spelling: checker, tracking: true });
    editor.view.dispatch({ selection: { anchor: 6 } });
    for (const char of 'teh cat') {
      editor.view.dispatch(editor.view.state.replaceSelection(char), { userEvent: 'input.type' });
    }
    expect(editor.view.state.doc.toString()).toContain('<!--ins b2b2-->teh cat<!--/b2b2-->');
    await check(editor);
    const word = at(editor, 'teh');
    expect(editor.spellingAt(word + 1)).toMatchObject({ from: word, to: word + 3, word: 'teh' });
  });

  it('leave a word being typed alone until the caret leaves it', async () => {
    const { checker } = fakeChecker();
    const editor = load('I saw ', { spelling: checker });
    editor.view.dispatch({ selection: { anchor: 6 } });
    for (const char of 'teh') {
      editor.view.dispatch(editor.view.state.replaceSelection(char), { userEvent: 'input.type' });
    }
    await check(editor);
    expect(drawn(editor)).toEqual([]);
    editor.view.dispatch(editor.view.state.replaceSelection(' '), { userEvent: 'input.type' });
    await check(editor);
    expect(drawn(editor)).toEqual(['teh']);
  });

  it('mark grammar apart, with its message, and a misspelled word inside it first', async () => {
    const { checker } = fakeChecker();
    const editor = load('I ate a apple.', { spelling: checker });
    await check(editor);
    expect(drawn(editor, 'grammar')).toEqual(['a apple']);
    expect(editor.spellingAt(at(editor, 'apple'))).toMatchObject({
      kind: 'grammar',
      word: 'a apple',
      suggestions: ['an apple'],
      message: 'Use “an” before a vowel.',
    });
  });

  it('are asked about again when the parse reaches what was not parsed yet (#2113)', async () => {
    // A Mac too busy to parse the whole document while it opens: its clock runs past the parse's
    // budget, and the table at the end isn't parsed when the first check reads the tree.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { checker, asked } = fakeChecker();
      const doc = 'A heding.\n\n| Hedr | Two |\n| --- | --- |\n| cel | b |\n';
      let clock = Date.now();
      const slow = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 25));
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc,
        author: ada,
        typing: { spellCheck: true, smartPunctuation: false, closePairs: false },
        spelling: checker,
      });
      slow.mockRestore();
      open.push(editor);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked.flat()).toContain('A heding.');
      expect(asked.flat().join('\n')).not.toContain('Hedr');
      // The parse catches up, as it does a moment later in the app; the cells are asked about.
      parsed(editor);
      await vi.advanceTimersByTimeAsync(1000);
      expect(asked.flat()).toContain('Hedr');
      expect(asked.flat()).toContain('cel');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ask about each block once, and again only for a block that changed', async () => {
    const { checker, asked } = fakeChecker();
    const editor = load('I saw teh cat.\n\nAnother line.', { spelling: checker });
    await check(editor);
    const first = asked.flat().length;
    expect(asked.flat()).toContain('I saw teh cat.');
    await check(editor);
    expect(asked.flat().length).toBe(first);
    editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: ' More.' } });
    await check(editor);
    expect(asked.at(-1)).toEqual(['Another line. More.']);
    // The other block's underline is still drawn from what was kept.
    expect(drawn(editor)).toEqual(['teh']);
  });

  it('are off with spell check, and the browser checks nothing while the editor draws them', async () => {
    const { checker, asked } = fakeChecker();
    const editor = load('I saw teh cat.', {
      spelling: checker,
      typing: { spellCheck: false, smartPunctuation: false, closePairs: false },
    });
    await check(editor);
    expect(asked).toEqual([]);
    expect(editor.view.contentDOM.getAttribute('spellcheck')).toBe('false');
    editor.setTyping({ spellCheck: true, smartPunctuation: false, closePairs: false });
    await check(editor);
    expect(drawn(editor)).toEqual(['teh']);
    expect(editor.view.contentDOM.getAttribute('spellcheck')).toBe('false');
    // Without a checker of the host's, the browser's own spell check is on.
    const plain = load('I saw teh cat.');
    expect(plain.view.contentDOM.getAttribute('spellcheck')).toBe('true');
    expect(plain.spellingAt(7)).toBeNull();
  });

  it('keep what was asked when spell check is switched off and on', async () => {
    const { checker, asked } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: checker });
    await check(editor);
    const before = asked.length;
    editor.setTyping({ spellCheck: false, smartPunctuation: false, closePairs: false });
    expect(drawn(editor)).toEqual([]);
    editor.setTyping({ spellCheck: true, smartPunctuation: false, closePairs: false });
    await check(editor);
    expect(asked.length).toBe(before);
    expect(drawn(editor)).toEqual(['teh']);
  });
});

describe('Ignore and Learn Spelling', () => {
  it('Ignore takes the word’s underlines away in this editor, and keeps them away', async () => {
    const { checker, learned } = fakeChecker();
    const editor = load('I saw teh cat. Then teh dog, and I recieve it.', { spelling: checker });
    await check(editor);
    expect(drawn(editor)).toEqual(['teh', 'teh', 'recieve']);
    editor.ignoreSpelling('teh');
    expect(drawn(editor)).toEqual(['recieve']);
    editor.view.dispatch({ changes: { from: 0, insert: 'So ' } });
    await check(editor);
    expect(drawn(editor)).toEqual(['recieve']);
    expect(learned).toEqual([]);
  });

  it('Learn gives the word to the checker, and takes its underlines away', async () => {
    const { checker, learned } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: checker });
    await check(editor);
    editor.learnSpelling('teh');
    expect(learned).toEqual(['teh']);
    expect(drawn(editor)).toEqual([]);
    expect(editor.spellingAt(7)).toBeNull();
  });

  it('is not offered without a dictionary to learn into', async () => {
    const { checker } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: { check: (texts) => checker.check(texts) } });
    await check(editor);
    expect(editor.spellingAt(7)?.learnable).toBe(false);
  });

  it('Learn sticks when spell check is switched off and on, and when the document opens again', async () => {
    const { checker, learned, asked } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: checker });
    await check(editor);
    editor.learnSpelling('teh');
    expect(learned).toEqual(['teh']);
    const before = asked.length;
    editor.setTyping({ spellCheck: false, smartPunctuation: false, closePairs: false });
    editor.setTyping({ spellCheck: true, smartPunctuation: false, closePairs: false });
    await check(editor);
    expect(drawn(editor)).toEqual([]);
    // The answer that flagged it was forgotten: the checker, which knows the word now, was asked.
    expect(asked.length).toBe(before + 1);
    editor.setDoc('I saw teh cat.');
    await check(editor);
    expect(drawn(editor)).toEqual([]);
  });

  it('a word learned in another window is flagged no more, and asked about again', async () => {
    const { checker, learned } = fakeChecker();
    const editor = load('I saw teh cat.', { spelling: checker });
    await check(editor);
    // The other window's checker learned it; this one's is told.
    learned.push('teh');
    editor.forgetSpelling('teh');
    expect(drawn(editor)).toEqual([]);
    editor.setDoc('I saw teh cat.');
    await check(editor);
    expect(drawn(editor)).toEqual([]);
  });

  it('Ignore Grammar ignores the grammar mistake, and not a misspelled word of the same text', async () => {
    const { checker } = fakeChecker({ apple: ['apples'] });
    const editor = load('I ate a apple, an apple.', { spelling: checker });
    await check(editor);
    expect(drawn(editor, 'grammar')).toEqual(['a apple']);
    editor.ignoreSpelling('a apple', 'grammar');
    expect(drawn(editor, 'grammar')).toEqual([]);
    expect(drawn(editor)).toEqual(['apple', 'apple']);
    editor.ignoreSpelling('apple', 'grammar');
    expect(drawn(editor)).toEqual(['apple', 'apple']);
  });
});

describe('guesses asked for apart', () => {
  /** A checker that gives words without guesses, and the guesses when asked, counting the asks. */
  function lazyChecker() {
    const guessed: string[] = [];
    let answer: (guesses: readonly string[]) => void = () => {};
    const checker: SpellChecker = {
      check: (texts) =>
        Promise.resolve(
          texts.map((text) =>
            [...text.matchAll(/teh/g)].map((found) => ({
              from: found.index,
              to: found.index + 3,
              kind: 'spelling' as const,
            })),
          ),
        ),
      suggest: (word) => {
        guessed.push(word);
        return new Promise((resolve) => (answer = resolve));
      },
    };
    return { checker, guessed, give: (guesses: readonly string[]) => answer(guesses) };
  }

  it('are asked for as soon as the word is drawn, once, and are at hand when they come', async () => {
    const { checker, guessed, give } = lazyChecker();
    const editor = load('I saw teh cat. And teh dog.', { spelling: checker });
    await check(editor);
    expect(drawn(editor)).toEqual(['teh', 'teh']);
    expect(editor.spellingAt(7)?.suggestions).toBeUndefined();
    await Promise.resolve();
    expect(guessed).toEqual(['teh']);
    const asked = editor.spellingSuggestions(7);
    give(['the', 'ten']);
    expect(await asked).toEqual(['the', 'ten']);
    expect(editor.spellingAt(7)?.suggestions).toEqual(['the', 'ten']);
    expect(editor.spellingAt(20)?.suggestions).toEqual(['the', 'ten']);
    expect(guessed).toEqual(['teh']);
  });
});

describe('a checker whose time ran out', () => {
  it('is asked again about the blocks it didn’t answer', async () => {
    const calls: string[][] = [];
    const checker: SpellChecker = {
      // Answers the first text of each call only.
      check: (texts) => {
        calls.push([...texts]);
        const [first] = texts;
        return Promise.resolve(
          first?.includes('teh')
            ? [[{ from: 0, to: 3, kind: 'spelling' as const, suggestions: [] }]]
            : [[]],
        );
      },
    };
    const editor = load('teh one\n\nteh two\n\nteh three', { spelling: checker });
    await check(editor);
    expect(calls).toEqual([
      ['teh one', 'teh two', 'teh three'],
      ['teh two', 'teh three'],
      ['teh three'],
    ]);
    expect(drawn(editor)).toEqual(['teh', 'teh', 'teh']);
  });
});

describe('math', () => {
  it('is no prose, inline or a display, on its own lines or in a paragraph', () => {
    const doc = 'See $\\mathbb{R}$ and $$ \\mathbb{Q} $$ here.\n\n$$\nx + \\alpha\n$$\n';
    const editor = load(doc);
    const all = proseUnits(editor.view.state, 0, doc.length)
      .map((unit) => unit.text)
      .join('\n');
    expect(all).toContain('See');
    expect(all).toContain('here.');
    for (const tex of ['mathbb', 'alpha', '$']) expect(all).not.toContain(tex);
  });
});
