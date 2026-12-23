// #2293: fenced code in a block quote that starts a list item (`- > ````). The scan didn't read its
// fence, so a key in the code was written with markers inside the code, which a reader shows as
// code. The scan reads the fence now, and a key in the code is written as in fenced code anywhere
// else (format §3.5, §3.8): a replacement of the block, or the editor asks.

import { describe, expect, it } from 'vitest';
import { EditError } from './errors.ts';
import { expectWidened } from './oracle.ts';
import { parse } from './parse.ts';
import { scan } from './scan.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const CLOSED = '- > ```\n  > let a = 1;\n  > let b = 2;\n  > let c = 3;\n  > ```\n\nAfter that.\n';
const OPEN = '- > ```\n  > let a = 1;\n  > let b = 2;\n  > let c = 3;\n\nAfter that.\n';

/** The edit a key makes at the second letter of the code line that starts with `word`. */
const keys: [string, (at: number) => { from: number; to: number; insert: string }][] = [
  ['a letter', (at) => ({ from: at, to: at, insert: 'x' })],
  ['Return', (at) => ({ from: at, to: at, insert: '\n  > ' })],
  ['Backspace', (at) => ({ from: at - 1, to: at, insert: '' })],
  ['a paste', (at) => ({ from: at, to: at, insert: 'y = 0;\n  > let z' })],
];

/** The lines of the fenced block in `text`, as the scan reads it. */
function codeOf(text: string): string {
  const fence = scan(text).verbatim.find((range) => range.kind === 'fence');
  expect(fence, 'the scan reads the fence').toBeDefined();
  return text.slice(fence!.from, fence!.to);
}

describe('#2293: a key in fenced code in a quote that starts a list item', () => {
  it('the scan reads the fence, closed or not, and a marker in the code is code', () => {
    for (const body of [CLOSED, OPEN]) {
      const text = file(body.replace('let b', 'let <!--ins k3x9-->b<!--/k3x9-->'), { k3x9: 'bo' });
      expect(codeOf(text)).toContain('<!--ins k3x9-->');
      expect(parse(text).marks).toEqual([]);
    }
  });

  it('a closing fence ends the block, and so does a line outside the item', () => {
    const closed = file(CLOSED);
    expect(codeOf(closed).endsWith('  > ```')).toBe(true);
    const outside = file('- > ```\n  > let a = 1;\n> let b = 2;\n');
    expect(codeOf(outside)).toBe('- > ```\n  > let a = 1;');
    const ordered = file('1. > ~~~\n   > let a = 1;\n   > ~~~\n\nAfter.\n');
    expect(codeOf(ordered)).toBe('1. > ~~~\n   > let a = 1;\n   > ~~~');
  });

  for (const [shape, body] of [
    ['closed', CLOSED],
    ['no closing fence', OPEN],
  ] as const) {
    for (const eol of ['\n', '\r\n']) {
      for (const beside of [false, true]) {
        for (const word of ['let a', 'let b', 'let c']) {
          for (const [key, edit] of keys) {
            const name = `${shape}, ${JSON.stringify(eol)}${beside ? ", Bo's mark after" : ''}, ${key} in “${word}”`;
            it(name, () => {
              const marked = beside
                ? body.replace('After that.', 'After <!--ins k3x9-->all<!--/k3x9--> that.')
                : body;
              const text = file(marked, beside ? { k3x9: 'bo' } : {}).replace(/\r?\n/g, eol);
              const at = text.indexOf(word) + 1;
              const change = edit(at);
              change.insert = change.insert.replace(/\n/g, eol);
              const applied = `${text.slice(0, change.from)}${change.insert}${text.slice(change.to)}`;
              let changes;
              try {
                changes = trackedEdits(text, [change], context(ada, ['m2bd', 'n8fx'])).changes;
              } catch (error) {
                // The editor asks to make the edit without tracking.
                expect(error).toBeInstanceOf(EditError);
                return;
              }
              const after = expectWidened(name, text, changes);
              // The new mark is read, not code: no marker of it stands in the code.
              const marks = parse(after).marks.filter((mark) => mark.entry.by === 'ada');
              expect(marks.length, 'the key’s mark is read').toBeGreaterThan(0);
              expect(newestView(after).text.replace(/\r\n/g, '\n')).toContain(
                bodyOf(applied).replace(/\r\n/g, '\n').split('\n\nAfter')[0],
              );
              if (beside) {
                expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
              }
            });
          }
        }
      }
    }
  }
});
