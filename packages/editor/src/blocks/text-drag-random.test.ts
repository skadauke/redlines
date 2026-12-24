// @vitest-environment happy-dom
// Drags of selected text on random documents (#2355, the review of #2460): paragraphs and items with
// Ada's and Bo's pending insertions, deletions and replacements, bold words and a comment, a
// random piece of the newest text dragged to a random place, Track Changes off and on. Every move
// leaves the file sound, keeps each of Bo's marks his, reads alike in every order of the decisions,
// and is one step to undo; a move made tracked is taken back by rejecting what it wrote.
import { EditorSelection } from '@codemirror/state';
import { applyChanges, newestView, parse, rejectAll } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { editSourceFacet } from '../tracked/typing.ts';
import { parsed } from '../test-editors.ts';
import { payloadMarksOf } from '../../../format/src/payload-marks.ts';
import { fuzzCount, seeded } from '../../../format/src/random-docs.ts';
import { expectEveryOrderAlike, file, problemsOf } from '../../../format/src/test-helpers.ts';
import { dropPlace, moveText, textMovePlan } from './text-drag.ts';

vi.setConfig({ testTimeout: 120_000 });

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string, tracking: boolean): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  let n = 7;
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: ada,
      tracking,
      extensions: [
        editSourceFacet.of({
          now: () => new Date('2026-11-01T10:00Z'),
          random: (k) => Uint8Array.from({ length: k }, () => n++ % 31),
        }),
      ],
    }),
  );
  mounted.push(editor);
  return editor;
}

/** Ids as the format writes them. */
const IDS = [
  'k3x9',
  'p7qd',
  'w2rf',
  'm2p4',
  'h4kz',
  'r8tb',
  'j5nc',
  'v6gs',
  'q9dm',
  't2wh',
  'z7fp',
  'b3kr',
  'n4hx',
  'g6sv',
  'f8jq',
  'd2cz',
];

const WORDS = ['lantern', 'keeper', 'harbor', 'office', 'cotton', 'wicks', 'oil', 'dusk'];

/** A random file: blocks of words, some of them in marks of Ada's or Bo's, bold or commented. */
function randomFile(random: () => number): string {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const marks: Record<string, string> = {};
  let id = 0;
  const nextId = () => IDS[id++ % IDS.length]!;
  const words = () => {
    const out: string[] = [];
    for (let i = 0, n = 2 + Math.floor(random() * 5); i < n; i++) {
      const word = pick(WORDS);
      const roll = id < IDS.length ? random() : 1;
      if (roll < 0.12) {
        const mark = nextId();
        marks[mark] = pick(['ada', 'bo', 'bo']);
        out.push(`<!--ins ${mark}-->${word} ${pick(WORDS)}<!--/${mark}-->`);
      } else if (roll < 0.2) {
        const mark = nextId();
        marks[mark] = pick(['ada', 'bo']);
        out.push(`${word}<!--del ${mark} ${pick(WORDS)}-->`);
      } else if (roll < 0.27) {
        const mark = nextId();
        marks[mark] = pick(['ada', 'bo']);
        out.push(`<!--sub ${mark} ${pick(WORDS)}-->${word}<!--/${mark}-->`);
      } else if (roll < 0.35) {
        out.push(`**${word} ${pick(WORDS)}**`);
      } else {
        out.push(word);
      }
    }
    return out.join(' ');
  };
  const blocks: string[] = [];
  for (let i = 0, n = 2 + Math.floor(random() * 3); i < n; i++) {
    blocks.push(random() < 0.3 ? `- ${words()}\n- ${words()}` : `${words()}.`);
  }
  return file(blocks.join('\n\n'), marks);
}

describe('drags of text on random documents', () => {
  const runs = fuzzCount(30);
  it(`are sound, keep Bo's marks his and are one step to undo (${runs} documents)`, () => {
    let moved = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed);
      const doc = randomFile(random);
      for (const tracking of [false, true]) {
        expect(problemsOf(parse(doc)), doc).toEqual([]);
        const editor = mount(doc, tracking);
        const { view } = editor;
        const { text, map } = newestView(doc);
        const body = text.length - 1;
        const a = Math.floor(random() * body);
        const b = Math.min(body, a + 1 + Math.floor(random() * 20));
        const from = map.toSource(a, 1);
        const to = map.toSource(b, -1);
        const label = `seed ${seed}, ${tracking ? 'on' : 'off'}: ${JSON.stringify(doc.slice(from, to))} of ${doc}`;
        if (from >= to) continue;
        view.dispatch({ selection: EditorSelection.range(from, to) });
        const plan = textMovePlan(view.state, from, to);
        if (!plan) continue;
        const ledger = parse(doc).ledgerRange!.from;
        const at = dropPlace(view.state, plan, map.toSource(Math.floor(random() * body), 1));
        if (at === null || at >= ledger) continue;
        const bos = parse(doc)
          .marks.filter((mark) => mark.entry.by === 'bo')
          .map((mark) => mark.id);
        moveText(view, plan, at);
        const after = editor.getDoc();
        const moving = `${label}\nmoved ${JSON.stringify(plan.insert)} to ${at}:\n${after}`;
        if (after === doc) continue;
        moved++;
        expect(problemsOf(parse(after)), moving).toEqual([]);
        // Each of Bo's marks is still his: in the text, or kept in the old text of a widened
        // replacement (format §3.12).
        const now = parse(after);
        const byNow = new Map(
          [...now.marks, ...payloadMarksOf(now).map(({ mark }) => mark)].map((mark) => [
            mark.id,
            mark.entry.by,
          ]),
        );
        for (const id of bos) expect(byNow.get(id), `${moving}: Bo's ${id}`).toBe('bo');
        // His insertions and replacements stand in the text: none is folded into Ada's (#2460).
        const standing = new Set(now.marks.map((mark) => mark.id));
        for (const mark of parse(doc).marks) {
          if (mark.entry.by !== 'bo' || mark.kind === 'del') continue;
          expect(standing.has(mark.id), `${moving}: Bo's ${mark.id} folded`).toBe(true);
        }
        const was = new Set(parse(doc).marks.map((mark) => mark.id));
        const tracked = now.marks.some((mark) => mark.entry.by === 'ada' && !was.has(mark.id));
        if (tracking && tracked) {
          // All of Ada's rejected, the move with them: the file before it, with hers rejected (a
          // move of her own pending text takes it, as deleting it would).
          const hers = (mark: { entry: { by: string } }) => mark.entry.by === 'ada';
          const back = applyChanges(after, rejectAll(after, hers));
          const before = applyChanges(doc, rejectAll(doc, hers));
          expect(newestView(back).text, moving).toBe(newestView(before).text);
        }
        if (parse(after).marks.length <= 6) expectEveryOrderAlike(label, after);
        editor.undo();
        expect(editor.getDoc(), `${label}: undo`).toBe(doc);
        editor.destroy();
        mounted.splice(mounted.indexOf(editor), 1);
      }
    }
    expect(moved).toBeGreaterThan(runs / 2);
  });
});
