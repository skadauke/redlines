// A key, typing and a command judge their block on a tree that reaches it (#2115, #2172).
import { forceParsing } from '@codemirror/language';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { throughNextBlock } from './structure.ts';

/**
 * Parses the view's document through the block at `pos` and the block after it, with no time
 * budget, and puts that tree in the view's state, so that every reading of the tree that judges
 * them in what follows (the key's plan, the tracked layer's filter on the state it starts from, a
 * command) meets a tree that reaches them, `syntaxTree(state)` included. Incremental: where the
 * parse already got there, as the background parse usually has, it costs a check and dispatches
 * nothing. A key at the end of a long document just opened waits for the parse, once.
 */
export function parseThrough(view: EditorView, pos: number): void {
  forceParsing(view, throughNextBlock(view.state, pos), Infinity);
}

/** `parseThrough` the selection's blocks. */
export function parseAtSelection(view: EditorView): void {
  const { main } = view.state.selection;
  parseThrough(view, Math.max(main.anchor, main.head));
}

/**
 * Before any key's binding runs, before the page's paragraph and line break inputs (dictation, Voice
 * Control, an input method's Return, which reach the editor as `beforeinput`, not as keys), and
 * before typed text goes in, the document is parsed through the caret's block and the next
 * (`parseThrough`).
 */
export function parseAhead(): Extension {
  return [
    Prec.highest(
      keymap.of([
        {
          any: (view) => {
            parseAtSelection(view);
            return false;
          },
        },
      ]),
    ),
    Prec.highest(
      EditorView.domEventHandlers({
        beforeinput(event, view) {
          if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
            parseAtSelection(view);
          }
          return false;
        },
      }),
    ),
    // Typed text that comes with a key was parsed for by the key's binding above; this is for text
    // with no key (an input method's, dictation's). No reader on typing's path needs it today, since
    // each parses through its block itself (`treeThrough`); it keeps the view's tree through the
    // text for a reader of `syntaxTree` added later.
    Prec.highest(
      EditorView.inputHandler.of((view, _from, to) => {
        parseThrough(view, to);
        return false;
      }),
    ),
  ];
}
