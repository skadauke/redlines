// @vitest-environment happy-dom
// The write under a callout's head made in the callout's stretch of the file (#2176), against the
// same write made in the whole text (#2183): ⇧↩ at the start of a callout's text, then keys, with
// Track Changes on, in files with other people's and the author's own marks far from the callout
// (insertions, deletions, replacements, formats, splits, moves, comment threads), and in files with
// no ledger yet. The whole file's bytes, the ledger's included, and what the person is asked are
// the same both ways; every mark outside the stretch keeps its author.
import { runScopeHandlers } from '@codemirror/view';
import {
  addComment,
  applyChanges,
  blockRunAt,
  type EditContext,
  neighbourGap,
  newestView,
  parse,
  trackedBlockMove,
  trackedEdit,
  trackedFormat,
} from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { expectSound } from '../../../format/src/oracle.ts';
import { ada, bo, context, randomIds } from '../../../format/src/test-helpers.ts';
import { createEditor, type Editor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { editSourceFacet, excerptWrites } from '../tracked/typing.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  excerptWrites.on = true;
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A deterministic random source, the same for both runs of a row. */
function source(seed: number): (n: number) => Uint8Array {
  let state = seed;
  return (n) =>
    Uint8Array.from({ length: n }, () => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return state >>> 24;
    });
}

interface Played {
  doc: string;
  asked: string[];
  /** Whether the write was made in the stretch. */
  excerpt: boolean;
}

/** ⇧↩ at `at` in `text`, then `keys`, as Ada with Track Changes on, the stretch's write on or off. */
async function play(
  text: string,
  at: number,
  keys: readonly string[],
  excerpt: boolean,
  random: (n: number) => Uint8Array = source(7),
): Promise<Played> {
  excerptWrites.on = excerpt;
  const taken = excerptWrites.taken;
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const editor = parsed(
    createEditor(parent, {
      doc: text,
      ...(/^:::/m.test(text) ? { dialect: 'pandoc' as const } : {}),
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: true,
      view: 'redlines',
      askUntracked: {
        ask: (reason) => {
          asked.push(reason);
          return Promise.resolve('cancel');
        },
        skip: () => false,
      },
      extensions: [editSourceFacet.of({ now: () => new Date('2026-11-01T10:00Z'), random })],
    }),
  );
  open.push(editor);
  const { view } = editor;
  view.dispatch({ selection: { anchor: at } });
  const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true });
  expect(runScopeHandlers(view, shift, 'editor')).toBe(true);
  for (const key of keys) {
    if (key.length === 1)
      view.dispatch(view.state.replaceSelection(key), { userEvent: 'input.type' });
    else runScopeHandlers(view, new KeyboardEvent('keydown', { key, bubbles: true }), 'editor');
    await tick();
  }
  await tick();
  const doc = editor.getDoc();
  editor.destroy();
  open.splice(open.indexOf(editor), 1);
  excerptWrites.on = true;
  return { doc, asked, excerpt: excerptWrites.taken > taken };
}

const FAR_BEFORE = [
  'Far one before, with words.',
  'Far two before, with words.',
  'Far three before.',
];
const FAR_AFTER = ['Far one after.', 'Far two after, with words.', 'Far three after, with words.'];

/** A file: far paragraphs, the block before, the callout, the block after, far paragraphs. */
function base(head: string, before: string, after: string): { text: string; at: number } {
  const quarto = head.startsWith(':');
  const callout = quarto ? `${head}\nApples and pears.\n:::` : `${head}\n> Apples and pears.`;
  const blocks = [...FAR_BEFORE, before, callout, after, ...FAR_AFTER].filter((b) => b !== '');
  const text = `${blocks.join('\n\n')}\n`;
  return { text, at: text.indexOf('Apples') };
}

const time = '2026-10-31T09:00Z';
const as = (who: typeof ada, seed: number): EditContext => ({
  author: who,
  time,
  random: source(seed),
});

/** The source range of `find` in the block that starts with `block`. */
function rangeIn(text: string, block: string, find: string): { from: number; to: number } {
  const start = text.indexOf(block);
  if (start < 0) throw new Error(`no block ${block}`);
  const from = text.indexOf(find, start);
  return { from, to: from + find.length };
}

const edit =
  (who: typeof ada, seed: number, block: string, find: string, insert: string) => (text: string) =>
    applyChanges(text, trackedEdit(text, { ...rangeIn(text, block, find), insert }, as(who, seed)));

/** A block moved down past its next sibling, by Bo: the block that starts with `block`. */
const moveDown = (block: string) => (text: string) => {
  const { map } = newestView(text);
  const view = newestView(text).text;
  const from = view.indexOf(block);
  const run = blockRunAt(text, { from: map.toSource(from, 1), to: map.toSource(from, 1) });
  const gap = run && neighbourGap(run, false);
  const moved = run && gap && trackedBlockMove(text, run, gap, as(bo, 41));
  if (!moved) throw new Error(`no move of ${block}`);
  return applyChanges(text, moved.changes);
};

/** The block right after the callout moved down past the next one, by Bo: one end of the move in
 * the stretch, the other outside it. */
const moveAfterCallout = (text: string) => {
  const start = text.indexOf('\n\n', text.indexOf('Apples and pears.')) + 2;
  const block = text.slice(start, text.indexOf('\n', start));
  return moveDown(block)(text);
};

const comment = (from: string, to: string) => (text: string) => {
  const start = text.indexOf(from);
  const end = text.indexOf(to) + to.length;
  return applyChanges(
    text,
    addComment(text, { from: start, to: end }, 'A note.', as(bo, 43)).changes,
  );
};

const bold = (block: string, find: string) => (text: string) =>
  applyChanges(
    text,
    trackedFormat(
      text,
      rangeIn(text, block, find),
      { kind: 'inline', format: 'bold', on: true },
      as(bo, 47),
    ).changes,
  );

/** What stands outside the stretch: each a way to change the file before the keys. */
const OUTSIDE: Record<string, ((text: string) => string)[]> = {
  none: [],
  "Bo's insertion far before": [edit(bo, 11, FAR_BEFORE[0]!, 'one', 'only one')],
  "Ada's own insertion far before": [edit(ada, 13, FAR_BEFORE[0]!, 'one', 'only one')],
  "Bo's deletion far after": [edit(bo, 17, FAR_AFTER[2]!, ' words', '')],
  "Bo's replacement far before": [edit(bo, 19, FAR_BEFORE[0]!, 'one', 'uno')],
  "Bo's format far after": [bold(FAR_AFTER[2]!, 'three')],
  "Bo's split far before": [edit(bo, 23, FAR_BEFORE[0]!, ', with', '.\n\nWith')],
  "Bo's move far before": [moveDown(FAR_BEFORE[0]!)],
  "Bo's move from the block after the callout to beyond the stretch": [moveAfterCallout],
  "Bo's comment far before": [comment('Far one before', 'one before')],
  "Bo's comment from far before to the far side of the callout": [
    comment('Far two before', 'Far one after'),
  ],
  'all of them, far on both sides': [
    edit(bo, 11, FAR_BEFORE[0]!, 'one', 'only one'),
    edit(ada, 29, FAR_AFTER[2]!, ' words', ''),
    bold(FAR_AFTER[1]!, 'two'),
    comment('Far two before', 'two before'),
    moveDown(FAR_BEFORE[1]!),
  ],
};

const HEADS = ['> [!NOTE]', '> [!tip] A title', '::: {.callout-note}'];
const BEFORE = ['', 'Before para.'];
const AFTER = ['', 'After para.', '- an item\n- another'];
const KEYS: readonly (readonly string[])[] = [
  ['x'],
  ['x', 'y', 'z'],
  ['x', 'Backspace'],
  ['x', 'Enter', 'q'],
];

/** The ids of marks in `text`, with whether the parse reads each with its author. */
function authors(text: string): Map<string, string> {
  return new Map(parse(text).marks.map((mark) => [mark.id, mark.entry.by]));
}

describe("⇧↩ and keys in a callout: the stretch's write is the whole text's (#2183)", () => {
  for (const [name, steps] of Object.entries(OUTSIDE)) {
    it(`${name}: the same bytes, ledger and all, and the same asks`, async () => {
      let rows = 0;
      let excerpts = 0;
      for (const head of HEADS)
        for (const before of BEFORE)
          for (const after of AFTER) {
            const { text: plain } = base(head, before, after);
            let text: string;
            try {
              text = steps.reduce((t, step) => step(t), plain);
            } catch {
              continue;
            }
            const at = text.indexOf('Apples');
            const outside = authors(text);
            expect(parse(text).warnings).toEqual([]);
            for (const keys of KEYS) {
              const label = `${name} | ${head} | ${JSON.stringify(before)} | ${JSON.stringify(after)} | ${keys.join(',')}`;
              const whole = await play(text, at, keys, false);
              const fast = await play(text, at, keys, true);
              expect(fast.doc, label).toBe(whole.doc);
              expect(fast.asked, label).toEqual(whole.asked);
              rows++;
              if (fast.excerpt) excerpts++;
              // Every mark outside keeps its author, and the file reads without a warning.
              const now = authors(fast.doc);
              for (const [id, by] of outside) if (now.has(id)) expect(now.get(id), label).toBe(by);
              expect(parse(fast.doc).warnings, label).toEqual([]);
            }
          }
      expect(rows).toBeGreaterThan(0);
      // The stretch's write is the one these rows hold to the whole text's, where it is taken.
      if (!/move|to the far side/.test(name) || name === "Bo's move far before") {
        expect(excerpts, name).toBeGreaterThanOrEqual(rows / 2);
      }
    }, 120_000);
  }

  // Every order of deciding the file's marks reads as it should, in a sample: one mark of Bo's far
  // away and the author's replacement of the head's paragraph.
  for (const name of [
    "Bo's insertion far before",
    "Bo's deletion far after",
    "Bo's format far after",
    "Bo's split far before",
  ]) {
    it(`${name}: every order of decisions reads right`, async () => {
      const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
      const text = OUTSIDE[name]!.reduce((t, step) => step(t), plain);
      const fast = await play(text, text.indexOf('Apples'), ['x'], true);
      expect(fast.excerpt).toBe(true);
      expectSound(name, fast.doc);
    });
  }
});

describe("the review's rows (#2183)", () => {
  it("Bo's insertion far from the callout keeps its ledger entry", async () => {
    const lines = [
      'Far before 0 with words.',
      'Far before 1 with words.',
      'Far <!--ins zbb9-->Z<!--/zbb9-->before 2.',
      'Before para.',
      '> [!NOTE]\n> apples pears',
      'After para.',
      'Far after 0 with words.',
      'Far after 1 with words.',
    ];
    const text = `${lines.join('\n\n')}\n\n<!-- redlines\nversion: 1\nmarks:\n  zbb9: {by: bo, at: 2026-11-01T09:00Z}\n-->\n`;
    const fast = await play(text, text.indexOf('apples'), ['x'], true);
    expect(fast.excerpt).toBe(true);
    const read = parse(fast.doc);
    expect(read.warnings).toEqual([]);
    expect(read.marks.find((mark) => mark.id === 'zbb9')?.entry.by).toBe('bo');
    expect(read.marks.some((mark) => mark.entry.by === 'ada')).toBe(true);
    expect(fast.doc).toBe((await play(text, text.indexOf('apples'), ['x'], false)).doc);
  });

  it("Bo's move from the block before to the block after: asked, as the whole text asks", async () => {
    const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
    const text = moveDown('Before para.')(plain);
    const whole = await play(text, text.indexOf('Apples'), ['x'], false);
    const fast = await play(text, text.indexOf('Apples'), ['x'], true);
    expect(fast.asked).toEqual(whole.asked);
    expect(fast.doc).toBe(whole.doc);
  });

  it("Bo's comment from far before to after the callout: asked, as the whole text asks", async () => {
    const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
    const text = comment('Far two before', 'After para.')(plain);
    const whole = await play(text, text.indexOf('Apples'), ['x'], false);
    const fast = await play(text, text.indexOf('Apples'), ['x'], true);
    expect(fast.asked).toEqual(whole.asked);
    expect(fast.doc).toBe(whole.doc);
    expect(fast.excerpt).toBe(false);
  });

  it("Bo's insertion at the start of the block after: asked, as the whole text asks", async () => {
    const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
    const text = edit(bo, 31, 'After para.', 'After', 'Z After')(plain);
    const whole = await play(text, text.indexOf('Apples'), ['x'], false);
    const fast = await play(text, text.indexOf('Apples'), ['x'], true);
    expect(whole.asked).toHaveLength(1);
    expect(fast.asked).toEqual(whole.asked);
    expect(fast.doc).toBe(whole.doc);
  });

  it("a new id is drawn against every id in the file, not the stretch's alone", async () => {
    const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
    const range = rangeIn(plain, FAR_BEFORE[0]!, 'one');
    const text = applyChanges(
      plain,
      trackedEdit(plain, { ...range, insert: 'only one' }, context(ada, ['q7m4'])),
    );
    expect(text).toContain('q7m4');
    // The editor's first draw spells the far mark's id.
    const fast = await play(
      text,
      text.indexOf('Apples'),
      ['x'],
      true,
      randomIds('q7m4', 'k5t8', 'm2bd'),
    );
    expect(fast.excerpt).toBe(true);
    const read = parse(fast.doc);
    expect(read.warnings).toEqual([]);
    expect(read.marks.filter((mark) => mark.id === 'q7m4')).toHaveLength(1);
    expect(read.marks.some((mark) => mark.entry.by === 'ada' && mark.id !== 'q7m4')).toBe(true);
  });
});

describe('a file with no ledger yet (#2183)', () => {
  for (const head of HEADS)
    for (const keys of KEYS)
      it(`${head}, ${keys.join(',')}: written in the stretch, the ledger added at the file's end`, async () => {
        const { text, at } = base(head, 'Before para.', 'After para.');
        const whole = await play(text, at, keys, false);
        const fast = await play(text, at, keys, true);
        expect(fast.excerpt).toBe(true);
        expect(fast.doc).toBe(whole.doc);
        expect(fast.asked).toEqual(whole.asked);
        expect(fast.doc).toContain('<!-- redlines');
      });

  it('with no line break at its end, and with a code fence left open after the callout', async () => {
    for (const tail of ['Far end.', 'Far end.\n\n```\nopen code']) {
      const { text: plain } = base('> [!NOTE]', 'Before para.', 'After para.');
      const text = `${plain}\n${tail}`;
      const whole = await play(text, text.indexOf('Apples'), ['x'], false);
      const fast = await play(text, text.indexOf('Apples'), ['x'], true);
      expect(fast.doc, tail).toBe(whole.doc);
      expect(fast.asked, tail).toEqual(whole.asked);
    }
  });
});
