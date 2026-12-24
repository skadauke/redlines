// @vitest-environment happy-dom
// A picture pasted or dropped in Plain, which shows the file's own text (#2326): its Markdown goes in
// as text at the caret, or at the text a drop is over, on that line, whatever the line is. No place is
// looked for, no indent is written and nothing is moved. With Track Changes on it is asked about as a
// paste of text there is, and goes in at the caret on Make Edit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorOptions, ImageSpot } from './api.ts';
import { createEditor, type Editor } from './index.ts';
import type { UntrackedAnswer, UntrackedReason } from './tracked/ask.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  vi.restoreAllMocks();
});

interface Given {
  spot: ImageSpot;
  pasted: boolean;
}

function load(doc: string, options: Partial<EditorOptions> = {}) {
  const given: Given[] = [];
  const notices: string[] = [];
  const asked: UntrackedReason[] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    view: 'raw',
    onImageFiles: (_files, spot, pasted) => given.push({ spot, pasted }),
    onNotice: (message) => notices.push(message),
    ...options,
  });
  open.push(editor);
  return { editor, given, notices, asked };
}

const png = () => new File(['x'], 'shot.png', { type: 'image/png' });

function pasteFile(editor: Editor) {
  const clipboardData = new DataTransfer();
  clipboardData.items.add(png());
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  editor.view.contentDOM.dispatchEvent(event);
  return event;
}

/** A drop of a file at a point over the text at `pos` (happy-dom has no layout to find it). */
function dropFile(editor: Editor, pos: number) {
  vi.spyOn(editor.view.root, 'elementFromPoint').mockReturnValue(editor.view.contentDOM);
  vi.spyOn(editor.view, 'posAtCoords').mockReturnValue(pos);
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(png());
  const event = new MouseEvent('drop', {
    clientX: 200,
    clientY: 100,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  editor.view.contentDOM.dispatchEvent(event);
  return event;
}

function pasteText(editor: Editor) {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', 'x');
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  editor.view.contentDOM.dispatchEvent(event);
}

const LINK = '![](images/shot.png)';

/** Each place: the document with `‸` at the caret. */
const PLACES: [string, string][] = [
  ['in a list item', '- one‸\n- two\n'],
  ['on a blank line in an item', '- one\n\n  ‸\n\n  more\n- two\n'],
  ['in a quote', '> quoted ‸text\n'],
  ['in a table row', '| a | b |\n| - | - |\n| 1 ‸| 2 |\n'],
  ['in a code block', '```\ncode ‸here\n```\n'],
  ['at the end of the file', '- one\n- two‸'],
  ['in front matter', '---\ntitle: ‸x\n---\n\nText\n'],
  ['in a comment', 'Text <!-- a ‸note --> here\n'],
];

const at = (marked: string) => ({ doc: marked.replace('‸', ''), caret: marked.indexOf('‸') });
const written = (marked: string) => marked.replace('‸', LINK);

describe('a picture pasted in Plain, Track Changes off', () => {
  for (const [name, marked] of PLACES) {
    it(`goes in at the caret, as text, ${name}`, () => {
      const { doc, caret } = at(marked);
      const { editor, given, notices } = load(doc);
      editor.view.dispatch({ selection: { anchor: caret } });
      expect(pasteFile(editor).defaultPrevented).toBe(true);
      expect(given).toHaveLength(1);
      expect(given[0]!.spot.insert(['images/shot.png'])).toBe(true);
      expect(editor.getDoc()).toBe(written(marked));
      expect(notices).toEqual([]);
      expect(editor.view.state.selection.main.head).toBe(caret + LINK.length);
    });
  }

  it('replaces the selection, as a paste of text does', () => {
    const { editor, given } = load('One two three\n');
    editor.view.dispatch({ selection: { anchor: 4, head: 7 } });
    pasteFile(editor);
    given[0]!.spot.insert(['images/shot.png']);
    expect(editor.getDoc()).toBe(`One ${LINK} three\n`);
  });
});

describe('a picture dropped in Plain, Track Changes off', () => {
  for (const [name, marked] of PLACES) {
    it(`goes in at the text it is dropped on, ${name}`, () => {
      const { doc, caret } = at(marked);
      const { editor, given } = load(doc);
      // The caret is elsewhere: the drop's place is the text under it.
      editor.view.dispatch({ selection: { anchor: 0 } });
      expect(dropFile(editor, caret).defaultPrevented).toBe(true);
      given[0]!.spot.insert(['images/shot.png']);
      expect(editor.getDoc()).toBe(written(marked));
    });
  }
});

describe('a picture pasted or dropped in Plain, Track Changes on', () => {
  function asking(answer: UntrackedAnswer) {
    const asked: UntrackedReason[] = [];
    const askUntracked = {
      ask: (reason: UntrackedReason) => {
        asked.push(reason);
        return Promise.resolve(answer);
      },
      skip: () => false,
    };
    return { asked, askUntracked };
  }

  it('is asked about as a paste of text is, and goes in at the caret, untracked, on Make Edit', async () => {
    const { asked, askUntracked } = asking('make');
    const { editor, given, notices } = load('- one\n- two\n', { tracking: true, askUntracked });
    editor.view.dispatch({ selection: { anchor: 5 } });
    pasteFile(editor);
    expect(given).toEqual([]);
    await vi.waitFor(() => expect(given).toHaveLength(1));
    expect(asked).toEqual(['raw']);
    given[0]!.spot.insert(['images/shot.png']);
    expect(editor.getDoc()).toBe(`- one${LINK}\n- two\n`);
    expect(editor.getParsed().marks).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('asks the same question as a paste of text there', async () => {
    const reasons: UntrackedReason[][] = [];
    for (const paste of [pasteFile, pasteText]) {
      const { asked, askUntracked } = asking('cancel');
      const { editor } = load('One\n', { tracking: true, askUntracked });
      editor.view.dispatch({ selection: { anchor: 3 } });
      paste(editor);
      await vi.waitFor(() => expect(asked).toHaveLength(1));
      reasons.push(asked);
    }
    expect(reasons[0]).toEqual(reasons[1]);
  });

  it('writes nothing on Cancel', async () => {
    const { asked, askUntracked } = asking('cancel');
    const { editor, given } = load('One\n', { tracking: true, askUntracked });
    editor.view.dispatch({ selection: { anchor: 3 } });
    dropFile(editor, 1);
    await vi.waitFor(() => expect(asked).toEqual(['raw']));
    await Promise.resolve();
    expect(given).toEqual([]);
    expect(editor.getDoc()).toBe('One\n');
  });

  it('dropped, goes in at the text it is dropped on', async () => {
    const { askUntracked } = asking('make');
    const { editor, given } = load('> quoted text\n', { tracking: true, askUntracked });
    dropFile(editor, '> quoted '.length);
    await vi.waitFor(() => expect(given).toHaveLength(1));
    given[0]!.spot.insert(['images/shot.png']);
    expect(editor.getDoc()).toBe(`> quoted ${LINK}text\n`);
  });
});
