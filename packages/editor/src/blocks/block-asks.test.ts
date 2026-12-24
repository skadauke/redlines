// @vitest-environment happy-dom
// The block types' grays ask the format (#1601), which can take a second in a list with others'
// changes. A keystroke asks the commands ahead of time (`askingAhead`: the host's menu bar, a
// toolbar left open), and gets the reason given last; the format is asked when the typing stops,
// and then the menus are told (`commandsSettled`). What a person sees once it has settled, and what
// is asked when a person looks (`getUiState`, a menu opening, a key), is the format's answer as
// #1769 gave it at every keystroke.
import { forceParsing } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFormatting } from '../../../../plugins/formatting/src/index.ts';
import { createToolbar } from '../../../../plugins/toolbar/src/index.ts';
import { commandsSettled } from '../commands.ts';
import { createEditor, type Editor, type EditorUiState } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };

interface Mounted {
  editor: Editor;
  /** What the editor last told the host (`onUiState`). */
  told: () => EditorUiState;
  /** How many times the block types have settled. */
  settled: () => number;
  remove: () => void;
}

const mounted: Mounted[] = [];

afterEach(() => {
  for (const { editor, remove } of mounted.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(doc: string, tracking: boolean, formatting = true): Mounted {
  const parent = document.createElement('div');
  document.body.append(parent);
  let last: EditorUiState | null = null;
  const editor = createEditor(parent, {
    doc,
    author: ada,
    tracking,
    onUiState: (ui) => (last = ui),
  });
  let settles = 0;
  editor.addExtension(
    EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        if (tr.effects.some((effect) => effect.is(commandsSettled))) settles++;
      }
    }),
  );
  const remove = formatting
    ? createFormatting(editor, { author: ada, notice: () => {} })
    : () => {};
  const result: Mounted = {
    editor,
    told: () => last ?? editor.getUiState(),
    settled: () => settles,
    remove,
  };
  mounted.push(result);
  return result;
}

function select(editor: Editor, at: number): void {
  editor.view.dispatch({ selection: { anchor: at } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
}

function type(editor: Editor, letter: string): void {
  const at = editor.view.state.selection.main.head;
  editor.view.dispatch(
    editor.view.state.update({
      changes: { from: at, insert: letter },
      selection: { anchor: at + letter.length },
      userEvent: 'input.type',
    }),
  );
}

/**
 * Lets the typing stop: runs the clock past the wait after the last keystroke (the formatting
 * plugin's `SETTLE_AFTER`, 300 ms) and through the tasks that then ask the format one block type
 * each. The clock is fake (`fakeClock`), so a busy machine takes as many steps as an idle one: real
 * time let a slow ask outlast the wait for it (#2195).
 */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(10_000);
}

/** Fakes the timers for the tests of a describe that let the typing stop (`settle`). */
function fakeClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

const blockReasons = (ui: EditorUiState) =>
  Object.fromEntries(Object.entries(ui.disabledReasons).filter(([id]) => id.startsWith('block.')));

const ledger = (ids: readonly string[]) =>
  `\n<!-- redlines\nversion: 1\nmarks:\n${ids.map((id) => `  ${id}: {by: bo, at: 2026-10-31T09:30Z}\n`).join('')}-->\n`;

/** A list two levels deep, with Bo's insertions, substitutions, a deletion and formats in it: the
 * shape of the document whose block types' asks took a second each (typing-order's seed 57). */
const NESTED = `* ship plan <!--ins mcbn-->gamma<!--/mcbn--> note review text
  * plan code note alpha ship note

  - code

  * note note

1. delta

   note code alpha <!--fmt mfbk +bold-->**delta**<!--/mfbk--> note delta
   + gamma gamma gamma <!--sub mgb5 ship-->gamma<!--/mgb5--> alpha note <!--sub mhbp text-->delta<!--/mhbp--> code code code
     + alpha text gamma <!--fmt mjbw +bold-->**beta**<!--/mjbw--> note

       1. note
       2. beta <!--fmt mkb2 +italic-->*alpha*<!--/mkb2--> plan

     + note plan<!--del mmbw text-->code<!--fmt mnb4 +italic-->*alpha*<!--/mnb4--> delta ship

     + note plan <!--fmt mpbp +italic-->*note*<!--/mpbp--> delta alpha
   - plan ship plan
${ledger(['mcbn', 'mfbk', 'mgb5', 'mhbp', 'mjbw', 'mkb2', 'mmbw', 'mnb4', 'mpbp'])}`;

/** Documents with Bo's changes near the caret, and where the caret goes (after the text given). */
const CASES: readonly (readonly [string, string, string])[] = [
  ['a numbered item that holds a list with changes', NESTED, '1. delt'],
  ['a nested list', NESTED, '  * note no'],
  ['a nested list, its first item', NESTED, '* ship pl'],
  ['a nested list, deep', NESTED, '       2. be'],
  [
    'a nested ordered item with an insertion',
    `Intro.\n\n1. one\n   1. in<!--ins b1-->ne<!--/b1-->r\n2. two\n${ledger(['b1'])}`,
    '1. in',
  ],
  [
    'a quote of two paragraphs with an insertion',
    `> One <!--ins b2-->more<!--/b2--> line.\n>\n> Two.\n\nAfter.\n${ledger(['b2'])}`,
    '> One ',
  ],
  [
    'an item holding a code block, by an insertion',
    `- First <!--ins b3-->item<!--/b3-->\n\n  \`\`\`\n  code\n  \`\`\`\n\nOutro.\n${ledger(['b3'])}`,
    '- Fir',
  ],
];

describe('the block types asked ahead of time (#1601)', () => {
  fakeClock();
  it.each([false, true])(
    'end, once the typing stops, at what the format says, as asked at once (tracking %s)',
    async (tracking) => {
      for (const [name, doc, after] of CASES) {
        const at = doc.indexOf(after) + after.length;
        expect(at, name).toBeGreaterThanOrEqual(after.length);
        // The caret comes there, and a letter is typed: each asked ahead of time.
        const lazy = mount(doc, tracking);
        select(lazy.editor, 0);
        select(lazy.editor, at);
        type(lazy.editor, 'x');
        await settle();
        expect(lazy.settled(), `${name}: the format was asked when the typing stopped`).toBe(1);
        // The same document and caret, asked at once, with nothing kept: #1769's answer.
        const typed = lazy.editor.getDoc();
        const eager = mount(typed, tracking);
        select(eager.editor, lazy.editor.view.state.selection.main.head);
        const answer = blockReasons(eager.editor.getUiState());
        expect(blockReasons(lazy.told()), name).toEqual(answer);
        expect(blockReasons(lazy.editor.getUiState()), name).toEqual(answer);
      }
    },
    120_000,
  );

  it('gives a key and getUiState the format’s answer at once, before the typing stops', () => {
    const doc = `Intro.\n\n1. one\n   1. in<!--ins b1-->ne<!--/b1-->r\n2. two\n${ledger(['b1'])}`;
    const lazy = mount(doc, false);
    // Numbered List is on in the paragraph, and asked ahead of time it stays on in the nested item
    // until the format answers.
    select(lazy.editor, doc.indexOf('Intro') + 2);
    expect(lazy.editor.getUiState().disabledReasons['block.ol']).toBeUndefined();
    select(lazy.editor, doc.indexOf('1. in') + 5);
    expect(lazy.told().disabledReasons['block.ol']).toBeUndefined();
    // Asked when a person looks, the reason is the format's.
    const eager = mount(doc, false);
    select(eager.editor, doc.indexOf('1. in') + 5);
    const reason = eager.editor.getUiState().disabledReasons['block.ol'];
    expect(reason).toMatch(/^A block inside a list or a quote can't change type\./);
    expect(lazy.editor.getUiState().disabledReasons['block.ol']).toBe(reason);
    // The key is refused, with the format's words, and changes nothing.
    expect(lazy.editor.commands.run('block.ol')).toBe(false);
    expect(lazy.editor.getDoc()).toBe(doc);
  });
});

describe('a toolbar left open, docked (#1601)', () => {
  fakeClock();
  it('shows a menu’s block types as the format says when the menu opens, typed or not', async () => {
    const doc = `Intro.\n\n1. one\n   1. in<!--ins b1-->ne<!--/b1-->r\n2. two\n${ledger(['b1'])}`;
    const lazy = mount(doc, false);
    const toolbar = createToolbar(lazy.editor, { notice: () => {} });
    mounted.push({ ...lazy, remove: () => (toolbar.destroy(), lazy.remove()) });
    select(lazy.editor, doc.indexOf('Intro') + 2);
    expect(toolbar.toggle()).toBe(true);
    const numbers = () =>
      document.querySelector<HTMLElement>('.rl-toolbar [data-command="block.ol"]')!;
    const list = [...document.querySelectorAll<HTMLElement>('.rl-toolbar .rl-toolbar-top')].find(
      (top) => top.textContent?.includes('Paragraph'),
    )!;
    expect(numbers().getAttribute('aria-disabled')).toBe('false');
    // Into the nested item, as a keystroke: asked ahead of time, Numbered List is shown as before.
    select(lazy.editor, doc.indexOf('1. in') + 5);
    expect(numbers().getAttribute('aria-disabled')).toBe('false');
    // The menu opens with the format's answer.
    list.click();
    expect(numbers().getAttribute('aria-disabled')).toBe('true');
    list.click();
    // And it stays when the typing stops.
    await settle();
    expect(numbers().getAttribute('aria-disabled')).toBe('true');
  });
});

const median = (values: readonly number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
};

/** Milliseconds a typed letter takes at the caret, the median of `rounds`. */
function keystroke(mounted: Mounted, rounds: number): number {
  const runs: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    type(mounted.editor, 'x');
    runs.push(performance.now() - start);
  }
  return median(runs);
}

/**
 * What a keystroke in a list item may cost with the formatting plugin, as a multiple of the same
 * keystroke in the same editor without it. Measured on a development Mac at 1.1 to 1.2 times, with
 * Track Changes off and on; with every block type asked of the format at each keystroke, as #1769
 * did, it was 3,000 times with Track Changes off (2.1 s a keystroke, Bulleted List and Checkboxes
 * a second each) and 4 times with it on. The bound leaves CI's runners room five times over the
 * local reading and still fails a keystroke that asks the format about one block type with Track
 * Changes off.
 */
const PLUGIN_TIMES = 6;

// A timing test: it runs with REDLINES_COST set, as CI's full runs do, since a busy machine can't
// time it; a run over the bound is timed again before it fails.
describe.skipIf(!process.env['REDLINES_COST'])('the cost of a keystroke in a list item', () => {
  it.each([false, true])(
    'pays for no block type’s question to the format (tracking %s)',
    (tracking) => {
      const at = NESTED.indexOf('1. delt') + '1. delt'.length;
      const measure = () => {
        const bare = mount(NESTED, tracking, false);
        const plugin = mount(NESTED, tracking);
        select(bare.editor, at);
        select(plugin.editor, at);
        // Warm: the first keystrokes compile what the rest run.
        keystroke(bare, 5);
        keystroke(plugin, 5);
        return { bare: keystroke(bare, 15), plugin: keystroke(plugin, 15) };
      };
      let result = measure();
      for (let again = 0; again < 2 && result.plugin > result.bare * PLUGIN_TIMES; again++) {
        result = measure();
      }
      console.log(
        `cost: a keystroke in a list item, tracking ${tracking}: ${result.plugin.toFixed(2)} ms with the plugin, ${result.bare.toFixed(2)} ms without`,
      );
      expect(result.plugin).toBeLessThan(result.bare * PLUGIN_TIMES);
    },
    120_000,
  );
});
