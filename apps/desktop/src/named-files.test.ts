// @vitest-environment happy-dom
// The files a document names are read as the app gives them (#1353): its bibliography isn't a
// document, which the window may not open, so it is read through `read_named_file`, never through
// `allow_document`, and the citations print as Quarto prints them.

import { forceParsing } from '@codemirror/language';
import { type BibliographyTrouble, createEditor, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDocument } from './host.ts';
import { namedFileReader, unreadMessage } from './named-files.ts';

const BIB = [
  '@book{knuth1984, author = {Knuth, Donald E.}, title = {The {TeX}book}, year = {1984}}',
  '@book{lamport1994, author = {Lamport, Leslie}, title = {LaTeX}, year = {1994}}',
].join('\n');
const DOC = [
  '---',
  'title: T',
  'bibliography: refs.bib',
  '---',
  '',
  'Knuth [@knuth1984] and Lamport [@lamport1994, p. 4; @knuth1984]. As @knuth1984 shows.',
  '',
].join('\n');

/**
 * A host as the app is: `allow_document` lets the window read a document of the project and
 * nothing else, and `read_named_file` gives the text of a file of the project the document names.
 */
function appHost(files: Record<string, string>) {
  const allowed = new Set<string>();
  return {
    allowDocument: vi.fn((path: string) => {
      if (!isDocument(path) || files[path] === undefined)
        return Promise.reject(new Error('Couldn’t open.'));
      allowed.add(path);
      return Promise.resolve();
    }),
    read: (path: string) =>
      allowed.has(path)
        ? Promise.resolve(files[path] ?? '')
        : Promise.reject(new Error('forbidden path')),
    readNamed: vi.fn((path: string) => {
      const text = path.startsWith('/project/') ? files[path] : undefined;
      return text === undefined
        ? Promise.reject(new Error('Couldn’t read.'))
        : Promise.resolve(text);
    }),
  };
}

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorWith(
  read: (path: string) => Promise<string | null>,
  unread?: BibliographyTrouble[][],
  doc = DOC,
): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada' },
    dialect: 'pandoc',
    includes: { read, open: () => {} },
    citations: () => import('@redlines/citations'),
    ...(unread
      ? { onBibliographyUnread: (files: BibliographyTrouble[]) => void unread.push(files) }
      : {}),
  });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  open.push(editor);
  return editor;
}

const chips = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll('.rl-cite')].map((chip) => chip.textContent);

async function until(test: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !test(); i++) await new Promise((r) => setTimeout(r, 10));
}

describe('the files a document names', () => {
  const resolve = (path: string) => `/project/${path}`;

  it('reads the bibliography the app won’t open as a document, and prints the citations', async () => {
    const host = appHost({ '/project/refs.bib': BIB });
    // The app opens no bibliography as a document, which is how it was read before.
    await expect(host.allowDocument('/project/refs.bib')).rejects.toThrow('Couldn’t open.');
    host.allowDocument.mockClear();
    const read = namedFileReader({ ready: () => Promise.resolve(), resolve, host });
    const editor = editorWith(read);
    await until(() => chips(editor).includes('(Knuth 1984)'));
    expect(chips(editor)).toEqual([
      '(Knuth 1984)',
      '(Lamport 1994, 4; Knuth 1984)',
      'Knuth (1984)',
    ]);
    expect(host.readNamed).toHaveBeenCalledWith('/project/refs.bib');
    // Reading it neither opens nor allows it.
    expect(host.allowDocument).not.toHaveBeenCalled();
  });

  it('says once that a bibliography can’t be read, and the citations keep their keys', async () => {
    const host = appHost({});
    const read = namedFileReader({ ready: () => Promise.resolve(), resolve, host });
    const unread: BibliographyTrouble[][] = [];
    const editor = editorWith(read, unread);
    await until(() => unread.length > 0);
    expect(unread).toEqual([[{ path: 'refs.bib', problem: 'unread' }]]);
    // Typing elsewhere says nothing new.
    editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: 'More.' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(unread).toEqual([[{ path: 'refs.bib', problem: 'unread' }]]);
    expect(chips(editor)).toEqual(['knuth1984', 'lamport1994 p. 4; knuth1984', 'knuth1984']);
  });

  it('reads the bibliography once while the body is typed in, and again when the front matter changes', async () => {
    const host = appHost({ '/project/refs.bib': BIB, '/project/more.bib': BIB });
    const read = namedFileReader({ ready: () => Promise.resolve(), resolve, host });
    const editor = editorWith(read);
    await until(() => chips(editor).includes('(Knuth 1984)'));
    const reads = host.readNamed.mock.calls.length;
    for (const char of 'More words.') {
      editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: char } });
    }
    await new Promise((r) => setTimeout(r, 50));
    expect(host.readNamed.mock.calls.length).toBe(reads);
    const at = DOC.indexOf('refs.bib');
    editor.view.dispatch({ changes: { from: at, to: at + 4, insert: 'more' } });
    await until(() => host.readNamed.mock.calls.length > reads);
    expect(host.readNamed).toHaveBeenLastCalledWith('/project/more.bib');
  });

  it('says so when a bibliography reads but holds no entry', async () => {
    const host = appHost({ '/project/refs.bib': '% nothing but a comment\n' });
    const read = namedFileReader({ ready: () => Promise.resolve(), resolve, host });
    const unread: BibliographyTrouble[][] = [];
    const editor = editorWith(read, unread);
    await until(() => unread.length > 0);
    expect(unread).toEqual([[{ path: 'refs.bib', problem: 'empty' }]]);
    expect(chips(editor)[0]).toBe('knuth1984');
  });

  it('waits for the project, and reads nothing the document names outside it', async () => {
    let known = () => {};
    const ready = new Promise<void>((resolve) => (known = resolve));
    const host = appHost({ '/project/refs.bib': BIB });
    const read = namedFileReader({
      ready: () => ready,
      resolve: (path) => (path.startsWith('..') ? null : resolve(path)),
      host,
    });
    const early = read('refs.bib');
    known();
    expect(await early).toBe(BIB);
    expect(await read('../secret.bib')).toBeNull();
    expect(await read('missing.bib')).toBeNull();
  });

  it('says which files it couldn’t read, and what the citations do without them', () => {
    expect(unreadMessage([{ path: 'refs.bib', problem: 'unread' }])).toBe(
      'Couldn’t read the bibliography “refs.bib”, so citations show their keys.',
    );
    expect(
      unreadMessage([
        { path: 'a.bib', problem: 'unread' },
        { path: 'refs/b.json', problem: 'unread' },
        { path: 'apa.csl', problem: 'unread' },
      ]),
    ).toBe(
      'Couldn’t read the bibliographies “a.bib” and “b.json”, so citations show their keys. ' +
        'Couldn’t read the style “apa.csl”, so citations use Chicago author-date.',
    );
    expect(unreadMessage([{ path: 'refs.bib', problem: 'empty' }])).toBe(
      '“refs.bib” has no entries Redlines can read, so citations show their keys.',
    );
  });
});
