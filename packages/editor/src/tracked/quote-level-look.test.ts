// @vitest-environment happy-dom
// Blocks put in a quote, or taken out of one, as a replacement of them (format §2.6 "Quote levels",
// #1882): the words are the same, so the change is drawn as the format change it is. No old text
// is struck and none is underlined as new; any other replacement of the same blocks is drawn as ever.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import type { ViewMode } from '../api.ts';
import { createEditor, type Editor } from '../index.ts';

const LEDGER = [
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  b3nq: {by: bo, at: 2026-11-10T09:00Z}',
  '-->',
  '',
].join('\n');

/** A list whose first two items were put in a quote. */
const QUOTED =
  'Intro.\n\n<!--sub b3nq - one\\n- two\\n- three-->\n\n> - one\n> - two\n\n- three<!--/b3nq-->\n';
/** A paragraph taken out of a quote of two. */
const LIFTED = 'Intro.\n\n<!--sub b3nq > One.\\n>\\n> Two.-->\n\n> One.\n\nTwo.<!--/b3nq-->\n';
/** The same list with a word changed too: a replacement like any other. */
const REWORDED =
  'Intro.\n\n<!--sub b3nq - one\\n- two\\n- three-->\n\n> - one\n> - other\n\n- three<!--/b3nq-->\n';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(body: string, view: ViewMode = 'redlines'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: body + LEDGER,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    view,
    tracking: false,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  open.push(editor);
  return editor;
}

const texts = (editor: Editor, selector: string) =>
  [...editor.view.contentDOM.querySelectorAll(selector)].map((el) => el.textContent);

describe('a replacement that only changed a quote level', () => {
  it.each([
    ['put in a quote', QUOTED, ['one', 'two', 'three']],
    ['taken out of one', LIFTED, ['One.', 'Two.']],
  ])('is drawn as a format change: %s', (_name, body, words) => {
    const editor = load(body);
    expect(texts(editor, '.rl-del')).toEqual([]);
    expect(texts(editor, '.rl-ins')).toEqual([]);
    expect(texts(editor, '.rl-fmt').filter((text) => text?.trim())).toEqual(words);
    // It is still a pending change of the document, with its bar.
    expect(editor.getUiState().changes.map((mark) => mark.id)).toEqual(['b3nq']);
  });

  it('draws nothing of it in Simple, as of any format change', () => {
    const editor = load(QUOTED, 'simple');
    expect(texts(editor, '.rl-del, .rl-ins, .rl-ins-plain, .rl-fmt')).toEqual([]);
  });

  it('draws any other replacement of the blocks as a replacement', () => {
    const editor = load(REWORDED);
    expect(texts(editor, '.rl-del').join('')).toContain('two');
    expect(texts(editor, '.rl-ins')).toEqual(expect.arrayContaining(['one', 'other', 'three']));
    expect(texts(editor, '.rl-fmt')).toEqual([]);
  });
});
