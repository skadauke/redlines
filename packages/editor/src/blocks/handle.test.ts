// @vitest-environment happy-dom
// The handle beside every block (#2355): what it picks up at a line, where a heading's section may
// land, and the text a drag inside a selection moves, with Track Changes off and on.
import { EditorSelection } from '@codemirror/state';
import { newestView, originalView } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { editSourceFacet } from '../tracked/typing.ts';
import { BlockDrag, type DragGeometry, dragBlockAt, draggableRead } from './drag.ts';
import { handleSpotAt, handleTargetAt, runOfTarget } from './handle.ts';
import { dropPlace, moveText, textMove, textMovePlan } from './text-drag.ts';
import { parsed } from '../test-editors.ts';
import { file } from '../../../format/src/test-helpers.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const mounted: Editor[] = [];

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(doc: string, tracking = false, view?: 'raw'): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  let n = 0;
  const editor = parsed(
    createEditor(parent, {
      doc,
      author: ada,
      tracking,
      ...(view ? { view } : {}),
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

const DOC = [
  '# Harbor office',
  '',
  'The lantern keeper opens the Harbor office at dusk.',
  '',
  '- Cotton wicks',
  '  - Trimmed short',
  '  - Kept dry',
  '- Lamp oil',
  '',
  '## Shed',
  '',
  'The rest is in the shed.',
  '',
  '# Supplies',
  '',
  'Oil and wicks.',
  '',
].join('\n');

const at = (doc: string, text: string) => doc.indexOf(text) + 1;

describe('what the handle picks up', () => {
  it('takes a paragraph, from its first character to its end', () => {
    const editor = mount(DOC);
    const target = handleTargetAt(editor.view.state, at(DOC, 'The lantern'));
    const text = 'The lantern keeper opens the Harbor office at dusk.';
    expect(target).toMatchObject({ from: DOC.indexOf(text), to: DOC.indexOf(text) + text.length });
    expect(target?.label).toBe('Select the block, or drag it');
  });

  it('takes an item with what is nested in it, and a nested item alone', () => {
    const editor = mount(DOC);
    const item = handleTargetAt(editor.view.state, at(DOC, 'Cotton'));
    expect(DOC.slice(item!.from, item!.to)).toBe('Cotton wicks\n  - Trimmed short\n  - Kept dry');
    expect(item?.label).toBe('Select the item, or drag it');
    const nested = handleTargetAt(editor.view.state, at(DOC, 'Kept'));
    expect(DOC.slice(nested!.from, nested!.to)).toBe('Kept dry');
  });

  it('takes a heading with its section, up to the next heading of its rank or higher', () => {
    const editor = mount(DOC);
    const top = handleTargetAt(editor.view.state, at(DOC, 'Harbor office'));
    expect(DOC.slice(top!.from, top!.to)).toBe(
      DOC.slice(0, DOC.indexOf('in the shed.') + 'in the shed.'.length),
    );
    expect(top?.label).toBe('Select the section, or drag it');
    // A lower heading's section ends at the next heading of its rank or higher.
    const shed = handleTargetAt(editor.view.state, at(DOC, 'Shed'));
    expect(DOC.slice(shed!.from, shed!.to)).toBe('## Shed\n\nThe rest is in the shed.');
    // The last section runs to the end of the text, not into the ledger.
    const last = handleTargetAt(editor.view.state, at(DOC, 'Supplies'));
    expect(DOC.slice(last!.from, last!.to)).toBe('# Supplies\n\nOil and wicks.');
  });

  it('lets a section land only between sections: before a heading of its rank or higher, or at the end', () => {
    const editor = mount(DOC);
    const { state } = editor.view;
    const shed = handleTargetAt(state, at(DOC, 'Shed'))!;
    const run = runOfTarget(state, shed)!;
    const lands = run.gaps.filter((gap) => shed.lands?.(gap, state) ?? true);
    // Before "# Harbor office" and at the end (before "# Supplies" is where it stands); never
    // between a heading and its text, nor inside the list.
    expect(lands.map((gap) => (gap.after ? 'end' : state.doc.lineAt(gap.at).text))).toEqual([
      '# Harbor office',
      'end',
    ]);
    expect(run.gaps.length).toBeGreaterThan(lands.length);
  });

  it('takes a whole quote, which has room among the blocks around it (#2460)', () => {
    const doc = 'Intro.\n\n> Quote one\n> line two\n>\n> - an item\n\nAfter.\n';
    const editor = mount(doc);
    const { state } = editor.view;
    for (const line of ['Quote one', 'line two', 'an item']) {
      const target = handleTargetAt(state, at(doc, line))!;
      expect(doc.slice(target.from, target.to), line).toBe(
        '> Quote one\n> line two\n>\n> - an item',
      );
      expect(target.label).toBe('Select the quote, or drag it');
      expect(runOfTarget(state, target)!.gaps.length, line).toBeGreaterThan(0);
      expect(handleSpotAt(state, at(doc, line))).toMatchObject({
        line: doc.indexOf('> Quote'),
        label: 'Select the quote, or drag it',
      });
    }
  });

  it('stands beside the same line, saying the same, from the syntax tree as from the blocks', () => {
    const editor = mount(DOC);
    const { state } = editor.view;
    for (const text of ['Harbor office', 'The lantern', 'Cotton', 'Trimmed', 'Lamp oil', 'Shed']) {
      const spot = handleSpotAt(state, at(DOC, text))!;
      const target = handleTargetAt(state, at(DOC, text))!;
      expect(spot.line, text).toBe(target.line);
      expect(spot.label, text).toBe(target.label);
    }
  });

  it('says only "select" where the block has nowhere to go, and doesn’t drag it (#2460 round 2)', () => {
    const doc = 'Intro.\n\n1. first\n\nMiddle.\n\n- a\n  - nested\n- b\n\nEnd.\n';
    const { state } = mount(doc).view;
    for (const text of ['first', 'nested']) {
      const target = handleTargetAt(state, at(doc, text))!;
      expect(target.stays, text).toBe(true);
      expect(target.label, text).toBe('Select the item');
      expect(handleSpotAt(state, at(doc, text))!.label, text).toBe('Select the item');
    }
    // A table in an item alone in its list: nowhere to go either.
    const lone = 'Intro.\n\n- | t | u |\n  | - | - |\n\nEnd.\n';
    const table = handleTargetAt(mount(lone).view.state, at(lone, '| t'));
    if (table) expect(table.stays).toBe(true);
    // An item among others goes where they are.
    const a = handleTargetAt(state, at(doc, ' a'))!;
    expect(a.stays).toBe(false);
    expect(a.label).toBe('Select the item, or drag it');
    expect(handleSpotAt(state, at(doc, ' a'))!.label).toBe('Select the item, or drag it');
  });

  it('leaves a table and a picture alone on its line to their own handles, and has none in Plain', () => {
    const doc = 'Text.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n![Lamp](lamp.png)\n';
    const editor = mount(doc);
    expect(handleTargetAt(editor.view.state, at(doc, '| 1'))).toBeUndefined();
    expect(handleTargetAt(editor.view.state, at(doc, '![Lamp'))).toBeUndefined();
    expect(handleTargetAt(editor.view.state, at(doc, 'Text'))).toBeDefined();
    expect(handleSpotAt(editor.view.state, at(doc, '| 1'))).toBeUndefined();
    expect(handleSpotAt(editor.view.state, at(doc, '![Lamp'))).toBeUndefined();
    const raw = mount(doc, false, 'raw');
    expect(handleTargetAt(raw.view.state, at(doc, 'Text'))).toBeUndefined();
    expect(handleSpotAt(raw.view.state, at(doc, 'Text'))).toBeUndefined();
  });
});

describe('a drag from the handle', () => {
  const geometry: DragGeometry = {
    gapY: (_view, gap) => gap.index * 100,
    extent: () => ({ top: -1, bottom: -1 }),
  };

  it('moves a section to the end, with Track Changes off and on', () => {
    for (const tracking of [false, true]) {
      const editor = mount(DOC, tracking);
      const { state } = editor.view;
      const target = handleTargetAt(state, at(DOC, 'Harbor office'))!;
      editor.view.dispatch({ selection: EditorSelection.range(target.from, target.to) });
      const drag = new BlockDrag(
        editor.view,
        runOfTarget(state, target)!,
        geometry,
        undefined,
        target.lands && ((gap) => target.lands!(gap, state)),
      );
      drag.move(10_000);
      expect(drag.gap?.after).toBe(true);
      expect(drag.drop()).toBe(true);
      const text = editor.getDoc();
      const reads = tracking ? newestView(text).text : text;
      expect(reads.indexOf('Oil and wicks.')).toBeLessThan(reads.indexOf('# Harbor office'));
      if (tracking) {
        // A tracked move: the original still reads as it was.
        expect(originalView(text).text.indexOf('# Harbor office')).toBe(0);
      }
    }
  });
});

describe('a drag from the handle after a Return (#2460, important 1)', () => {
  const body = '# A\n\nPara one.\n\n## B\n\nText B.\n\n# C\n\nText C.\n\n# D\n\nText D.\n';
  for (const tracking of [false, true]) {
    it(`lands only between sections, and moves, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const editor = mount(body, tracking);
      const { view } = editor;
      const end = body.indexOf('Para one.') + 'Para one.'.length;
      view.dispatch({ selection: EditorSelection.cursor(end) });
      view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      expect(view.state.doc.toString()).not.toBe(body);
      const text = view.state.doc.toString();
      const target = handleTargetAt(view.state, text.indexOf('## B') + 1)!;
      // The press, a move past the arm, and the let-go, as the handle makes them.
      const press = new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10 });
      const started = dragBlockAt(view, target, press, () => {}, { lands: target.lands });
      expect(started).toBe(true);
      document.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 10, clientY: 10_000, bubbles: true }),
      );
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      const after = view.state.doc.toString();
      const reads = tracking ? newestView(after).text : after;
      expect(reads, 'the section moved').not.toBe(newestView(text).text);
      // Wherever it went, it is whole and between sections: never between a heading and its text.
      expect(reads).toContain('## B\n\nText B.');
      for (const heading of ['# A', '# C', '# D']) {
        const next = reads.indexOf(heading);
        expect(reads.slice(next, next + heading.length + 3), heading).not.toMatch(/\n\n## B/);
      }
      expect(reads).toMatch(/# C\n\nText C\./);
      expect(reads).toMatch(/# D\n\nText D\./);
      if (tracking) expect(originalView(after).text.trimEnd()).toBe(body.trimEnd());
    });
  }

  it('reads its gaps on the file’s text: before # A, before # D, and at the end', () => {
    const editor = mount(body);
    const { view } = editor;
    const end = body.indexOf('Para one.') + 'Para one.'.length;
    view.dispatch({ selection: EditorSelection.cursor(end) });
    view.contentDOM.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    const target = handleTargetAt(view.state, view.state.doc.toString().indexOf('## B') + 1)!;
    view.dispatch({ selection: EditorSelection.range(target.from, target.to) });
    const found = draggableRead(view)!;
    const read = found.read.file;
    const lands = found.run.gaps.filter((gap) => target.lands!(gap, read));
    expect(lands.map((gap) => (gap.after ? 'end' : read.doc.lineAt(gap.at).text))).toEqual([
      '# A',
      '# D',
      'end',
    ]);
  });
});

describe('a drag inside a selection (#2355)', () => {
  const doc = 'Cotton wicks, trimmed short, kept dry.\n';

  it('moves the selected text to where it is let go, and selects it there', () => {
    const editor = mount(doc);
    const from = doc.indexOf(' trimmed short,');
    const plan = textMovePlan(editor.view.state, from, from + ' trimmed short,'.length)!;
    expect(moveText(editor.view, plan, doc.indexOf('.'))).toBe(true);
    expect(editor.getDoc()).toBe('Cotton wicks, kept dry trimmed short,.\n');
    const { main } = editor.view.state.selection;
    expect(editor.view.state.sliceDoc(main.from, main.to)).toBe(' trimmed short,');
  });

  it('moves nothing when let go inside the selection', () => {
    const editor = mount(doc);
    const plan = textMovePlan(editor.view.state, 6, 12)!;
    expect(dropPlace(editor.view.state, plan, 8)).toBeNull();
    expect(textMove(plan, 8)).toBeNull();
    expect(textMovePlan(editor.view.state, 6, 6)).toBeNull();
  });

  it('is a deletion and an insertion with Track Changes on, which Reject All takes back', () => {
    const editor = mount(doc, true);
    const from = doc.indexOf('kept dry');
    const plan = textMovePlan(editor.view.state, from, from + 'kept dry'.length)!;
    moveText(editor.view, plan, 0);
    const text = editor.getDoc();
    expect(newestView(text).text).toBe('kept dryCotton wicks, trimmed short, .\n');
    expect(originalView(text).text).toBe(doc);
  });

  it('lands the newest text of the mover’s own marks with Track Changes on', () => {
    const doc = file('A <!--ins k3x9-->bright<!--/k3x9--> lamp.\n\nOil.', { k3x9: 'ada' });
    const editor = mount(doc, true);
    const end = doc.indexOf(' lamp.');
    const plan = textMovePlan(editor.view.state, 0, end)!;
    expect(plan.verbatim).toBe(false);
    expect(plan.insert).toBe('A bright');
  });
});
