// @vitest-environment happy-dom
// The toolbar's theme is made once, not for each editor: a theme mounts its styles in the document
// for good, so a page that makes many editors would gather a copy of it for each (#2194).

import { createEditor } from '@redlines/editor';
import { afterEach, expect, it } from 'vitest';
import { createToolbar } from './index.ts';

const ada = { handle: 'ada', name: 'Ada' };
const RULE = '.rl-toolbar-held {';

/** How many times `rule` is in the CSS mounted in the document. */
const times = (rule: string) =>
  [...document.querySelectorAll('style')]
    .map((style) => style.textContent ?? '')
    .join('\n')
    .split(rule).length - 1;

const made: (() => void)[] = [];
afterEach(() => {
  for (const undo of made.splice(0)) undo();
});

it('mounts its rule once for any number of editors, and styles the held selection as it did', () => {
  const styles: string[] = [];
  for (let i = 0; i < 10; i++) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: 'Hello.\n', author: ada });
    const toolbar = createToolbar(editor, { notice: () => {}, tooltipMs: 400 });
    made.push(() => {
      toolbar.destroy();
      editor.destroy();
      parent.remove();
    });
    const held = document.createElement('span');
    held.className = 'rl-toolbar-held';
    editor.view.dom.append(held);
    styles.push(getComputedStyle(held).getPropertyValue('background-color'));
    held.remove();
  }
  expect(times(RULE)).toBe(1);
  expect(new Set(styles).size).toBe(1);
  // happy-dom computes no `color-mix`: the rule itself is held to what it was.
  expect(
    times('.rl-toolbar-held {background-color: color-mix(in srgb, Highlight 40%, transparent)'),
  ).toBe(1);
});
