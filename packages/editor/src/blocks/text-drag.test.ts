// @vitest-environment happy-dom
// A drag of selected text (#2355, the review of #2460): the marks in the moved text go with it, each
// still its author's; a piece that cuts a mark or a format in two takes in the whole of it; Plain
// leaves the press to CodeMirror; and with Track Changes on the moved text is selected where it lands.
import { EditorSelection } from '@codemirror/state';
import {
  accept,
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  reject,
  rejectAll,
} from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import type { UntrackedWords } from '../tracked/ask.ts';
import { editSourceFacet } from '../tracked/typing.ts';
import { parsed } from '../test-editors.ts';
import { bodyOf, file, problemsOf, thread } from '../../../format/src/test-helpers.ts';
import {
  cantMoveTheirs,
  copyText,
  dropPlace,
  moveText,
  startTextDrag,
  textMovePlan,
} from './text-drag.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(
  doc: string,
  options: {
    tracking?: boolean;
    raw?: boolean;
    asked?: UntrackedWords[];
    notices?: string[];
  } = {},
): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  let n = 0;
  const { asked } = options;
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: ada,
      tracking: options.tracking ?? false,
      ...(options.raw ? { view: 'raw' as const } : {}),
      ...(options.notices ? { onNotice: (notice: string) => options.notices!.push(notice) } : {}),
      ...(asked
        ? {
            askUntracked: {
              ask: (_reason, words) => {
                asked.push(words);
                return Promise.resolve('make' as const);
              },
              skip: () => false,
            },
          }
        : {}),
      extensions: [
        editSourceFacet.of({
          now: () => new Date('2026-11-01T10:00Z'),
          random: (k) => Uint8Array.from({ length: k }, () => n++ % 19),
        }),
      ],
    }),
  );
  mounted.push(editor);
  return editor;
}

/** Selects `piece` (its first time in the file) and drops it just before `before`. */
function drag(editor: Editor, piece: string, before: string): boolean {
  const { view } = editor;
  const text = view.state.doc.toString();
  const from = text.indexOf(piece);
  expect(from, piece).toBeGreaterThanOrEqual(0);
  view.dispatch({ selection: EditorSelection.range(from, from + piece.length) });
  const plan = textMovePlan(view.state, from, from + piece.length);
  expect(plan, piece).not.toBeNull();
  const at = dropPlace(view.state, plan!, text.indexOf(before));
  expect(at, before).not.toBeNull();
  return moveText(view, plan!, at!);
}

const BO_INS = file('Beta <!--ins k3x9-->Bo added<!--/k3x9--> here.\n\nGamma last.', {
  k3x9: 'bo',
});
const BO_SUB = file('Beta <!--sub k3x9 old words-->new words<!--/k3x9--> here.\n\nGamma last.', {
  k3x9: 'bo',
});

/** Reads alike: no mark half written, no ledger entry without its mark. */
function sound(text: string): void {
  expect(problemsOf(parse(text)), text).toEqual([]);
}

/** Every order of deciding the file's changes (not its comments) gives, for each set of
 * decisions, one text. */
function decidesAlike(text: string): void {
  const ids = parse(text)
    .marks.filter((mark) => mark.kind !== 'cmt')
    .map((mark) => mark.id);
  const outcomes = new Map<string, Set<string>>();
  const walk = (now: string, left: string[], made: Record<string, string>) => {
    if (left.length === 0) {
      const key = ids.map((id) => `${id}:${made[id]}`).join(' ');
      const seen = outcomes.get(key) ?? new Set();
      outcomes.set(key, seen.add(bodyOf(now)));
      return;
    }
    for (const id of left) {
      for (const [word, decide] of [
        ['accept', accept],
        ['reject', reject],
      ] as const) {
        walk(
          applyChanges(now, decide(now, id)),
          left.filter((other) => other !== id),
          {
            ...made,
            [id]: word,
          },
        );
      }
    }
  };
  walk(text, ids, {});
  for (const [key, seen] of outcomes) expect(seen.size, `${key} in ${text}`).toBe(1);
}

describe('another person’s change in the moved text (#2460, critical 2)', () => {
  const cases = [
    { name: 'his insertion, whole', doc: BO_INS, piece: '<!--ins k3x9-->Bo added<!--/k3x9-->' },
    { name: 'his insertion, its words only', doc: BO_INS, piece: 'Bo added' },
    { name: 'half of his insertion', doc: BO_INS, piece: 'added' },
    { name: 'his insertion and the words around it', doc: BO_INS, piece: 'Beta <!--ins k3x9-->Bo' },
    { name: 'his replacement', doc: BO_SUB, piece: 'new words' },
  ];
  for (const { name, doc, piece } of cases) {
    for (const tracking of [false, true]) {
      it(`${name}, Track Changes ${tracking ? 'on' : 'off'}: goes as his`, async () => {
        const asked: UntrackedWords[] = [];
        const editor = mount(doc, { tracking, asked });
        expect(drag(editor, piece, 'last.')).toBe(true);
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const text = editor.getDoc();
        expect(text, 'moved').not.toBe(doc);
        sound(text);
        // His mark is in the moved text, still his, and nowhere else.
        const marks = parse(text).marks;
        expect(marks.map((mark) => [mark.id, mark.entry.by])).toEqual([['k3x9', 'bo']]);
        const at = text.indexOf('<!--', text.indexOf('Gamma'));
        expect(at, 'his mark landed with the text').toBeGreaterThan(0);
        // Rejecting his change takes his words out of the file; accepting it keeps them there.
        const rejected = newestView(applyChanges(text, reject(text, 'k3x9'))).text;
        expect(rejected).not.toMatch(/Bo added|new words/);
        const accepted = newestView(applyChanges(text, accept(text, 'k3x9'))).text;
        expect(accepted).toMatch(/Gamma .*(?:Bo added|new words)/);
        decidesAlike(text);
        if (tracking) {
          // Asked first, in words that say whose change it is.
          expect(asked).toHaveLength(1);
          expect(asked[0]!.title).toContain('Bo Chen’s');
        } else {
          expect(asked).toEqual([]);
        }
        // One step to undo.
        editor.undo();
        expect(editor.getDoc()).toBe(doc);
      });
    }
  }
});

describe('with Track Changes on and no host to ask (#2460 round 2, important 1)', () => {
  const BO_FMT = file('Beta <!--fmt k3x9 +bold-->**Bo bold**<!--/k3x9--> here.\n\nGamma last.', {
    k3x9: 'bo',
  });
  const cases = [
    { kind: 'insertion', doc: BO_INS, piece: 'Bo added' },
    { kind: 'replacement', doc: BO_SUB, piece: 'new words' },
    { kind: 'format change', doc: BO_FMT, piece: 'Bo bold' },
  ];
  for (const { kind, doc, piece } of cases) {
    it(`his ${kind}: nothing moves, and the notice says why`, () => {
      const notices: string[] = [];
      const editor = mount(doc, { tracking: true, notices });
      // Nobody can be asked: the floor every untrackable edit has where no host asks.
      expect(drag(editor, piece, 'last.')).toBe(false);
      expect(editor.getDoc()).toBe(doc);
      expect(notices).toEqual([cantMoveTheirs([`Bo Chen’s ${kind}`])]);
      expect(notices[0]).toBe(
        `Bo Chen’s ${kind} is pending in this text, and a tracked move would make it your own. Accept or reject it first, then move the text.`,
      );
    });
  }
});

describe('a paragraph that starts with a marker (#2460 round 2, important 2)', () => {
  const REST =
    ' said **bold words** and `code span` here.\n\nBeta <!--ins k3x9-->Bo added<!--/k3x9--> here.\n\nGamma last.';
  const leads = [
    { kind: 'ins', lead: '<!--ins m7w2-->Hi<!--/m7w2-->' },
    { kind: 'del', lead: 'Hi<!--del m7w2 there-->' },
    { kind: 'sub', lead: '<!--sub m7w2 Hey-->Hi<!--/m7w2-->' },
    { kind: 'fmt', lead: '<!--fmt m7w2 +bold-->**Hi**<!--/m7w2-->' },
    { kind: 'cmt', lead: '<!--cmt m7w2-->Hi<!--/m7w2-->' },
  ];
  const docOf = (kind: string, lead: string) => {
    // A del can't lead with a word before it and still start the line: it leads with the marker.
    const first = kind === 'del' ? '<!--del m7w2 there-->Hi' : lead;
    return kind === 'cmt'
      ? file(first + REST, { k3x9: 'bo' }, thread('m7w2', 'bo'))
      : file(first + REST, { m7w2: 'bo', k3x9: 'bo' });
  };
  for (const { kind, lead } of leads) {
    for (const tracking of [false, true]) {
      it(`led by ${kind}, Track Changes ${tracking ? 'on' : 'off'}: the bold goes whole, Bo's changes stand`, async () => {
        const doc = docOf(kind, lead);
        const asked: UntrackedWords[] = [];
        const editor = mount(doc, { tracking, asked });
        const { view } = editor;
        const from = doc.indexOf('ld words** and');
        const plan = textMovePlan(view.state, from, from + 'ld words** and'.length)!;
        expect(doc.slice(plan.from, plan.to)).toBe('**bold words** and');
        expect(plan.verbatim).toBe(false);
        expect(moveText(view, plan, doc.indexOf('last.'))).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (tracking) {
          // A tracked write here would rewrite the paragraph and take Bo's change in: asked, in
          // words that say so, and moved as the file has it.
          expect(asked).toHaveLength(1);
          expect(asked[0]!.title).toMatch(
            /^A tracked move here would take Bo Chen’s .* into your change\./,
          );
        } else {
          expect(asked, 'never asked with Track Changes off').toEqual([]);
        }
        const text = editor.getDoc();
        sound(text);
        // Bo's changes are where they were, still pending, still his.
        const before = parse(doc).marks.map((mark) => [mark.id, mark.kind, mark.entry.by]);
        const bos = parse(text)
          .marks.filter((mark) => mark.entry.by !== 'ada')
          .map((mark) => [mark.id, mark.kind, mark.entry.by]);
        expect(bos).toEqual(before);
        expect(newestView(text).text).toContain('Gamma **bold words** andlast.');
        expect(newestView(text).text).not.toContain('**bo ');
        // Every order of deciding Bo's changes reads alike.
        decidesAlike(text);
        editor.undo();
        expect(editor.getDoc()).toBe(doc);
      });
    }
  }

  it('with Track Changes on and no host to ask, nothing moves, and the notice says why', () => {
    const doc = docOf('ins', leads[0]!.lead);
    const notices: string[] = [];
    const editor = mount(doc, { tracking: true, notices });
    const from = doc.indexOf('ld words** and');
    const plan = textMovePlan(editor.view.state, from, from + 'ld words** and'.length)!;
    expect(moveText(editor.view, plan, doc.indexOf('last.'))).toBe(false);
    expect(editor.getDoc()).toBe(doc);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(
      /^A tracked move here would take Bo Chen’s .* into your change\. Accept or reject/,
    );
  });

  it('text with a marker in it lands nowhere in its code span', () => {
    const doc = docOf('ins', leads[0]!.lead);
    const editor = mount(doc);
    const { state } = editor.view;
    const from = doc.indexOf('<!--ins k3x9');
    const plan = textMovePlan(state, from, doc.indexOf(' here.', from))!;
    expect(plan.verbatim).toBe(true);
    expect(dropPlace(state, plan, doc.indexOf('span`'))).toBeNull();
    expect(dropPlace(state, plan, doc.indexOf('code span'))).toBeNull();
    // Outside it, it lands.
    expect(dropPlace(state, plan, doc.indexOf(' said'))).toBe(doc.indexOf(' said'));
  });
});

describe('a piece that cuts a format or a mark in two (#2460, important 5)', () => {
  const doc = 'Alpha **bold words** and more.\n\nGamma last.\n';
  for (const tracking of [false, true]) {
    it(`takes the whole format, which closes in both places, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = mount(doc, { tracking });
      const { view } = editor;
      const from = doc.indexOf('ld words**');
      const plan = textMovePlan(view.state, from, from + 'ld words**'.length)!;
      expect(doc.slice(plan.from, plan.to)).toBe('**bold words**');
      expect(moveText(view, plan, doc.indexOf('last.'))).toBe(true);
      const reads = newestView(editor.getDoc()).text;
      expect(reads).toBe('Alpha  and more.\n\nGamma **bold words**last.\n');
      if (tracking) expect(originalView(editor.getDoc()).text).toBe(doc);
    });
  }

  it('takes a whole link and a whole code span', () => {
    const doc2 = 'See [the lantern](a.md) and `code here` now.\n\nEnd.\n';
    const editor = mount(doc2);
    const { state } = editor.view;
    const link = doc2.indexOf('lantern](a');
    const plan = textMovePlan(state, link, link + 'lantern](a'.length)!;
    expect(doc2.slice(plan.from, plan.to)).toBe('[the lantern](a.md)');
    const code = doc2.indexOf('here` now');
    const span = textMovePlan(state, code, code + 'here`'.length)!;
    expect(doc2.slice(span.from, span.to)).toBe('`code here`');
    // Inside a format, both markers left out: the words alone.
    const inner = doc2.indexOf('the lantern');
    const words = textMovePlan(state, inner, inner + 'the lantern'.length)!;
    expect(doc2.slice(words.from, words.to)).toBe('the lantern');
  });

  it('with Track Changes off, takes in a whole comment whose markers it would part', () => {
    const doc3 = file(
      'Lamp <!--cmt c8d2-->oil and<!--/c8d2--> wicks.\n\nEnd.',
      {},
      thread('c8d2', 'bo'),
    );
    const editor = mount(doc3);
    const from = doc3.indexOf('oil and<!--/c8d2');
    const plan = textMovePlan(editor.view.state, from, from + 'oil and<!--/c8d2-->'.length);
    expect(plan && doc3.slice(plan.from, plan.to)).toBe('<!--cmt c8d2-->oil and<!--/c8d2-->');
    // Moved, the comment goes with its text, and its thread stays.
    expect(moveText(editor.view, plan!, doc3.indexOf('End.'))).toBe(true);
    const text = editor.getDoc();
    expect(problemsOf(parse(text))).toEqual([]);
    expect(text).toContain('<!--cmt c8d2-->oil and<!--/c8d2-->End.');
  });
});

describe('where text with markers in it lands', () => {
  it('after a mark it is dropped in, and nowhere in code', () => {
    const doc = file(
      'Beta <!--ins k3x9-->Bo added<!--/k3x9--> here.\n\nThen <!--ins m2p4-->Ada said<!--/m2p4--> so `in code`.',
      { k3x9: 'bo', m2p4: 'ada' },
    );
    const editor = mount(doc);
    const { state } = editor.view;
    const from = doc.indexOf('<!--ins k3x9');
    const plan = textMovePlan(state, from, doc.indexOf(' here.'))!;
    expect(plan.verbatim).toBe(true);
    const inside = doc.indexOf('said');
    expect(dropPlace(state, plan, inside)).toBe(doc.indexOf(' so `'));
    expect(dropPlace(state, plan, doc.indexOf('code`'))).toBeNull();
    // Inside itself: no place.
    expect(dropPlace(state, plan, doc.indexOf('added'))).toBeNull();
  });
});

describe('in Plain (#2460, critical 1)', () => {
  // A press inside a selection in Plain is CodeMirror's own, whose drag moves the file's text as it
  // is, markers and all: the text drag doesn't start, whatever the selection holds.
  const pieces = [
    '<!--ins k3x9-->Bo added<!--/k3x9-->',
    'added<!--/k3x9-->',
    'Beta <!--ins k3x9-->Bo ',
  ];
  for (const piece of pieces) {
    it(`leaves the press on ${piece} to the editor`, () => {
      const editor = mount(BO_INS, { raw: true });
      const { view } = editor;
      const from = BO_INS.indexOf(piece);
      view.dispatch({ selection: EditorSelection.range(from, from + piece.length) });
      const press = new MouseEvent('mousedown', { button: 0, clientX: 1, clientY: 1 });
      expect(startTextDrag(view, press)).toBe(false);
      expect(press.defaultPrevented).toBe(false);
      expect(editor.getDoc()).toBe(BO_INS);
    });
  }
});

describe('a press that is not the text drag’s', () => {
  it('on a picture, a rule or another drawn thing', () => {
    const doc = 'Lamp oil and wicks.\n';
    const editor = mount(doc);
    const { view } = editor;
    view.dispatch({ selection: EditorSelection.range(0, 8) });
    const drawn = document.createElement('span');
    drawn.contentEditable = 'false';
    view.contentDOM.append(drawn);
    const press = new MouseEvent('mousedown', { button: 0, bubbles: true });
    Object.defineProperty(press, 'target', { value: drawn });
    expect(startTextDrag(view, press)).toBe(false);
  });
});

describe('with Track Changes on (#2460, minor)', () => {
  it('leaves the moved text selected where it lands', () => {
    const doc = 'Cotton wicks, trimmed short, kept dry.\n';
    const editor = mount(doc, { tracking: true });
    const { view } = editor;
    const from = doc.indexOf('kept dry');
    const plan = textMovePlan(view.state, from, from + 'kept dry'.length)!;
    expect(moveText(view, plan, 0)).toBe(true);
    const text = editor.getDoc();
    expect(newestView(text).text).toBe('kept dryCotton wicks, trimmed short, .\n');
    const { main } = view.state.selection;
    expect(newestView(text.slice(main.from, main.to)).text).toBe('kept dry');
    // Rejected, the file is as it was; accepted, as the move with Track Changes off.
    expect(applyChanges(text, rejectAll(text))).toBe(doc);
    expect(newestView(applyChanges(text, acceptAll(text))).text).toBe(
      'kept dryCotton wicks, trimmed short, .\n',
    );
  });
});

describe('with ⌥ held at the drop (#2460 round 3, minor 1)', () => {
  for (const tracking of [false, true]) {
    it(`copies the newest text, Track Changes ${tracking ? 'on' : 'off'}, and leaves it where it was`, () => {
      const editor = mount(BO_INS, { tracking });
      const { view } = editor;
      const from = BO_INS.indexOf('Beta ');
      const to = BO_INS.indexOf(' here.');
      const plan = textMovePlan(view.state, from, to)!;
      expect(copyText(view, plan, BO_INS.indexOf('last.'))).toBe(true);
      const text = editor.getDoc();
      sound(text);
      // Where it was, as it was: Bo's insertion still his, and still once.
      expect(text).toContain('Beta <!--ins k3x9-->Bo added<!--/k3x9--> here.');
      const bos = parse(text).marks.filter((mark) => mark.entry.by === 'bo');
      expect(bos.map((mark) => mark.id)).toEqual(['k3x9']);
      // The copy is its newest text, typed in: Ada's insertion with Track Changes on.
      expect(newestView(text).text).toContain('Gamma Beta Bo addedlast.');
      // The copy is selected, inside Ada's markers with Track Changes on, as a move is.
      const { from: selFrom, to: selTo } = view.state.selection.main;
      expect(view.state.sliceDoc(selFrom, selTo)).toBe('Beta Bo added');
      expect(selFrom).toBeGreaterThan(text.indexOf('Gamma'));
      if (tracking) {
        const adas = parse(text).marks.filter((mark) => mark.entry.by === 'ada');
        expect(adas.map((mark) => mark.kind)).toEqual(['ins']);
        expect(bodyOf(applyChanges(text, rejectAll(text)))).toBe(
          bodyOf(applyChanges(BO_INS, rejectAll(BO_INS))),
        );
      } else {
        expect(text).toContain('Gamma Beta Bo addedlast.');
      }
      editor.undo();
      expect(editor.getDoc()).toBe(BO_INS);
    });
  }

  it('copies nothing inside the copied text', () => {
    const editor = mount('Alpha beta gamma.\n');
    const plan = textMovePlan(editor.view.state, 0, 10)!;
    expect(copyText(editor.view, plan, 4)).toBe(false);
    expect(editor.getDoc()).toBe('Alpha beta gamma.\n');
  });
});

describe('a piece that cuts inline HTML (#2460 round 3, minor 3)', () => {
  const doc = 'Lamp <b>tag words</b> and &amp; more <i>x</i>.\n\nEnd.\n';
  const planOf = (piece: string, length = piece.length) => {
    const editor = mount(doc);
    const from = doc.indexOf(piece);
    const plan = textMovePlan(editor.view.state, from, from + length)!;
    return doc.slice(plan.from, plan.to);
  };
  it('takes the whole tag pair it cuts', () => {
    expect(planOf('ag words</b> and')).toBe('<b>tag words</b> and');
    expect(planOf('Lamp <b>ta')).toBe('Lamp <b>tag words</b>');
    // Inside a tag: the tag, and its pair.
    expect(planOf('b>tag', 'b>tag'.length)).toBe('<b>tag words</b>');
    // Inside the pair, both tags left out: the words alone.
    expect(planOf('tag words')).toBe('tag words');
  });
  it('takes a drawn element’s tag pair, a single tag and an HTML comment whole', () => {
    const more =
      'H<sub>2</sub>O, x<sup>2</sup>, one<br>line, <u>under</u> and <!-- note here --> end.\n';
    const of = (piece: string) => {
      const editor = mount(more);
      const from = more.indexOf(piece);
      const plan = textMovePlan(editor.view.state, from, from + piece.length)!;
      return more.slice(plan.from, plan.to);
    };
    // `<sub>` and `<sup>` are drawn: the pair comes too.
    expect(of('ub>2')).toBe('<sub>2</sub>');
    expect(of('x<sup>2</s')).toBe('x<sup>2</sup>');
    expect(of('r>line')).toBe('<br>line');
    // `<u>` isn't drawn: each of its tags is taken alone.
    expect(of('u>under')).toBe('<u>under');
    expect(of('te here --> end')).toBe('<!-- note here --> end');
  });

  it('takes the whole entity it cuts', () => {
    expect(planOf('and &am')).toBe('and &amp;');
    expect(planOf('mp; more')).toBe('&amp; more');
  });
});

describe('the notice of a tracked move (#2460 round 3, minor 4)', () => {
  it('says nothing of a replacement where the write is fine markers, as Delete does', () => {
    const doc = file(
      '<!--ins m7w2-->Hi<!--/m7w2--> said **bold words** and `code span` here, *em* [link](http://u) <b>tag</b> &amp; amp and  \nhard line tail.\n\nBeta <!--ins k3x9-->Bo added<!--/k3x9--> here ZZ end.\n\n<!--ins q8r4-->Lo<!--/q8r4--> led.\n\nGamma last.',
      { m7w2: 'bo', k3x9: 'bo', q8r4: 'bo' },
    );
    for (const how of ['keys', 'drag']) {
      const notices: string[] = [];
      const editor = mount(doc, { tracking: true, notices });
      const { view } = editor;
      const from = doc.indexOf('**bold words**');
      const to = doc.indexOf(' `code');
      if (how === 'keys') view.dispatch({ changes: { from, to }, userEvent: 'delete.cut' });
      else moveText(view, textMovePlan(view.state, from, to)!, doc.indexOf('ZZ'));
      const text = editor.getDoc();
      // A fine deletion, and no word of a replacement.
      expect(text, how).toMatch(/said <!--del \w+ \*\*bold words\*\* and-->/);
      expect(notices, how).toEqual([]);
    }
  });
});
