// @vitest-environment happy-dom
// ⌘↩ and Return beside another person's mark, and ⌘↩ twice (#2464).
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { checkInvariants, invariantProblems, runScript, scriptRows, type Step } from './script.ts';

/** Bo's marks' text, read without their openers' carriers (format §3.3). */
const theirText = (file: string) =>
  parse(file)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) =>
      mark.segments
        .map((s) => file.slice(s.carrier?.to ?? s.content.from, s.content.to).replace(/\r/g, ''))
        .join('|'),
    );

describe('an opener in the older form gets its line, its text kept (format §3.3, #1974)', () => {
  // `- <!--ins k3x9-->One` is the older form, which Redlines never writes: the next edit in the
  // list gives the opener a line of its own. The line break and the indent after it are the
  // opener's carrier, not Bo's text: his id, author and text are kept, and accepting or rejecting
  // his insertion reads as before. No fold of his mark (#2464's ruling).
  const ROWS: [string, Step[], boolean, string][] = [
    ['⌘↩', ['Mod-Enter'], true, '- <ins>⏎  One</ins><split>⏎- ⏎- Next'],
    ['⌘↩', ['Mod-Enter'], false, '- <ins>⏎  One</ins>⏎- ⏎- Next'],
    ['Return', ['Enter'], true, '- <ins>⏎  One</ins><split>⏎- ⏎- Next'],
    // Undo back to the file as it was opened gives back its bytes, the older form included (#2572).
    ['⇧↩ ↩ ⌘Z', ['Shift-Enter', 'Enter', 'Mod-z'], false, '- <ins>One</ins>⏎- Next'],
  ];
  for (const [keys, steps, tc, file] of ROWS)
    for (const crlf of [false, true]) {
      const name = `${keys}, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
      it(name, () => {
        const doc = '- <ins>One</ins>‸⏎- Next';
        const script = {
          name,
          doc: crlf ? doc.replaceAll('⏎', '\r⏎') : doc,
          tc,
          others: 'bo',
          expect: crlf ? {} : { file },
        };
        const result = runScript({ ...script, keys: steps });
        checkInvariants(result);
        expect(theirText(result.file)).toEqual(theirText(runScript({ ...script, keys: [] }).file));
        expect(theirText(result.file)).toEqual(['One']);
      });
    }
});

describe('⌘↩ in the empty paragraph that Return or ⌘↩ opened is Return (#2464)', () => {
  // The block's end is the caret there. Before, ⌘↩ wrote the empty paragraph as blank lines alone,
  // which no reader shows (`One⏎⏎⏎After.`, and `One⏎` at the file's end).
  const SHAPES: [string, string, string?][] = [
    ['a paragraph', 'Before.⏎⏎One‸⏎⏎After.'],
    ['the last paragraph of the file', 'Before.⏎⏎One‸'],
    ['the last paragraph of the file, a final line break', 'Before.⏎⏎One‸⏎'],
    ['a quote', '> One‸⏎⏎After.'],
    ["a paragraph, Bo's deletion at its end", 'Before.⏎⏎On<del e>‸⏎⏎After.', 'bo'],
    ["a paragraph, Bo's deletion inside", 'Before.⏎⏎O<del x>ne‸⏎⏎After.', 'bo'],
  ];
  const FIRST: Step[] = ['Mod-Enter', 'Enter'];
  for (const [shape, doc, others] of SHAPES)
    for (const first of FIRST)
      for (const tc of [false, true])
        for (const crlf of [false, true]) {
          const name = `${shape}, ${first === 'Enter' ? '↩' : '⌘↩'} ⌘↩, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
          it(name, () => {
            const run = (keys: Step[]) =>
              runScript({
                name,
                doc: crlf ? doc.replaceAll('⏎', '\r⏎') : doc,
                keys,
                tc,
                expect: {},
                ...(others ? { others } : {}),
              });
            const cmd = run([first, 'Mod-Enter']);
            checkInvariants(cmd);
            const ret = run([first, 'Enter']);
            expect(cmd.file).toBe(ret.file);
            expect(cmd.caret).toBe(ret.caret);
            checkInvariants(run([first, 'Mod-Enter', { type: 'x' }]));
            checkInvariants(run([first, 'Mod-Enter', 'Mod-z']));
          });
        }

  it('pins the bytes: a paragraph, Track Changes off', () => {
    const result = runScript({
      name: 'pin',
      doc: 'Before.⏎⏎One‸⏎⏎After.',
      keys: ['Mod-Enter', 'Mod-Enter'],
      tc: false,
      expect: { file: 'Before.⏎⏎One⏎⏎&nbsp;⏎⏎After.', caret: 'Before.⏎⏎One⏎⏎&nbsp;⏎⏎‸⏎⏎After.' },
    });
    checkInvariants(result);
  });
  it('pins the bytes: the end of the file, Track Changes on', () => {
    const result = runScript({
      name: 'pin',
      doc: 'Before.⏎⏎One‸',
      keys: ['Mod-Enter', 'Mod-Enter'],
      tc: true,
      expect: {
        file: 'Before.⏎⏎One<ins><split>⏎⏎&nbsp;</ins>',
        caret: 'Before.⏎⏎One<ins><split>⏎⏎&nbsp;</ins>⏎⏎‸',
      },
    });
    checkInvariants(result);
  });
});

// The walk's seeds with ⌘↩ among its keys (`REDLINES_FUZZ=300`, deep run 51483285978), each as the
// smallest script that shows it. The invariants of the suite are held after every script.
describe('walk seed 38: ⌘↩ in the empty paragraph Return opened', () => {
  scriptRows([
    {
      name: 'Return, then ⌘↩',
      doc: 'One‸⏎⏎After.',
      keys: ['Enter', 'Mod-Enter'],
      tc: false,
      expect: { file: 'One⏎⏎&nbsp;⏎⏎After.', caret: 'One⏎⏎&nbsp;⏎⏎‸⏎⏎After.' },
    },
  ]);
});

describe('walk seeds 67 and 275: ⌘↩ with an empty paragraph or line held open above the caret', () => {
  // Return or Shift-Return at a block's start holds the empty block above it open while the caret
  // goes on in the text; ⌘↩ takes it away first, as leaving it does, in the same step to undo.
  scriptRows([
    {
      name: 'Shift-Return at the start of the text, then ⌘↩ (seed 67)',
      doc: 'Before.⏎⏎‸One⏎⏎After.',
      keys: ['Shift-Enter', 'Mod-Enter'],
      tc: false,
      expect: { file: 'Before.⏎⏎One⏎⏎After.', caret: 'Before.⏎⏎One⏎⏎‸⏎⏎After.' },
    },
    {
      name: 'Return at the start of the text, a letter typed, then ⌘↩ (seed 275)',
      doc: 'Before.⏎⏎‸One⏎⏎After.',
      keys: ['Enter', { type: 'x' }, 'Mod-Enter'],
      tc: false,
      expect: { file: 'Before.⏎⏎xOne⏎⏎After.', caret: 'Before.⏎⏎xOne⏎⏎‸⏎⏎After.' },
    },
    {
      name: 'the same, Track Changes on',
      doc: 'Before.⏎⏎‸One⏎⏎After.',
      keys: ['Enter', { type: 'x' }, 'Mod-Enter', { type: 'y' }],
      tc: true,
      expect: {},
    },
  ]);
});

describe('walk seeds 112, 46, 57 and 251: ⌘↩ over a selection acts where the caret is', () => {
  // Never the selection replaced, and never CodeMirror's blank line under the line.
  scriptRows([
    {
      name: 'a letter selected',
      doc: 'Before.⏎⏎[O]ne⏎⏎After.',
      keys: ['Mod-Enter'],
      tc: false,
      expect: { file: 'Before.⏎⏎One⏎⏎After.', caret: 'Before.⏎⏎One⏎⏎‸⏎⏎After.' },
    },
    {
      name: 'a letter selected, Track Changes on (seed 112)',
      doc: '- One [a]lpha⏎⏎## Next',
      keys: ['Mod-Enter', { type: 'x' }],
      tc: true,
      expect: {},
    },
    {
      name: "an item's end to the next item's start (seed 46)",
      doc: '1) plan‸⏎* ship⏎  beta',
      keys: ['Shift-ArrowRight', 'Mod-Enter', 'Enter'],
      tc: false,
      expect: {},
    },
    {
      name: "an item's end to the next paragraph's start (seed 57)",
      doc: '2. beta⏎   plan‸⏎⏎code text',
      keys: ['Shift-ArrowRight', 'Mod-Enter'],
      tc: false,
      expect: { file: '2. beta⏎   plan⏎⏎code text', caret: '2. beta⏎   plan⏎⏎code text⏎⏎‸' },
    },
    {
      name: 'from an empty item into the next (seed 251)',
      doc: '+ code plan‸⏎+ text plan⏎⏎+ ship',
      keys: ['Mod-Enter', 'Enter', 'Shift-ArrowRight', 'Mod-Enter', { decide: 'reject' }],
      tc: true,
      expect: {},
    },
  ]);
});

describe('⌘↩ over a selection in a block with no text to plan in is ⌘↩ at a caret there (#2537)', () => {
  // Code, an HTML block, math and front matter: nothing is planned at the caret, and the key is
  // CodeMirror's line under the line, as at a caret at the selection's head. Never a key that does
  // nothing (#2537's review). Front matter with Track Changes on writes nothing, as at a caret.
  const ROWS: [string, string, string, string][] = [
    [
      'fenced code',
      'Before.⏎⏎```⏎One [tw]o⏎```⏎⏎After.',
      'Before.⏎⏎```⏎One two⏎‸⏎```⏎⏎After.',
      'Before.⏎⏎<sub ```⏎One two⏎```⏎>⏎⏎```⏎One two⏎‸⏎```⏎</sub>⏎After.',
    ],
    [
      'indented code',
      'Before.⏎⏎    One [tw]o⏎⏎After.',
      'Before.⏎⏎    One two⏎    ‸⏎⏎After.',
      'Before.⏎⏎    One two⏎    ‸⏎⏎After.',
    ],
    [
      'an HTML block',
      'Before.⏎⏎<div>⏎One [tw]o⏎</div>⏎⏎After.',
      'Before.⏎⏎<div>⏎One two⏎  ‸⏎</div>⏎⏎After.',
      'Before.⏎⏎<sub <div>⏎One two⏎</div>⏎>⏎⏎<div>⏎One two⏎  ‸⏎</div>⏎⏎</sub>⏎After.',
    ],
    [
      'math',
      'Before.⏎⏎$$⏎One [tw]o⏎$$⏎⏎After.',
      'Before.⏎⏎$$⏎One two⏎‸⏎$$⏎⏎After.',
      'Before.⏎⏎<sub $$⏎One two⏎$$⏎>⏎⏎$$⏎One two⏎‸⏎$$⏎</sub>⏎After.',
    ],
    [
      'front matter',
      '---⏎title: [tw]o⏎---⏎⏎After.',
      '---⏎title: two⏎‸⏎---⏎⏎After.',
      '---⏎title: [tw]o⏎---⏎⏎After.',
    ],
  ];
  for (const [name, doc, off, on] of ROWS)
    for (const crlf of [false, true])
      for (const tc of [false, true]) {
        const label = `${name}, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
        it(label, () => {
          const lf = (text: string) => (crlf ? text.replaceAll('⏎', '\r⏎') : text);
          const selected = runScript({
            name: label,
            doc: lf(doc),
            keys: ['Mod-Enter'],
            tc,
            expect: {},
          });
          expect(selected.caret, label).toBe(tc ? on : off);
          // The same as ⌘↩ at a caret at the selection's head.
          const head = doc.replace(
            /\[([^\]]*)\]/,
            (_, text: string) => `${text.slice(0, -1)}‸${text.slice(-1)}`,
          );
          const caret = runScript({
            name: label,
            doc: lf(head),
            keys: ['Mod-Enter'],
            tc,
            expect: {},
          });
          expect(selected.file, label).toBe(caret.file);
          // Its refusal and the invariants as the caret's (CodeMirror's line in indented code is a
          // line of spaces after it, and front matter with Track Changes on is refused, at a caret too).
          expect(selected.refusals, label).toEqual(caret.refusals);
          expect(invariantProblems(selected), label).toEqual(invariantProblems(caret));
        });
      }
});

describe('walk seed 131: Shift-← from the empty paragraph at the end of the file, after a closer', () => {
  // The selection's end stays before the closers ahead of the ledger, never inside them.
  scriptRows([
    {
      name: 'after ⌘↩',
      doc: 'Before.⏎⏎One <ins>two</ins>‸',
      keys: ['Mod-Enter', 'Shift-ArrowLeft'],
      tc: false,
      others: 'bo',
      expect: { caret: 'Before.⏎⏎One <ins>two‸</ins>' },
    },
    {
      name: 'after Return',
      doc: 'Before.⏎⏎One <ins>two</ins>‸',
      keys: ['Enter', 'Shift-ArrowLeft'],
      tc: true,
      others: 'bo',
      expect: { caret: 'Before.⏎⏎One <ins>two‸</ins>' },
    },
  ]);
});
