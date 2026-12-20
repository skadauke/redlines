// What the parts of the review interface share: the editor they work on and its changes, how they
// write to the ledger, and how a refused action shows.

import { EditorView, type Rect } from '@codemirror/view';
import {
  calloutName,
  dialectFacet,
  editSourceFacet,
  recordedAs,
  type Author,
  type Editor,
  type ReviewRequest,
  writeReview,
} from '@redlines/editor';
import type { MarkdownDialect } from '@redlines/format';
import {
  type BlockType,
  EditError,
  type EditContext,
  type FormatOp,
  alignLabel,
  deletedTable,
  describePictureChange,
  formatChange,
  type InlineFormat,
  type MarkRange,
  type Parsed,
  type Person,
  type Range,
  type Segment,
  suggestions,
  type Time,
  plainPayload,
} from '@redlines/format';

/** The editor that the review interface works on, and the person using it. */
export interface ReviewContext {
  readonly editor: Editor;
  readonly author: Author;
}

/**
 * The pending changes in document order, as the editor draws and decides them
 * (`EditorUiState.changes`): the one list that the bar, the cards and the notes go by.
 */
export function changesOf(ctx: ReviewContext): readonly MarkRange[] {
  return ctx.editor.getUiState().changes;
}

/**
 * The pending changes as suggestions (format §6, `group`): the marks of one agent edit that share a
 * group and a note are one, and the cards, the bar and the decisions treat them as one. In
 * document order, by each suggestion's first mark.
 */
export function suggestionsOf(ctx: ReviewContext): MarkRange[][] {
  return suggestions(changesOf(ctx));
}

/** The marks of the suggestion that change `id` is in: itself alone when it has no group. */
export function suggestionIn(ctx: ReviewContext, id: string): MarkRange[] {
  const found = suggestionsOf(ctx).find((marks) => marks.some((mark) => mark.id === id));
  return found ?? changesOf(ctx).filter((mark) => mark.id === id);
}

/**
 * Accepts or rejects the whole suggestion that change `id` is in, in one step to undo, or none of
 * it when one mark is refused. A mark alone is decided by its id, as always. It decides in any
 * view and changes none: in the simple look, where the page doesn't show the old text, the note
 * says what it decides before the click (#326), and the selection and the scroll stay where they
 * were. This is the one place that decides, for the notes, the cards and the review bar alike.
 *
 * @throws EditError when the editor refuses.
 */
export function decideSuggestion(ctx: ReviewContext, how: 'accept' | 'reject', id: string): void {
  const ids = suggestionIn(ctx, id).map((mark) => mark.id);
  ctx.editor[how](ids.length > 1 ? ids : id);
}

/**
 * Where a segment's opener ends: after its marker, and when the opener stands on a line of its own
 * before a block (format §3.3), after the line break and prefix that carry it.
 */
export function openerEnd(segment: Segment): number {
  return segment.carrier?.to ?? segment.open.to;
}

/**
 * Where a segment's text starts on screen: after an opener on a line of its own, else at the
 * opener, where deleted text is drawn.
 */
export function visibleStart(segment: Segment): number {
  return segment.carrier ? segment.carrier.to : segment.open.from;
}

/** Where a segment is in the text, its markers included. */
export function segmentSpan(segment: Segment): Range {
  return { from: segment.open.from, to: segment.close?.to ?? openerEnd(segment) };
}

/** Where a mark is in the text, markers included: from its first opener to its last closer. */
export function spanOf(mark: MarkRange): Range {
  const first = mark.segments[0];
  const last = mark.segments.at(-1);
  if (!first || !last) return { from: 0, to: 0 };
  return { from: first.open.from, to: segmentSpan(last).to };
}

/**
 * The text of `ranges` as it reads, without the markers of any marks inside them, or what carries
 * an opener on a line of its own.
 */
function textOf(parsed: Parsed, ranges: readonly Range[]): string {
  const markers = parsed.marks
    .flatMap(({ segments }) =>
      segments.flatMap((segment) => {
        const opener = { from: segment.open.from, to: openerEnd(segment) };
        return segment.close ? [opener, segment.close] : [opener];
      }),
    )
    .sort((a, b) => a.from - b.from);
  return ranges
    .map(({ from, to }) => {
      let text = '';
      let pos = from;
      for (const marker of markers) {
        if (marker.to <= pos || marker.from >= to) continue;
        text += parsed.text.slice(pos, marker.from);
        pos = marker.to;
      }
      return text + parsed.text.slice(pos, to);
    })
    .join(' ');
}

/** The text a change put in, as it reads: an insertion's, or a substitution's new text. */
function insertedText(parsed: Parsed, change: MarkRange): string {
  return textOf(
    parsed,
    change.segments.map(({ content }) => content),
  );
}

/** The most characters of changed text that a card or a note quotes. */
const QUOTE_LIMIT = 40;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Text on one line, and at most 40 characters, the last an ellipsis when it was longer.
 * Characters are what a reader sees as one, so an emoji is never cut in half. Empty for white
 * space alone.
 */
function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...graphemes.segment(flat)].map(({ segment }) => segment);
  if (chars.length <= QUOTE_LIMIT) return flat;
  return `${chars
    .slice(0, QUOTE_LIMIT - 1)
    .join('')
    .trimEnd()}…`;
}

/**
 * Text as a card or a note quotes it: on one line, and at most 40 characters (see `shorten`). White
 * space alone, which would read as nothing, shows its characters as Word's formatting marks do: a
 * space as ·, a tab as → and a line break as ¶.
 */
export function readable(text: string): string {
  const short = shorten(text);
  if (short || !text) return short;
  return shorten(
    text
      .replace(/\r\n?|\n/g, '¶')
      .replace(/\t/g, '→')
      .replace(/\s/g, '·'),
  );
}

/** What a change took out and what it put in. */
interface ChangeTexts {
  /** A deletion's text, or the text a substitution replaced; empty for the other kinds. */
  old: string;
  /** An insertion's text, or a substitution's new text; a split's line break; else empty. */
  added: string;
  /** What a format change did, as `formatLabel` names it; absent for the other kinds. */
  label?: string;
}

/** Whether a change is an inserted table row (format §3.7). */
export const isRowInsertion = (change: MarkRange) =>
  change.kind === 'ins' && change.payload === 'row';
/** Whether a change is a deleted table row (format §3.7). */
const isRowDeletion = (change: MarkRange) =>
  change.kind === 'del' && /^row=/.test(change.payload ?? '');

/** Whether a change is a row moved: the row at its new place. */
const isRowMove = (change: MarkRange) => isRowInsertion(change) && change.entry.move !== undefined;

/** Whether a change is an inserted table column (format §3.7). */
const isColInsertion = (change: MarkRange) => change.kind === 'ins' && change.payload === 'col';

/** Whether a change is a deleted table column (format §3.7). */
const isColDeletion = (change: MarkRange) =>
  change.kind === 'del' && /^col=/.test(change.payload ?? '');

/** Whether a change is a column moved: the column at its new place. */
const isColMove = (change: MarkRange) => isColInsertion(change) && change.entry.move !== undefined;

/**
 * What changes of rows or columns did, in the words of a card and a note: `Inserted row`,
 * `Deleted 3 rows`, `Moved column`, `Inserted 2 columns`; null when a change is not of a row or a
 * column, or they are not all one kind.
 */
export function rowsDone(changes: readonly MarkRange[]): string | null {
  if (changes.length === 0) return null;
  const kind = (change: MarkRange) => {
    if (isRowMove(change)) return 'Moved row';
    if (isRowInsertion(change)) return 'Inserted row';
    if (isRowDeletion(change)) return 'Deleted row';
    if (isColMove(change)) return 'Moved column';
    if (isColInsertion(change)) return 'Inserted column';
    return isColDeletion(change) ? 'Deleted column' : null;
  };
  const first = kind(changes[0] as MarkRange);
  if (first === null || !changes.every((change) => kind(change) === first)) return null;
  return changes.length === 1
    ? first
    : `${first.replace(/ (row|column)$/, ` ${changes.length} $1s`)}`;
}

/**
 * What a table deleted whole did, in the words of a card and a note: `Deleted table (3 columns, 20
 * rows)`, its rows the header's and the body's. Null for any other change, a deletion of more than
 * the table included.
 */
export function tableDeleted(change: MarkRange): string | null {
  const table = change.kind === 'del' && change.payload ? deletedTable(change.payload) : null;
  if (!table) return null;
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  return `Deleted table (${count(table.columns, 'column')}, ${count(table.rows, 'row')})`;
}

/** What a change took out and what it put in: the one reading of a change's kind. A format change
 * changed no text, and has its label instead. */
export function changeTexts(parsed: Parsed, change: MarkRange): ChangeTexts {
  if (change.kind === 'fmt') {
    const ops = formatChange(parsed, change);
    // A quote taken off its one paragraph is named for what was done, not for what is left (#1882).
    const [op, ...more] = ops;
    const lifted =
      more.length === 0 &&
      op?.kind === 'block' &&
      op.to === 'p' &&
      /(?:^|\s)was=quote(?:\s|$)/.test(change.payload ?? '');
    const label = formatLabel(lifted ? [{ kind: 'quote', on: false }] : ops);
    return { old: '', added: '', label };
  }
  const old =
    change.kind === 'del' || change.kind === 'sub' ? plainPayload(change.payload ?? '') : '';
  const added =
    change.kind === 'split' ? '\n' : change.kind === 'del' ? '' : insertedText(parsed, change);
  // Blocks put in a quote, or taken out of one, as a replacement of their unit (format §2.6,
  // "Quote levels"): the words are the same, and the change is named as the one it is.
  const quoted = change.kind === 'sub' ? quoteLevelOf(old, added) : null;
  if (quoted !== null) {
    return { old: '', added: '', label: formatLabel([{ kind: 'quote', on: quoted === 'on' }]) };
  }
  return { old, added };
}

/** What stands in front of a line's text: the quote marks, bullets and numbers of what holds it. */
const HELD = /^(?:[ \t]*(?:>|[-*+](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))*/;
/** An alert's type line, which is its quote's and goes with it. */
const ALERT_TYPE = /^\[![\w-]+\]$/;

/** The lines of a text that have words: the words, without the quote marks in front of them, and
 * how many quotes hold the line. */
function quoteDepths(text: string): { words: string; depth: number }[] {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const held = HELD.exec(line)?.[0] ?? '';
      const words = `${held.replace(/>/g, ' ')}${line.slice(held.length)}`
        .replace(/[ \t]+/g, ' ')
        .trim();
      return { words, depth: held.split('>').length - 1 };
    })
    .filter(({ words }) => words !== '');
}

/**
 * Whether a replacement only put lines in a quote (`on`) or took one quote off them (`off`): the
 * same words on the same lines, each held by the quotes it was or by one more (or one fewer), and
 * one line at least changed. Null for any other replacement.
 */
export function quoteLevelOf(old: string, added: string): 'on' | 'off' | null {
  const now = quoteDepths(added);
  let before = quoteDepths(old);
  // An alert's type line goes with its quote.
  if (before.length !== now.length) before = before.filter(({ words }) => !ALERT_TYPE.test(words));
  if (before.length !== now.length || now.length === 0) return null;
  let on = 0;
  let off = 0;
  for (const [n, line] of now.entries()) {
    const was = before[n];
    if (was?.words !== line.words) return null;
    const by = line.depth - was.depth;
    if (by === 1) on++;
    else if (by === -1) off++;
    else if (by !== 0) return null;
  }
  if (on > 0 && off === 0) return 'on';
  return off > 0 && on === 0 ? 'off' : null;
}

/** Text as a card or a note quotes it, in quotation marks (see `readable`). */
const quote = (text: string) => `“${readable(text)}”`;

/**
 * Whether deleted text is a break alone: a block break with the next block's prefix (`## `, `- `,
 * `> `), or a hard line break, which joins what it separated (format §3.4).
 */
function isBreak(text: string): boolean {
  return text.includes('\n') && /^(?:[\s>\\]|#{1,6} |[-*+] |\d{1,9}[.)] )*$/.test(text);
}

/**
 * What a change did, in Word's words: `Inserted “new”`, `Deleted “…”`,
 * `Replaced “March” with “April”`, `Inserted paragraph break`, `Joined paragraphs`,
 * `Deleted table (3 columns, 20 rows)` or `Formatted: Bold`: on the card, and in the simple look on
 * the note. A substitution with no old text, such as the second part of one that untracked typing
 * split (format §3.10), inserted its text.
 */
export function describeChange(parsed: Parsed, change: MarkRange): string {
  const row = rowsDone([change]) ?? tableDeleted(change);
  if (row !== null) return row;
  const { old, added, label } = changeTexts(parsed, change);
  if (label !== undefined) return `Formatted: ${label}`;
  if (change.kind === 'split') return 'Inserted paragraph break';
  if (change.kind === 'ins' || (change.kind === 'sub' && old === '')) {
    return `Inserted ${quote(added)}`;
  }
  if (change.kind === 'del') return isBreak(old) ? 'Joined paragraphs' : `Deleted ${quote(old)}`;
  return describePictureChange(old, added) ?? `Replaced ${quote(old)} with ${quote(added)}`;
}

/**
 * `Moved block` for the suggestion of a move of blocks (format §3.14): an insertion and a deletion
 * that name each other in `move`, and no row or column; null for any other.
 */
export function blockMoved(changes: readonly MarkRange[]): string | null {
  const plain = (change: MarkRange) =>
    change.entry.move !== undefined && !isRowInsertion(change) && !isColInsertion(change);
  const insertion = changes.find((change) => change.kind === 'ins' && plain(change));
  const deletion = changes.find((change) => change.kind === 'del' && plain(change));
  return insertion && deletion && !rowsDone(changes) ? 'Moved block' : null;
}

/** What the changes of one suggestion did: `Inserted 2 rows` for rows inserted together, else each
 * change's words. */
export function describeChanges(parsed: Parsed, changes: readonly MarkRange[]): string {
  const rows = changes.length > 1 ? rowsDone(changes) : null;
  if (rows !== null) return rows;
  const moved = blockMoved(changes);
  if (moved !== null) return moved;
  return changes.map((change) => describeChange(parsed, change)).join(' · ');
}

const INLINE_NAMES: Record<InlineFormat, string> = {
  bold: 'Bold',
  italic: 'Italic',
  strike: 'Strikethrough',
  code: 'Code',
  sub: 'Subscript',
  sup: 'Superscript',
};

const BLOCK_NAMES: Record<BlockType, string> = {
  p: 'Paragraph',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  h4: 'Heading 4',
  h5: 'Heading 5',
  h6: 'Heading 6',
  ul: 'Bulleted list',
  ol: 'Numbered list',
  task: 'Task list',
  quote: 'Quote',
};

/** A format change's operations as a person reads them: `Bold`, `Not italic`, `Heading 2`, `Link`,
 * `Indent`, `Checked`, joined in one phrase when a change has several: `Not bold, not italic`. */
export function formatLabel(ops: readonly FormatOp[]): string {
  const names = ops.map((op) => {
    switch (op.kind) {
      case 'inline':
        return op.on ? INLINE_NAMES[op.format] : `Not ${INLINE_NAMES[op.format].toLowerCase()}`;
      case 'clear':
        return 'Plain text';
      case 'link':
        return op.url === null ? 'No link' : 'Link';
      case 'block':
        return BLOCK_NAMES[op.to];
      case 'quote':
        return op.on ? 'Quote' : 'Removed quote';
      case 'callout':
        return `Alert: ${calloutName(op.type)}`;
      case 'callout-title':
        return op.title === null ? 'No callout title' : 'Callout title';
      case 'indent':
        return op.by > 0 ? 'Indent' : 'Outdent';
      case 'check':
        return op.checked ? 'Checked' : 'Unchecked';
      case 'align':
        return alignLabel(op.columns);
    }
  });
  if (names.length === 0) return 'Formatted';
  // One phrase: `Not bold, not italic, not code`.
  return names
    .map((name, i) => (i === 0 ? name : name[0]!.toLowerCase() + name.slice(1)))
    .join(', ');
}

/** A time as the ledger writes it: UTC, to the minute (`2026-10-31T09:41Z`). */
function ledgerTime(date: Date): Time {
  return `${date.toISOString().slice(0, 16)}Z`;
}

/** An edit by `author`, now. Only the fields `author` has are written to the ledger's people. */
function editContext(author: Author, dialect?: MarkdownDialect): EditContext {
  const person: Person = { handle: author.handle, name: author.name };
  if (author.email !== undefined) person.email = author.email;
  if (author.agent !== undefined) person.agent = author.agent;
  if (author.for !== undefined) person.for = author.for;
  return {
    author: person,
    time: ledgerTime(new Date()),
    ...(dialect === undefined ? {} : { dialect }),
  };
}
/**
 * A review action by `author`, now: a comment, a highlight, a reply, a resolve or a reopen. Written
 * by the format and applied as one step, with what was asked recorded beside it. Returns the id of
 * the comment or highlight made.
 *
 * @throws EditError when the format refuses it.
 */
export function applyReview(
  view: EditorView,
  author: Author,
  request: ReviewRequest,
  userEvent: string,
): string | undefined {
  const { author: person } = editContext(author);
  const { random, now } = view.state.facet(editSourceFacet);
  const time = ledgerTime(now());
  const made = writeReview(view.state.doc.toString(), request, {
    author: person,
    time,
    dialect: view.state.facet(dialectFacet),
    ...(random ? { random } : {}),
  });
  if (made.changes.length) {
    view.dispatch({ changes: made.changes, userEvent, annotations: [recordedAs(made.intent)] });
  }
  return made.id;
}

/** How long the message of a refused action shows. */
const FLASH_MS = 4000;
const flashes = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Shows `message` in `line` for a few seconds. */
export function flash(line: HTMLElement, message: string): void {
  clearTimeout(flashes.get(line));
  line.textContent = message;
  line.hidden = false;
  flashes.set(
    line,
    setTimeout(() => (line.hidden = true), FLASH_MS),
  );
}

/**
 * Runs an action that may be refused, such as a decision in a file whose ledger can't be read. A
 * refusal (`EditError`) changes nothing, and its message shows in `line` for a few seconds.
 * Returns whether the action ran.
 */
export function attempt(line: HTMLElement, run: () => void): boolean {
  try {
    run();
    return true;
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    flash(line, error.message);
    return false;
  }
}

/** A line for the message of a refused action, hidden until there is one. */
export function errorLine(className: string): HTMLElement {
  const line = element('div', className);
  line.setAttribute('role', 'status');
  line.hidden = true;
  return line;
}

/**
 * The part of the window where the editor can be seen: the window, less what its scrolling
 * ancestors hide, such as a title bar above the scrolling page, or one floating over it, whose
 * room the page keeps as its top padding: the text starts below the bar and passes under it. The
 * editor's own scroller computes `overflow-y: auto` beside its `overflow-x`, while the page may
 * scroll in an ancestor instead, so it counts only while it really scrolls.
 */
export function visibleSpace(view: EditorView): Rect {
  const win = view.dom.ownerDocument.defaultView ?? window;
  const space = { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight };
  for (let el: HTMLElement | null = view.scrollDOM; el; el = el.parentElement) {
    const style = win.getComputedStyle(el);
    if (!/auto|scroll/.test(style.overflowY)) continue;
    if (el === view.scrollDOM && el.scrollHeight <= el.clientHeight) continue;
    const rect = el.getBoundingClientRect();
    space.top = Math.max(space.top, rect.top + (Number.parseFloat(style.paddingTop) || 0));
    space.bottom = Math.min(space.bottom, rect.bottom);
  }
  return space;
}

/**
 * How far below the top of `rect` CodeMirror's clip puts it away, and how far to lower it to stay:
 * CodeMirror hides a tooltip whose anchor ends above the top of the editor's own box plus the scroll
 * margins a host keeps (the title bar's room), and `HoverTooltipHost` takes no `clip: false` from
 * the tooltip it hosts. Where the page scrolls, that box is the whole document, which starts
 * below that room already, so a change on the document's first lines would be put away while it is
 * in plain sight: `visibleSpace` says where the page can be seen. The anchor is lowered to just
 * clear of the clip, and the card's offset takes the shift back (it can only be below, then).
 */
export function clearOfClip(view: EditorView, rect: Rect): { rect: Rect; shift: number } {
  let top = view.scrollDOM.getBoundingClientRect().top;
  let margin = 0;
  for (const provider of view.state.facet(EditorView.scrollMargins)) {
    margin = Math.max(margin, provider(view)?.top ?? 0);
  }
  top += margin;
  // Only what can be seen is lowered: what is under the title bar is put away, as it should be.
  if (rect.bottom > top || rect.bottom <= visibleSpace(view).top) return { rect, shift: 0 };
  const shift = top + 1 - rect.bottom;
  return { rect: { ...rect, bottom: rect.bottom + shift }, shift };
}

/** An element with a class, and text if given. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * A button with a label, or an icon labeled for assistive technology. Clicking it keeps the
 * keyboard focus where it is, in the document, so that the selection stays visible and typing goes
 * on where it was.
 */
export function button(
  className: string,
  label: string,
  run: () => void,
  icon?: SVGSVGElement,
): HTMLButtonElement {
  const el = element('button', className);
  el.type = 'button';
  if (icon) {
    el.append(icon);
    el.setAttribute('aria-label', label);
  } else {
    el.textContent = label;
  }
  el.addEventListener('mousedown', (event) => event.preventDefault());
  // A button grayed with a reason (`setReason`) stays under the pointer, so its hint shows.
  el.addEventListener('click', () => {
    if (el.getAttribute('aria-disabled') !== 'true') run();
  });
  return el;
}

/**
 * Grays a button and gives its hint the reason it can't be used ("This change can only be
 * accepted: its block no longer has that syntax."), or makes it usable again with `undefined`. The
 * button isn't `disabled`, which would let go of the pointer and its hint: it says it is disabled
 * to assistive technology, and takes no click (`button`).
 */
export function setReason(el: HTMLButtonElement, reason: string | undefined): void {
  el.classList.toggle('rl-reason-disabled', reason !== undefined);
  if (reason === undefined) {
    el.removeAttribute('aria-disabled');
    el.removeAttribute('title');
    return;
  }
  el.setAttribute('aria-disabled', 'true');
  el.title = reason;
}
