// Items written one blank line below a list are the list's replacement (format §3.12, #2215): an
// insertion's opener alone on its line between them would end the list for a reader that doesn't
// know the markers.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';
import { drainWidenings, readsOtherAsIs } from './widen.ts';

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

const LEDGER =
  '\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo}\nmarks:\n  k3x9: {by: bo, at: 2026-12-22T09:00Z}\n-->\n';

/** Bo's marks with their text: what a write must leave as they were. */
const bos = (file: string) =>
  [...file.matchAll(/<!--(?:ins|del|sub|hl|cmt) k3x9[^]*?<!--\/k3x9-->/g)].map((m) => m[0]);

describe('the replacement is the list’s last item, never the block after it', () => {
  // Bo's mark in the paragraph or heading after the list stays his (#2319's review, critical 1).
  for (const after of [
    'para <!--ins k3x9-->bo<!--/k3x9--> after',
    '# Head <!--ins k3x9-->bo<!--/k3x9-->',
    'para after',
  ]) {
    it(after, () => {
      const text = `- one\n- two\n\n\n\n${after}\n${after.includes('k3x9') ? LEDGER : ''}`;
      const at = text.indexOf('\n\n') + 2;
      const file = applyChanges(
        text,
        trackedEdits(text, [{ from: at, to: at, insert: '- pqa\n- pqb' }], ctx).changes,
      );
      const body = file.split('\n<!-- redlines')[0]!;
      // The last item and the blank lines are replaced; the block after is as it was.
      expect(body).toMatch(
        /^- one\n- <!--sub [a-z0-9]{4} two\\n\\n-->\n {2}two\n\n- pqa\n- pqb<!--\/[a-z0-9]{4}-->\n\n/,
      );
      expect(body, 'the block after as it was').toContain(`\n\n${after}`);
      expect(bos(file)).toEqual(bos(text));
      expect(readsOtherAsIs(file)).toBe(false);
    });
  }
});

describe('lines indented under code are no list: the items are not this case', () => {
  it('items below indented code', () => {
    const text = 'para\n\n    code\n\n\n\nafter\n';
    const at = text.indexOf('code\n\n') + 6;
    let file = text;
    try {
      file = applyChanges(
        text,
        trackedEdits(text, [{ from: at, to: at, insert: '3. pqa\n4. pqb' }], ctx).changes,
      );
    } catch {
      // refused: as before
    }
    expect(file, 'no replacement of the code').not.toMatch(/<!--sub [a-z0-9]{4}  {3}code/);
  });
});

describe('the unit told for items below a list (#2319 review, round 2)', () => {
  it('is the list item, not a paragraph', () => {
    const text = '- one\n- two\n\n\n\npara after\n';
    const at = text.indexOf('\n\n\n') + 2;
    drainWidenings();
    trackedEdits(text, [{ from: at, to: at, insert: '- pqa\n- pqb' }], {
      author: { handle: 'ada', name: 'Ada' },
      time: '2026-10-31T09:00Z',
    });
    expect(drainWidenings().map((unit) => unit.kind)).toEqual(['item']);
  });
});
