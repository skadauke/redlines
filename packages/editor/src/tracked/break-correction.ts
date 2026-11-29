// A word ended with Return, Shift-Return, a space or punctuation gets the Mac's correction
// (design §5.1): its autocorrection, or the person's text replacement. WebKit corrected a word as
// it was typed only while it checked the document's spelling, which the editor now does itself
// (#1391, #1440), and never around Return and Shift-Return, which the editor handles on its own
// (blocks/keys.ts). Here the editor asks the host for the correction of the word that the key
// ended, and makes it as it makes WebKit's: corrections.ts.
//
// The break, or the character, goes in at once; the answer is awaited by no one. When it comes, the
// correction is made only if the word is still exactly where it was, its position mapped through
// the changes since, and the editor isn't in Plain. A key that ends no word asks nothing: Tab
// changes the block, not the words, an apostrophe may be inside one (`don't`), and moving away,
// with the arrows or a click, never corrects, nor does any ⌘ key. Only a word asks (letters, with
// an apostrophe inside), so a Return after a number or a closing parenthesis costs nothing, and
// where the Mac corrects nothing on its own, in code, a URL, math, a citation's key, front matter
// or an HTML comment, no one is asked; nor about a name or an acronym (`iPhone`, `NASA`), or a word
// the person ignored or learned.

import { ChangeSet, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { Range } from '@redlines/format';
import { takesCodeKeys } from '../blocks/code.ts';
import { blockAt } from '../blocks/structure.ts';
import { tablesField } from '../table/model.ts';
import { correctText, pointAt, shownRuns, shownText } from './corrections.ts';
import { autocorrects } from './smart-typing.ts';
import { isIgnored } from '../spelling/spelling.ts';

/** What the host is asked: the correction of `word`, or null. `before` is the block up to it. */
type CorrectWord = (word: string, before: string) => Promise<string | null>;

/** A word, with an apostrophe inside, at the end of the text. */
const WORD_AT_END = /\p{L}+(?:['’]\p{L}+)*$/u;
/** What the caret may not touch before the word. */
const BEFORE_WORD = /[\p{L}\p{N}'’]$/u;
/**
 * A character typed after a word that ends it, as the Mac corrects at: a space, or punctuation
 * that closes a word or a phrase. Not an apostrophe, which may be inside a word (`don't`).
 */
const WORD_END = /^[\s.,;:!?)\]}"”…]$/u;
/** The markers of tracked changes that typing writes around a character, and the ledger. */
const MARKERS = /<!--[\s\S]*?-->/g;

/** Whether `tr` typed one character that ends a word, and nothing else the page shows. */
function typedWordEnd(tr: Transaction): boolean {
  let typed = '';
  tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    typed += inserted.toString();
  });
  // The first tracked change of a document also writes its ledger, at the end, after blank lines.
  return WORD_END.test(typed.replace(MARKERS, '').replace(/\n+$/, ''));
}

/** A capital after a word's first letter: a name or an acronym, which is left as it is. */
const OWN_CASE = /\p{Lu}/u;

/** What would make the word at the caret only the start of a longer one. */
const AFTER_WORD = /^(?:[\p{L}\p{N}]|['’]\p{L})/u;
/** How far back the block is read for the host, in characters and in lines. */
const CONTEXT_CHARS = 300;
const CONTEXT_LINES = 10;

/** A question sent, whose answer is awaited: the word, mapped through the changes since. */
interface Ask extends Range {
  /** The text the page shows there. */
  word: string;
  /**
   * What the break wrote, mapped through the changes since. Empty once the break is gone: undone
   * with Undo or Backspace, deleted or replaced. The answer then comes too late.
   */
  broke: Range;
}

/** The text of the table cell that holds `pos`, or null outside a table. */
export function cellText(state: EditorState, pos: number): Range | null {
  const tables = state.field(tablesField, false);
  const table = tables?.find((t) => t.from <= pos && pos <= t.to);
  const cell = table?.rows
    .flatMap((row) => row.cells)
    .find((c) => c.textFrom <= pos && pos <= c.textTo);
  return cell ? { from: cell.textFrom, to: cell.textTo } : null;
}

/** The last `CONTEXT_CHARS` units of `text`, without half of a surrogate pair at the cut. */
function lastChars(text: string): string {
  const cut = text.slice(-CONTEXT_CHARS);
  const first = cut.charCodeAt(0);
  return text.length > CONTEXT_CHARS && first >= 0xdc00 && first < 0xe000 ? cut.slice(1) : cut;
}

/**
 * The block's text up to `from`, as the host reads it for the word's language: the lines back to a
 * blank one (at most `CONTEXT_LINES`), or a table cell's text back to its start, as the page shows
 * it, and its last `CONTEXT_CHARS` characters.
 */
export function blockBefore(state: EditorState, from: number, cell: Range | null): string {
  const line = state.doc.lineAt(from);
  let first = line.number;
  while (
    !cell &&
    first > 1 &&
    line.number - first < CONTEXT_LINES &&
    state.doc.line(first - 1).length > 0
  ) {
    first--;
  }
  return lastChars(
    shownText(state, shownRuns(state, cell ? cell.from : state.doc.line(first).from, from)),
  );
}

/** The word before the caret and the block's text before it, or null where nobody is asked. */
function wordBeforeCaret(
  view: EditorView,
  state: ViewUpdate['startState'],
): { ask: Omit<Ask, 'broke'>; before: string } | null {
  if (state.selection.ranges.length !== 1 || !state.selection.main.empty) return null;
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  // In code, display math, an HTML block or front matter the Mac corrects nothing, at the edges of
  // the block too.
  const block = blockAt(state, head);
  if (block && takesCodeKeys(block)) return null;
  // In a table cell the text is the cell's, not the row's with its pipes: a cell is a paragraph.
  const cell = cellText(state, head);
  const runs = shownRuns(state, cell?.from ?? line.from, head);
  const text = shownText(state, runs);
  const found = WORD_AT_END.exec(text);
  if (!found) return null;
  if (BEFORE_WORD.test(text.slice(0, found.index))) return null;
  // A citation's key (`@smith2020`), and a name or an acronym (`iPhone`, `NASA`), are left as
  // they are; so is a word the person ignored or learned.
  if (text[found.index - 1] === '@' || OWN_CASE.test(found[0].slice(1))) return null;
  if (isIgnored(state, 'spelling', found[0])) return null;
  const after = shownText(state, shownRuns(state, head, cell?.to ?? line.to));
  if (AFTER_WORD.test(after)) return null;
  const from = pointAt(runs, found.index, 1);
  const to = pointAt(runs, found.index + found[0].length, -1);
  if (!autocorrects(state, from, to) || view.composing) return null;
  return { ask: { from, to, word: found[0] }, before: blockBefore(state, from, cell) };
}

/**
 * Whether the word is still a word of its own: no letter, digit or apostrophe joins it on either
 * side, on its line, once the markers of tracked changes are left out.
 */
function standsAlone(state: EditorState, word: Range): boolean {
  const line = state.doc.lineAt(word.from);
  const cell = cellText(state, word.from);
  const before = shownText(state, shownRuns(state, cell?.from ?? line.from, word.from));
  if (BEFORE_WORD.test(before)) return false;
  const lineEnd = cell?.to ?? state.doc.lineAt(word.to).to;
  return !AFTER_WORD.test(shownText(state, shownRuns(state, word.to, lineEnd)));
}

/** Text that ends with a word, or a number, and the two spaces typed after it. */
const DOUBLE_SPACE = /[\p{L}\p{N}] {2}$/u;

/**
 * The Mac's "Add period with double-space" (#1440): a space typed after a space that follows a
 * word makes the first one a period, as WebKit did while it checked the document's spelling. The
 * space goes in first; the period is a correction of its own, which ⌘Z takes back to the two
 * spaces, and which follows Track Changes as typing does. Asked of `enabled` at each space, and
 * made only in prose (`autocorrects`).
 */
export function doubleSpacePeriod(enabled: (() => boolean) | undefined): Extension {
  if (!enabled) return [];
  return ViewPlugin.fromClass(
    class {
      readonly view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
      }

      update(update: ViewUpdate): void {
        if (!update.docChanged) return;
        const typed = update.transactions.some(
          (tr) => tr.isUserEvent('input.type') && typedSpace(tr),
        );
        if (!typed) return;
        const { state } = update;
        const { main } = state.selection;
        if (state.selection.ranges.length !== 1 || !main.empty || this.view.composing) return;
        const line = state.doc.lineAt(main.head);
        const cell = cellText(state, main.head);
        const runs = shownRuns(state, cell?.from ?? line.from, main.head);
        const text = shownText(state, runs);
        if (!DOUBLE_SPACE.test(text)) return;
        const first = pointAt(runs, text.length - 2, 1);
        const at = { from: first, to: first + 1 };
        if (state.sliceDoc(at.from, at.to) !== ' ' || !autocorrects(state, at.from, at.to)) return;
        // After the space's own update, as a step of its own.
        const doc = state.doc;
        queueMicrotask(() => {
          if (this.view.state.doc !== doc || !enabled()) return;
          correctText(this.view, at, ' ', '.', false);
        });
      }
    },
  );
}

/** Whether `tr` typed one space, and nothing else the page shows. */
function typedSpace(tr: Transaction): boolean {
  let typed = '';
  tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    typed += inserted.toString();
  });
  return typed.replace(MARKERS, '').replace(/\n+$/, '') === ' ';
}

/**
 * Asks `correctWord` about the word a Return or Shift-Return ends, while `enabled`, and makes the
 * answer as a correction of its own.
 */
export function breakCorrection(
  correctWord: CorrectWord | undefined,
  enabled: () => boolean,
): Extension {
  if (!correctWord) return [];
  return ViewPlugin.fromClass(
    class {
      /** Whether the key being pressed is Return or Shift-Return, with no ⌘ or Control. */
      keyed = false;
      readonly asks = new Set<Ask>();
      destroyed = false;

      readonly view: EditorView;

      constructor(view: EditorView) {
        this.view = view;
      }

      update(update: ViewUpdate): void {
        // The key's first transaction is the one it can make a break in, whatever it is: a key
        // that made none, or whose key up was lost, never stays armed.
        const armed = this.keyed;
        if (update.transactions.length) this.keyed = false;
        if (!update.docChanged) return;
        for (const ask of this.asks) {
          // Text added at either end of the word makes it another word.
          ask.from = update.changes.mapPos(ask.from, -1);
          ask.to = Math.max(ask.from, update.changes.mapPos(ask.to, 1));
          // Inside out, so that a break replaced or deleted whole leaves nothing.
          ask.broke = {
            from: update.changes.mapPos(ask.broke.from, 1),
            to: update.changes.mapPos(ask.broke.to, -1),
          };
        }
        if (!enabled()) return;
        for (const [i, tr] of update.transactions.entries()) {
          if (!tr.docChanged) continue;
          // Return and Shift-Return, pressed; or a space or punctuation, typed.
          const isBreak = armed && tr.isUserEvent('input.break');
          if (!isBreak && !(tr.isUserEvent('input.type') && typedWordEnd(tr))) continue;
          const found = wordBeforeCaret(this.view, tr.startState);
          if (!found) return;
          // What the break wrote: the first text written at the caret or after it (Track Changes
          // writes it after the marker that closes your insertion).
          const { head } = tr.startState.selection.main;
          const wrote: Range[] = [];
          tr.changes.iterChanges((fromA, toA, fromB, toB) => {
            if (fromA >= head && toB > fromB) wrote.push({ from: fromB, to: toB });
          });
          const broke = wrote[0];
          if (!broke) return;
          // Where the word and the break are, with whatever came in the same update after it.
          let changes = tr.changes;
          for (const later of update.transactions.slice(i + 1))
            changes = changes.compose(later.changes);
          const { before } = found;
          // The break goes in at the word's end, after it.
          const from = changes.mapPos(found.ask.from, -1);
          const to = Math.max(from, changes.mapPos(found.ask.to, -1));
          const rest = update.transactions
            .slice(i + 1)
            .reduce((set, later) => set.compose(later.changes), ChangeSet.empty(tr.newDoc.length));
          this.ask(
            {
              from,
              to,
              word: found.ask.word,
              broke: { from: rest.mapPos(broke.from, 1), to: rest.mapPos(broke.to, -1) },
            },
            before,
          );
          return;
        }
      }

      private ask(ask: Ask, before: string): void {
        let answer: Promise<string | null>;
        try {
          answer = correctWord(ask.word, before);
        } catch {
          return;
        }
        this.asks.add(ask);
        answer.then(
          (text) => this.answered(ask, text),
          () => this.asks.delete(ask),
        );
      }

      private answered(ask: Ask, text: string | null): void {
        if (this.destroyed || !this.asks.delete(ask)) return;
        if (!text || text === ask.word || /[\r\n]/.test(text) || !enabled()) return;
        // Ignored or learned while the answer was on its way.
        if (isIgnored(this.view.state, 'spelling', ask.word)) return;
        // The Return was taken back: nothing is made that would cut the redo of it off.
        if (ask.broke.to <= ask.broke.from) return;
        if (!standsAlone(this.view.state, ask)) return;
        // Made only where the word is still exactly as it was, and where the Mac corrects.
        correctText(this.view, ask, ask.word, text, false);
      }

      destroy(): void {
        this.destroyed = true;
        this.asks.clear();
      }
    },
    {
      eventObservers: {
        keydown(event) {
          this.keyed =
            event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.isComposing;
        },
        keyup() {
          this.keyed = false;
        },
        mousedown() {
          this.keyed = false;
        },
      },
    },
  );
}
