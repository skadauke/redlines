// @vitest-environment happy-dom
// The tracked layer's display, kept and drawn again only in the windows a change can touch (#744),
// is what drawing the whole text again gives: after edits that open and close marks and comments,
// moves of the caret, changes of view and steps of the parse, in a document of every kind of block
// and mark.
import { forceParsing, syntaxTree } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setViewModeEffect } from './field.ts';
import { createEditor, type Editor } from '../index.ts';
import { freshDisplay, keptDisplay, trackedStats } from './decorations.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/**
 * The clock standing still, as on an idle machine: every transaction's reparse finishes within its
 * 20 ms, and the display is the one drawing it all again gives at every step. On a busy machine the
 * real clock cuts a reparse short, and past the tree's end the display is the one drawn before until
 * the parse reaches it (#1423), which the walks of a cut tree below hold.
 */
const stillClock = () => vi.spyOn(Date, 'now').mockReturnValue(Date.now());

const WORDS = 'the quick brown fox jumps over a lazy dog while reviewers read every line';
const IDS = Array.from(
  { length: 400 },
  (_, i) =>
    `b${'cdfghjkmnpqrstvwxz23456789'[i % 26]}${'cdfg'[Math.floor(i / 26) % 4]}${'hjkm'[Math.floor(i / 104)]}`,
);

/** More ids, for a longer document whose marks are all apart: 6,859 of them. */
const L = 'bcdfghjkmnpqrstvwxz';
const MORE_IDS = Array.from(
  { length: 19 ** 3 },
  (_, i) => `b${L[Math.floor(i / 361) % 19]}${L[Math.floor(i / 19) % 19]}${L[i % 19]}`,
);

/** A document of every kind of block, with marks of every kind, and the ledger that goes with them. */
function documentOf(blocks: number, idList: readonly string[] = IDS): string {
  const parts: string[] = [];
  let m = 0;
  const id = () => idList[m++ % idList.length]!;
  for (let n = 0; n < blocks; n++) {
    const a = id();
    const b = id();
    parts.push(
      [
        `## Section ${n}`,
        `${WORDS} ${n}, with <!--ins ${a}-->an insertion<!--/${a}--> and <!--del ${b} some old words--> here.`,
        `- ${WORDS}\n- second <!--hl ${a}-->item<!--/${a}-->\n  1. nested one\n  2. nested two`,
        `| a | b |\n| - | - |\n| ${n} | <!--ins ${a}-->${WORDS}<!--/${a}--> |`,
        `> ${WORDS}\n> more <!--sub ${a} old-->new<!--/${a}-->`,
        '```ts\nconst x = 1;\n\nconst y = 2;\n```',
        `<!--del ${a} \n\nA whole deleted paragraph.\n-->\n\n${WORDS} after it`,
        `<!-- an ordinary comment -->\n\n${WORDS} <!-- and another --> text`,
        `plain ${WORDS}\n\nand another plain paragraph ${n}`,
        `line one <!--split ${a}-->\nline two ${n} <!--cmt ${b}-->commented<!--/${b}-->`,
        // Blocks inserted whole, the opening marker on a line of its own (#1025): a run of them has
        // no plain paragraph between, and each is a firm stretch of its own.
        `<!--ins ${a}-->\n\nAn inserted block ${n}.<!--/${a}-->\n\n<!--ins ${b}-->\n\nAnd another, ${WORDS}.<!--/${b}-->`,
        `<!--ins ${a}-->\n\nA block ${n} that holds a comment <!-- aside --> in it.<!--/${a}-->`,
      ][n % 12]!,
    );
  }
  const ids = idList.slice(0, Math.min(m, idList.length));
  const entries = ids.map((id) => `  ${id}: {by: ada, at: 2026-10-31T09:30Z}\n`).join('');
  return `${parts.join('\n\n')}\n\n<!-- redlines\nversion: 1\nmarks:\n${entries}-->\n`;
}

/** A small deterministic random generator. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const SNIPPETS = [
  'x',
  ' word ',
  '\n\n',
  '\n',
  '```\n',
  '- ',
  '> ',
  '# ',
  '<!--',
  '-->',
  '<!--ins bddj-->',
  '<!--/bddj-->',
  '<!--del bddk gone-->',
  '\n<!--ins bdfj-->\n',
  '<!-- note -->',
  '\n\n\n',
];

describe('the tracked display, kept and drawn again in windows', () => {
  it.each([3, 7, 19, 31, 47, 61])(
    'is what drawing it all again gives, through edits, carets and the parse (seed %i)',
    (seed) => {
      stillClock();
      const doc = documentOf(80);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author, view: 'redlines' });
      open.push(editor);
      const { view } = editor;
      const next = random(seed);
      const check = (what: string) => {
        const kept = keptDisplay(view.state);
        const fresh = freshDisplay(view.state);
        if (kept.length !== fresh.length || kept.some((line, i) => line !== fresh[i])) {
          const at = kept.findIndex((line, i) => line !== fresh[i]);
          expect(
            {
              at,
              kept: kept.slice(Math.max(0, at - 1), at + 3),
              fresh: fresh.slice(Math.max(0, at - 1), at + 3),
            },
            what,
          ).toEqual({});
        }
      };
      trackedStats.windowed = trackedStats.whole = 0;
      check('start');
      // The parse goes on in steps, with edits between.
      for (let at = 2000; at < view.state.doc.length + 2000; at += 2000) {
        forceParsing(view, Math.min(at, view.state.doc.length), 10_000);
        check(`parse to ${at}`);
        if (at % 6000 === 0) {
          const pos = Math.floor(next() * view.state.doc.length);
          view.dispatch({ changes: { from: pos, insert: 'e ' } });
          check(`edit during the parse at ${pos}`);
        }
      }
      for (let step = 0; step < 220; step++) {
        const length = view.state.doc.length;
        const pos = Math.floor(next() * length);
        const kind = next();
        if (kind < 0.35) {
          const insert = SNIPPETS[Math.floor(next() * SNIPPETS.length)]!;
          view.dispatch({
            changes: { from: pos, insert },
            selection: { anchor: pos + insert.length },
          });
          check(`insert ${JSON.stringify(insert)} at ${pos}`);
        } else if (kind < 0.55) {
          const to = Math.min(length, pos + Math.floor(next() * 60));
          view.dispatch({ changes: { from: pos, to } });
          check(`delete ${pos}-${to}`);
        } else if (kind < 0.85) {
          view.dispatch({
            selection: { anchor: pos, head: Math.min(length, pos + Math.floor(next() * 30)) },
          });
          check(`select ${pos}`);
        } else if (kind < 0.9) {
          const mode = (['clean', 'redlines', 'simple'] as const)[Math.floor(next() * 3)]!;
          view.dispatch({ effects: setViewModeEffect.of(mode) });
          check(`view ${mode}`);
        } else {
          forceParsing(view, view.state.doc.length, 10_000);
          check('parse to the end');
        }
      }
      // Most of the steps were drawn in windows, not whole.
      expect(trackedStats.windowed).toBeGreaterThan(trackedStats.whole * 3);
    },
    120_000,
  );

  it.each([5, 13, 29])(
    'is what drawing it all again gives in a text of blocks inserted whole, with no plain paragraph (seed %i)',
    (seed) => {
      stillClock();
      const parts: string[] = [];
      const ids = IDS.slice(0, 120);
      ids.forEach((id, n) => {
        // Every fifth block's text is a table, a list or a fence, which no window may be cut across.
        const text = [
          `Inserted block ${n}, ${WORDS}.`,
          `| a | b |\n| - | - |\n| ${n} | x |`,
          `- item ${n}\n- item two`,
          '```\ncode\n```',
        ][n % 5 < 3 ? 0 : (n % 5) - 2]!;
        parts.push(`<!--ins ${id}-->\n\n${text}<!--/${id}-->`);
      });
      const entries = ids.map((id) => `  ${id}: {by: ada, at: 2026-10-31T09:30Z}\n`).join('');
      const doc = `${parts.join('\n\n')}\n\n<!-- redlines\nversion: 1\nmarks:\n${entries}-->\n`;
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author, view: 'redlines' });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const next = random(seed);
      trackedStats.windowed = trackedStats.whole = 0;
      for (let step = 0; step < 200; step++) {
        const length = view.state.doc.length;
        const pos = Math.floor(next() * length);
        const kind = next();
        let what: string;
        if (kind < 0.5) {
          const insert = SNIPPETS[Math.floor(next() * SNIPPETS.length)]!;
          view.dispatch({
            changes: { from: pos, insert },
            selection: { anchor: pos + insert.length },
          });
          what = `insert ${JSON.stringify(insert)} at ${pos}`;
        } else if (kind < 0.7) {
          const to = Math.min(length, pos + Math.floor(next() * 60));
          view.dispatch({ changes: { from: pos, to } });
          what = `delete ${pos}-${to}`;
        } else {
          view.dispatch({ selection: { anchor: pos } });
          what = `select ${pos}`;
        }
        expect(keptDisplay(view.state), what).toEqual(freshDisplay(view.state));
      }
      expect(trackedStats.windowed).toBeGreaterThan(trackedStats.whole * 3);
    },
    120_000,
  );

  /**
   * A walk of edits, carets and steps of the parse, in a document of every kind of block: with
   * `slow`, the clock steps 30 ms a call during each edit, as on a slow machine, so that every
   * reparse runs out of its 20 ms and keeps a tree cut short (#1423). Wherever the parse has reached
   * the end, the display is the one drawing it all again gives.
   */
  function walk(seed: number, slow: boolean, snippets: readonly string[] = SNIPPETS) {
    const idle = slow ? null : stillClock();
    const doc = documentOf(600, MORE_IDS);
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author, view: 'redlines' });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 10_000);
    const next = random(seed);
    let cut = 0;
    let checks = 0;
    /** The parse to `to`, in steps, as the background parse goes: a slice at a time. */
    const parseTo = (to: number) => {
      for (let at = syntaxTree(view.state).length; at < to;) {
        at = Math.min(to, at + 6000);
        forceParsing(view, at, 10_000);
      }
    };
    const dispatch = (spec: Parameters<typeof view.dispatch>[0]) => {
      let clock = Date.now();
      const now = slow ? vi.spyOn(Date, 'now').mockImplementation(() => (clock += 30)) : null;
      try {
        view.dispatch(spec);
      } finally {
        now?.mockRestore();
      }
      if (syntaxTree(view.state).length < view.state.doc.length) cut++;
    };
    trackedStats.windowed = trackedStats.whole = 0;
    for (let step = 0; step < 160; step++) {
      const length = view.state.doc.length;
      const pos = Math.floor(next() * length);
      const kind = next();
      let what: string;
      if (kind < 0.4) {
        const insert = snippets[Math.floor(next() * snippets.length)]!;
        dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
        what = `insert ${JSON.stringify(insert)} at ${pos}`;
      } else if (kind < 0.55) {
        const to = Math.min(length, pos + Math.floor(next() * 60));
        dispatch({ changes: { from: pos, to } });
        what = `delete ${pos}-${to}`;
      } else if (kind < 0.7) {
        dispatch({ selection: { anchor: pos } });
        what = `select ${pos}`;
      } else if (kind < 0.85) {
        const tree = syntaxTree(view.state).length;
        parseTo(Math.min(length, tree + Math.floor(next() * 6000)));
        what = 'parse further';
      } else {
        parseTo(length);
        what = 'parse to the end';
      }
      // The walk with every reparse finished only counts its whole draws.
      if (slow && syntaxTree(view.state).length >= view.state.doc.length) {
        checks++;
        expect(keptDisplay(view.state), `${what}, step ${step}`).toEqual(freshDisplay(view.state));
      }
    }
    forceParsing(view, view.state.doc.length, 10_000);
    expect(keptDisplay(view.state), 'the end').toEqual(freshDisplay(view.state));
    editor.destroy();
    idle?.mockRestore();
    return { cut, checks, ...trackedStats };
  }

  it.each([2, 23, 53])(
    'is what drawing it all again gives once the parse ends, after edits whose reparse was cut short (seed %i)',
    (seed) => {
      const { cut, checks } = walk(seed, true);
      // Most edits' reparses were cut short, and the display was checked often.
      expect(cut).toBeGreaterThan(40);
      expect(checks).toBeGreaterThan(15);
    },
    120_000,
  );

  it.each([17, 41])(
    'draws a keystroke whose reparse is cut short in a window, as one whose reparse finishes (seed %i)',
    (seed) => {
      // Typing: text, words, line breaks, list and quote markup, no unclosed comment or fence,
      // which reach to the end of the text and draw it whole however the parse goes.
      const typing = ['x', ' word ', '\n\n', '\n', '- ', '> ', '<!--ins bddj-->', '<!-- note -->'];
      const slow = walk(seed, true, typing);
      const idle = walk(seed, false, typing);
      expect(slow.cut).toBeGreaterThan(40);
      // Drawn in windows, as when the parse finishes, where a new author's color draws it whole. A
      // window drawn past the end of a tree cut short is drawn again when the parse gets there, and
      // two of them at once (the ledger, here a third of the text) can be more than a window may
      // be: a few more are drawn whole. Before #1423 a reparse cut short drew whole dozens of times
      // in these walks.
      expect(slow.whole, JSON.stringify({ slow, idle })).toBeLessThan(slow.windowed / 40);
      expect(slow.whole).toBeLessThanOrEqual(idle.whole + 8);
    },
    120_000,
  );

  it('draws again the blocks below an edit, as the parse reaches them, where the old tree read them otherwise', () => {
    // An unclosed fence under the first paragraph makes code of everything below it. Deleting it
    // with the reparse cut short (the tree stops in the title), the display below is the one the
    // old tree drew, code, until the parse reaches it: each stretch it reaches is drawn again where
    // its blocks are not that tree's, here all of them, and the comments are comments again.
    const blocks = Array.from(
      { length: 900 },
      (_, n) =>
        [
          `plain paragraph ${n}, ${WORDS}`,
          `<!-- a comment ${n} -->`,
          `- loose item ${n}\n\n- and another`,
          `> a quote ${n}`,
        ][n % 4]!,
    );
    const doc = `# Title\n\nFirst paragraph.\n\n\`\`\`\n\n${blocks.join('\n\n')}\n`;
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, { doc, author, view: 'redlines' });
    open.push(editor);
    const { view } = editor;
    forceParsing(view, view.state.doc.length, 10_000);
    trackedStats.windowed = trackedStats.whole = 0;
    const fence = doc.indexOf('```');
    let clock = Date.now();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 30));
    view.dispatch({ changes: { from: fence, to: fence + 4 } });
    now.mockRestore();
    expect(syntaxTree(view.state).length).toBeLessThan(view.state.doc.length / 10);
    for (let at = syntaxTree(view.state).length; at < view.state.doc.length;) {
      at = Math.min(view.state.doc.length, at + 6000);
      forceParsing(view, at, 10_000);
    }
    expect(keptDisplay(view.state)).toEqual(freshDisplay(view.state));
    expect(trackedStats.whole).toBe(0);
  }, 60_000);

  it('draws again a mark far below an edit that swallows its marker, and one that repeats its id', () => {
    stillClock();
    const doc =
      'first paragraph\n\n## A heading\n\nsecond\n\nthird\n\nfourth\n\n' +
      `fifth <!--ins ${IDS[0]}-->marked<!--/${IDS[0]}--> text\n\nlast\n\n` +
      `<!-- redlines\nversion: 1\nmarks:\n  ${IDS[0]}: {by: ada, at: 2026-10-31T09:30Z}\n-->\n`;
    for (const view of ['redlines', 'clean', 'simple'] as const) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author, view });
      open.push(editor);
      forceParsing(editor.view, editor.view.state.doc.length, 10_000);
      editor.view.dispatch({ changes: { from: 5, insert: '<!-- unclosed ' } });
      expect(keptDisplay(editor.view.state), view).toEqual(freshDisplay(editor.view.state));
      editor.view.dispatch({
        changes: [
          { from: 0, insert: `<!--ins ${IDS[0]}-->x<!--/${IDS[0]}-->` },
          { from: 30, insert: `<!--ins ${IDS[0]}-->y<!--/${IDS[0]}-->` },
        ],
      });
      expect(keptDisplay(editor.view.state), view).toEqual(freshDisplay(editor.view.state));
    }
  });
});
