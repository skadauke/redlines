// The checks the picture-beside-others suites share (#2412, #2418, #2443): editors made for Ada
// beside Bo's pending change, the picture pasted as the host adds it, and every order of deciding.
import { forceParsing } from '@codemirror/language';
import {
  acceptAll,
  applyChanges,
  newestView,
  parse,
  rejectAll,
  type MarkRange,
} from '@redlines/format';
import { afterEach, expect } from 'vitest';
import type { UntrackedAsker } from './tracked/ask.ts';
import { createEditor, type Editor, type EditorOptions } from './index.ts';
import { imageSpot } from './images.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

export function make(doc: string, options: Partial<EditorOptions> = {}): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking: true,
    projectImageLink: (path) => `img/${path.split('/').at(-1)}`,
    ...options,
  });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 1000);
  return editor;
}

/** A document with Bo's pending change, written by the editor as Bo typed it. */
export function byBo(doc: string, from: number, insert: string): string {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'bo', name: 'Bo' },
    tracking: true,
  });
  forceParsing(editor.view, editor.view.state.doc.length, 1000);
  editor.view.dispatch({ changes: { from, insert }, userEvent: 'input.type' });
  const out = editor.getDoc();
  editor.destroy();
  return out;
}

export const PICTURE = /!\[\]\((?:img\/shot|p)\.png\)/;
export const isBo = (mark: MarkRange) => mark.entry.by === 'bo';
export const isAda = (mark: MarkRange) => mark.entry.by !== 'bo';

/** Bo's pending changes with their text. */
export function bos(file: string): string {
  return parse(file)
    .marks.filter(isBo)
    .map((m) => `${m.id} ${m.kind} ${m.payload ?? ''} ${m.segments.length}`)
    .join(',');
}

/** The blocks of a newest view, without the picture and the blank lines. */
export const blocks = (view: string) =>
  view
    .replace(PICTURE, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line)
    .join('\n');

/**
 * Every order of deciding Ada's change and Bo's, each accepted or rejected: never throws; Ada's
 * rejected gives what Bo's decision alone gives; Ada's accepted gives the same blocks with the
 * picture, which is never in front of an item's marker. Bo's change is as it was in the file.
 */
export function holdsInEveryOrder(doc: string, file: string, adaTracked = true): void {
  expect(bos(file), 'Bo’s changes as they were').toBe(bos(doc));
  for (const theirs of [acceptAll, rejectAll]) {
    const want = newestView(applyChanges(doc, theirs(doc, isBo))).text;
    for (const own of [acceptAll, rejectAll]) {
      const adaFirst = applyChanges(file, own(file, isAda));
      const boFirst = applyChanges(file, theirs(file, isBo));
      for (const decided of [
        applyChanges(adaFirst, theirs(adaFirst, isBo)),
        applyChanges(boFirst, own(boFirst, isAda)),
      ]) {
        const got = newestView(decided).text;
        if (own === rejectAll && adaTracked) expect(got).toBe(want);
        else {
          expect(blocks(got)).toBe(blocks(want));
          expect(got).toMatch(PICTURE);
          expect(got).not.toMatch(/\)(?:[-*+]|\d+[.)]) /);
        }
      }
    }
  }
}

/** The places a caret can be in the body: never inside a marker's text. */
export function carets(doc: string): number[] {
  const body = doc.split('\n<!-- redlines')[0]!;
  const out: number[] = [];
  for (let pos = 0; pos <= body.length; pos++) {
    if (/<!--(?:(?!-->)[\s\S])*$/.test(body.slice(0, pos))) continue;
    out.push(pos);
  }
  return out;
}

/** A picture pasted at `pos`, as the host writes it once it is saved. */
export function paste(editor: Editor, pos: number): void {
  editor.view.dispatch({ selection: { anchor: pos } });
  imageSpot(editor.view, undefined, () => {})?.insert(['p.png']);
}

/**
 * A picture pasted at `pos` as the host adds it (`addImages`): where the spot asks first (`ready`),
 * the person answers Make Edit before the picture is saved. What was asked and said is returned.
 */
export async function pasteAsHost(
  editor: Editor,
  pos: number,
): Promise<{ asked: string[]; said: string[] }> {
  const asked: string[] = [];
  const said: string[] = [];
  editor.view.dispatch({ selection: { anchor: pos } });
  const spot = imageSpot(editor.view, undefined, (message) => said.push(message));
  if (!spot) return { asked, said };
  if (spot.ready && !(await spot.ready())) {
    spot.release();
    return { asked, said };
  }
  spot.insert(['p.png']);
  return { asked, said };
}

/** An asker that answers `answer`, and keeps the questions' titles in `asked`. */
export function askerOf(answer: 'make' | 'cancel', asked: string[]): UntrackedAsker {
  return {
    ask: (_reason, words) => {
      asked.push(words.title);
      return Promise.resolve(answer);
    },
    skip: () => false,
  };
}
