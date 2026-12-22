// @vitest-environment happy-dom
// A document of very many short paragraphs opens (#2258): nothing on the way to its first drawing
// spreads one argument per line or per block into a call. In Node such a spread overflows the
// stack from about 119,500 blank-line runs (measured on 2026-12-22: 119,023 opened, 119,531 did
// not), at `model.blocks.push(...)` in `analyze`.
// It opens plain paragraphs only: a long spread on a path of marks, lists, tables or a long
// ledger would pass it. What guards those is the lint (`no-restricted-syntax` in eslint.config.js),
// which refuses such a spread in the two packages' sources.
import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { blankLines } from '../blocks/hidden.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** `count` short paragraphs, each with a blank line after it. */
function paragraphs(count: number): string {
  const parts: string[] = [];
  for (let i = 0; i < count; i++) parts.push(`Paragraph ${i}.\n`);
  return parts.join('\n');
}

/** Opens `count` paragraphs: the editor is made, its text parsed to the end and drawn. */
function opens(count: number): void {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: paragraphs(count), author: ada });
  open.push(editor);
  forceParsing(editor.view, editor.view.state.doc.length, 60_000);
  const { state } = editor.view;
  expect(state.doc.lines).toBe(count * 2);
  // Every blank line between the paragraphs is a run of its own, and all of them are drawn.
  expect(blankLines(state).length).toBeGreaterThanOrEqual(count - 1);
}

describe('a document of very many short paragraphs (#2258)', () => {
  it('opens with 150,000 paragraphs (2.7 MB)', () => opens(150_000), 120_000);

  // The document the issue was found on: about 6.8 MB of 365,000 paragraphs. A timing run only,
  // as it takes a few seconds.
  it.runIf(process.env.REDLINES_COST === 'check')(
    'opens with 365,000 paragraphs',
    () => opens(365_000),
    300_000,
  );
});
