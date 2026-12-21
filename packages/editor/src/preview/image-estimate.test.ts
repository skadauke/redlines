// @vitest-environment happy-dom
// A picture's height before it is drawn (#1431): what a picture adds to a line of text, and the
// pictures that are counted so. Where CodeMirror puts them needs a layout: the journey
// `picture-heights.spec.ts` scrolls through an album and holds the page's height.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { pictureRoom, pictureRooms } from './image-estimate.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** A column 600 px wide at 100%, lines 25 px tall, and 80 px around a picture on its line. */
const column = { width: 600, scale: 1, line: 25, around: 80 };

describe('the room a picture adds to a line of text', () => {
  it('is its height at its own width, with what is around it, less a line', () => {
    expect(pictureRoom({ width: 300, height: 200 }, null, column)).toBe(200 + 80 - 25);
  });

  it('is at most the column wide, its aspect kept', () => {
    expect(pictureRoom({ width: 1200, height: 600 }, null, column)).toBe(300 + 80 - 25);
  });

  it('follows the width the document writes, and the text size', () => {
    expect(pictureRoom({ width: 400, height: 400 }, 150, column)).toBe(150 + 80 - 25);
    expect(
      pictureRoom({ width: 400, height: 400 }, 150, { ...column, scale: 2, width: 1200 }),
    ).toBe(300 + 80 - 25);
  });

  it('is none before the column is measured, or for a picture of no size', () => {
    expect(pictureRoom({ width: 400, height: 400 }, null, { ...column, width: 0 })).toBe(0);
    expect(pictureRoom({ width: 0, height: 400 }, null, column)).toBe(0);
  });
});

function mount(doc: string, sizes: Record<string, { width: number; height: number }>): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: false,
    resolveImage: (src) => `blob:${src}`,
    imageSize: (src) => sizes[src] ?? null,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  mounted.push(editor);
  return editor;
}

describe('the pictures counted at their height', () => {
  it('are those on a line of their own whose size is known, local ones only', () => {
    const doc = [
      'Words.',
      '',
      '![A](a.png)',
      '',
      'Inline ![B](b.png) in text.',
      '',
      '<img src="c.png" alt="C" width="100">',
      '',
      '![Unknown](d.png)',
      '',
      '![Remote](https://example.com/e.png)',
      '',
    ].join('\n');
    const editor = mount(doc, {
      'a.png': { width: 300, height: 100 },
      'b.png': { width: 300, height: 100 },
      'c.png': { width: 200, height: 400 },
    });
    const rooms = pictureRooms(editor.view.state, column);
    expect(rooms).toEqual([
      [doc.indexOf('![A]'), 100 + 80 - 25],
      [doc.indexOf('<img'), 200 + 80 - 25],
    ]);
  });

  it('are none in Raw, which draws no picture', () => {
    const editor = mount('![A](a.png)\n', { 'a.png': { width: 300, height: 100 } });
    editor.setViewMode('raw');
    expect(pictureRooms(editor.view.state, column)).toEqual([]);
  });
});
