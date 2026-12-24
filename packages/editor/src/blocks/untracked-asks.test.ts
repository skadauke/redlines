// @vitest-environment happy-dom
// With Track Changes off a key or a command asks about a pending change only where the edit has no
// legal plain form (format §3.10, §3.13, #2536). Every key and every command is walked beside
// another person's pending mark and beside the author's own, with Track Changes off; for each
// question the plain write is looked for, as the edit is typed, at every place that reads as its
// ends do (each side of the hidden markers there, and along a run that repeats the typed text), and
// for an edit of several lines, line by line. A place is legal where the file reads as its newest
// view, which is the plain edit's, with no warning more, every decision of every mark leaves a file
// that reads so too, and typed text is in no pending change's new text, anyone's (§3.10: "Typed
// text is never part of a pending change"), but for white space at the start of a line, which is the
// line's indentation and its container's. A question where such a place exists fails.
//
// The questions that stay, pinned in `untracked-asks-pinned.test.ts`, are those with no legal form:
// typed text that only a pending change's new text could hold (§3.10), an edit that brings a
// marker to the start of a line (§3.2), and one that a decision of the change would make read as
// another block (`PINNED`).
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import { accept, applyChanges, newestView, parse, reject, type TextChange } from '@redlines/format';
import { readAs } from '../../../format/src/oracle.ts';
import { fuzzCount, fuzzTimeout, seeded } from '../../../format/src/random-docs.ts';
import { createFormatting } from '../../../../plugins/formatting/src/index.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mac = /Mac/.test(navigator.platform);
const I = (id: string, t: string) => `<!--ins ${id}-->${t}<!--/${id}-->`;

/** The lines around a hard break (`\` or two spaces, `{B}`) beside a pending mark, after #2510's
 * grid: `w0` the line above the break, `w1` the line under it. */
const SHAPES: { name: string; w0?: string; w1: string }[] = [
  { name: 'sub-first', w0: 'One<!--sub m2b4 \\\\\\n-->{B}', w1: 't<!--/m2b4-->wo.' },
  { name: 'ins-mid', w1: `t${I('m2b4', 'w')}o.` },
  { name: 'ins-later', w1: `two ${I('m2b4', 'bo')}.` },
  { name: 'ins-eol0', w0: `One${I('m2b4', 'X')}{B}`, w1: 'two.' },
  { name: 'ins-eol1', w1: `two${I('m2b4', '.')}` },
  { name: 'del-mid', w1: 't<!--del m2b4 X-->wo.' },
  { name: 'sub-mid', w1: 't<!--sub m2b4 Q-->w<!--/m2b4-->o.' },
  { name: 'hl-mid', w1: 't<!--hl m2b4-->wo<!--/m2b4-->.' },
  { name: 'brk-in', w0: 'One<!--ins m2b4-->X{B}', w1: 't<!--/m2b4-->wo.' },
  { name: 'dash', w1: `-${I('m2b4', 'w')}o.` },
  { name: 'digit1', w1: `1${I('m2b4', '.')} two` },
];
const CONTEXTS = [
  { name: 'para', p0: '', p1: '', pre: 'Prev.\n\n', post: '\n\nNext.' },
  { name: 'item', p0: '- ', p1: '  ', pre: '- Prev\n', post: '\n- Next' },
  { name: 'quote', p0: '> ', p1: '> ', pre: '> Prev.\n>\n', post: '\n\nNext.' },
];
/** Lists whose item break is another person's insertion (#2452's shapes) and an item with one. */
const LISTS = [
  '- one item\n- <!--ins m2b4-->\n- two<!--/m2b4--> item\n  - three sub',
  '> - one item\n> - <!--ins m2b4-->\n> - two<!--/m2b4--> item\n>   - three sub',
  '- one <!--ins m2b4-->item\n- two<!--/m2b4--> more\n- three',
  '1. one\n2. t<!--ins m2b4-->w<!--/m2b4-->o\n   - sub',
];

function bodies(): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  for (const c of CONTEXTS) {
    for (const brk of ['\\', '  ']) {
      for (const s of SHAPES) {
        const w0 = (s.w0 ?? 'One{B}').replace('{B}', brk);
        out.push({
          name: `${c.name}|${brk === '\\' ? 'bs' : 'sp'}|${s.name}`,
          body: `${c.pre}${c.p0}${w0}\n${c.p1}${s.w1}${c.post}`,
        });
      }
    }
  }
  LISTS.forEach((body, n) => out.push({ name: `list${n}`, body }));
  return out;
}

const ledger = (by: string) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  m2b4: {by: ${by}, at: 2026-11-01T10:00Z}\n-->\n`;

const KEYS = ['Enter', 'Shift-Enter', 'Backspace', 'Delete', 'Tab', 'Shift-Tab', 'x', ' '];

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** What a key or a command does with Track Changes off from `selection`: the questions it asked,
 * and the file after it, answered as `answer` says. */
async function act(
  file: string,
  selection: { anchor: number; head?: number },
  action: string,
  answer: 'make' | 'cancel',
): Promise<{ titles: string[]; file: string }> {
  const titles: string[] = [];
  const parent = document.body.appendChild(document.createElement('div'));
  const editor = createEditor(parent, {
    doc: file,
    author: ada,
    tracking: false,
    onNotice: () => {},
    askUntracked: {
      ask: (_reason, words) => (titles.push(words.title), Promise.resolve(answer)),
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author: ada, notice: () => {} });
  try {
    editor.view.dispatch({ selection: EditorSelection.single(selection.anchor, selection.head) });
    forceParsing(editor.view, editor.view.state.doc.length, 5000);
    if (action.startsWith('command:')) editor.commands.run(action.slice('command:'.length));
    else if (action.length === 1) {
      editor.view.dispatch(editor.view.state.replaceSelection(action), { userEvent: 'input.type' });
    } else {
      const parts = action.split('-');
      const key = parts.pop()!;
      runScopeHandlers(
        editor.view,
        new KeyboardEvent('keydown', {
          key,
          shiftKey: parts.includes('Shift'),
          ctrlKey: parts.includes('Mod') && !mac,
          metaKey: parts.includes('Mod') && mac,
          bubbles: true,
          cancelable: true,
        }),
        'editor',
      );
    }
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    return { titles, file: editor.getDoc() };
  } finally {
    remove();
    editor.destroy();
    parent.remove();
  }
}

const body = (file: string) => file.replace(/\r?\n<!-- redlines[\s\S]*$/, '');
const readsAsNewest = (file: string) => readAs(body(file)) === readAs(body(newestView(file).text));

/** Whether `after`, the plain write of an edit of `before` whose newest text is `expected`, is
 * legal: see the top of the file. `typed` are the changes, for where their text lands. */
function legal(before: string, after: string, expected: string, typed: TextChange[]): boolean {
  const read = parse(after);
  if (read.warnings.length > parse(before).warnings.length) return false;
  if (readAs(body(newestView(after).text)) !== readAs(body(expected))) return false;
  if (!readsAsNewest(after)) return false;
  let shift = 0;
  for (const change of typed) {
    const at = change.from + shift;
    shift += change.insert.length - (change.to - change.from);
    if (!change.insert) continue;
    const indent = /^[ \t]+$/.test(change.insert) && /(?:^|\n)[ \t>]*$/.test(after.slice(0, at));
    const inside = read.marks.some(
      (mark) =>
        (mark.kind === 'ins' || mark.kind === 'sub') &&
        mark.segments.some(
          (s) => s.content.from <= at && at + change.insert.length <= s.content.to,
        ),
    );
    if (inside && !indent) return false;
  }
  for (const mark of read.marks) {
    if (mark.kind === 'cmt') continue;
    for (const decide of [accept, reject]) {
      let done: string;
      try {
        done = applyChanges(after, decide(after, mark.id));
      } catch {
        return false;
      }
      if (!readsAsNewest(done)) return false;
    }
  }
  return true;
}

/** The one change from `a` to `b`. */
function diff(a: string, b: string): TextChange {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/** A legal plain write of the edit that takes `text`'s newest view to `expected`, if one exists. */
function plainWrite(text: string, expected: string): string | undefined {
  const before = newestView(text);
  const tries: TextChange[][] = [];
  const plain = diff(before.text, expected);
  const starts = [plain.from];
  if (plain.from === plain.to && plain.insert) {
    const n = plain.insert.length;
    for (let at = plain.from; at - n >= 0 && before.text.slice(at - n, at) === plain.insert;)
      starts.push((at -= n));
    for (let at = plain.from; before.text.slice(at, at + n) === plain.insert;)
      starts.push((at += n));
  }
  for (const start of starts) {
    const end = start + (plain.to - plain.from);
    for (const [fa, ta] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ] as const) {
      const from = before.map.toSource(start, fa);
      const to = end === start && fa === ta ? from : before.map.toSource(end, ta);
      if (to >= from) tries.push([{ from, to, insert: plain.insert }]);
    }
  }
  // Line by line, for an edit of several lines (Tab on an item and its sub-items).
  const was = before.text.split('\n');
  const now = expected.split('\n');
  if (was.length === now.length) {
    const parts: TextChange[] = [];
    let offset = 0;
    was.forEach((line, n) => {
      if (line !== now[n]) {
        const d = diff(line, now[n]!);
        parts.push({ from: offset + d.from, to: offset + d.to, insert: d.insert });
      }
      offset += line.length + 1;
    });
    for (const side of [-1, 1] as const) {
      tries.push(
        parts.map((c) => ({
          from: before.map.toSource(c.from, side),
          to: c.to === c.from ? before.map.toSource(c.from, side) : before.map.toSource(c.to, -1),
          insert: c.insert,
        })),
      );
    }
  }
  for (const changes of tries) {
    if (changes.some((change) => change.to < change.from)) continue;
    const after = applyChanges(text, changes);
    if (legal(text, after, expected, changes)) return after;
  }
  return undefined;
}

/** The rows of the walk: every body, by Bo and by Ada, every caret outside a marker, every key;
 * and every command with each word next to the mark selected. A sample of them by default, all of
 * them at a depth run (`REDLINES_FUZZ` at 300 or more). */
function* rows(): Generator<{
  row: string;
  file: string;
  anchor: number;
  head?: number;
  action: string;
}> {
  for (const { name, body: text } of bodies()) {
    for (const by of ['bo', 'ada']) {
      const file = text + ledger(by);
      const markers = parse(file).marks.flatMap((m) =>
        m.segments.flatMap((s) => [s.open, ...(s.close ? [s.close] : [])]),
      );
      const end = file.indexOf('<!-- redlines');
      for (let caret = 0; caret < end; caret++) {
        if (markers.some((r) => r.from < caret && caret < r.to)) continue;
        for (const key of KEYS)
          yield { row: `${name}|${by}|${caret}|${key}`, file, anchor: caret, action: key };
      }
      for (const word of file.slice(0, end).matchAll(/[A-Za-z]+/g)) {
        const from = word.index;
        const to = from + word[0].length;
        if (markers.some((r) => r.from < to && from < r.to)) continue;
        for (const id of COMMANDS) {
          yield {
            row: `${name}|${by}|${from}-${to}|${id}`,
            file,
            anchor: from,
            head: to,
            action: `command:${id}`,
          };
        }
      }
    }
  }
}

/**
 * Questions the walk's reading can't judge, each with the rule that leaves the edit no form. ⌫ at
 * the start of a list's first item, whose next line is the empty item another person's pending
 * item break leaves: the item becomes text, and the empty item under it would be read as that
 * text's heading underline once the change is decided (format §3.12, "would turn it into a
 * heading"), though every file on the way reads as its newest view.
 */
const PINNED = [/^list[01]\|(?:bo|ada)\|[24]\|Backspace$/];

/** The commands of the palette and the keymap that change text, by id (the editor's and the
 * formatting plugin's). Read once from an editor, below. */
let COMMANDS: string[] = [];

describe('with Track Changes off, nothing asks where a plain write is legal (#2536)', () => {
  it(
    'walks every key and command beside a pending mark, theirs and the author’s own',
    async () => {
      const probe = createEditor(document.body.appendChild(document.createElement('div')), {
        doc: 'Text.\n',
        author: ada,
      });
      const remove = createFormatting(probe, { author: ada, notice: () => {} });
      COMMANDS = probe.commands
        .list()
        .map(({ id }) => id)
        .filter((id) => /^(?:format|block|edit\.(?:cut|paste|delete)|list|insert)\./.test(id));
      remove();
      probe.destroy();
      expect(COMMANDS.length).toBeGreaterThan(10);
      const all = [...rows()];
      // The whole walk at a depth run, a sample of it by default.
      const depth = fuzzCount(0) >= 300;
      const random = seeded(2536);
      const walked = depth ? all : all.filter(() => random() < 0.02);
      const asked: string[] = [];
      const wrong: string[] = [];
      for (const { row, file, anchor, head, action } of walked) {
        let first: { titles: string[] };
        try {
          first = await act(file, { anchor, head }, action, 'cancel');
        } catch (error) {
          // A command that throws on this selection (a range past the text, at the Epic as here) is
          // no question, and is another issue's.
          if (!(error instanceof RangeError)) throw error;
          document.body.replaceChildren();
          continue;
        }
        if (first.titles.length === 0) continue;
        asked.push(row);
        if (PINNED.some((pin) => pin.test(row))) continue;
        const made = await act(file, { anchor, head }, action, 'make');
        const write = plainWrite(file, newestView(made.file).text);
        if (write !== undefined)
          wrong.push(`${row}: ${JSON.stringify(write.slice(0, file.indexOf('<!-- redlines')))}`);
      }
      console.log(
        `untracked asks: ${walked.length} rows, ${asked.length} asked, ${wrong.length} with a legal plain write`,
      );
      expect(wrong).toEqual([]);
      // The walk reaches the questions that stay (§3.10, §3.2): it is no walk of nothing.
      if (depth) expect(asked.length).toBeGreaterThan(0);
    },
    fuzzTimeout(600_000, 300),
  );
});
