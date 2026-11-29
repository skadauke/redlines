// A reading view (#1357): a part of the document drawn as the editor draws the document, in a
// read-only editor of its own inside a widget. A `.columns` div draws each column in one, side by
// side. It holds the editor's drawing (the preview, the tracked changes and comments, Quarto's
// chips, math, pictures, tables) and the host's readers, none of its editing, and never changes
// the document it is part of: a press in it is the document's (quarto-columns.ts).

import { EditorState, type Extension, Facet, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { parse } from '@redlines/format';
import { dialectFacet } from '../dialect.ts';
import { authorFacet, markupViewFacet, peopleFacet, viewModeField } from '../tracked/field.ts';

/** The editor's drawing, which `createEditor` gives, for its reading views. */
export const readingFacet = Facet.define<Extension, Extension>({
  combine: (values) => values[0] ?? [],
});

/**
 * In a reading view, the state of the document it is part of, as it is now: its targets number the
 * references and the equations, and its bibliography prints the citations, as they do there.
 */
export const outerFacet = Facet.define<() => EditorState, (() => EditorState) | null>({
  combine: (values) => values[0] ?? null,
});

/** The state of the document `state` is drawn from: its own, or the one its reading view is part of. */
export function rootState(state: EditorState): EditorState {
  return state.facet(outerFacet)?.() ?? state;
}

/** The document whose targets and front matter count: the outer one in a reading view. */
export function outerDoc(state: EditorState): Text {
  return rootState(state).doc;
}

/**
 * Mounts a reading view of `text` in `parent`, drawn as `main` draws its document: the same
 * dialect, view and look, people and readers. `outer` gives the state of the document it is part
 * of, as it is now.
 */
export function mountReading(
  main: EditorState,
  text: string,
  parent: HTMLElement,
  outer: () => EditorState,
): EditorView {
  const people = main.facet(peopleFacet);
  const author = main.facet(authorFacet);
  // The caret is where it shows no syntax, since the source shows where the caret is (at the start,
  // a heading's `##`): in the hidden ledger, or else on an empty line of its own at the end.
  const ledger = parse(text).ledgerRange;
  const doc = ledger || text.endsWith('\n') ? text : `${text}\n`;
  const state = EditorState.create({
    doc,
    selection: { anchor: ledger ? ledger.to : doc.length },
    extensions: [
      main.facet(readingFacet),
      dialectFacet.of(main.facet(dialectFacet)),
      markupViewFacet.of(main.facet(markupViewFacet)),
      viewModeField.init(() => main.field(viewModeField, false) ?? 'clean'),
      people ? peopleFacet.of(people) : [],
      author ? authorFacet.of(author) : [],
      outerFacet.of(outer),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.editorAttributes.of({ class: 'rl-reading' }),
    ],
  });
  return new EditorView({ state, parent });
}
