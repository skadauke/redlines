// @vitest-environment happy-dom
// The first word typed into a Quarto callout with Track Changes on (#2268): a plain insertion, its
// opener alone on the line under the fence (format §9.4), drawn as the callout was drawn before the
// keystroke: the opener's line and the blank line under it hidden, and no space under the title.

import { parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string): { editor: Editor; parent: HTMLElement } {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = parsed(
    createEditor(parent, { doc, author: ada, tracking: true, dialect: 'pandoc' }),
  );
  mounted.push(editor);
  return { editor, parent };
}

/** Each drawn line: its classes but the change's (bar, author), and its text. */
const drawn = (parent: HTMLElement) =>
  [...parent.querySelectorAll('.cm-line')].map(
    (line) =>
      `${[...line.classList]
        .filter((c) => c !== 'cm-line' && c !== 'rl-bar' && !c.startsWith('rl-author-'))
        .sort()
        .join(' ')}=${line.textContent}`,
  );

/** Types `text` a key at a time, as a person does. */
function type(editor: Editor, text: string): void {
  for (const ch of text) {
    const at = editor.view.state.selection.main.head;
    editor.view.dispatch({
      changes: { from: at, insert: ch },
      selection: { anchor: at + 1 },
      userEvent: 'input.type',
    });
  }
}

const SHAPES: [string, string, string][] = [
  ['in front of the body', 'Intro.\n\n::: {.callout-note}\nBody.\n:::\n\nAfter.\n', ''],
  ['on an empty callout’s line', 'Intro.\n\n::: {.callout-note}\n\n:::\n\nAfter.\n', ''],
  ['in a quote', 'Intro.\n\n> ::: {.callout-note}\n> Body.\n> :::\n\nAfter.\n', '> '],
  ['in a list item', '- Intro.\n\n  ::: {.callout-note}\n  Body.\n  :::\n\nAfter.\n', '  '],
];

describe('the first word typed into a callout (#2268)', () => {
  for (const [name, doc, prefix] of SHAPES) {
    it(name, () => {
      const { editor, parent } = mount(doc);
      const fence = `${prefix}::: {.callout-note}\n${prefix}`;
      editor.view.dispatch({ selection: { anchor: doc.indexOf(fence) + fence.length } });
      const before = drawn(parent);
      type(editor, 'Hi ');
      const file = editor.getDoc();
      // A plain insertion, its opener alone under the fence.
      expect(parse(file).marks.map((mark) => mark.kind)).toEqual(['ins']);
      expect(file).toContain(`::: {.callout-note}\n${prefix}<!--ins `);
      // Drawn as before, with the word: the same lines, with the same classes (the same spaces),
      // and no other line: the opener's line and the blank line under it are not drawn.
      const after = drawn(parent);
      const classes = (lines: string[]) => lines.map((line) => line.split('=')[0]);
      expect(classes(after)).toEqual(classes(before));
      const texts = (lines: string[]) => lines.map((line) => line.slice(line.indexOf('=') + 1));
      const body = texts(before).findIndex((text) => /^ *(?:Body\.)?$/.test(text));
      expect(texts(after)).toEqual(
        texts(before).map((text, n) => (n === body ? text.replace(/^( *)/, '$1Hi ') : text)),
      );
    });
  }
});
