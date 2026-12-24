// @vitest-environment happy-dom
// The review interface's commands in the app's menus: Add Comment, Highlight, Accept Change and
// Reject Change in Review (#2358), none of them in Format.

import { createEditor, type Author } from '@redlines/editor';
import { createReview } from '@redlines/review';
import { afterEach, expect, it } from 'vitest';
import { appMenuModel, type ActionRow, type MenuCommands } from './menu-model.ts';

const author: Author = { handle: 'ada', name: 'Ada Lovelace' };

afterEach(() => document.body.replaceChildren());

it('has Highlight and Add Comment in the Review menu, not in Format, with their keys, and they work', () => {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: 'Some text.', author });
  editor.commands.register([
    { id: 'format.bold', title: 'Bold', menu: 'format', group: 'inline', run: () => true },
  ]);
  const review = createReview(editor, { author });

  const model = appMenuModel({} as MenuCommands, editor.commands);
  const rows = model.menus.find(({ title }) => title === 'Format')?.rows ?? [];
  expect(rows.map((row) => ('text' in row ? row.text : 'item' in row ? row.item : ''))).toEqual([
    'Bold',
  ]);
  // Add Comment moved to Review with Ask… (menu audit, finding 5), and Highlight with it (#2358).
  const reviewRows = model.menus.find(({ title }) => title === 'Review')?.rows ?? [];
  const highlight = reviewRows.find(
    (row) => 'text' in row && row.text === 'Highlight',
  ) as ActionRow;
  expect(reviewRows.map((row) => ('text' in row ? row.text : ''))).toEqual(
    expect.arrayContaining(['Accept Change', 'Reject Change']),
  );
  const comment = reviewRows.find((row) => 'text' in row && row.text === 'Add Comment') as
    ActionRow | undefined;
  expect(comment).toBeDefined();
  expect(comment!.accelerator).toBe('CmdOrCtrl+Alt+M');
  expect(highlight.accelerator).toBe('CmdOrCtrl+Shift+H');
  // Highlight makes a highlight on the word at the caret, and its title then says it can be taken
  // away.
  expect(editor.getParsed().marks).toEqual([]);
  highlight.action();
  expect(editor.getParsed().marks.map((mark) => mark.kind)).toEqual(['hl']);
  expect(editor.getUiState().commandTitles['highlight.toggle']).toBe('Remove Highlight');
  comment!.action();
  expect(editor.view.dom.querySelector('.rl-note textarea')).not.toBeNull();

  review.destroy();
  editor.destroy();
});
