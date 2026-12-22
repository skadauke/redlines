// A list command on an item with no text beside a pending deletion, replacement or move that runs
// into the list, out of it, or takes an item's text (the third look at #2179): written soundly with
// every mark live, or held back (refused here; the editor asks to make it without tracking where
// it can). Never a file that reads otherwise once a mark is decided, and never a mark folded.
import { expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { trackedFormat } from './formatting.ts';
import { trackedEdit } from './track.ts';
import { parse } from './parse.ts';
import { blockRunAt, neighbourGap, trackedBlockMove } from './block-move.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { ada, bo, context } from './test-helpers.ts';
const SPARE = ['m7w2', 'h3k9', 'z5x8', 'q6r4', 't8v3', 'w2n6', 'g9s4', 'c3d7'];
const LISTS: Record<string, string> = {
  'loose ul': 'Intro.\n\n- alpha\n\n- \n\n- gamma\n\nAfter.\n',
  'loose ol': 'Intro.\n\n1. alpha\n\n2. \n\n3. gamma\n\nAfter.\n',
  'loose task': 'Intro.\n\n- [ ] alpha\n\n- [ ] \n\n- [ ] gamma\n\nAfter.\n',
  'tight ul': 'Intro.\n\n- alpha\n- \n- gamma\n\nAfter.\n',
  'tight ol': 'Intro.\n\n1. alpha\n2. \n3. gamma\n\nAfter.\n',
  'tight task': 'Intro.\n\n- [ ] alpha\n- [ ] \n- [ ] gamma\n\nAfter.\n',
};
const MARKS: [string, (t: string) => [number, number]][] = [
  ['from Intro into alpha', (t) => [t.indexOf('Intro') + 2, t.indexOf('alpha') + 3]],
  ['alpha text', (t) => [t.indexOf('alpha'), t.indexOf('alpha') + 5]],
  [
    'from Intro to the first marker',
    (t) => [
      t.indexOf('Intro') + 2,
      t.indexOf('alpha') - (t.includes('[ ] alpha') ? 6 : t.includes('1. alpha') ? 3 : 2),
    ],
  ],
  ['from Intro to alpha', (t) => [t.indexOf('Intro') + 2, t.indexOf('alpha')]],
  ['out of gamma into After', (t) => [t.indexOf('gamma') + 2, t.indexOf('After') + 2]],
  ['gamma text', (t) => [t.indexOf('gamma'), t.indexOf('gamma') + 5]],
];
function kin(log: (line: string) => void) {
  const out: Record<string, number> = {};
  for (const eol of ['\n', '\r\n'])
    for (const [ln, lf] of Object.entries(LISTS))
      for (const [mn, span] of MARKS)
        for (const kind of ['del', 'sub', 'move-down', 'move-up'] as const)
          for (const who of [bo, ada]) {
            const text = lf.replaceAll('\n', eol);
            const [f, t] = span(text);
            let doc: string;
            try {
              if (kind.startsWith('move')) {
                if (mn !== 'alpha text' && mn !== 'gamma text' && mn !== 'from Intro into alpha')
                  continue;
                const run = blockRunAt(text, { from: f, to: f });
                const gap = run && neighbourGap(run, kind === 'move-up');
                const moved =
                  run && gap && trackedBlockMove(text, run, gap, context(who, ['k3x9', ...SPARE]));
                if (!moved) continue;
                doc = applyChanges(text, moved.changes);
              } else
                doc = applyChanges(
                  text,
                  trackedEdit(
                    text,
                    { from: f, to: t, insert: kind === 'sub' ? 'Q' : '' },
                    context(who, ['k3x9', ...SPARE]),
                  ),
                );
            } catch {
              continue;
            }
            const m = /^(?:- (?:\[ \] )?|2\. )\r?$/m.exec(doc);
            if (!m) {
              log(`NOEMPTY ${ln} ${mn}`);
              continue;
            }
            const at = m.index + m[0].replace('\r', '').length;
            for (const to of ['task', 'ol', 'ul'] as const) {
              let cls: string;
              try {
                const after = applyChanges(
                  doc,
                  trackedFormat(
                    doc,
                    { from: at, to: at },
                    { kind: 'block', to },
                    context(ada, ['p4q8', ...SPARE]),
                  ).changes,
                );
                if (after === doc) cls = 'nothing';
                else if (
                  !parse(doc).marks.every((m) =>
                    parse(after).marks.some((mark) => mark.id === m.id),
                  )
                )
                  cls = 'FOLDED';
                else {
                  try {
                    expectSound('k', after);
                    expectEveryOrderRead('k', after);
                    cls = 'sound';
                  } catch {
                    cls = 'WRONG';
                  }
                }
              } catch (e) {
                if (!(e instanceof EditError)) throw e;
                cls = 'refused';
              }
              const key = `${ln} | ${mn} | ${kind} ${who.handle} | ${to}`;
              out[key + (eol === '\n' ? '' : ' crlf')] = 0;
              log(`K ${cls} ${key}${eol === '\n' ? '' : ' crlf'}`);
            }
          }
}
it('writes soundly or holds back, beside a change into or out of the list (#2179, third look)', () => {
  const seen: Record<string, number> = {};
  const bad: string[] = [];
  kin((line) => {
    const cls = line.split(' ')[1]!;
    seen[cls] = (seen[cls] ?? 0) + 1;
    if (cls === 'WRONG' || cls === 'FOLDED') bad.push(line);
  });
  expect(bad).toEqual([]);
  expect(seen.sound, 'written').toBeGreaterThan(50);
  expect(seen.refused, 'held back').toBeGreaterThan(50);
}, 600_000);
