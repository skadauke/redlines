// The passages of the open document, for the chat's citations (#1381): found as the Ask bubble finds
// them (`quoteFinder`, which reads the text as a reader sees it, once for each text), and shown as
// the bubble shows them, selected and scrolled to the middle of the window.

import { EditorSelection, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { quoteFinder } from '../ask/answer.ts';
import type { ChatPassages } from './sources.ts';

/** The passages of the document `view` shows; a file elsewhere opens through `openFile`. */
export function documentPassages(
  view: () => EditorView,
  openFile?: ChatPassages['openFile'],
): ChatPassages {
  let finder: { doc: Text; find: ReturnType<typeof quoteFinder> } | null = null;
  const find = (quote: string) => {
    const { doc } = view().state;
    if (!finder || finder.doc !== doc) finder = { doc, find: quoteFinder(doc.toString()) };
    return finder.find(quote);
  };
  return {
    has: (quote) => find(quote) !== null,
    show: (quote) => {
      const found = find(quote);
      if (!found) return false;
      const editor = view();
      const selection = EditorSelection.range(found.from, found.to);
      editor.dispatch({
        selection,
        effects: EditorView.scrollIntoView(selection, { y: 'center' }),
        userEvent: 'select.citation',
      });
      // As a normal selection, with the keys on it, once the update is done.
      queueMicrotask(() => editor.focus());
      return true;
    },
    ...(openFile ? { openFile } : {}),
  };
}
