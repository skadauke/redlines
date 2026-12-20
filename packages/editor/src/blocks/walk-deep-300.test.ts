// @vitest-environment happy-dom
// Walk seeds of the deep run (`REDLINES_FUZZ=300`, the `deep.yml` workflow, run 44184581590), each
// as the smallest script that shows it. The invariants of the suite are held after every script.
import { forceParsing, syntaxTree } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkInvariants, runScript, scriptRows, type Step } from './script.ts';

describe('walk seed 276: Return in the indentation of an indented code block opens the paragraph above it', () => {
  scriptRows([
    {
      name: 'after Return and a selection that leaves the empty paragraph, Shift-Return, Return',
      doc: '    ‸code ',
      keys: ['Enter', 'Shift-ArrowRight', 'Shift-Enter', 'Enter'],
      tc: false,
      expect: {},
    },
    {
      name: 'Return at the start of the line, ahead of the indentation, after a blank line',
      doc: 'x⏎⏎‸    code ',
      keys: ['Enter'],
      tc: false,
      expect: { file: 'x⏎⏎    code ' },
    },
  ]);
});

describe('walk seed 294: a decision that comes down on the open empty paragraph takes it back', () => {
  scriptRows([
    {
      name: 'Return twice at the end of the last heading, the insertion rejected, Track Changes on',
      doc: '## ship‸⏎',
      keys: ['Enter', 'Enter', { decide: 'reject' }],
      tc: true,
      expect: { file: '## ship⏎' },
    },
    {
      name: 'a letter typed in the first paragraph, Return after it, the insertion rejected',
      doc: 'ship‸⏎',
      keys: ['Enter', { type: 'x' }, 'Enter', { decide: 'reject' }],
      tc: true,
      expect: { file: 'ship⏎' },
    },
  ]);
});

describe('walk seed 281: Shift-Return at a thematic break is what Return is', () => {
  scriptRows([
    {
      name: 'at its start, Track Changes off',
      doc: 'x⏎⏎‸---⏎⏎y',
      keys: ['Shift-Enter'],
      tc: false,
      expect: { file: 'x⏎⏎---⏎⏎y' },
    },
    {
      name: 'at its end, Track Changes off',
      doc: 'x⏎⏎---‸⏎⏎y',
      keys: ['Shift-Enter'],
      tc: false,
      expect: { file: 'x⏎⏎---⏎⏎y' },
    },
    {
      name: 'after an agent wrote above it (the seed)',
      doc: '‸---',
      keys: [{ agent: 'The agent wrote this.' }, { type: 'new words ' }, 'Mod-z', 'Shift-Enter'],
      tc: false,
      expect: {},
    },
  ]);
});

describe('walk seed 270: Undo of an agent’s step leaves the caret out of a table’s hidden syntax', () => {
  scriptRows([
    {
      name: 'an agent’s paragraph above a table taken back (Mod-Shift-z is Undo in the walks)',
      doc: '| | |⏎| - | - |⏎text ship‸',
      keys: [
        { agent: 'The agent wrote this.' },
        'Enter',
        { agent: 'The agent wrote this.' },
        'Mod-Shift-z',
      ],
      tc: true,
      expect: {},
    },
  ]);
});

// #1843: the same script once failed on CI, and passed on its rerun. CodeMirror parses to a budget of
// time, and on a slow runner the parse in Undo's step stopped short of the table: the caret was put
// where the table's hidden syntax is, and the table's stops weren't known yet. When the parse went
// on and found the table, nothing took the caret out (a transaction that moves neither the text nor
// the selection was left alone). Here the clock leaps at each look during Undo, as a slow machine's
// does, and the parse is then finished, as the page's idle parse finishes it.
describe('walk seed 270 with the parse cut short in Undo, as on a slow runner (#1843)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('the caret is taken out of the table’s hidden syntax when the parse goes on and finds it', () => {
    let now = Date.now();
    let leap = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += leap));
    const keys: Step[] = [
      { agent: 'The agent wrote this.' },
      'Enter',
      { agent: 'The agent wrote this.' },
      'Mod-Shift-z',
    ];
    let cutShort = false;
    const result = runScript(
      {
        name: 'seed 270, the parse cut short',
        doc: '| | |⏎| - | - |⏎text ship‸',
        keys,
        tc: true,
        expect: {},
      },
      {
        light: true,
        onStep: (editor, index) => {
          const { view } = editor;
          if (index === keys.length - 2) leap = 30;
          if (index === keys.length - 1) {
            leap = 0;
            cutShort = syntaxTree(view.state).length < view.state.doc.length;
            forceParsing(view, view.state.doc.length, 5000);
          }
        },
      },
    );
    expect(cutShort, 'the parse in Undo stopped short of the end').toBe(true);
    expect(result.hiddenCaret).toBeNull();
    checkInvariants(result);
  });
});

describe('walk seed 201: an agent’s edit on the open empty paragraph’s lines', () => {
  scriptRows([
    {
      name: 'Return before a paragraph whose text starts with a space, Track Changes on, then the edit',
      doc: '+ alpha⏎⏎   ‸gamma ',
      keys: ['Enter', { agent: 'The agent wrote this.' }],
      tc: true,
      expect: {},
    },
    {
      name: 'the same Return alone keeps the caret in its block',
      doc: '+ alpha⏎⏎   ‸gamma ',
      keys: ['Enter'],
      tc: true,
      expect: {},
    },
  ]);
});

describe('bare-marker walk seeds 80 and 260: Return in a bare marker whose write replaces the whole list', () => {
  scriptRows([
    {
      name: 'a numbered bare marker, a list after it (seed 80), Track Changes on',
      doc: '1) plan⏎2)‸⏎⏎1) ',
      keys: ['Enter'],
      tc: true,
      expect: { file: '1) plan⏎2)⏎⏎1) ' },
    },
    {
      name: 'a bare marker under a nested one (seed 260), Track Changes on',
      doc: '- alpha⏎  +⏎-‸⏎- ',
      keys: ['Enter'],
      tc: true,
      expect: { file: '- alpha⏎  +⏎-⏎- ' },
    },
    {
      name: 'a numbered bare marker, a list with text after it: the closer of the substitution stands behind that text (seed 80 in full)',
      doc: '1) review plan⏎   +⏎2)‸⏎⏎1) delta gamma⏎-⏎',
      keys: ['Enter'],
      tc: true,
      expect: { file: '1) review plan⏎   +⏎2)⏎⏎1) delta gamma⏎-⏎' },
    },
    {
      name: 'a bare marker under a nested one, items with text after it (seed 260 in full)',
      doc: '- note⏎  +⏎-‸⏎- delta⏎',
      keys: ['Enter'],
      tc: true,
      expect: { file: '- note⏎  +⏎-⏎- delta⏎' },
    },
  ]);
});
