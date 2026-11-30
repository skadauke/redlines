// A document the person reads and can't edit (#1597): text the app shows of its own, such as its
// acknowledgements. No change goes into it, and the commands that would make one are off, each with
// the reason; the commands that only read it (find, the outline, copy) work as they do anywhere. The
// editor says nothing of an attempt: the host does, which chose to show the document so. It belongs
// to the document: another one, opened in the window, is editable (`Editor.setReadOnly`).

import { EditorState, Facet, type Extension, Prec } from '@codemirror/state';

/** Why a command that would change a read-only document is off, for people. */
export const READ_ONLY_DOCUMENT = 'This document is read-only.';

/** Whether the document is read-only, which turns off the commands that would change it. */
export const readOnlyDocumentFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/**
 * The commands that work in a read-only document: they read it or move in it, and change nothing
 * of it. Every other command, such as formatting, a table, a comment or Track Changes, doesn't.
 */
const READING_COMMANDS: ReadonlySet<string> = new Set([
  'find.open',
  'find.next',
  'find.previous',
  'find.useSelection',
  'outline.focus',
  'outline.toggle',
  'edit.copy',
]);

/** Why `commandId` can't run in a read-only document, or undefined when it only reads. */
export function readOnlyReason(commandId: string): string | undefined {
  return READING_COMMANDS.has(commandId) ? undefined : READ_ONLY_DOCUMENT;
}

/**
 * What makes a document read-only. CodeMirror's own flag comes first, for its commands and the
 * input it handles; the filter has the last word on every transaction, which is what stops the
 * ones it doesn't see (Markdown's Enter and Backspace, the editor's own commands): no change goes
 * in, whoever dispatches it.
 */
export function readOnlyDocument(): Extension {
  return [
    readOnlyDocumentFacet.of(true),
    Prec.highest(EditorState.readOnly.of(true)),
    Prec.highest(EditorState.transactionFilter.of((tr) => (tr.docChanged ? {} : tr))),
  ];
}
