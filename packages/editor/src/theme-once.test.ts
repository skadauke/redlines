// @vitest-environment happy-dom
// A theme mounts its styles in the document for good: style-mod never takes a mounted module away.
// So the editor's themes are made once, not for each editor, and making many editors in one page
// adds no CSS after the first (#2194). The rules they hold are unchanged.

import { afterEach, describe, expect, it } from 'vitest';
import { createEditor } from './index.ts';

const ada = { handle: 'ada', name: 'Ada' };
const LONG = `Intro.\n\n${'x'.repeat(30_000)}\n`;

/** The CSS mounted in the document: the text of every style element that has some. */
const mounted = () =>
  [...document.querySelectorAll('style')]
    .map((style) => style.textContent ?? '')
    .filter((text) => text !== '')
    .join('\n');

/** How many times `rule` (a selector and its opening brace) is in the mounted CSS. */
const times = (rule: string) => mounted().split(rule).length - 1;

const made: (() => void)[] = [];
function editor(doc = 'Hello.\n') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const one = createEditor(parent, { doc, author: ada });
  made.push(() => {
    one.destroy();
    parent.remove();
  });
  return one;
}

afterEach(() => {
  for (const undo of made.splice(0)) undo();
});

/** The computed style of an element of `className` put in the editor's root. */
function styleOf(root: HTMLElement, className: string, props: readonly string[]): string[] {
  const element = document.createElement('div');
  element.className = className;
  root.append(element);
  const style = getComputedStyle(element);
  const values = props.map((prop) => `${prop}: ${style.getPropertyValue(prop)}`);
  element.remove();
  return values;
}

const CHIP = ['display', 'border-radius', 'white-space', 'line-height', 'cursor'];
const DROP = ['position', 'height', 'border-radius', 'pointer-events', 'z-index'];

describe("the editor's themes", () => {
  it('mount no more CSS for a second editor, or a hundredth', () => {
    editor(LONG);
    const once = mounted().length;
    expect(times('.rl-chip {')).toBe(1);
    expect(times('.rl-drop-space .rl-drop-line {')).toBe(1);
    for (let i = 0; i < 99; i++) editor(LONG);
    expect(mounted().length).toBe(once);
    expect(times('.rl-chip {')).toBe(1);
    expect(times('.rl-drop-space .rl-drop-line {')).toBe(1);
  });

  it("style a long line's chip and the drop line as they did", () => {
    const first = editor(LONG);
    const chip = styleOf(first.view.dom, 'rl-chip', CHIP);
    const drop = styleOf(first.view.dom, 'rl-drop-line', DROP);
    expect(chip).toEqual([
      'display: inline-block',
      'border-radius: 4px',
      'white-space: nowrap',
      'line-height: 1.6',
      'cursor: default',
    ]);
    expect(drop).toEqual([
      'position: absolute',
      'height: 3px',
      'border-radius: 2px',
      'pointer-events: none',
      'z-index: 5',
    ]);
    // And alike in an editor made after many others.
    for (let i = 0; i < 20; i++) editor();
    const last = editor(LONG);
    expect(styleOf(last.view.dom, 'rl-chip', CHIP)).toEqual(chip);
    expect(styleOf(last.view.dom, 'rl-drop-line', DROP)).toEqual(drop);
  });
});
