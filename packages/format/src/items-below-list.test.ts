// Items written one blank line below a list are the list's replacement (format §3.12, #2215): an
// insertion's opener alone on its line between them would end the list for a reader that doesn't
// know the markers.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import { readsOtherAsIs } from './widen.ts';

const ctx = { author: { handle: 'ada', name: 'Ada' }, time: '2026-10-31T09:00Z' };
const cases: [string, string][] = [
  ['- one\n- two\n\n\n\npara\n', '- pqa\n- pqb'],
  ['- one\n- two\n\n\n', '- pqa\n- pqb'],
  ['- one\n- two\n\n', '- pqa\n- pqb'],
  ['1. one\n2. two\n\n\n\npara\n', '1. pqa\n2. pqb'],
  ['- one\r\n- two\r\n\r\n\r\n\r\npara\r\n', '- pqa\r\n- pqb'],
];

describe('items written a blank line below a list', () => {
  for (const [text, insert] of cases) {
    it(JSON.stringify(text), () => {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const at = text.indexOf(`${eol}${eol}`) + 2 * eol.length;
      const edit = { from: at, to: at, insert };
      const file = applyChanges(text, trackedEdits(text, [edit], ctx).changes);
      expect(file).toContain('<!--sub ');
      expect(readsOtherAsIs(file), 'the file reads as its newest view').toBe(false);
      const made = applyChanges(text, [edit]).replace(/\s+$/, '');
      expect(newestView(file).text.replace(/\s+$/, '')).toBe(made);
      const accepted = applyChanges(file, acceptAll(file));
      expect(newestView(accepted).text.replace(/\s+$/, '')).toBe(made);
      expect(newestView(applyChanges(file, rejectAll(file))).text).toBe(text);
    });
  }
});
