// @vitest-environment happy-dom
// What Return, typing and Backspace cost (design: block editing, "Cost"), measured against main's
// own build. The same file runs in a checkout of main (`REDLINES_COST=record` prints the numbers
// in the form `MAIN` below holds), where the keys are CodeMirror's own; here the keys are the block
// keys. Both go through `runScopeHandlers`, on 16 KB and 150 KB documents with 200 marks, in one
// process, Track Changes on and off. The recorded numbers are scaled by how fast this machine runs
// a fixed piece of work next to the one they were recorded on (`CALIBRATION`), and a key may take
// at most twice what main's takes (plus a millisecond for noise). A few bounds are looser, each one
// where it is set: CI's runners measured those keys nearer to twice main's than that bound allows.
import { forceParsing } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { GFM } from '@lezer/markdown';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyChanges,
  parse,
  readTables,
  suggestReplaceAsOne,
  tableEdit,
  trackedEdit,
  trackedEdits,
  trackedFormat,
  widen,
} from '@redlines/format';
import { createFormatting } from '../../../../plugins/formatting/src/index.ts';
import { undo } from '../history/index.ts';
import { createEditor, type Editor } from '../index.ts';
import { selectedCells } from '../table/cells.ts';
import { tablesOf } from '../table/model.ts';
import { alignCols, deleteCols, deleteRows, insertCols, moveCols, moveRows } from '../table/ops.ts';
import { idFor, longDocument } from '../test-documents.ts';
import { moveText, textMovePlan } from './text-drag.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const WORDS = 'the quick brown fox jumps over a lazy dog while reviewers read every line twice';

/** A document of about `bytes` bytes, with `marks` of Bo's marks spread over its paragraphs. */
function documentOf(bytes: number, marks: number): string {
  const paragraphs: string[] = [];
  for (let n = 0; paragraphs.join('\n\n').length < bytes; n++) {
    paragraphs.push(n % 12 === 0 ? `## Section ${n}` : `${WORDS} ${n}, with *emphasis* and more.`);
  }
  // Every word a mark can go on, spread evenly over the paragraphs: 200 of them.
  const slots: [number, string][] = [];
  paragraphs.forEach((text, p) => {
    for (const word of ['quick', 'lazy', 'reviewers']) {
      if (text.includes(` ${word} `)) slots.push([p, word]);
    }
  });
  const ids: string[] = [];
  for (let k = 0; k < marks; k++) {
    const [p, word] = slots[Math.floor((k * slots.length) / marks)]!;
    const id = idFor(k);
    ids.push(id);
    paragraphs[p] = paragraphs[p]!.replace(` ${word} `, ` <!--ins ${id}-->${word}<!--/${id}--> `);
  }
  const entries = ids.map((id) => `  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n`).join('');
  return `${paragraphs.join('\n\n')}\n\n<!-- redlines\nversion: 1\nmarks:\n${entries}-->\n`;
}

const press = (view: EditorView, key: string) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key, bubbles: true }), 'editor');

const ROUNDS = 20;
const record = process.env['REDLINES_COST'] === 'record';

/** A fixed piece of work, in milliseconds: the yardstick that scales the recorded numbers. */
function calibrate(): number {
  const text = WORDS.repeat(2000);
  const run = () => {
    const start = performance.now();
    let n = 0;
    for (let i = 0; i < 60; i++)
      n += text
        .split(' ')
        .map((w) => w.toUpperCase())
        .join('-').length;
    return performance.now() - start + n * 0;
  };
  run();
  return median([run(), run(), run(), run(), run()]);
}

type Pair = 'return' | 'shift' | 'type';

/** Milliseconds per pair of keys: Return or Shift-Return then Backspace, or a typed letter then
 * Backspace. */
function time(editor: Editor, at: number, pair: Pair): number {
  const { view } = editor;
  const start = performance.now();
  for (let i = 0; i < ROUNDS; i++) {
    view.dispatch({ selection: EditorSelection.cursor(at) });
    if (pair === 'return') press(view, 'Enter');
    else if (pair === 'shift') {
      view.dispatch({ selection: EditorSelection.cursor(at) });
      runScopeHandlers(
        view,
        new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }),
        'editor',
      );
    } else
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
    press(view, 'Backspace');
  }
  return (performance.now() - start) / ROUNDS;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

/** A timing and the bound it is held to, both taken in the same attempt. */
type Held = { ours: number; limit: number };

/**
 * Holds a timing to its bound as a busy runner allows. A runner slowed for a moment slows the
 * timing and leaves its yardstick (the calibration, or the document's parse), timed before it, as
 * it was. So a first attempt over its bound is taken twice more, each time with its yardstick timed
 * again next to it, and the attempt nearest its own bound is the one held to it.
 */
function held(first: Held, again: () => Held): Held {
  let best = first;
  for (let n = 0; n < 2 && best.ours >= best.limit; n++) {
    const next = again();
    if (next.ours / next.limit < best.ours / best.limit) best = next;
  }
  return best;
}

/**
 * A timing against main's recorded number, scaled by how fast this machine runs the calibration, the
 * two taking turns (#432): the median of five runs of the timing, and of five of the calibration,
 * each pair one after the other. A runner slowed for a few seconds slows both, where a calibration
 * timed once before the runs left the bound as it was; and one slow run is not the median. The
 * bound is `times` main's number (twice, unless the test says it measured nearer to that on CI).
 */
function againstMain(timing: () => number, main: number, baseline: number, times = 2): Held {
  const ours: number[] = [];
  const speed: number[] = [];
  for (let turn = 0; turn < 5; turn++) {
    ours.push(timing());
    speed.push(calibrate());
  }
  return { ours: median(ours), limit: times * main * (median(speed) / baseline) + 1 };
}

/**
 * Main's own numbers (`4ca53fc`), milliseconds per pair of keys, on the machine whose calibration
 * is `CALIBRATION`. Keyed `size, Track Changes, where, pair`.
 */
const CALIBRATION = 98.5;
const MAIN: Record<string, number> = {
  '16 KB, Track Changes on, middle, return': 20.33,
  '16 KB, Track Changes on, middle, type': 19.18,
  '16 KB, Track Changes on, end, return': 14.56,
  '16 KB, Track Changes on, end, type': 18.89,
  '16 KB, Track Changes off, middle, return': 10.14,
  '16 KB, Track Changes off, middle, type': 9.83,
  '16 KB, Track Changes off, end, return': 9.89,
  '16 KB, Track Changes off, end, type': 9.75,
  '150 KB, Track Changes on, middle, return': 39.84,
  '150 KB, Track Changes on, middle, type': 39.57,
  '150 KB, Track Changes on, end, return': 37.97,
  '150 KB, Track Changes on, end, type': 39.94,
  '150 KB, Track Changes off, middle, return': 12.5,
  '150 KB, Track Changes off, middle, type': 11.31,
  '150 KB, Track Changes off, end, return': 12.15,
  '150 KB, Track Changes off, end, type': 11.15,
};

/**
 * The keys that are held to more than twice main's number, and how many times it. CI's runners
 * measured Return at the end of a 150 KB document, Track Changes off, at 1.57 times main's at the
 * median and 1.97 at the worst of the 16 full runs from 2026-11-18 to 2026-11-30, so that a bound of
 * twice main's sat on the worst reading and a run was over it now and then (#432); no other key
 * went over 1.4 times. The bound sits a quarter over the worst, as the column move's does (#1150).
 */
const LOOSER: Record<string, number> = { '150 KB, Track Changes off, end, return': 2.5 };

// A timing test: it runs when REDLINES_COST is set (`check`, or `record` to write main's numbers),
// as CI's check job does, and is skipped otherwise, since a machine busy with other work can't time it.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of Return, typing and Backspace', () => {
  it.each([
    ['16 KB', 16_000],
    ['150 KB', 150_000],
  ] as const)(
    'costs at most twice what main’s build costs, on %s with 200 marks',
    (size, bytes) => {
      const doc = documentOf(bytes, 200);
      expect((doc.match(/<!--ins /g) ?? []).length).toBe(200);
      for (const tracking of [true, false]) {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, { doc, author: ada, tracking });
        open.push(editor);
        const text = editor.view.state.doc.toString();
        const middle = text.indexOf('brown fox', text.length >> 1) + 'brown '.length;
        const end = text.indexOf('more.', text.length >> 1) + 'more.'.length;
        for (const [where, at] of [
          ['middle', middle],
          ['end', end],
        ] as const) {
          for (const pair of ['return', 'shift', 'type'] as const) {
            const before = editor.view.state.doc.toString();
            time(editor, at, pair);
            const runs: number[] = [];
            if (record) for (let i = 0; i < 7; i++) runs.push(time(editor, at, pair));
            // Main's Backspace takes its own Return back, but its tracked layer may leave marks.
            if (!record && pair !== 'type') {
              expect(editor.view.state.doc.toString(), 'the keys put it back').toBe(before);
            } else if (record) {
              console.log(`changed: ${editor.view.state.doc.length - text.length}`);
            }
            const label = `${size}, Track Changes ${tracking ? 'on' : 'off'}, ${where}, ${pair}`;
            if (record && pair === 'shift') continue;
            if (record) {
              console.log(`MAIN ${JSON.stringify(label)}: ${median(runs).toFixed(2)},`);
              continue;
            }
            // Shift-Return is measured against main's Return, which it replaces at a block's end.
            const main = MAIN[label.replace('shift', 'return')];
            expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
            const times = LOOSER[label] ?? 2;
            const attempt = () =>
              againstMain(() => time(editor, at, pair), main!, CALIBRATION, times);
            const result = held(attempt(), attempt);
            console.log(
              `cost: ${label}: main ${((result.limit - 1) / times).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
            );
            expect(result.ours, label).toBeLessThan(result.limit);
          }
        }
      }
      if (record) console.log(`CALIBRATION ${calibrate().toFixed(2)}`);
    },
    600_000,
  );
});

// A typed letter and Backspace in a cell of a 300-row table in the long document (tables, Task
// 1.18), measured against main's own build as above. Main draws the table as a widget and its keys
// are CodeMirror's; the numbers are medians of 7 runs of 20 pairs, recorded in the same process as
// `TABLE_CALIBRATION`, on a development Mac.
const TABLE_CALIBRATION = 96.3;
const TABLE_MAIN: Record<string, number> = {
  'Track Changes on, cell, type': 36.81,
  'Track Changes off, cell, type': 14.19,
};

/**
 * What a keystroke in a table with something pending is held to, as a multiple of main's number
 * (#432): in a moved column or row, with an alignment change pending, and at the end of the header's
 * last cell. Main's numbers and the calibration come from a Mac, and CI's runners measured these keys
 * at 1.4 to 1.9 times main's at the median and up to 2.03 at the worst of the 16 full runs from
 * 2026-11-18 to 2026-11-30, so that a bound of twice main's sat on the worst reading, and a runner
 * slower for a table's keys than for the calibration was over it. The bound sits a quarter over the
 * worst, as the column move's does (#1150); a key that gets 1.3 to 1.8 times slower than it measures
 * at the median still fails it.
 */
const TABLE_KEY_TIMES = 2.5;

// A timing test too: it runs with REDLINES_COST set, as CI's check job does, since a busy machine
// can't time it.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a keystroke in a table', () => {
  it('costs at most twice what main’s build costs, in a cell of a 300-row table', () => {
    const { doc } = longDocument({ table: true });
    for (const tracking of [true, false]) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push(editor);
      const text = editor.view.state.doc.toString();
      const at = text.indexOf('item 150 |') + 'item 150 | 150 | place 150 | the'.length;
      time(editor, at, 'type');
      const label = `Track Changes ${tracking ? 'on' : 'off'}, cell, type`;
      if (record) {
        const runs: number[] = [];
        for (let i = 0; i < 7; i++) runs.push(time(editor, at, 'type'));
        console.log(`MAIN ${JSON.stringify(label)}: ${median(runs).toFixed(2)},`);
        continue;
      }
      const main = TABLE_MAIN[label];
      expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
      const attempt = () => againstMain(() => time(editor, at, 'type'), main!, TABLE_CALIBRATION);
      const result = held(attempt(), attempt);
      console.log(
        `cost: ${label}: main ${((result.limit - 1) / 2).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, label).toBeLessThan(result.limit);
    }
    if (record) console.log(`TABLE_CALIBRATION ${calibrate().toFixed(2)}`);
  }, 600_000);
});

// The same keystroke in the same cell while a deleted column and an inserted one are pending in the table
// (tables, Stage 3b): the ghosts and the tinted cells are looked for on every update, and must cost what a
// keystroke costs on main (twice it, as the table's own does). A timing test.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a keystroke in a table with columns pending',
  () => {
    it('costs at most twice what main’s build costs, in a cell of a 300-row table', () => {
      const { doc } = longDocument({ table: true });
      for (const tracking of [true, false]) {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, { doc, author: ada, tracking });
        open.push(editor);
        const { view } = editor;
        forceParsing(view, view.state.doc.length, 10_000);
        const inColumn = (col: number) => tablesOf(view.state)[0]!.rows[150]!.cells[col]!.textFrom;
        // A deleted column and an inserted one (with Track Changes off the columns go as text, so the
        // table is as wide as it was and the cell is the same).
        view.dispatch({ selection: EditorSelection.cursor(inColumn(4)) });
        deleteCols(view);
        view.dispatch({ selection: EditorSelection.cursor(inColumn(1)) });
        insertCols(view, true);
        if (tracking) {
          expect(view.dom.querySelector('.rl-ghost-col')).not.toBeNull();
          expect(view.state.doc.toString()).toMatch(/<!--ins \w+ col-->/);
        }
        const text = view.state.doc.toString();
        const at = text.indexOf('item 150 |') + 'item 150 | 150 | place 150 | the'.length;
        time(editor, at, 'type');
        const label = `Track Changes ${tracking ? 'on' : 'off'}, cell, type`;
        if (record) continue;
        const main = TABLE_MAIN[label];
        expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
        const attempt = () => againstMain(() => time(editor, at, 'type'), main!, TABLE_CALIBRATION);
        const result = held(attempt(), attempt);
        console.log(
          `cost: columns pending, ${label}: main ${((result.limit - 1) / 2).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
        );
        expect(result.ours, label).toBeLessThan(result.limit);
      }
    }, 600_000);
  },
);

// A letter typed and deleted with Track Changes off in a cell of a pending move's copy (tables, Stage 3b):
// the edit is written in both halves of the move (the cell and the kept copy), and must cost what a
// keystroke in any other cell costs on main. A timing test: it runs with REDLINES_COST set, and a run over
// the median of five runs is taken in turns with the calibration (`againstMain`), and a run over
// the bound is taken twice more before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a keystroke in a moved cell', () => {
  it('costs at most 2.5 times what main’s build costs, in a moved column and a moved row', () => {
    const { doc } = longDocument({ table: true });
    for (const axis of ['column', 'row'] as const) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking: true });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const cellOf = (row: number, col: number) => tablesOf(view.state)[0]!.rows[row]!.cells[col]!;
      if (axis === 'column') {
        view.dispatch({ selection: EditorSelection.cursor(cellOf(150, 2).textFrom) });
        moveCols(view, true);
      } else {
        view.dispatch({ selection: EditorSelection.cursor(cellOf(150, 0).textFrom) });
        moveRows(view, true);
      }
      expect(view.state.doc.toString()).toMatch(axis === 'column' ? /col=\d+ / : /row=\d+ /);
      editor.setTracking(false);
      // The copy: the moved column, in row 150, or the moved row, which is row 149 now.
      const target = axis === 'column' ? cellOf(150, 1) : cellOf(149, 1);
      const at = target.textFrom + 1;
      time(editor, at, 'type');
      const label = 'Track Changes off, cell, type';
      const main = TABLE_MAIN[label];
      expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
      const attempt = () =>
        againstMain(() => time(editor, at, 'type'), main!, TABLE_CALIBRATION, TABLE_KEY_TIMES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: moved ${axis}, ${label}: main ${((result.limit - 1) / TABLE_KEY_TIMES).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, `a moved ${axis}`).toBeLessThan(result.limit);
    }
  }, 600_000);
});

// A rectangle of cells over the whole of the same table (tables, Stage 2): a selection from the first
// cell to the last (1,500 cells drawn as selected), then the caret back. The selection is no state of
// its own, so this is a selection transaction and the decorations of the cells, and it may cost no
// more than the keystroke does: twice main's pair of keys in a cell, as above. A timing test: it runs
// with REDLINES_COST set.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a rectangle selection in a table',
  () => {
    it('costs at most twice what main’s keystroke costs, over a 300-row table', () => {
      const { doc } = longDocument({ table: true });
      for (const tracking of [true, false]) {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, { doc, author: ada, tracking });
        open.push(editor);
        const { view } = editor;
        forceParsing(view, view.state.doc.length, 10_000);
        view.dispatch({ selection: EditorSelection.cursor(0) });
        const text = view.state.doc.toString();
        const first = text.indexOf('| item 0 |') + 2;
        const last = text.indexOf('owner', text.indexOf('| item 299 |')) + 'owner'.length + 2;
        const round = () => {
          const start = performance.now();
          for (let i = 0; i < ROUNDS; i++) {
            view.dispatch({ selection: EditorSelection.range(first, last) });
            view.dispatch({ selection: EditorSelection.cursor(first) });
          }
          return (performance.now() - start) / ROUNDS;
        };
        view.dispatch({ selection: EditorSelection.range(first, last) });
        expect(selectedCells(view.state)).toHaveLength(1500);
        view.dispatch({ selection: EditorSelection.cursor(first) });
        round();
        const label = `Track Changes ${tracking ? 'on' : 'off'}, cell, type`;
        if (record) continue;
        const main = TABLE_MAIN[label];
        expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
        const attempt = () => againstMain(round, main!, TABLE_CALIBRATION);
        const result = held(attempt(), attempt);
        console.log(
          `cost: rectangle over the table, ${label}: main's keystroke ${((result.limit - 1) / 2).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
        );
        expect(result.ours, label).toBeLessThan(result.limit);
      }
    }, 600_000);
  },
);

// A row moved in the same table (tables, Stage 3a): the row in the middle one place up and back. A move
// is one command, not a keystroke: the format plans it and the editor reads and draws the table again
// (the whole table's layout is rebuilt when its shape changes), so it is held to what the document's own
// parse costs, as the long-document tests hold an update, but with more of it: a move measures about
// 5 times the parse with Track Changes on (the format plans it in about 14 ms, with the views the
// placement checks read, and the editor reads and draws the table again in about 19) and 4 times with
// it off, where an update is bound to 2; the bound is 10 parses and two milliseconds for noise: CI's runners measured up to 5.4 parses on 2026-11-18 and up to 7.35, at a median of 4.2, over the 16 full runs from 2026-11-18 to 2026-11-30, and the bound sits a quarter over that (#1150, #432). With Track Changes on, the table has a deleted row, whose ghost is drawn and looked for on
// every update. A timing test: it runs with REDLINES_COST set, and a run over the bound is timed twice
// more, each time with the parse, before it fails.
const MOVE_PARSES = 10;

function parseOnce(doc: string): number {
  const start = performance.now();
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [markdown({ extensions: [GFM] })] }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 10_000);
  const took = performance.now() - start;
  view.destroy();
  return took;
}

function parseTime(doc: string): number {
  parseOnce(doc);
  const runs: number[] = [];
  for (let i = 0; i < 5; i++) runs.push(parseOnce(doc));
  return median(runs);
}

/**
 * A timing against a multiple of the document's parse, the two taking turns (#432): a runner slowed
 * for a few seconds slows both, as it did the code key and the paragraph key, where the parse timed
 * once before the runs left the bound as it was. Each is the median of its turns.
 */
function againstParse(timing: () => number, doc: () => string, parses: number): Held {
  const ours: number[] = [];
  const parse: number[] = [];
  for (let turn = 0; turn < 5; turn++) {
    ours.push(timing());
    parse.push(parseOnce(doc()));
  }
  return { ours: median(ours), limit: parses * median(parse) + 2 };
}

describe.skipIf(!process.env['REDLINES_COST'])('the cost of moving a row in a table', () => {
  it('costs at most 10 times the document’s parse, in a 300-row table', () => {
    const { doc } = longDocument({ table: true });
    for (const tracking of [true, false]) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const at = (item: number) => view.state.doc.toString().indexOf(`item ${item} |`) + 2;
      if (tracking) {
        view.dispatch({ selection: EditorSelection.cursor(at(20)) });
        deleteRows(view);
        expect(view.dom.querySelector('.rl-ghost')).not.toBeNull();
      }
      const pair = () => {
        const start = performance.now();
        for (let i = 0; i < 4; i++) {
          view.dispatch({ selection: EditorSelection.cursor(at(150)) });
          moveRows(view, true);
          view.dispatch({ selection: EditorSelection.cursor(at(150)) });
          moveRows(view, false);
        }
        return (performance.now() - start) / 8;
      };
      pair();
      parseOnce(view.state.doc.toString());
      const attempt = (): Held => againstParse(pair, () => view.state.doc.toString(), MOVE_PARSES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: row move, Track Changes ${tracking ? 'on' : 'off'}: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, `Track Changes ${tracking ? 'on' : 'off'}`).toBeLessThan(result.limit);
    }
  }, 600_000);
});

// A column moved in the same table (tables, Stage 3b): the third column one place left and back. A
// column is a cell in each of the 301 lines, so a move writes every line, and the editor reads and
// draws the table again; it is held to the document's parse as a row move is, with a bound found
// the same way: a column move measures about 7 times the parse (the format plans it in about 13 ms,
// and the editor writes it as one change, since 301 scattered changes made the syntax tree read the
// table 301 times, 130 ms, and draws it again in about 17), so the bound is 19 parses and two
// milliseconds: CI's runners measured 4 to 11.3 parses on 2026-11-18, and up to 14.6, at a median of
// 8, over the 16 full runs from 2026-11-18 to 2026-11-30 (a tenth of the runs read 13 to 14.6), the
// parse's time swinging more than the move's, and the bound sits a quarter over the worst (#1150,
// #432).
// With Track Changes on, the table has a deleted column, whose ghosts (a cell in every
// row) are drawn and looked for on every update. A timing test: it runs with REDLINES_COST set, and a
// run over the bound is timed twice more, each time with the parse, before it fails.
const COLUMN_PARSES = 19;

describe.skipIf(!process.env['REDLINES_COST'])('the cost of moving a column in a table', () => {
  it('costs at most 19 times the document’s parse, in a 300-row table', () => {
    const { doc } = longDocument({ table: true });
    for (const tracking of [true, false]) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const inColumn = (col: number) => {
        const table = tablesOf(view.state)[0]!;
        return table.rows[150]!.cells[col]!.textFrom;
      };
      if (tracking) {
        view.dispatch({ selection: EditorSelection.cursor(inColumn(4)) });
        deleteCols(view);
        expect(view.dom.querySelector('.rl-ghost-col')).not.toBeNull();
      }
      const pair = () => {
        const start = performance.now();
        for (let i = 0; i < 4; i++) {
          view.dispatch({ selection: EditorSelection.cursor(inColumn(2)) });
          moveCols(view, true);
          view.dispatch({ selection: EditorSelection.cursor(inColumn(1)) });
          moveCols(view, false);
        }
        return (performance.now() - start) / 8;
      };
      pair();
      parseOnce(view.state.doc.toString());
      const attempt = (): Held =>
        againstParse(pair, () => view.state.doc.toString(), COLUMN_PARSES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: column move, Track Changes ${tracking ? 'on' : 'off'}: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, `Track Changes ${tracking ? 'on' : 'off'}`).toBeLessThan(result.limit);
    }
  }, 600_000);
});

// A column aligned in the same table (tables, alignment): the third column centered and back to what it
// was, with Track Changes off and on. Off, it is one command, a cell of the delimiter row, and the editor
// reads the table again. On, the first command also writes the point mark at the end of the header's last
// cell, which the format looks at in every order of deciding the changes there (#281), and the second
// takes it away with its entry, the old alignments being back. Both are held to what a column move is,
// the document's parse 19 times and two milliseconds, with the bound found the same way. A timing test: it
// runs with REDLINES_COST set, and a run over the bound is timed twice more, each time with the parse.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of aligning a column in a table', () => {
  it('costs at most 19 times the document’s parse, in a 300-row table', () => {
    const { doc } = longDocument({ table: true });
    for (const tracking of [false, true]) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const inColumn = (col: number) => tablesOf(view.state)[0]!.rows[150]!.cells[col]!.textFrom;
      const pair = () => {
        const start = performance.now();
        for (let i = 0; i < 4; i++) {
          view.dispatch({ selection: EditorSelection.cursor(inColumn(2)) });
          alignCols(view, 'center');
          if (i === 0) {
            expect(view.state.doc.toString()).toMatch(/\| :-+: \|/);
            // What is timed with Track Changes on is the change, not a refusal.
            expect(/<!--fmt \w{4} align=/.test(view.state.doc.toString())).toBe(tracking);
          }
          view.dispatch({ selection: EditorSelection.cursor(inColumn(2)) });
          alignCols(view, '');
          // The old alignments are back: the change is gone.
          if (i === 0) expect(view.state.doc.toString()).not.toMatch(/<!--fmt \w{4} align=/);
        }
        return (performance.now() - start) / 8;
      };
      pair();
      parseOnce(view.state.doc.toString());
      const attempt = (): Held =>
        againstParse(pair, () => view.state.doc.toString(), COLUMN_PARSES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: alignment, Track Changes ${tracking ? 'on' : 'off'}: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, `Track Changes ${tracking ? 'on' : 'off'}`).toBeLessThan(result.limit);
    }
  }, 600_000);
});

// The keystroke in the same cell while an alignment change is pending in the table, as the format writes
// it (`tableEdit`): a point mark at the end of the header's last cell (#281). The tracked layer finds the
// change and draws its bar and underline on every update, and an edit in any cell is read against the
// whole table while one is pending; it must cost what a keystroke costs on main (twice it, as the table's
// own does). A timing test.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a keystroke in a table with an alignment change pending',
  () => {
    it('costs at most 2.5 times what main’s build costs, in a cell of a 300-row table', () => {
      const plain = longDocument({ table: true }).doc;
      // Bo's change, written by the format.
      const table = readTables(plain, parse(plain))[0]!.from;
      const doc = applyChanges(
        plain,
        tableEdit(
          plain,
          { kind: 'align', table, cols: [1], align: 'center' },
          {
            author: { handle: 'bo', name: 'Bo Chen' },
            time: '2026-11-01T10:00Z',
          },
        ).changes,
      );
      expect(doc).toMatch(/\| Owner<!--fmt \w+ align=/);
      for (const tracking of [true, false]) {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, { doc, author: ada, tracking });
        open.push(editor);
        const { view } = editor;
        forceParsing(view, view.state.doc.length, 10_000);
        const text = view.state.doc.toString();
        const at = text.indexOf('item 150 |') + 'item 150 | 150 | place 150 | the'.length;
        time(editor, at, 'type');
        const label = `Track Changes ${tracking ? 'on' : 'off'}, cell, type`;
        if (record) continue;
        const main = TABLE_MAIN[label];
        expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
        const attempt = () =>
          againstMain(() => time(editor, at, 'type'), main!, TABLE_CALIBRATION, TABLE_KEY_TIMES);
        const result = held(attempt(), attempt);
        console.log(
          `cost: alignment pending, ${label}: main ${((result.limit - 1) / TABLE_KEY_TIMES).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
        );
        expect(result.ours, label).toBeLessThan(result.limit);
      }
    }, 600_000);
  },
);

// The keystroke at the end of the header's last cell, where the point mark of an alignment change stands
// and another pending change ends the text in front of it (#281): it lands after that change and in front
// of the mark, and the format walks the orders in which the changes of that cell can be decided, as it
// does for an edit in no other cell, to see that the mark is read where it stands in each
// (`assertPointHolds`). It is held to what the other keystrokes with something pending are: 2.5 times
// main's (`TABLE_KEY_TIMES`). A timing test.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a keystroke at the end of the header’s last cell with an alignment change pending',
  () => {
    it('costs at most 2.5 times what main’s build costs, in a 300-row table', () => {
      const plain = longDocument({ table: true }).doc;
      const bo = { author: { handle: 'bo', name: 'Bo Chen' }, time: '2026-11-01T10:00Z' };
      // Bo's alignment change, written by the format, and his insertion in front of its mark.
      const table = readTables(plain, parse(plain))[0]!.from;
      const aligned = applyChanges(
        plain,
        tableEdit(plain, { kind: 'align', table, cols: [1], align: 'center' }, bo).changes,
      );
      const end = readTables(aligned, parse(aligned))[0]!.rows[0]!.cells.at(-1)!.textTo;
      const doc = applyChanges(
        aligned,
        trackedEdit(aligned, { from: end, to: end, insert: '!' }, bo),
      );
      expect(doc).toMatch(/\| Owner<!--ins \w{4}-->!<!--\/\w{4}--><!--fmt \w{4} align=/);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking: true });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const at = tablesOf(view.state)[0]!.rows[0]!.cells.at(-1)!.textTo;
      // One keystroke by hand: it stands in front of the mark, after the insertion.
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
      expect(view.state.sliceDoc(at, at + 60)).toMatch(
        /^<!--ins \w{4}-->x<!--\/\w{4}--><!--fmt \w{4} align=/,
      );
      press(view, 'Backspace');
      time(editor, at, 'type');
      const label = 'Track Changes on, cell, type';
      if (record) return;
      const main = TABLE_MAIN[label];
      expect(main, `${label}: main's number is recorded`).toBeTypeOf('number');
      const attempt = () =>
        againstMain(() => time(editor, at, 'type'), main!, TABLE_CALIBRATION, TABLE_KEY_TIMES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: alignment pending, last header cell, ${label}: main ${((result.limit - 1) / TABLE_KEY_TIMES).toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, label).toBeLessThan(result.limit);
    }, 600_000);
  },
);

// A tracked key in a hand-wrapped paragraph of 200 lines, in a file that has a table somewhere (so
// a pipe is in the text): the format asks whether a table row can be pipe-less here, and must answer
// from the paragraph and not from every table of the file. At most twice the same key in the same
// paragraph in a file with no pipe at all (plus a millisecond).
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a tracked key in a long paragraph',
  () => {
    it('is not more for a file that has a pipe', () => {
      const paragraph = Array.from({ length: 200 }, (_, n) => `${WORDS} line ${n}`).join('\n');
      const table = '| a | b |\n| - | - |\n| 1 | 2 |';
      const bare = `${paragraph}\n\nAfter.\n`;
      const piped = `${table}\n\n${paragraph}\n\nAfter.\n`;
      const measure = (doc: string) => {
        const parent = document.createElement('div');
        document.body.append(parent);
        const editor = createEditor(parent, { doc, author: ada, tracking: true });
        open.push(editor);
        const at = editor.view.state.doc.toString().indexOf('line 100') + 'line 100'.length;
        time(editor, at, 'type');
        const runs: number[] = [];
        for (let i = 0; i < 7; i++) runs.push(time(editor, at, 'type'));
        return median(runs);
      };
      const attempt = (): Held => {
        const without = measure(bare);
        return { ours: measure(piped), limit: 2 * without + 1 };
      };
      const result = held(attempt(), attempt);
      console.log(
        `cost: 200-line paragraph, tracked key: no pipe ${((result.limit - 1) / 2).toFixed(2)} ms, a pipe ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours).toBeLessThan(result.limit);
    }, 120_000);
  },
);

// Tab on an item of a list under review, in a list numbered 1, 2, 3 and in a bulleted one, with 20
// pending changes in the items below it (format §2.6, rule 6): a numbered item with a number other
// than 1 reads the lines above it, and the marks of the items below must not be tried for it, nor
// read again once for each of them. At most 3.2 times the bulleted list's time (plus a
// millisecond): over the 13 full runs from 2026-11-30 to 2026-12-03 CI's runners read it at a median
// of 1.88 times and at most 2.73 (12 of them at most 2.30): the bound is about a sixth over the
// worst, which leaves that run at 0.83 of it, under #432's 0.85, and a numbered Tab 1.7 times slower
// than on the median run fails it. (Before, three times: 0.88 of it at worst, and 1.6 times slower
// failed. The 16 runs to 2026-11-30 read a median of 1.85, at most 2.17.) A numbered Tab that read
// the marks below again for each of them would cost many times the bound.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of Tab in a numbered list', () => {
  it('is at most 3.2 times what it is in a bulleted list, with 20 pending changes below', () => {
    const ids = Array.from(
      { length: 20 },
      (_, i) => `k${'bcdfghjkmnpqrstvwxz'[i % 19]}${'ab'[Math.floor(i / 19)]}x9`,
    );
    const list = (numbered: boolean) => {
      const rows = [
        numbered ? '1. one' : '- one',
        numbered ? '2. two' : '- two',
        ...ids.map(
          (id, i) =>
            `${numbered ? `${i + 3}.` : '-'} item ${i} <!--ins ${id}-->new <!--/${id}-->words`,
        ),
      ];
      const marks = ids.map((id) => `  ${id}: {by: bo, at: 2026-10-13T22:30Z}\n`).join('');
      return `${rows.join('\n')}\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\n  ada: {name: Ada}\nmarks:\n${marks}-->\n`;
    };
    const tab = (text: string) => {
      const at = text.indexOf('two');
      const start = performance.now();
      trackedFormat(
        text,
        { from: at, to: at },
        { kind: 'indent', by: 1 },
        {
          author: ada,
          time: '2026-10-31T09:00Z',
          random: (n) => crypto.getRandomValues(new Uint8Array(n)),
        },
      );
      return performance.now() - start;
    };
    const measure = (text: string) => {
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) runs.push(tab(text));
      return median(runs);
    };
    // The numbered list and the bulleted one take turns, five of each, so that a runner slowed for
    // a few seconds slows both (#432); each is the median of its turns.
    const attempt = (): Held => {
      const [numbered, bulleted] = [list(true), list(false)];
      measure(numbered);
      measure(bulleted);
      const ours: number[] = [];
      const yardstick: number[] = [];
      for (let turn = 0; turn < 5; turn++) {
        ours.push(measure(numbered));
        yardstick.push(measure(bulleted));
      }
      return { ours: median(ours), limit: 3.2 * median(yardstick) + 1 };
    };
    const result = held(attempt(), attempt);
    console.log(
      `cost: Tab with 20 changes below: bulleted ${((result.limit - 1) / 3.2).toFixed(2)} ms, numbered ${result.ours.toFixed(2)} ms`,
    );
    expect(result.ours).toBeLessThan(result.limit);
  }, 120_000);
});

// A tracked deletion of a word, which writes a deletion's marker, in a pandoc file of about 150 KB
// with 200 of Bo's marks and a grid table at its start (#2289): the check that a replacement beside
// a grid table takes no other person's change in reads only the blocks around the write, and only for
// a write that holds old text, so a key far from the table costs what it costs in the same file with
// the table's rules written as text without `+-`, where the check returns at once. Held to 1.5 times
// that, plus a millisecond, the two timed in turns (#432): on a development Mac under load it read
// 1.05 to 1.11 times (the table costs the writer's other §9.7 checks a little too), and a check that
// read every line of the file, and its original view, for every key would cost many times that.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a key in a file with a grid table',
  () => {
    it('is at most 1.5 times the same key with no grid table', () => {
      const table = [
        '+---------+---------+',
        '| Fruit   | Notes   |',
        '+=========+=========+',
        '| Pears   | soft    |',
        '+---------+---------+',
      ].join('\n');
      const body = documentOf(150_000, 200);
      const files = {
        grid: `${table}\n\n${body}`,
        none: `${table.replaceAll('-', '~').replaceAll('+', '*')}\n\n${body}`,
      };
      const key = (text: string) => {
        const at = text.lastIndexOf(' lazy ') + 1;
        const start = performance.now();
        trackedEdit(
          text,
          { from: at, to: at + 4, insert: '' },
          {
            author: ada,
            time: '2026-10-31T09:00Z',
            dialect: 'pandoc',
            random: (n) => crypto.getRandomValues(new Uint8Array(n)),
          },
        );
        return performance.now() - start;
      };
      const measure = (text: string) => {
        const runs: number[] = [];
        for (let i = 0; i < 5; i++) runs.push(key(text));
        return median(runs);
      };
      const attempt = (): Held => {
        measure(files.grid);
        measure(files.none);
        const ours: number[] = [];
        const yardstick: number[] = [];
        for (let turn = 0; turn < 5; turn++) {
          ours.push(measure(files.grid));
          yardstick.push(measure(files.none));
        }
        return { ours: median(ours), limit: 1.5 * median(yardstick) + 1 };
      };
      const result = held(attempt(), attempt);
      console.log(
        `cost: a deletion far from a grid table: none ${((result.limit - 1) / 1.5).toFixed(2)} ms, a table ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours).toBeLessThan(result.limit);
    }, 120_000);
  },
);

// A typed letter and Backspace in the middle of a fenced code block of 200 lines, in a document with
// paragraphs around it (Stage 6, format rule 9). With Track Changes on the first key replaces the
// block whole, and the keys after it edit the newest code, which the block's own pending substitution
// holds. With Track Changes off the pair is held to what the long-document tests hold an update to:
// twice the document's markdown parse and two milliseconds for noise (as in
// `preview/long-document.test.ts`); on CI it stands at 0.44 of that bound on a median run and 0.73
// at worst (41 runs). With Track Changes on it was held to the same, and CI failed it once, 6.35 ms
// against 5.99: there a key costs 2.6 times the parse (the median of 41 runs), so the best of its
// up to three attempts stood at 0.86 of that bound on a median run. A parse is not the same work
// as a key: over those runs the key in code varied by 19 % against the parse, and by 11 % against a
// key in a paragraph. So with Track Changes on the pair is held to a pair of keys in a paragraph of
// the same document, plus a millisecond, the two timed in turns so that a runner slowed for a few
// seconds slows both: the code key costs 0.58 of a paragraph key (0.54 to 0.73 in 20 attempts in
// CI's own load, 0.60 alone on a runner, 0.53 on a development Mac). It costs more now: from
// 2026-11-16 to 2026-12-01 the code key's own work grew by a third (in CPU time on a development
// Mac, 3.0 to 4.1 ms, at 0.54 to 0.66 of a paragraph key), spread over the features of those weeks
// (more of CodeMirror's work for each transaction, the change bars, the wrap caret, the indented
// code check), with no one change to blame (#1991). Over the 13 full runs from 2026-11-30 to
// 2026-12-03 CI's runners read it at a median of 0.83 paragraph keys and at most 1.04, so it is held
// to 1.2 paragraph keys plus a millisecond, about a sixth over the worst, which leaves that run at
// 0.79 of it, under #432's 0.85: a code key 1.6 times slower than on CI's median run fails it.
// Only CI shows that: a development Mac reads the code key at 0.54 to 0.67 paragraph keys, so there
// a code key twice as slow still passes. Timing tests: they run with REDLINES_COST set, and a run
// over the bound is timed twice more, each time with its yardstick, before it fails.

function codeDocument(lines = 200): string {
  const paragraph = (n: number) => `${WORDS} ${n}, with *emphasis* and more.`;
  const code = Array.from(
    { length: lines },
    (_, n) => `  const value${n} = compute(${n}, 'text ${n}'); // line ${n}`,
  );
  return [
    ...Array.from({ length: 6 }, (_, n) => paragraph(n)),
    ['```ts', ...code, '```'].join('\n'),
    ...Array.from({ length: 6 }, (_, n) => paragraph(n + 6)),
  ].join('\n\n');
}

describe.skipIf(!process.env['REDLINES_COST'])('the cost of a keystroke in code', () => {
  const doc = codeDocument();

  /** Milliseconds per typed letter and Backspace in the middle of the code. `fresh`: the file is
   * the one it started from before each pair, so that the letter is the first key in the block. */
  function codeTime(editor: Editor, fresh: boolean): number {
    const { view } = editor;
    const rounds = fresh ? 10 : ROUNDS;
    let total = 0;
    for (let i = 0; i < rounds; i++) {
      // The file as it started (a reload keeps Track Changes on, as `setDoc` does not).
      if (fresh) editor.reloadDoc(doc);
      // The last one: a substitution's payload, in its marker, has the line too.
      const at = view.state.doc.toString().lastIndexOf('line 100') + 'line 1'.length;
      view.dispatch({ selection: EditorSelection.cursor(at) });
      const start = performance.now();
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
      press(view, 'Backspace');
      total += performance.now() - start;
    }
    return total / rounds;
  }

  /** Milliseconds per typed letter and Backspace in a paragraph near the top of the file, as the
   * file stands: what a key costs where there is no code. */
  function paragraphTime(editor: Editor): number {
    const { view } = editor;
    let total = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const at = view.state.doc.toString().indexOf('quick brown', 100) + 'quick '.length;
      view.dispatch({ selection: EditorSelection.cursor(at) });
      const start = performance.now();
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
      press(view, 'Backspace');
      total += performance.now() - start;
    }
    return total / ROUNDS;
  }

  function codeEditor(tracking: boolean): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author: ada, tracking });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    expect(editor.view.state.doc.toString()).toContain('line 100');
    return editor;
  }

  it('is at most 1.2 keys in a paragraph of the same document, plus 1 ms: Track Changes on, with the substitution made', () => {
    const editor = codeEditor(true);
    // The case with the substitution made starts with the first key made.
    codeTime(editor, true);
    codeTime(editor, false);
    paragraphTime(editor);
    // The code key and the paragraph key take turns, so that a runner slowed for a few seconds
    // slows both; each is the median of its turns.
    const attempt = (): Held => {
      const code: number[] = [];
      const paragraph: number[] = [];
      for (let turn = 0; turn < 7; turn++) {
        code.push(codeTime(editor, false));
        paragraph.push(paragraphTime(editor));
      }
      return { ours: median(code), limit: 1.2 * median(paragraph) + 1 };
    };
    const result = held(attempt(), attempt);
    console.log(
      `cost: code, Track Changes on, with the substitution made: bound ${result.limit.toFixed(2)} ms (1.2 paragraph keys plus 1), now ${result.ours.toFixed(2)} ms`,
    );
    const marks = (editor.view.state.doc.toString().match(/<!--sub /g) ?? []).length;
    expect(marks, 'one substitution for the block').toBe(1);
    expect(result.ours, 'Track Changes on, with the substitution made').toBeLessThan(result.limit);
  }, 120_000);

  it('is at most twice the document’s parse plus 2 ms: Track Changes off', () => {
    const editor = codeEditor(false);
    codeTime(editor, false);
    parseTime(doc);
    const attempt = (): Held =>
      againstParse(
        () => codeTime(editor, false),
        () => doc,
        2,
      );
    const result = held(attempt(), attempt);
    console.log(
      `cost: code, Track Changes off: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
    );
    expect(result.ours, 'Track Changes off').toBeLessThan(result.limit);
  }, 120_000);
});

describe.skipIf(!process.env['REDLINES_COST'])('the cost of the first key in code', () => {
  /** Milliseconds per typed letter and Backspace, the file as it started before each pair: in the
   * middle of the code (`where` finds it), or in a paragraph. */
  function pair(editor: Editor, doc: string, find: (text: string) => number): number {
    const { view } = editor;
    let total = 0;
    const rounds = 10;
    for (let i = 0; i < rounds; i++) {
      editor.reloadDoc(doc);
      const at = find(view.state.doc.toString());
      view.dispatch({ selection: EditorSelection.cursor(at) });
      const start = performance.now();
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
      press(view, 'Backspace');
      total += performance.now() - start;
    }
    return total / rounds;
  }

  it.each([200, 2000])(
    'is at most four keys in a paragraph of the same document, plus 1 ms: %i lines',
    (lines) => {
      const doc = codeDocument(lines);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking: true });
      open.push(editor);
      forceParsing(editor.view, editor.view.state.doc.length, 10_000);
      const inCode = (text: string) => text.lastIndexOf('line 100') + 'line 1'.length;
      const inParagraph = (text: string) => text.indexOf('quick brown', 100) + 'quick '.length;
      pair(editor, doc, inCode);
      pair(editor, doc, inParagraph);
      // The paragraph key is timed beside the code key, so that a slow moment slows both; the median
      // of 11 turns, since 2000 lines stood 2% over its bound with 7 on a push run of main (#1114).
      const attempt = (): Held => {
        const code: number[] = [];
        const paragraph: number[] = [];
        for (let i = 0; i < 11; i++) {
          code.push(pair(editor, doc, inCode));
          paragraph.push(pair(editor, doc, inParagraph));
        }
        // CI's runners measured 1.99, 2.18 and 2.52 times a paragraph key at 2000 lines on one day
        // (2026-11-18), and this Mac 1.8 on the same commits: the spread is the runner's. Over the 16
        // full runs from 2026-11-18 to 2026-11-30 they measured 2.0 to 3.0 times, at a median of 2.3, so
        // that three sat on the worst reading (#432); the bound sits a quarter over it (#1150). A key
        // that read the whole code block again would cost many times the bound.
        return { ours: median(code), limit: 4 * median(paragraph) + 1 };
      };
      const result = held(attempt(), attempt);
      console.log(
        `cost: first key in code, ${lines} lines: bound ${result.limit.toFixed(2)} ms (four paragraph keys plus 1), now ${result.ours.toFixed(2)} ms`,
      );
      pair(editor, doc, inCode);
      expect(editor.view.state.doc.toString()).toContain('<!--sub ');
      expect(result.ours, `${lines} lines`).toBeLessThan(result.limit);
    },
    300_000,
  );
});

// ⌘B over the 300 cells of a column of the 300-row table, Track Changes on (format §3.7, "Cells
// apart"; issue #267): each cell is checked against its own marks, and the table is read once. The
// whole column may cost at most 45 times one cell's bold, plus 5 ms, timed beside it (a check of
// the whole table for each cell would cost 300 times). Over the 13 full runs from 2026-11-30 to
// 2026-12-03 CI's runners read it at a median of 29.5 times and at most 38 (0.95 of the bound before,
// 40 times): the bound is about a sixth over the worst, which leaves that run at 0.84 of it, under
// #432's 0.85, and a column 1.5 times slower than on the median run fails it. A timing test: it
// runs with REDLINES_COST set, and a run over the bound is timed twice more, each time with its
// yardstick, before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of ⌘B over a column of cells', () => {
  it('costs at most 45 times one cell’s bold, plus 5 ms, in the 300-row table', () => {
    const { doc } = longDocument({ table: true });
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author: ada, tracking: true });
    open.push(editor);
    createFormatting(editor, { author: ada, notice: () => {} });
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 60_000);
    const text = view.state.doc.toString();
    const first = text.indexOf('Item |');
    const last = text.indexOf('item 299 |') + 'item 299'.length;
    const one = text.indexOf('item 150 |');
    /** ⌘B over the text from `anchor` to `head`, in milliseconds; then Undo, which is not timed. */
    const bold = (anchor: number, head: number): number => {
      view.dispatch({ selection: { anchor, head } });
      const start = performance.now();
      const ran = editor.commands.run('format.bold');
      const took = performance.now() - start;
      expect(ran).toBe(true);
      expect(undo(view)).toBe(true);
      expect(view.state.doc.toString()).toBe(text);
      return took;
    };
    const measure = (anchor: number, head: number, rounds: number) => {
      bold(anchor, head);
      const runs: number[] = [];
      for (let i = 0; i < rounds; i++) runs.push(bold(anchor, head));
      return median(runs);
    };
    const attempt = (): Held => {
      const cell = measure(one, one + 'item 150'.length, 9);
      return { ours: measure(first, last, 3), limit: 45 * cell + 5 };
    };
    const result = held(attempt(), attempt);
    console.log(
      `cost: ⌘B over 300 cells: bound ${result.limit.toFixed(2)} ms (45 times one cell's ${((result.limit - 5) / 45).toFixed(2)} ms plus 5), now ${result.ours.toFixed(2)} ms`,
    );
    expect(result.ours).toBeLessThan(result.limit);
  }, 600_000);
});

// The first keystroke that widens (format §3.12): it finds the unit, writes the replacement and runs
// the gate (the views, the shape of the lists, and the two decisions of the replacement), so it
// costs more than a fine keystroke, once: the keystrokes after it edit the replacement's new text
// in place. It is held to a few times what a fine keystroke costs in the same process, at both
// sizes with 200 pending changes, and to a ceiling that the machine's calibration scales. (Measured
// at 12 ms and 16 ms against 3.5 ms and 6.7 ms for the fine keystroke, on a development Mac.)
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of the first keystroke that widens',
  () => {
    it.each([
      ['16 KB', 16_000],
      ['150 KB', 150_000],
    ] as const)(
      'costs at most five times a fine keystroke, on %s with 200 marks',
      (size, bytes) => {
        const doc = documentOf(bytes, 200);
        const view = parse(doc);
        expect(view.marks.length).toBe(200);
        const text = doc
          .slice(0, view.ledgerRange!.from)
          .replace(/<!--\/?[a-z]+ ?[a-z0-9]{0,4}-->/g, '');
        const at = text.indexOf('brown fox', text.length >> 1) + 'brown '.length;
        const ctx = () => ({ author: ada, time: '2026-10-31T09:00Z' });
        const run = (make: () => unknown) => {
          make();
          const runs: number[] = [];
          for (let i = 0; i < 7; i++) {
            const start = performance.now();
            make();
            runs.push(performance.now() - start);
          }
          return median(runs);
        };
        const edit = { from: at, to: at, insert: 'x' };
        const scale = record ? 1 : calibrate() / CALIBRATION;
        const fine = run(() => trackedEdit(doc, edit, ctx()));
        const wide = run(() => widen(doc, [edit], ctx()));
        console.log(
          `cost: widening, ${size}: fine ${fine.toFixed(2)} ms, widening ${wide.toFixed(2)} ms`,
        );
        if (record) return;
        expect(wide, `${size}: against a fine keystroke`).toBeLessThan(5 * fine + 5 * scale);
        expect(wide, `${size}: ceiling`).toBeLessThan(100 * scale);
      },
      120_000,
    );
  },
);

// ⌫ over a selected column of a 300-row table (#456): the first press clears the text of 301 cells,
// which Track Changes writes as 301 deletion marks. They are written in one pass, with the per-cell
// checks of format §3.7 made once, so the tracked press costs the same order as the plain one (about
// 15 times as much, 2.3 s, when each was planned and read on its own). The bound is 4 times the press
// with Track Changes off, timed in the same attempt, and two milliseconds for noise. A timing test: it
// runs with REDLINES_COST set, and a run over the bound is timed twice more before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of ⌫ over a 300-row column', () => {
  it('costs at most 4 times the plain press, with Track Changes on', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `| r${i} | s${i} | t${i} |`);
    const doc = `| a | b | c |\n| - | - | - |\n${rows.join('\n')}\n`;
    const press = (tracking: boolean) => {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      view.dispatch({
        selection: { anchor: doc.indexOf('| b |') + 2, head: doc.indexOf('s299') + 4 },
      });
      const start = performance.now();
      runScopeHandlers(
        view,
        new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
        'editor',
      );
      const took = performance.now() - start;
      expect(editor.getDoc()).not.toBe(doc);
      editor.destroy();
      return took;
    };
    press(true);
    const attempt = (): Held => {
      const plain = median([press(false), press(false), press(false)]);
      return { ours: median([press(true), press(true), press(true)]), limit: 4 * plain + 2 };
    };
    const result = held(attempt(), attempt);
    console.log(
      `cost: ⌫ over a column, Track Changes on: bound ${result.limit.toFixed(0)} ms, now ${result.ours.toFixed(0)} ms`,
    );
    expect(result.ours).toBeLessThan(result.limit);
  }, 600_000);
});

/**
 * A document that is one long quote (#1904): 300 groups of a paragraph, a list and a quote in the
 * quote, about 2400 lines; or, `quoted` false, the same blocks with no quote around them.
 */
function quoteDocument(quoted: boolean): string {
  const groups = Array.from({ length: 300 }, (_, n) =>
    [
      `${WORDS} ${n}, with *emphasis* and more.`,
      '',
      `- an item ${n}`,
      `- another item ${n}`,
      '',
      `> ${WORDS} in the quote ${n},`,
      `> its second line.`,
    ].join('\n'),
  );
  const text = `${groups.join('\n\n')}\n\nThe end.`;
  return quoted
    ? text
        .split('\n')
        .map((line) => (line === '' ? '>' : `> ${line}`))
        .join('\n')
    : text;
}

describe.skipIf(!process.env['REDLINES_COST'])('the cost of a keystroke in a long quote', () => {
  /** Milliseconds per typed letter and Backspace at the end of the document's last paragraph. */
  function lastTime(editor: Editor): number {
    const { view } = editor;
    let total = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const at = view.state.doc.toString().lastIndexOf('The end') + 'The end'.length;
      view.dispatch({ selection: EditorSelection.cursor(at) });
      const start = performance.now();
      view.dispatch({
        changes: { from: at, insert: 'x' },
        selection: EditorSelection.cursor(at + 1),
        userEvent: 'input.type',
      });
      press(view, 'Backspace');
      total += performance.now() - start;
    }
    return total / ROUNDS;
  }

  function quoteEditor(quoted: boolean): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const doc = quoteDocument(quoted);
    const editor = createEditor(parent, { doc, author: ada, tracking: false });
    open.push(editor);
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    return editor;
  }

  // A key here measured 1.96 to 2.36 parses before #1904's quotes in quotes (`epic/1899` at
  // 88e489101, on the dev Mac at a load of 19, four runs) and 2.11 to 2.27 after: the bound is three
  // parses, a quarter over the most before, which catches work that grows with the quote's lines.
  it('is at most three times the document’s parse plus 2 ms, Track Changes off', () => {
    const inside = quoteEditor(true);
    const doc = quoteDocument(true);
    lastTime(inside);
    parseTime(doc);
    const attempt = (): Held =>
      againstParse(
        () => lastTime(inside),
        () => doc,
        3,
      );
    const result = held(attempt(), attempt);
    console.log(
      `cost: a key in a long quote: bound ${result.limit.toFixed(2)} ms (three parses, plus 2), now ${result.ours.toFixed(2)} ms`,
    );
    expect(result.ours, 'in a long quote').toBeLessThan(result.limit);
  }, 120_000);
});

// An image with text right after it on its line, given a size that parts its paragraph, with Track
// Changes on (#2105): the format checks the write it would make by reading the file with micromark,
// and that read takes the paragraphs the edit is in, not the whole file. It read the whole file
// twice over, since a new split counted as a mark that runs across the end of every stretch, and a
// ledger written for the first time as a change at the end of the body: 520 ms in this 150 KB file
// (23 parses) and about 4 s in 1 MB on the dev Mac at a load of 12, against 45 ms (2 parses) now.
// Through the format's writer and an agent's `str_replace`, in a file with a ledger and one
// without, it is held to five times the document's parse, plus 2 ms: over twice what it measured,
// and a fifth of the whole-file read. A timing test: it runs with REDLINES_COST set, and a run over
// the bound is timed twice more, each time with the parse, before it fails.
const LONE_TAG_PARSES = 5;

describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of sizing an image with text after it',
  () => {
    it('is at most five times the document’s parse plus 2 ms, in 150 KB', () => {
      const image = '![a](b.png)';
      const tag = '<img src="b.png" alt="a" width="360">';
      const marked = documentOf(150_000, 200);
      const middle = marked.indexOf('\n\n', marked.length >> 1) + 2;
      const withLedger = `${marked.slice(0, middle)}${image}more\n\n${marked.slice(middle)}`;
      const body = withLedger.slice(0, withLedger.indexOf('<!-- redlines'));
      const plain = body.replace(/<!--\/?ins [a-z0-9]+-->|<!--\/[a-z0-9]+-->/g, '');
      for (const doc of [withLedger, plain]) {
        const at = doc.indexOf(image);
        const sized = () => {
          const start = performance.now();
          trackedEdits(doc, [{ from: at, to: at + image.length, insert: `${tag}\n\n` }], {
            author: ada,
            time: '2026-12-21T10:00Z',
          });
          return performance.now() - start;
        };
        const asked = () => {
          const start = performance.now();
          suggestReplaceAsOne(doc, `${image}more`, `${tag}\n\nmore`, {
            author: ada,
            time: '2026-12-21T10:00Z',
          });
          return performance.now() - start;
        };
        for (const [label, timing] of [
          ['the format’s writer', sized],
          ['an agent’s str_replace', asked],
        ] as const) {
          const which = `${label}, ${doc === plain ? 'no ledger' : 'a ledger'}`;
          timing();
          const attempt = (): Held => againstParse(timing, () => doc, LONE_TAG_PARSES);
          const result = held(attempt(), attempt);
          console.log(
            `cost: sizing an image with text after it, ${which}: bound ${result.limit.toFixed(2)} ms (five parses, plus 2), now ${result.ours.toFixed(2)} ms`,
          );
          expect(result.ours, which).toBeLessThan(result.limit);
        }
      }
    }, 600_000);

    // In a list item (#2204's review): the paragraphs a 2-space continuation or a nested item is
    // in are read from the item's own line, not the whole file, which they were at the Epic (4.2-4.3
    // s in 1 MB) and twice over with the first guard (11.4 s).
    for (const [where, before] of [
      ['a loose item’s second paragraph', '- item one\n\n  '],
      ['a nested item', '- item one\n\n  - '],
    ] as const) {
      for (const size of [150_000, 1_000_000]) {
        it(`in ${where}, in ${size / 1000} KB: at most five times the parse plus 2 ms`, () => {
          const image = '![a](b.png)';
          const tag = '<img src="b.png" alt="a" width="360">';
          const marked = documentOf(size, 200);
          const middle = marked.indexOf('\n\n', marked.length >> 1) + 2;
          const doc = `${marked.slice(0, middle)}${before}${image}more\n\n${marked.slice(middle)}`;
          const at = doc.indexOf(image);
          const sized = () => {
            const start = performance.now();
            trackedEdits(doc, [{ from: at, to: at + image.length, insert: `${tag}\n\n` }], {
              author: ada,
              time: '2026-12-21T10:00Z',
            });
            return performance.now() - start;
          };
          sized();
          const attempt = (): Held => againstParse(sized, () => doc, LONE_TAG_PARSES);
          const result = held(attempt(), attempt);
          console.log(
            `cost: sizing an image with text after it in ${where}, ${size / 1000} KB: bound ${result.limit.toFixed(2)} ms (five parses, plus 2), now ${result.ours.toFixed(2)} ms`,
          );
          expect(result.ours).toBeLessThan(result.limit);
        }, 600_000);
      }
    }
  },
);

// Return inside the new text of one's own pending substitution, 10 KB of it, in 1 MB (#2031's
// review, minor 3): the split the writers make is kept as they make it, before the substitution is
// rejected and two newest views read to see whether the edit gives its old text back. It is held
// to one parse of the document plus 2 ms, which a micromark read of the whole file would not pass:
// a guard against such a read, which the order before #2204 passes too (it read none either).
const RETURN_IN_OWN_SUB_PARSES = 1;

describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of Return in one’s own substitution',
  () => {
    it('is at most the document’s parse plus 2 ms, in 1 MB', () => {
      const marked = documentOf(1_000_000, 200);
      const middle = marked.indexOf('\n\n', marked.length >> 1) + 2;
      const fresh = `${WORDS} `.repeat(Math.ceil(10_000 / (WORDS.length + 1))).trimEnd();
      const sub = `<!--sub q7v3 old words-->${fresh}<!--/q7v3-->`;
      const doc = `${marked.slice(0, middle)}${sub}\n\n${marked.slice(middle)}`.replace(
        'marks:\n',
        'marks:\n  q7v3: {by: ada, at: 2026-12-21T10:00Z}\n',
      );
      const at = doc.indexOf(fresh) + (fresh.length >> 1);
      const key = () => {
        const start = performance.now();
        trackedEdits(doc, [{ from: at, to: at, insert: '\n\n' }], {
          author: ada,
          time: '2026-12-21T10:00Z',
        });
        return performance.now() - start;
      };
      key();
      const attempt = (): Held => againstParse(key, () => doc, RETURN_IN_OWN_SUB_PARSES);
      const result = held(attempt(), attempt);
      console.log(
        `cost: Return in one’s own substitution in 1 MB: bound ${result.limit.toFixed(2)} ms (one parse, plus 2), now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours).toBeLessThan(result.limit);
    }, 600_000);
  },
);

// A letter typed in a paragraph of a 1 MB file with a callout elsewhere in it (#2018): the callout's
// own path (⇧↩ at the start of its text opens a paragraph whose first letter with Track Changes on
// is written as a replacement of the head's paragraph, which reads the whole file) is no part of
// typing anywhere else. Held to the same letter in the same file without the callout, Track Changes
// on and off: at most 1.2 times it, plus 1 ms. A timing test: it runs with REDLINES_COST set, and a
// run over the bound is timed twice more before it fails.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of a keystroke in a 1 MB file with a callout elsewhere',
  () => {
    const CALLOUT = '> [!NOTE]\n> A callout, with its text under its head.';
    const PLAIN = 'A paragraph, as long as the callout is, and no callout of any kind';

    function calloutFile(callout: boolean): string {
      const doc = documentOf(1_000_000, 200);
      const middle = doc.indexOf('\n\n', doc.length >> 1) + 2;
      return `${doc.slice(0, middle)}${callout ? CALLOUT : PLAIN}\n\n${doc.slice(middle)}`;
    }

    function editorOf(callout: boolean, tracking: boolean): Editor {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc: calloutFile(callout), author: ada, tracking });
      open.push(editor);
      forceParsing(editor.view, editor.view.state.doc.length, 10_000);
      return editor;
    }

    /** Milliseconds per typed letter and Backspace, in a paragraph near the file's start. */
    function letterTime(editor: Editor): number {
      const { view } = editor;
      const at = view.state.doc.toString().indexOf(' 25, with') + 1;
      let total = 0;
      for (let i = 0; i < ROUNDS; i++) {
        view.dispatch({ selection: EditorSelection.cursor(at) });
        const start = performance.now();
        view.dispatch({
          changes: { from: at, insert: 'x' },
          selection: EditorSelection.cursor(at + 1),
          userEvent: 'input.type',
        });
        press(view, 'Backspace');
        total += performance.now() - start;
      }
      return total / ROUNDS;
    }

    for (const tracking of [true, false]) {
      it(`is at most 1.2 times the same file's without it, plus 1 ms, Track Changes ${tracking ? 'on' : 'off'}`, () => {
        const withIt = editorOf(true, tracking);
        const without = editorOf(false, tracking);
        letterTime(withIt);
        letterTime(without);
        const attempt = (): Held => {
          const ours: number[] = [];
          const theirs: number[] = [];
          for (let turn = 0; turn < 5; turn++) {
            ours.push(letterTime(withIt));
            theirs.push(letterTime(without));
          }
          return { ours: median(ours), limit: 1.2 * median(theirs) + 1 };
        };
        const result = held(attempt(), attempt);
        console.log(
          `cost: a key in 1 MB with a callout elsewhere, Track Changes ${tracking ? 'on' : 'off'}: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
        );
        expect(result.ours).toBeLessThan(result.limit);
      }, 600_000);
    }
  },
);

// The keys in the paragraph ⇧↩ opens at the start of a callout's text, in a 1 MB file (#2176): with
// Track Changes on, a letter there is written as a replacement of the head's paragraph, in the
// callout's stretch of the file and mapped back, and while the paragraph is open the preview is
// drawn again round it only. Each is held to a letter typed in a plain paragraph of the same file,
// as the keys were before #2148 measured against it: ⇧↩ at most 3.2 times it (twice its 1.6), the
// first letter at most 2.1 times the first letter there (twice its 1.05), and the letters after it
// as any letter is, at most 1.2 times it, each plus 1 ms. Track Changes on and off, and on in a file
// with no ledger yet, whose first tracked letter adds one (#2183). A timing test: it runs with
// REDLINES_COST set, and a run over the bound is timed twice more before it fails.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of the keys in a paragraph opened in a callout, in a 1 MB file',
  () => {
    const CALLOUT = '> [!NOTE]\n> apples and pears, the callout’s text';
    const LATER = 4;

    function editorOf(tracking: boolean, ledger: boolean): Editor {
      const marked = documentOf(1_000_000, ledger ? 200 : 0);
      const doc = ledger ? marked : `${marked.slice(0, marked.indexOf('\n\n<!-- redlines'))}\n`;
      const middle = doc.indexOf('\n\n', doc.length >> 1) + 2;
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc: `${doc.slice(0, middle)}${CALLOUT}\n\n${doc.slice(middle)}`,
        author: ada,
        tracking,
      });
      open.push(editor);
      forceParsing(editor.view, editor.view.state.doc.length, 10_000);
      return editor;
    }

    /** The document as it was, by undoing what a round did (untimed). */
    function restore(view: EditorView, doc: string): void {
      for (let n = 0; n < 40 && view.state.doc.toString() !== doc; n++) undo(view);
      expect(view.state.doc.toString()).toBe(doc);
      forceParsing(view, view.state.doc.length, 10_000);
    }

    const type = (view: EditorView, letter: string) =>
      view.dispatch(view.state.replaceSelection(letter), { userEvent: 'input.type' });

    /** Milliseconds for ⇧↩, the first letter and each later letter, over a few rounds. */
    function callout(editor: Editor): { shift: number; first: number; later: number } {
      const { view } = editor;
      const doc = view.state.doc.toString();
      const at = doc.indexOf('> apples') + 2;
      const sum = { shift: 0, first: 0, later: 0 };
      const rounds = 5;
      for (let i = 0; i < rounds; i++) {
        view.dispatch({ selection: EditorSelection.cursor(at) });
        let start = performance.now();
        runScopeHandlers(
          view,
          new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }),
          'editor',
        );
        sum.shift += performance.now() - start;
        start = performance.now();
        type(view, 'x');
        sum.first += performance.now() - start;
        start = performance.now();
        for (let n = 0; n < LATER; n++) type(view, 'y');
        sum.later += (performance.now() - start) / LATER;
        restore(view, doc);
      }
      return { shift: sum.shift / rounds, first: sum.first / rounds, later: sum.later / rounds };
    }

    /** Milliseconds for the first letter typed at the end of a plain paragraph of the same file, and
     * for each letter after it. */
    function plain(editor: Editor): { first: number; later: number } {
      const { view } = editor;
      const doc = view.state.doc.toString();
      const at = doc.indexOf(', with', doc.length >> 2);
      const sum = { first: 0, later: 0 };
      const rounds = 5;
      for (let i = 0; i < rounds; i++) {
        view.dispatch({ selection: EditorSelection.cursor(at) });
        let start = performance.now();
        type(view, 'y');
        sum.first += performance.now() - start;
        start = performance.now();
        for (let n = 0; n < LATER; n++) type(view, 'y');
        sum.later += (performance.now() - start) / LATER;
        restore(view, doc);
      }
      return { first: sum.first / rounds, later: sum.later / rounds };
    }

    const BOUNDS = { shift: 3.2, first: 2.1, later: 1.2 } as const;

    for (const [tracking, ledger] of [
      [true, true],
      [false, true],
      [true, false],
    ] as const) {
      const which = `Track Changes ${tracking ? 'on' : 'off'}${ledger ? '' : ', no ledger yet'}`;
      it(`holds ⇧↩, the first letter and the later ones to a plain letter, ${which}`, () => {
        const editor = editorOf(tracking, ledger);
        callout(editor);
        plain(editor);
        const attempt = (key: keyof typeof BOUNDS) => (): Held => {
          const ours: number[] = [];
          const theirs: number[] = [];
          for (let turn = 0; turn < 3; turn++) {
            ours.push(callout(editor)[key]);
            const letter = plain(editor);
            theirs.push(key === 'first' ? letter.first : letter.later);
          }
          return { ours: median(ours), limit: BOUNDS[key] * median(theirs) + 1 };
        };
        for (const key of ['shift', 'first', 'later'] as const) {
          const result = held(attempt(key)(), attempt(key));
          console.log(
            `cost: ${key} in a callout's opened paragraph, 1 MB, ${which}: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
          );
          expect(result.ours, key).toBeLessThan(result.limit);
        }
      }, 600_000);
    }
  },
);

// Backspace at the start of a heading item's text, the first of its list under a paragraph, is
// written as a replacement of the item's list and the paragraph (#2202, format §3.12), which costs
// more than the fine write the same key makes at a plain item, and grows with the list: the
// replacement is written only where the stretch is 600 characters at most (`MOST_STRETCH`). Held at
// that size to the fine write's key, the two taking turns: measured at about seven times it at a
// load of 40 (`epic/2199`, the dev Mac), and ten at 85 items (twice the bound's size), so the
// bound, twelve times plus 2 ms, catches a stretch that is no longer bounded.
describe.skipIf(!process.env['REDLINES_COST'])(
  'the cost of Backspace at a heading item under a paragraph',
  () => {
    const items = (first: string) => {
      const lines = [first];
      for (let n = 1; lines.join('\n').length < 560; n++) lines.push(`- Item ${n} of the list`);
      return `Intro.\n\n${lines.join('\n')}\n\nAfter.\n`;
    };
    const heading = items('- Harbor log\n  ---');
    const plain = items('- Harbor log');

    /** Milliseconds for the key; `whole`: that it wrote the replacement of the list. */
    function backspace(doc: string, whole: boolean): number {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking: true });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, doc.length, 10_000);
      view.dispatch({ selection: EditorSelection.cursor(doc.indexOf('Harbor')) });
      const start = performance.now();
      press(view, 'Backspace');
      const took = performance.now() - start;
      const opener = /<!--sub [a-z0-9]+ [^]*?-->/.exec(editor.getDoc())?.[0] ?? '';
      expect(opener.includes('Item 1 of'), 'the list replaced').toBe(whole);
      return took;
    }

    it('is at most twelve times the fine write’s key, plus 2 ms', () => {
      backspace(heading, true);
      backspace(plain, false);
      const attempt = (): Held => {
        const ours: number[] = [];
        const fine: number[] = [];
        for (let turn = 0; turn < 7; turn++) {
          ours.push(backspace(heading, true));
          fine.push(backspace(plain, false));
        }
        return { ours: median(ours), limit: 12 * median(fine) + 2 };
      };
      const result = held(attempt(), attempt);
      console.log(
        `cost: Backspace at a heading item: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
      );
      expect(result.ours, 'Backspace at a heading item').toBeLessThan(result.limit);
    }, 120_000);
  },
);

// A drag of selected text with Track Changes off (#2460): the move is two changes in one step, and
// is held to what those two changes cost dispatched as one edit (the plan is read at the press, and
// not timed), at 1.5 times and two milliseconds, in a 0.65 MB file. A guard, not a measure of the
// newest view left out with Track Changes off: happy-dom times both alike, and WebKit is where that
// was measured. A timing test: it runs with REDLINES_COST set, and a run over the bound is timed
// twice more before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a text drag', () => {
  it('holds a drag with Track Changes off to the same edit as one dispatch', () => {
    const doc = documentOf(650_000, 200);
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author: ada, tracking: false });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 10_000);
    const word = 'brown fox';
    // The words of paragraph 300, moved before paragraph 600's, and back.
    const places = () => {
      const text = view.state.doc.toString();
      const from = text.indexOf(word, Math.floor(text.length / 3));
      const at = text.indexOf(WORDS.slice(0, 3), Math.floor((text.length * 2) / 3));
      return { from, to: from + word.length, at };
    };
    // Each move timed alone: the plan is read at the press, before the drag, and isn't timed.
    type Move = (from: number, to: number, at: number) => () => void;
    const time = (prepare: Move) => () => {
      let took = 0;
      const run = (from: number, to: number, at: number) => {
        const act = prepare(from, to, at);
        const start = performance.now();
        act();
        took += performance.now() - start;
      };
      for (let i = 0; i < 4; i++) {
        const { from, to, at } = places();
        run(from, to, at);
        // Back where it was: it stands just before `at`, which moved back by its length.
        run(at - word.length, at, from);
      }
      return took / 8;
    };
    const drag = time((from, to, at) => {
      const plan = textMovePlan(view.state, from, to)!;
      return () => moveText(view, plan, at);
    });
    // The same edit as one dispatch, the moved text selected where it lands and scrolled to, as
    // the drag does.
    const plain = time((from, to, at) => {
      const insert = view.state.sliceDoc(from, to);
      const landed = at > to ? at - (to - from) : at;
      return () =>
        view.dispatch({
          changes: [
            { from, to },
            { from: at, insert },
          ],
          selection: EditorSelection.single(landed, landed + insert.length),
          userEvent: 'move.drop',
          scrollIntoView: true,
        });
    });
    drag();
    plain();
    const attempt = (): Held => {
      const ours: number[] = [];
      const base: number[] = [];
      for (let turn = 0; turn < 5; turn++) {
        ours.push(drag());
        base.push(plain());
      }
      return { ours: median(ours), limit: 1.5 * median(base) + 2 };
    };
    const result = held(attempt(), attempt);
    console.log(
      `cost: text drag, Track Changes off: bound ${result.limit.toFixed(2)} ms, now ${result.ours.toFixed(2)} ms`,
    );
    expect(view.state.doc.toString()).toBe(doc);
    expect(result.ours).toBeLessThan(result.limit);
  }, 600_000);
});
