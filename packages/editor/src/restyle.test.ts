// @vitest-environment happy-dom
// The preview's decorations, kept and restyled only where a change can touch them (#696), are
// what drawing the whole document again would give: after edits, moves of the caret and steps of
// the parse, in a document of every kind of block.
import { forceParsing, syntaxTree } from '@codemirror/language';
import { afterEach, describe, expect, it } from 'vitest';
import { type DecorationSet, runScopeHandlers } from '@codemirror/view';
import { openBlock } from './blocks/open.ts';
import { createEditor, type Editor } from './index.ts';
import { keptPreviewDecorations, previewDecorations } from './preview/decorations.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

const WORDS = 'the quick brown fox jumps over a lazy dog while reviewers read every line';

function documentOf(blocks: number): string {
  const parts: string[] = [];
  for (let n = 0; n < blocks; n++) {
    parts.push(
      [
        `## Section ${n}`,
        `${WORDS} ${n}, with *emphasis*, **bold**, \`code\` and [a link](https://example.com/${n}).`,
        `- ${WORDS}\n- second *item*\n  1. nested one\n  2. nested two\n- [ ] a task`,
        `| a | b |\n| - | - |\n| ${n} | ${WORDS} |`,
        `> ${WORDS}\n> more`,
        '```ts\nconst x = 1;\n\nconst y = 2;\n```',
        `${n}. ${WORDS}\n${n + 1}. again`,
        '> [!NOTE]\n> a callout',
        '---',
        `line with a hard break  \nnext line ${n} <!--ins a${n}-->inserted<!--/a${n}-->`,
      ][n % 10]!,
    );
  }
  return parts.join('\n\n') + '\n';
}

/** What a set draws, as text: positions, sides and what the decoration is made of. */
function show(set: DecorationSet): string[] {
  const lines: string[] = [];
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    const { value } = cursor;
    const spec = value.spec as { class?: string; attributes?: object; widget?: object };
    lines.push(
      [
        cursor.from,
        cursor.to,
        value.startSide,
        spec.class ?? '',
        JSON.stringify(spec.attributes ?? null),
        spec.widget ? spec.widget.constructor.name : '',
      ].join('|'),
    );
  }
  return lines;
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
  '**',
  '1. ',
  '|',
  '\n\n---\n\n',
  '<!--',
  '-->',
];

describe('restyling only what changed', () => {
  it.each([7, 11, 23, 41, 59])(
    'gives what drawing it all again gives, through edits, carets and the parse (seed %i)',
    (seed) => {
      const doc = documentOf(120);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author, view: 'redlines' });
      open.push(editor);
      const { view } = editor;
      const next = random(seed);
      const check = (what: string) => {
        // A reparse cut short (a busy machine's 20 ms) keeps the preview past the tree's end as it
        // was drawn, until the parse reaches it (#1650): what a tree that stops short draws is
        // compared up to its last block.
        const tree = syntaxTree(view.state);
        const end =
          tree.length < view.state.doc.length
            ? (tree.topNode.lastChild?.from ?? 0)
            : Number.POSITIVE_INFINITY;
        const upTo = (lines: string[]) => lines.filter((line) => Number(line.split('|')[0]) < end);
        const kept = upTo(show(keptPreviewDecorations(view.state)));
        const fresh = upTo(show(previewDecorations(view.state)));
        expect(kept, what).toEqual(fresh);
      };
      // The parse goes on in steps.
      for (let at = 2000; at < view.state.doc.length + 2000; at += 2000) {
        forceParsing(view, Math.min(at, view.state.doc.length), 10_000);
        check(`parse to ${at}`);
      }
      for (let step = 0; step < 160; step++) {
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
          const to = Math.min(length, pos + Math.floor(next() * 40));
          view.dispatch({ changes: { from: pos, to } });
          check(`delete ${pos}-${to}`);
        } else if (kind < 0.9) {
          view.dispatch({
            selection: { anchor: pos, head: Math.min(length, pos + Math.floor(next() * 30)) },
          });
          check(`select ${pos}`);
        } else {
          forceParsing(view, view.state.doc.length, 10_000);
          check('parse to the end');
        }
      }
    },
    60_000,
  );
});

// While an empty paragraph is open, the blocks are read as if it held a character (`readTree`), and
// the preview is restyled in windows round it, as it is for any edit (#2176): Return, ⇧↩ in a
// callout, typing, Backspace and the arrows, in lists, quotes and callouts, Track Changes off and
// on, give what drawing it all again gives.
describe('restyling while an empty paragraph is open', () => {
  const KEYS = [
    'Enter',
    'Shift-Enter',
    'x',
    'yz',
    'Backspace',
    'ArrowDown',
    'ArrowUp',
    'Escape',
    '- ',
  ] as const;
  const press = (view: Editor['view'], key: string) => {
    const shift = key.startsWith('Shift-');
    runScopeHandlers(
      view,
      new KeyboardEvent('keydown', {
        key: shift ? key.slice(6) : key,
        shiftKey: shift,
        bubbles: true,
      }),
      'editor',
    );
  };
  it.each([
    [3, false],
    [13, true],
    [29, false],
    [37, true],
  ] as const)(
    'gives what drawing it all again gives, through the block keys (seed %i, Track Changes %s)',
    (seed, tracking) => {
      const doc = documentOf(60);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author, view: 'redlines', tracking });
      open.push(editor);
      const { view } = editor;
      forceParsing(view, view.state.doc.length, 10_000);
      const next = random(seed);
      let opened = 0;
      const check = (what: string) => {
        forceParsing(view, view.state.doc.length, 10_000);
        if (openBlock(view.state)) opened++;
        expect(show(keptPreviewDecorations(view.state)), what).toEqual(
          show(previewDecorations(view.state)),
        );
      };
      for (let step = 0; step < 50; step++) {
        // At the start or the end of a line of text, where Return and ⇧↩ open paragraphs.
        const line = view.state.doc.line(1 + Math.floor(next() * view.state.doc.lines));
        const lead = /^[\s>\-*\d.]*/.exec(line.text)?.[0].length ?? 0;
        const at = next() < 0.5 ? line.to : line.from + lead;
        view.dispatch({ selection: { anchor: Math.min(at, view.state.doc.length) } });
        check(`step ${step}: caret at ${at}`);
        press(view, next() < 0.5 ? 'Enter' : 'Shift-Enter');
        check(`step ${step}: the opening key`);
        for (let n = Math.floor(next() * 4); n > 0; n--) {
          const key = KEYS[Math.floor(next() * KEYS.length)]!;
          if (key === 'x' || key === 'yz' || key === '- ')
            view.dispatch(view.state.replaceSelection(key), { userEvent: 'input.type' });
          else press(view, key);
          check(`step ${step}: ${key}`);
        }
      }
      // The keys opened empty paragraphs, and the checks met them open.
      expect(opened).toBeGreaterThan(10);
    },
    120_000,
  );
});
