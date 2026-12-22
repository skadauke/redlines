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

describe('Body on an item typed whole in the middle of a tight list (C3)', () => {
  // Open (in the PR): the list's replacement would take the item's insertion into its old text,
  // and without tracking the pending line break before it is in the way, so nothing is asked and
  // nothing changes. A write inside the insertion would say it; none is made yet.
  for (const eol of ['\n', '\r\n']) {
    it(`changes nothing, and says so ${JSON.stringify(eol)}`, async () => {
      const doc =
        ['- one<!--ins p9q8--><!--split m7w2-->', '- new words<!--/p9q8-->', '- two'].join(eol) +
        ledger('ada', eol).replace(
          `  p9q8: {by: ada, at: 2026-10-31T09:00Z}`,
          `  p9q8: {by: ada, at: 2026-10-31T09:00Z}${eol}  m7w2: {by: ada, at: 2026-10-31T09:00Z}`,
        );
      const made = await run(doc, doc.indexOf('new words') + 1, 'block.body', 'make');
      expect(made.after).toBe(doc);
      expect(made.notices).toHaveLength(1);
    });
  }
});
