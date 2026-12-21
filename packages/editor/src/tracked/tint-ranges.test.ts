// @vitest-environment happy-dom
// The tint of a comment or a highlight is one band for each line of its text (#1570): it starts
// where the line's text does, and leaves bare what is drawn before it: the indent, the quote's
// marks, a list's marker and a task's box, where it was drawn twice (a light box and a darker one
// at each marker) when the comment was over list items.
import { forceParsing } from '@codemirror/language';
import { Text } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { list } from './test-helpers.ts';
import { tintRanges } from './tint-ranges.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** The pieces of `[from, to]` of `text`, as the words they hold. */
function pieces(text: string, from = 0, to = text.length): string[] {
  const doc = Text.of(text.split('\n'));
  return tintRanges(doc, from, to).map((range) => doc.sliceString(range.from, range.to));
}

describe('the pieces of a range that a tint covers (#1570)', () => {
  it('is the range itself within a line', () => {
    expect(pieces('One two three', 4, 7)).toEqual(['two']);
  });

  it('leaves the indent and the marker of each list item bare', () => {
    expect(pieces('- one\n  - two\n  - three')).toEqual(['one', 'two', 'three']);
    expect(pieces('1. one\n2) two\n   10. three')).toEqual(['one', 'two', 'three']);
    expect(pieces('* one\n+ two')).toEqual(['one', 'two']);
  });

  it('leaves a task’s box and a quote’s marks bare too', () => {
    expect(pieces('- [ ] one\n- [x] two')).toEqual(['one', 'two']);
    expect(pieces('> one\n> > two\n>three')).toEqual(['one', 'two', 'three']);
    expect(pieces('> - one\n> - two')).toEqual(['one', 'two']);
  });

  it('keeps where a range starts inside a line, which has begun after the line’s prefix', () => {
    const text = '- one two\n- three four';
    expect(pieces(text, text.indexOf('two'), text.indexOf('four'))).toEqual(['two', 'three ']);
  });

  it('covers no line break and no empty line', () => {
    expect(pieces('one\n\ntwo')).toEqual(['one', 'two']);
    expect(pieces('one\n- \ntwo')).toEqual(['one', 'two']);
  });

  it('leaves a paragraph’s lines as they are', () => {
    expect(pieces('  one\ntwo')).toEqual(['one', 'two']);
  });

  it('starts at a range’s first character, when that is the start of a line of text', () => {
    expect(pieces('A word\nsecond line', 0, 18)).toEqual(['A word', 'second line']);
  });
});

describe('the tint a comment over list items draws (#1570)', () => {
  const doc = [
    '- OpenClaw<!--cmt c2dk-->',
    '  - Connection worked!',
    '  - Another item<!--/c2dk-->',
    '  - After it',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  bo: {name: Bo Chen}',
    'comments:',
    '  c2dk:',
    '    by: bo',
    '    at: 2026-11-27T09:41Z',
    '    text: |-',
    '      Is this the default?',
    '-->',
    '',
  ].join('\n');

  it('starts each line’s band at its text: no mark over an item’s indent or marker', () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
    });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    open.push(editor);
    const tints = list(editor).filter(
      (found) => found.kind === 'mark' && /rl-cmt\b/.test(found.className),
    );
    expect(tints.length, 'the comment is tinted').toBeGreaterThan(0);
    const text = editor.view.state.doc.toString();
    for (const { from, to } of tints) {
      const band = text.slice(from, to);
      // A band begins at its line's text: never with the indent or a marker, and it holds no line break.
      expect(band, `band ${from}..${to}`).not.toMatch(/^(?:[ \t]|(?:[-*+]|\d+[.)])[ \t])/);
      expect(band).not.toContain('\n');
    }
    // The two items it covers each have a band over their text.
    const held = tints.map(({ from, to }) => text.slice(from, to));
    expect(held.some((band) => band.includes('Connection worked!'))).toBe(true);
    expect(held.some((band) => band.includes('Another item'))).toBe(true);
  });
});
