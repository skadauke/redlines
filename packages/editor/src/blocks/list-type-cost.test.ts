// @vitest-environment happy-dom
// What a list type costs beside another person's mark (#2378's second review): in a long file with
// many of Bo's insertions, Numbered List on a level of 21 items, one of which holds his insertion,
// asks the format a few times, never once an item. Measured against the same command on a
// paragraph of the same file, which the format writes at once.
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from '../../../../plugins/formatting/src/index.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];
afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** Bo's insertion's id `n`. */
const id = (n: number) =>
  `b${'cdfghjkmnp'[n % 10]}${'23456789'[Math.floor(n / 10) % 8]}${'qrstvwxz'[Math.floor(n / 80) % 8]}`;

/** About 300 KB of paragraphs and lists, 200 of Bo's insertions, and in the middle a level of 21
 * items, the 11th holding his insertion where `marked`, the first holding a sublist where
 * `sublist`. */
function file(marked: boolean, sublist = false): string {
  const parts: string[] = [];
  for (let n = 0; n < 2000; n++) {
    const mark = n < 200 ? ` <!--ins ${id(n)}-->bo<!--/${id(n)}-->` : '';
    parts.push(
      `Paragraph ${n} with some words in it${mark}, and more.\n\n- item ${n}\n  - sub ${n}\n\n`,
    );
  }
  const level = Array.from(
    { length: 21 },
    (_, k) => `- lv${k} item${marked && k === 10 ? ' <!--ins bcdq-->bo<!--/bcdq-->' : ''}\n`,
  ).join('');
  parts.splice(1000, 0, `The level:\n\n${sublist ? '- top\n  - sub\n' : ''}${level}\n`);
  const marks = Array.from(
    { length: 200 },
    (_, n) => `  ${id(n)}: {by: bo, at: 2026-11-30T09:00Z}`,
  );
  if (marked) marks.push('  bcdq: {by: bo, at: 2026-11-30T09:00Z}');
  return `${parts.join('')}<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n${marks.join('\n')}\n-->\n`;
}

/** The median time of Numbered List, each time in a new editor, the caret in the level's third
 * item (`level`) or in the paragraph before the level, which it makes an item, one write. */
function command(marked: boolean, level: boolean, sublist = false): number {
  const text = file(marked, sublist);
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc: text, author: ada, tracking: true });
    const remove = createFormatting(editor, { author: ada, notice: () => {} });
    open.push({ editor, remove });
    const at = level ? text.indexOf('lv2 item') + 3 : text.indexOf('The level') + 3;
    editor.view.dispatch({ selection: { anchor: at } });
    const start = performance.now();
    editor.commands.run('block.ol');
    times.push(performance.now() - start);
  }
  return times.sort((a, b) => a - b)[2]!;
}

// Beside his mark the format is asked three times (the level, the items clean of it with the
// caret's, the caret's alone); the bound leaves room for noise, and fails a question an item.
const TIMES = 6;

// A timing test: it runs with REDLINES_COST set, as CI's full runs do, since a busy machine can't
// time it; a run over the bound is timed again before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a list type beside a mark', () => {
  it('asks the format a few times, not once an item', () => {
    const measure = () => ({ clean: command(true, false), marked: command(true, true) });
    let result = measure();
    for (let again = 0; again < 2 && result.marked > result.clean * TIMES; again++) {
      result = measure();
    }
    console.log(
      `cost: a list type on 21 items, Track Changes on: ${result.marked.toFixed(0)} ms beside Bo's insertion, ${result.clean.toFixed(0)} ms on a paragraph`,
    );
    expect(result.marked).toBeLessThan(result.clean * TIMES);
  }, 300_000);

  // No one's mark in the level, its first item with a sublist: the runs of its items can't be
  // written together, and the format is not asked to (#2378's third review); the caret's item
  // changes alone, one write.
  it('a level whose first item holds a sublist: one write', () => {
    const measure = () => ({ clean: command(false, false), level: command(false, true, true) });
    let result = measure();
    for (let again = 0; again < 2 && result.level > result.clean * 2; again++) {
      result = measure();
    }
    console.log(
      `cost: a list type on 22 items, the first with a sublist, Track Changes on: ${result.level.toFixed(0)} ms, ${result.clean.toFixed(0)} ms on a paragraph`,
    );
    expect(result.level).toBeLessThan(result.clean * 2);
  }, 300_000);
});
