// @vitest-environment happy-dom
// A list written as one replacement, its opener alone on its line above the first new item
// (#2106): the old text is drawn as struck blocks above the list, and the first new item stands at
// its list's column, as the items under it do.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type EditorOptions } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function load(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author: ada, ...options });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

const withLedger = (body: string, eol = '\n') =>
  `${body}\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: ada, at: 2026-12-21T09:30Z}\n-->\n`.replace(
    /\n/g,
    eol,
  );

/** The page as drawn, a line per element: struck blocks as `~text~`, an item's line with `•`. */
function page(editor: Editor): string[] {
  return [...editor.view.contentDOM.children].flatMap((el) => {
    if (el.matches('.rl-struck-blocks')) {
      return [...el.querySelectorAll('.rl-struck')].map(
        (block) => `~${(block.textContent ?? '').replace(/\u200b/g, '')}~`,
      );
    }
    return el.matches('.cm-line') ? [el.textContent ?? ''] : [];
  });
}

/** The line elements whose text holds `text`. */
const linesWith = (editor: Editor, text: string) =>
  [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].filter((line) =>
    line.textContent?.includes(text),
  );

describe('a list replaced whole, its first new item under the opener (#2106)', () => {
  // Numbered List on the empty item (#1601).
  const numbered =
    '# Notes\n\n<!--sub k3x9 - Write\\n- \\n- Read-->\n- Write\n1. \n- Read<!--/k3x9-->\n\nAfter.';
  // Body on the middle item of a tight list (#2082).
  const body =
    '# Notes\n\n<!--sub k3x9 - Plan\\n- Write it\\n- Read-->\n- Plan\n\nWrite it\n\n- Read<!--/k3x9-->\n\nAfter.';

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ])('draws the old list struck above the new one, item by item (%s)', (_, eol) => {
    const editor = load(withLedger(numbered, eol));
    expect(page(editor)).toEqual([
      '# Notes',
      '~•Write~',
      '~•~',
      '~•Read~',
      '•Write',
      '1. ',
      '•Read',
      'After.',
    ]);
    // No struck text in a line of the text: the old list is no text of the first new item.
    expect(editor.view.contentDOM.querySelector('.cm-line .rl-del')).toBeNull();
    expect(editor.view.contentDOM.querySelector('.cm-line br')).toBeNull();
    const struck = [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-struck')];
    expect(struck.map((block) => block.dataset['mark'])).toEqual(['k3x9', 'k3x9', 'k3x9']);
    expect(struck.every((block) => block.classList.contains('rl-bar'))).toBe(true);
  });

  it('draws the first new item at its list’s column, as the items under it', () => {
    const editor = load(withLedger(numbered));
    const [write] = linesWith(editor, 'Write');
    const [read] = linesWith(editor, 'Read');
    expect(write?.style.getPropertyValue('--rl-hang')).toBe('3');
    expect(write?.style.getPropertyValue('--rl-hang')).toBe(
      read?.style.getPropertyValue('--rl-hang'),
    );
    // The bullet is the first thing drawn on its line: nothing stands in front of it.
    const drawn = [...(write?.childNodes ?? [])].filter(
      (node) => !(node instanceof HTMLElement && node.matches('.cm-widgetBuffer')),
    );
    expect((drawn[0] as HTMLElement | undefined)?.className).toBe('rl-list-mark');
  });

  it('draws Body on a tight item the same: the old list struck, then the new blocks', () => {
    const editor = load(withLedger(body));
    expect(page(editor)).toEqual([
      '# Notes',
      '~•Plan~',
      '~•Write it~',
      '~•Read~',
      '•Plan',
      'Write it',
      '•Read',
      'After.',
    ]);
    expect(editor.view.contentDOM.querySelector('.cm-line .rl-del')).toBeNull();
  });

  it('draws a paragraph that became a list the same way', () => {
    const editor = load(
      withLedger('One.\n\n<!--sub k3x9 Plan it.-->\n- Plan it.<!--/k3x9-->\n\nAfter.'),
    );
    expect(page(editor)).toEqual(['One.', '~Plan it.~', '•Plan it.', 'After.']);
  });

  it('draws a nested list and a list in a quote at their own columns', () => {
    const nested = load(
      withLedger('- Top\n  <!--sub k3x9 - a\\n  - b-->\n  - a\n  1. b<!--/k3x9-->\n\nAfter.'),
    );
    expect(nested.view.contentDOM.querySelector('.cm-line .rl-del')).toBeNull();
    const [a] = linesWith(nested, 'a').filter((line) => line.textContent !== 'After.');
    const [b] = linesWith(nested, 'b');
    expect(a?.style.getPropertyValue('--rl-hang')).toBe(b?.style.getPropertyValue('--rl-hang'));
    const quoted = load(
      withLedger('> Intro.\n>\n> <!--sub k3x9 - a\\n- b-->\n> - a\n> 1. b<!--/k3x9-->\n\nAfter.'),
    );
    expect(quoted.view.contentDOM.querySelector('.cm-line .rl-del')).toBeNull();
    expect(
      [...quoted.view.contentDOM.querySelectorAll('.rl-struck')].map((el) => el.textContent),
    ).toEqual(['•a', '•b']);
  });

  it('draws the old list as it read, another person’s pending insertion in it as text', () => {
    const editor = load(
      withLedger(
        'One.\n\n<!--sub k3x9 - a <!-\\-ins m2bd-\\->new<!-\\-/m2bd-\\->\\n- b-->\n- a new\n1. b<!--/k3x9-->\n\nAfter.',
      ),
    );
    expect(
      [...editor.view.contentDOM.querySelectorAll('.rl-struck')].map((el) => el.textContent),
    ).toEqual(['•a new', '•b']);
    expect(editor.view.contentDOM.textContent).not.toContain('<!-');
  });

  // A list replaced by a paragraph is a block made another kind of block, drawn as one (#2187):
  // the struck items above the paragraph, no longer struck source on its line.
  it('draws a list replaced by a paragraph as its struck items above the paragraph (#2187)', () => {
    const editor = load(
      withLedger('One.\n\n<!--sub k3x9 - a\\n- b-->\nNew text.<!--/k3x9-->\n\nAfter.'),
    );
    expect(
      [...editor.view.contentDOM.querySelectorAll('.rl-struck')].map((el) => el.textContent),
    ).toEqual(['•a', '•b']);
    const [line] = linesWith(editor, 'New text.');
    expect(line?.querySelector('.rl-del')).toBeNull();
  });

  it('draws no struck list in Simple and Clean', () => {
    for (const view of ['simple', 'clean'] as const) {
      const editor = load(withLedger(numbered), { view });
      expect(editor.view.contentDOM.querySelector('.rl-struck'), view).toBeNull();
      expect(editor.view.contentDOM.querySelector('.rl-del'), view).toBeNull();
      const [write] = linesWith(editor, 'Write');
      expect(write?.querySelector('br'), view).toBeNull();
    }
  });
});
