// @vitest-environment happy-dom
// A list command on an item with no text, with Track Changes on, where the list's replacement
// can't be written (C3 of #1899's sweep): Checkboxes on the last item, whose box reads otherwise
// at the list's end, and any list type where the list holds a pending change, which the
// replacement would take in. The editor asks: Make Edit writes it without tracking, every mark
// still live; Cancel changes nothing.
import { forceParsing } from '@codemirror/language';
import { createEditor, type Editor } from '@redlines/editor';
import { parse } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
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

/** Bo's ledger, its line breaks written `⏎`. */
const LEDGER = [
  '',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  p9q8: {by: bo, at: 2026-10-31T09:00Z}',
  '-->',
  '',
].join('⏎');

async function run(notated: string, eol: string, command: string, answer: 'make' | 'cancel') {
  const doc = notated.replace('‸', '').replaceAll('⏎', eol);
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    onNotice: () => {},
    askUntracked: {
      ask: (_reason, words) => {
        asked.push(words.title);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: () => {} });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: notated.indexOf('‸') } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  const reason = editor.getUiState().disabledReasons[command];
  editor.commands.run(command);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { doc, after: editor.getDoc(), asked, reason };
}

describe('a list command on an empty item that asks (C3)', () => {
  for (const eol of ['\n', '\r\n']) {
    it.each([
      ['block.task', 'the last bullet', '- a⏎- ‸⏎', '- a\n- [ ] \n'],
      ['block.task', 'the only bullet', 'Intro.⏎⏎- ‸⏎⏎After.⏎', 'Intro.\n\n- [ ] \n\nAfter.\n'],
      [
        'block.ol',
        'a bullet beside Bo’s insertion',
        '- a<!--ins p9q8--> his<!--/p9q8-->⏎- ‸⏎- c⏎',
        '- a<!--ins p9q8--> his<!--/p9q8-->\n1. \n- c\n',
      ],
      [
        'block.task',
        'a bullet beside Bo’s insertion',
        '- a<!--ins p9q8--> his<!--/p9q8-->⏎- ‸⏎- c⏎',
        '- a<!--ins p9q8--> his<!--/p9q8-->\n- [ ] \n- c\n',
      ],
    ])(`%s on %s ${JSON.stringify(eol)}`, async (command, _, notated, body) => {
      const withLedger = notated.includes('p9q8') ? notated + LEDGER : notated;
      const made = await run(withLedger, eol, command, 'make');
      expect(made.reason).toBeUndefined();
      expect(made.asked).toHaveLength(1);
      expect(made.after.startsWith(body.replaceAll('\n', eol))).toBe(true);
      expect(parse(made.after).marks.map((mark) => mark.id)).toEqual(
        notated.includes('p9q8') ? ['p9q8'] : [],
      );
      const cancelled = await run(withLedger, eol, command, 'cancel');
      expect(cancelled.after).toBe(cancelled.doc);
    });
  }
});

describe('a list command on an empty item in a replacement already pending (#2179 review)', () => {
  // The Epic wrote these soundly: the change inside the pending replacement, which stays live.
  // Never grayed with "Write the item first", and nothing asked.
  const ledgerBy = (who: string) => LEDGER.replace('{by: bo,', `{by: ${who},`);
  for (const eol of ['\n', '\r\n'])
    for (const [command, label, notated] of [
      [
        'block.ol',
        'Bo’s replacement',
        '<!--sub p9q8 - \\n- beta\\n- gamma-->⏎- ‸⏎- beta⏎## gamma<!--/p9q8-->' + ledgerBy('bo'),
      ],
      [
        'block.ol',
        'your replacement',
        '<!--sub p9q8 - \\n- beta\\n- gamma-->⏎- ‸⏎- beta⏎## gamma<!--/p9q8-->' + ledgerBy('ada'),
      ],
      [
        'block.task',
        'Bo’s replacement',
        '<!--sub p9q8 - \\n- beta\\n- gamma-->⏎- ‸⏎- beta⏎## gamma<!--/p9q8-->' + ledgerBy('bo'),
      ],
      [
        'block.task',
        'your replacement',
        '<!--sub p9q8 - \\n- beta\\n- gamma-->⏎- ‸⏎- beta⏎## gamma<!--/p9q8-->' + ledgerBy('ada'),
      ],
      [
        'block.ol',
        'your new item in a loose list',
        '- alpha<!--split p9q8-->⏎⏎- ‸⏎⏎- gamma' + ledgerBy('ada'),
      ],
    ] as const)
      it(`${command} in ${label} ${JSON.stringify(eol)}`, async () => {
        const made = await run(notated, eol, command, 'make');
        expect(made.reason).toBeUndefined();
        // Your new item's line break, pending: it changes type with it, unasked (#2209).
        if (label.includes('new item')) {
          expect(made.asked).toEqual([]);
          expect(made.after).toMatch(/^1\. \r?$/m);
          expect(parse(made.after).marks.map((mark) => mark.kind)).toEqual(['split']);
          return;
        }
        expect(made.asked).toEqual([]);
        expect(made.after).not.toBe(made.doc);
        expect(parse(made.after).marks.some((mark) => mark.id === 'p9q8')).toBe(true);
      });
});
