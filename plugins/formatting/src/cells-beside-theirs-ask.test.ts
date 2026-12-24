// @vitest-environment happy-dom
// Bold over whole cells of a table with Track Changes on, where each cell's own format beside
// another person's change can't be read in every order and the replacement of the table would hold
// their change (#2527): never written so. The editor asks whether to accept theirs first, in words
// that name whose change it is; Make Edit accepts them and writes each cell's format; Cancel leaves
// the bytes. (Without tracking there is no write either: a cell that holds another person's
// pending change is formatted only once it is decided, §3.7, so Make Edit without tracking is
// never offered here.)
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { parse } from '@redlines/format';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const ledger = (ids: string[]) =>
  `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n${ids.map((id) => `  ${id}: {by: bo, at: 2026-11-30T09:00Z}\n`).join('')}-->\n`;

const open: { editor: Editor; remove: () => void }[] = [];
afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

async function bold(doc: string, from: number, to: number, answer: UntrackedAnswer) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const refused: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const remove = createFormatting(editor, { author, notice: (m) => refused.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: from, head: to } });
  expect(editor.commands.run('format.bold')).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { asked, refused, after: editor.getDoc() };
}

/** Each cell's own bold, the ids left out. */
const B = (words: string) => `<!--fmt ID +bold-->**${words}**<!--/ID-->`;
const ids = (body: string) => body.replace(/(?<=<!--fmt |<!--\/)[a-z0-9]{4}\b/g, 'ID');
const THREE_BY_TWO = `| a | b | c |\n| - | - | - |\n| 11 | ${B('12')} | ${B('13')} |\n| 21 | ${B('22')} | ${B('23')} |\n| 31 | ${B('32')} | ${B('33')} |`;

const SHAPES: [string, string, string[], string, string, string, string][] = [
  [
    'a rectangle that crosses his inserted row',
    '| a | b | c |\n| - | - | - |\n| 11 | 12 | 13 |\n| <!--ins m2bd row--> 21 | 22 | 23 |\n| 31 | 32 | 33 |',
    ['m2bd'],
    '12',
    '33',
    "Making this edit accepts Bo Chen's 1 pending change in this table. Make the text bold?",
    THREE_BY_TWO,
  ],
  [
    'his insertion, his row and his deletion',
    '| a | b | c |\n| - | - | - |\n| 11 | 1<!--ins k3x9-->2<!--/k3x9--> | 13 |\n| <!--ins m2bd row--> 21 | 22 | 23 |\n| 31 | 32 | 33<!--del p7qd  x--> |',
    ['k3x9', 'm2bd', 'p7qd'],
    '1<!--ins',
    '33',
    "Making this edit accepts Bo Chen's 3 pending changes in this table. Make the text bold?",
    THREE_BY_TWO,
  ],
  [
    'his deletion at the end of three cells',
    '| a | b | c |\n| - | - | - |\n| 11 | 12<!--del k3x9  x--> | 13 |\n| 21 | 22<!--del m2bd  y--> | 23 |\n| 31 | 32 | 33<!--del p7qd  z--> |',
    ['k3x9', 'm2bd', 'p7qd'],
    '12',
    '33<!--del p7qd  z-->',
    "Making this edit accepts Bo Chen's 3 pending changes in this table. Make the text bold?",
    THREE_BY_TWO,
  ],
  [
    'two rows, his insertion in one cell',
    '| a | b |\n| - | - |\n| x <!--ins cq29-->q<!--/cq29--> and | c d |\n| e | f |',
    ['cq29'],
    'x <!--',
    'f |',
    "Making this edit accepts Bo Chen's 1 pending change in this table. Make the text bold?",
    `| a | b |\n| - | - |\n| ${B('x q and')} | ${B('c d')} |\n| ${B('e')} | ${B('f')} |`,
  ],
];

describe('Bold over whole cells beside his change, asked (#2527)', () => {
  for (const [what, table, theirs, from, to, words, made] of SHAPES) {
    const doc = table + ledger(theirs);
    const at = (s: string, end = false) =>
      doc.indexOf(s) + (end ? s.replace(/ \|$/, '').length : 0);
    it(`${what}: asks in words that name him; Cancel leaves the bytes`, async () => {
      const { asked, refused, after } = await bold(doc, at(from), at(to, true), 'cancel');
      expect(asked).toEqual([words]);
      expect(refused).toEqual([]);
      expect(after).toBe(doc);
    });
    it(`${what}: Make Edit accepts his changes and formats each cell`, async () => {
      const { after } = await bold(doc, at(from), at(to, true), 'make');
      const body = after.split('\n\n<!-- redlines')[0]!;
      expect(ids(body)).toBe(made);
      const marks = parse(after).marks;
      expect(marks.length).toBeGreaterThan(1);
      expect(marks.every((mark) => mark.kind === 'fmt' && mark.entry.by === 'ada')).toBe(true);
    });
  }
});
