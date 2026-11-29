// What the fine rules refuse in a list, written as a replacement of the list item or the list
// (lane R3, format §3.12): over random lists with other people's pending changes, every edit and
// block change that the fine form refuses is written, reads alike in every order of decisions, and
// rejects back to the text before it (your own pending changes folded in).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { fineFormat, trackedFormat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { expectWidened, readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, listDocument, seeded } from './random-docs.ts';
import { fineEdits, trackedEdits } from './track.ts';
import { ada, bodyOf, context, everyOrder } from './test-helpers.ts';
import type { TextChange } from './types.ts';
import { newestView } from './views.ts';

const IDS = ['m2bd', 'n8fx', 'p5qm', 'q6rs'];

function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}

describe('a refused edit in a list, written as a replacement of its item or list', () => {
  const runs = fuzzCount(120);
  // Seeds that failed in a deeper run, kept in the default one: 121 types in the indentation of a
  // fenced code line that stands less deep than its item, which ends the item and its code, and
  // leaves the closer of the replacement inside a fence that nothing closes; 166 breaks a line in
  // indented code of a deep item, so that the blocks after it read otherwise beside the closer (#586).
  const KEPT = [121, 166];

  it('types, breaks and deletes: written, reads alike in every order, rejects back', () => {
    let widened = 0;
    const seeds = new Set([...Array.from({ length: runs }, (_, i) => i + 1), ...KEPT]);
    for (const seed of seeds) {
      const random = seeded(seed * 7 + 1);
      const text = listDocument(random);
      if (parse(text).warnings.length > 0) continue;
      const view = newestView(text);
      if (view.text.length === 0) continue;
      const below = (n: number) => Math.floor(random() * n);
      for (let step = 0; step < 6; step++) {
        const at = below(view.text.length);
        const kind = below(4);
        const edit: TextChange =
          kind === 0
            ? { from: at, to: at, insert: 'x' }
            : kind === 1
              ? { from: at, to: at, insert: '\n' }
              : kind === 2
                ? { from: at, to: Math.min(view.text.length, at + 1 + below(6)), insert: '' }
                : { from: at, to: Math.min(view.text.length, at + 1 + below(3)), insert: 'y\n' };
        const source = {
          ...edit,
          from: view.map.toSource(edit.from, 1),
          to: view.map.toSource(edit.to, -1),
        };
        if (source.to < source.from) continue;
        if (attempt(() => fineEdits(text, [source], context(ada, IDS)))) continue;
        const done = attempt(() => trackedEdits(text, [source], context(ada, IDS)));
        if (!done) continue;
        widened++;
        expectWidened(
          `seed ${seed} step ${step}: ${JSON.stringify(source)}`,
          text,
          done.changes,
          'ada',
        );
      }
    }
    expect(widened, 'edits written as replacements').toBeGreaterThan(0);
  }, 600_000);

  it('indents, outdents and changes the type of items: written and every order alike', () => {
    let widened = 0;
    const ops: FormatOp[] = [
      { kind: 'indent', by: 1 },
      { kind: 'indent', by: -1 },
      { kind: 'block', to: 'ol' },
      { kind: 'block', to: 'ul' },
      { kind: 'block', to: 'task' },
    ];
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed * 5 + 3);
      const text = listDocument(random);
      if (parse(text).warnings.length > 0) continue;
      const view = newestView(text);
      if (view.text.length === 0) continue;
      // At the first words of each of the first lines that are items.
      const starts = [...view.text.matchAll(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?=\S)/gm)]
        .slice(0, 6)
        .map((found) => found.index + found[0].length);
      for (const at of starts)
        for (const op of ops) {
          const range = { from: view.map.toSource(at, 1), to: view.map.toSource(at, 1) };
          if (attempt(() => fineFormat(text, range, op, context(ada, IDS)))) continue;
          const done = attempt(() => trackedFormat(text, range, op, context(ada, IDS)));
          if (!done) continue;
          widened++;
          expectWidened(`seed ${seed} ${JSON.stringify(op)} at ${at}`, text, done.changes, 'ada');
          expect(applyChanges(text, done.changes)).not.toBe(text);
        }
    }
    expect(widened, 'changes written as replacements').toBeGreaterThan(0);
  }, 600_000);
});

describe('a list replaced beside a place that reads wrongly already (#1372)', () => {
  // Build 22's Outdent section: Bo's pending deletion empties an item, which a reader takes as no
  // item, so the file's lists are not the newest view's. A replacement elsewhere leaves that as it is.
  const outdent =
    '## Outdent\n\n- Alpha\n  - Beta\n  - <!--del c8hx Gamma-->\n\n## Owners\n\nLast.\n';
  const ledger = `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  zbb9: {by: ada, at: 2026-11-01T10:00Z}\n  zcb9: {by: ada, at: 2026-11-01T10:00Z}\n  c8hx: {by: bo, at: 2026-11-19T14:06Z}\n-->\n`;
  // Ada's own Tab, then a letter at the start of the item's text: her insertion starts the block,
  // which a Shift-Tab can't write fine.
  const list =
    '- one\n  - <!--fmt zbb9 was=indent=0-->\n    <!--ins zcb9-->\n    a<!--/zcb9-->two<!--/zbb9-->\n- three\n';

  // A second place, Bo's pending deletion of a table's row, whose line below the table is a block of
  // the file and none of the view: with the emptied item, the two leave the file's shapes alike.
  const table = '| A | B |\n| - | - |\n| a1 | b1 |\n<!--del k3x9 row=1 \\| a2 \\| b2 \\|-->\n';
  const tableLedger = ledger.replace('-->\n', '  k3x9: {by: bo, at: 2026-11-19T14:06Z}\n-->\n');

  it('outdents the item as a replacement of its list, beside one or two such places, on either side', () => {
    const cases: [string, string][] = [
      ['before', `${outdent}\n${list}${ledger}`],
      ['after', `${list}\n${outdent}${ledger}`],
      ['on both sides', `${outdent}\n${list}\n${outdent.replaceAll('## ', '## More ')}${ledger}`],
      [
        'beside a pending row deletion too',
        `${outdent}\n${table}\nBetween.\n\n${list}${tableLedger}`,
      ],
    ];
    for (const [where, text] of cases) {
      const at = text.indexOf('two');
      const op: FormatOp = { kind: 'indent', by: -1 };
      const done = trackedFormat(text, { from: at, to: at }, op, context(ada, IDS));
      const after = applyChanges(text, done.changes);
      expect(newestView(after).text, where).toContain('- one\n- atwo\n- three');
      expect(after, `${where}: Bo’s deletion is as it was`).toContain(
        '  - <!--del c8hx Gamma-->\n',
      );
      // Every order of the decisions reads alike (micromark), though the file reads otherwise than
      // its view in the Outdent section from the start.
      const { outcomes, stuck } = everyOrder(after, (t) => readAs(bodyOf(t)));
      // (A decision the file could not make before, in the pending row deletion's states, it may still
      // not make; the replacement adds none.)
      expect(stuck.length, `${where}: stuck`).toBeLessThanOrEqual(
        everyOrder(text, (t) => readAs(bodyOf(t))).stuck.length,
      );
      for (const [decided, readings] of outcomes) {
        expect(readings.size, `${where}: ${decided} reads alike in every order`).toBe(1);
      }
    }
  });

  // A replacement that the shapes allow, but whose closer would land in indented code and read as
  // its text (the #1482 hole), is held by the reading check too: beside the Outdent section it is
  // written so that no marker reads as text, or not written.
  it('writes no replacement whose closer reads as text in code, beside such a place', () => {
    const code = '1. alpha\n   - one\n     > quoted\n   - two\n\n         code here\n2. next\n';
    const text = `${outdent}\n${code}${ledger}`;
    const at = text.indexOf('two');
    let done;
    try {
      done = trackedFormat(
        text,
        { from: at, to: at },
        { kind: 'indent', by: -1 },
        context(ada, IDS),
      );
    } catch {
      return;
    }
    expect(readAs(bodyOf(applyChanges(text, done.changes)))).not.toContain('&lt;!--');
  });
});
