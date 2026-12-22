// @vitest-environment happy-dom
// Heading 1–3 and Body on a list item, with Track Changes on, where the list holds a pending
// change of their own (C3 of #1899's sweep, the review of #2135): the list's replacement would take it into its
// old text, and lose the person's own insertion on reject.
// First, middle and last items, in a list at the left edge, nested in an item and in a quote.
// The command never writes that: the editor asks to make it without tracking. Make Edit writes
// the Track Changes off bytes, with every mark still live; Cancel changes nothing.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '@redlines/editor';
import { applyChanges, parse, untrackedFormat } from '@redlines/format';
import type { BlockType } from '@redlines/format';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

const ledger = (who: string, eol: string) =>
  [
    '',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    `  p9q8: {by: ${who}, at: 2026-10-31T09:00Z}`,
    '-->',
    '',
  ].join(eol);

async function run(doc: string, at: number, command: string, answer: 'make' | 'cancel') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    onNotice: (message) => notices.push(message),
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => notices.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: at } });
  const reason = editor.getUiState().disabledReasons[command];
  editor.commands.run(command);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { after: editor.getDoc(), asked, notices, reason };
}

const COMMANDS: [string, BlockType][] = [
  ['block.h1', 'h1'],
  ['block.h2', 'h2'],
  ['block.h3', 'h3'],
  ['block.body', 'p'],
];

describe('a block command on an item of a list that holds a pending change (C3)', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const who of ['ada']) {
      for (const [marker, lead, head] of [
        ['- ', '', ''],
        ['1. ', '', ''],
        ['- [ ] ', '', ''],
        ['- ', '  ', '- top'],
        ['- ', '> ', ''],
      ] as const) {
        for (const [item, holder] of [
          ['beta', 'beta'],
          ['alpha', 'beta'],
          ['gamma', 'beta'],
        ] as const) {
          const label = `${who} ${JSON.stringify(head + lead + marker)} at ${item}, insertion in ${holder} ${JSON.stringify(eol)}`;
          it(label, async () => {
            const lines = ['alpha', 'beta', 'gamma'].map(
              (word, i) =>
                lead +
                (marker === '1. ' ? `${i + 1}. ` : marker) +
                word +
                (word === holder ? '<!--ins p9q8--> mine<!--/p9q8-->' : ''),
            );
            const doc = (head ? [head, ...lines] : lines).join(eol) + ledger(who, eol);
            const at = doc.indexOf(item) + 1;
            for (const [command, to] of COMMANDS) {
              const made = await run(doc, at, command, 'make');
              // An item nested in another, or in a quote, is grayed for what holds it, with the
              // reason as its hint: nothing is written, nor asked.
              if (lead !== '') {
                expect(made.reason, command).toMatch(/\.$/);
                expect(made.after, command).toBe(doc);
                continue;
              }
              expect(made.reason, command).toBeUndefined();
              expect(made.asked, command).toEqual([
                "This change can't be tracked apart from the pending changes next to it. Make the edit without tracking?",
              ]);
              // The Track Changes off bytes, as the editor writes them: on the text's own lines
              // (it reads a file's line breaks as one, and writes them back as they were).
              const lf = doc.replaceAll('\r\n', '\n');
              const lfAt = lf.indexOf(item) + 1;
              const untracked = applyChanges(
                lf,
                untrackedFormat(lf, { from: lfAt, to: lfAt }, { kind: 'block', to }, { author }),
              ).replaceAll('\n', eol);
              expect(made.after, command).toBe(untracked);
              // Nothing is said of a replacement that wasn't written.
              expect(made.notices, command).toEqual([]);
              expect(
                parse(made.after).marks.map((mark) => mark.id),
                command,
              ).toEqual(['p9q8']);
              const cancelled = await run(doc, at, command, 'cancel');
              expect(cancelled.after, command).toBe(doc);
            }
          });
        }
      }
    }
  }
});

describe('Body, Bullets off and Numbers off on an item of your own typing in a tight list (#2170 review)', () => {
  // The item and the line break before it are the person's own pending insertion: the command
  // writes it again as typing the paragraph in one go writes it, tracked and unasked, and Bo's
  // words beside it stay his. Bullets off, Numbers off and Tasks off are Body on such an item.
  const ledgerOf = (eol: string, marks: string[]) =>
    [
      '',
      '',
      '<!-- redlines',
      'version: 1',
      'people:',
      '  ada: {name: Ada Lovelace}',
      '  bo: {name: Bo Chen}',
      'marks:',
      ...marks.map((id) => `  ${id}: {by: ${id === 'qbx9' ? 'bo' : 'ada'}, at: 2026-10-31T09:00Z}`),
      '-->',
      '',
    ].join(eol);
  const his = '<!--ins qbx9--> his<!--/qbx9-->';
  for (const eol of ['\n', '\r\n'])
    for (const [marker, off] of [
      ['- ', 'block.ul'],
      ['1. ', 'block.ol'],
      ['- [ ] ', 'block.task'],
    ] as const)
      for (const command of ['block.body', off])
        for (const where of ['middle', 'last'])
          for (const near of ['none', 'above', 'below']) {
            const [m1, m2] = marker === '1. ' ? ['1. ', '2. '] : [marker, marker];
            const one = `${m1}one${near === 'above' ? his : ''}`;
            const two = `${m2}two${near === 'below' ? his : ''}`;
            const lines =
              where === 'middle'
                ? [`${one}<!--ins mbx9--><!--split mcx9-->`, `${m2}fresh<!--/mbx9-->`, two]
                : [one, `${two}<!--ins mbx9--><!--split mcx9-->`, `${m2}fresh<!--/mbx9-->`];
            const doc =
              lines.join(eol) +
              ledgerOf(eol, ['mbx9', 'mcx9', ...(near === 'none' ? [] : ['qbx9'])]);
            // A numbered item in the middle beside Bo's words has no write, nor one without tracking:
            // refused in words that say what to do.
            const refused = marker === '1. ' && where === 'middle' && near !== 'none';
            it(`${command} ${JSON.stringify(eol)} ${where}, Bo's words ${near}`, async () => {
              const made = await run(doc, doc.indexOf('fresh') + 1, command, 'make');
              expect(made.asked).toEqual([]);
              if (refused) {
                expect(made.after).toBe(doc);
                expect(made.notices).toEqual([
                  'Accept or reject the changes in this list first, or turn Track Changes off.',
                ]);
                return;
              }
              // A numbered item in the middle is written as a replacement of the list (its old
              // text the list before the item was typed), and the notice says so.
              expect(made.notices, made.after).toEqual(
                marker === '1. ' && where === 'middle'
                  ? [
                      'Tracked as a replacement of the whole list, so that the file and the document read alike.',
                    ]
                  : [],
              );
              expect(made.after).not.toBe(doc);
              expect(made.after).not.toContain('<!-\\-');
              const marks = parse(made.after).marks;
              expect(marks.some((mark) => mark.entry.by === 'ada')).toBe(true);
              if (near !== 'none') expect(marks.some((mark) => mark.id === 'qbx9')).toBe(true);
              if (where === 'middle' && marker !== '1. ') {
                expect(made.after).toMatch(
                  new RegExp(
                    `<!--ins (\\w+)--><!--split \\w+-->${eol}${eol}fresh<!--/\\1-->${eol}`,
                  ),
                );
              }
            });
          }
});

describe('an answer of Make Edit holds for the same list only (#2170 review)', () => {
  it('asks again on another list, and not on the same list again', async () => {
    const parent = document.createElement('div');
    document.body.append(parent);
    const asked: string[] = [];
    const answers = ['make', 'cancel'];
    const doc =
      '- a\n- b<!--ins p9q8--> mine<!--/p9q8-->\n- c\n\nBetween.\n\n- d\n- e<!--ins q4wz--> more<!--/q4wz-->\n- f' +
      ledger('ada', '\n').replace(
        '  p9q8: {by: ada, at: 2026-10-31T09:00Z}',
        '  p9q8: {by: ada, at: 2026-10-31T09:00Z}\n  q4wz: {by: ada, at: 2026-10-31T09:00Z}',
      );
    const editor = createEditor(parent, {
      doc,
      author,
      tracking: true,
      onNotice: () => {},
      askUntracked: {
        ask: (_reason, words) => {
          asked.push(words.title);
          return Promise.resolve((answers.shift() ?? 'cancel') as 'make' | 'cancel');
        },
        skip: () => false,
      },
    });
    open.push({ editor, remove: createFormatting(editor, { author, notice: () => {} }) });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const at = (text: string) => editor.getDoc().indexOf(text) + 1;
    // List A: asked, Make Edit.
    editor.view.dispatch({ selection: { anchor: at('a\n') } });
    editor.commands.run('block.h2');
    await settle();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toMatch(/^## a\n/);
    // List B at once: asked again (Cancel), nothing changes there.
    const beforeB = editor.getDoc();
    editor.view.dispatch({ selection: { anchor: at('d\n') } });
    editor.commands.run('block.h2');
    await settle();
    expect(asked).toHaveLength(2);
    expect(editor.getDoc()).toBe(beforeB);
    // List A again: the answer holds, made without asking.
    editor.view.dispatch({ selection: { anchor: at('c\n') } });
    editor.commands.run('block.h2');
    await settle();
    expect(asked).toHaveLength(2);
    expect(editor.getDoc()).toMatch(/\n## c\n/);
    expect(
      parse(editor.getDoc())
        .marks.map((mark) => mark.id)
        .toSorted(),
    ).toEqual(['p9q8', 'q4wz']);
  });
});
