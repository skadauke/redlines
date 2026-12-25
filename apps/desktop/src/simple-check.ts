// Debug only: checks Redlines' simple look in WebKit, where happy-dom can't: the click on a change
// bar through real layout (the target found by `posAtCoords` and the layer's bars: it switches
// between the looks, Simple back to Redlines too (#1156), the line kept where it was, the
// hand and the wider bar), and the drawing as the page has it. Serve the page with
// `VITE_SIMPLE_CHECK=1 pnpm dev` (or `pnpm tauri dev`, for WKWebView) and open it in WebKit: it
// reads nothing in a release build. Each check reports one console line, `SIMPLE-CHECK <name> pass`
// or `SIMPLE-CHECK <name> FAIL <json>`, then `SIMPLE-CHECK done <passed> passed, <failed> failed`.
//
// It also leaves `window.__REDLINES_SIMPLE__ = { editor, drawing, run }` on the page, to ask by hand:
// `drawing()` says what the view draws now (the view, the classes drawn, the bars by line, the
// text that shows), and `run()` runs the checks again. Printing and a trackpad's click are for a
// person to try (the steps are in the stage's report).

import { EditorView } from '@codemirror/view';
import type { Editor, MarkupView } from '@redlines/editor';

/** What the page draws for the view it shows. Plain data, so that it reads in a console. */
export interface Drawing {
  view: string;
  markupView: MarkupView;
  /** The classes of the editor's own element, such as `rl-view-simple`. */
  editorClass: string;
  /** How many elements of each kind of redline the content holds. */
  drawn: Record<'ins' | 'del' | 'fmt' | 'split' | 'comment' | 'cmt' | 'cmtPoint', number>;
  /** The lines that hold a change: the line's number in the document and the line's classes. */
  bars: { line: number; className: string }[];
  /** The bars the layer draws beside them, one for each run of screen lines that holds a change. */
  segments: { className: string; top: number; height: number }[];
  /** The text the lines show, one string per line, without the markers. */
  text: string[];
  /** The page's rail: whether it shows, and how many notes. */
  rail: { shown: boolean; compact: boolean; notes: number; dots: number };
}

const count = (editor: Editor, selector: string) =>
  editor.view.contentDOM.querySelectorAll(selector).length;

export function drawing(editor: Editor): Drawing {
  const { view } = editor;
  const ui = editor.getUiState();
  const bars: Drawing['bars'] = [];
  for (const line of view.contentDOM.querySelectorAll<HTMLElement>('.cm-line.rl-bar')) {
    const n = view.state.doc.lineAt(view.posAtDOM(line)).number;
    bars.push({
      line: n,
      className: [...line.classList].filter((c) => /^rl-(bar|author)/.test(c)).join(' '),
    });
  }
  return {
    view: ui.view,
    markupView: ui.markupView,
    editorClass: [...view.dom.classList].filter((c) => c.startsWith('rl-view-')).join(' '),
    drawn: {
      ins: count(editor, '.rl-ins'),
      del: count(editor, '.rl-del'),
      fmt: count(editor, '.rl-fmt'),
      split: count(editor, '.rl-split'),
      comment: count(editor, '.rl-comment'),
      cmt: count(editor, '.rl-cmt'),
      cmtPoint: count(editor, '.rl-cmt-point'),
    },
    bars,
    segments: [...view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg')].map((seg) => {
      const rect = seg.getBoundingClientRect();
      return {
        className: [...seg.classList].filter((c) => c !== 'rl-bar-seg').join(' '),
        top: Math.round(rect.top),
        height: Math.round(rect.height),
      };
    }),
    text: [...view.contentDOM.querySelectorAll('.cm-line')].map((line) => line.textContent ?? ''),
    rail: {
      shown: view.dom.classList.contains('rl-has-rail'),
      // Narrower than about 800 px, the notes are dots.
      compact: !!view.dom.querySelector('.rl-rail-compact'),
      notes: view.dom.querySelectorAll('.rl-note').length,
      dots: view.dom.querySelectorAll('.rl-note-dot').length,
    },
  };
}

/** The editor being checked, whose measuring `frames` takes on by hand (see there). */
let measuring: Editor | null = null;

/**
 * CodeMirror's own measuring, which waits for a frame, done now: the layer's bars are drawn by it,
 * and a page in a hidden pane or tab gets no frames. `measure` isn't in CodeMirror's types, and
 * it is what its own tests call; this is debug code.
 */
const measureNow = (editor: Editor) => (editor.view as unknown as { measure(): void }).measure();

const frames = async () => {
  // A page in a hidden pane or tab gets no frames: the timer is the way on, and the editor's own
  // measuring, which waits for a frame (the layer's bars are drawn by it), is asked for by hand.
  if (measuring) measureNow(measuring);
  await new Promise((resolve) => {
    requestAnimationFrame(resolve);
    setTimeout(resolve, 100);
  });
  if (measuring) measureNow(measuring);
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (measuring) measureNow(measuring);
};

/** Paragraphs enough to scroll. */
const filler = (changes: boolean) =>
  Array.from({ length: 30 }, (_, i) => {
    const plain = `Paragraph ${i + 1} of the filler, which says nothing and only takes room on the page.`;
    // Long deletions just above the change (in view when it is) that the views draw at different heights: Redlines strikes
    // the text and wraps it, Simple hides it. The line under the pointer has to stay where it was.
    const long = `${'Struck words that run over several lines of the page. '.repeat(8)}`;
    if (changes && i === 27) return `${plain}<!--del m3m3 ${long}-->`;
    if (changes && i === 28) return `${plain}<!--del n5n5 ${long}-->`;
    return plain;
  }).join('\n\n');

const DOC = `${filler(true)}

A <!--ins k3x9-->new<!--/k3x9--> word, <!--sub p7qd old text-->the replaced<!--/p7qd--> text, and <!--cmt c8d2-->a comment<!--/c8d2-->.<!--del w2rf  Gone sentence.-->

<!--del d4d4 A paragraph deleted whole.\\n\\n-->

Plain below.

${filler(false)}

<!-- redlines
version: 1
people:
  ada: {name: Ada Lovelace}
  bo: {name: Bo Chen}
  claude-ada: {name: Claude, agent: true, for: ada}
marks:
  k3x9: {by: ada, at: 2026-10-31T09:30Z}
  p7qd: {by: claude-ada, at: 2026-10-31T09:31Z, note: Tense}
  w2rf: {by: bo, at: 2026-10-31T09:35Z}
  d4d4: {by: bo, at: 2026-10-31T09:36Z}
  m3m3: {by: bo, at: 2026-10-31T09:36Z}
  n5n5: {by: ada, at: 2026-10-31T09:36Z}
comments:
  c8d2:
    by: bo
    at: 2026-10-31T09:41Z
    text: |-
      Is this right?
-->
`;

interface Problem {
  [key: string]: unknown;
}

type Result = Problem | null;

const mouse = (type: string, x: number, y: number, init: MouseEventInit = {}) =>
  new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
    cancelable: true,
    detail: 1,
    ...init,
  });

/** The line of the change in the middle of the page ("A new word"), which has a bar in both views. */
const barLine = (editor: Editor) =>
  [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line.rl-bar')].find((line) =>
    /word,/.test(line.textContent ?? ''),
  ) ?? null;

/**
 * The first line with a bar, its rectangle and the point on its bar's target: the middle of the
 * first piece of the bar that the layer draws beside it, which is the screen lines that hold a
 * change and not the whole line.
 */
function barTarget(
  editor: Editor,
): { line: HTMLElement; x: number; y: number; top: number; bar: HTMLElement } | null {
  const line = barLine(editor);
  if (!line) return null;
  const rect = line.getBoundingClientRect();
  const bar = [...editor.view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg')].find(
    (seg) => {
      const box = seg.getBoundingClientRect();
      return box.bottom > rect.top && box.top < rect.bottom;
    },
  );
  if (!bar) return null;
  const box = bar.getBoundingClientRect();
  return { line, bar, x: box.left + 1, y: (box.top + box.bottom) / 2, top: rect.top };
}

/** A press and release at a point, as a mouse sends them. */
function click(editor: Editor, x: number, y: number, init: MouseEventInit = {}): boolean {
  const down = mouse('mousedown', x, y, init);
  editor.view.scrollDOM.dispatchEvent(down);
  document.dispatchEvent(mouse('mouseup', x, y, init));
  return down.defaultPrevented;
}

/**
 * Where a press at (x, y) was prevented on its way down: not yet at the window, and already at the
 * document, where only capture listeners added before this one have heard it. The window's context
 * menu adds its own there at start and prevents the right-click's presses only (button 2, and a
 * Control-click on a Mac), never a plain press: a press prevented there as a right-click's press is
 * and a plain one is not was prevented by it.
 */
function pressedThrough(
  editor: Editor,
  x: number,
  y: number,
  init: MouseEventInit,
): { prevented: boolean; byTheContextMenu: boolean } {
  // The two presses that only compare go no further than the document, so the bar never hears them.
  const at = (more: MouseEventInit, stop = false) => {
    let window_ = false;
    let doc = false;
    const onWindow = (event: Event) => (window_ = event.defaultPrevented);
    const onDocument = (event: Event) => {
      doc = event.defaultPrevented;
      if (stop) event.stopImmediatePropagation();
    };
    window.addEventListener('mousedown', onWindow, true);
    document.addEventListener('mousedown', onDocument, true);
    const prevented = click(editor, x, y, more);
    window.removeEventListener('mousedown', onWindow, true);
    document.removeEventListener('mousedown', onDocument, true);
    return { prevented, early: !window_ && doc };
  };
  const press = at(init);
  const right = at({ button: 2, buttons: 2 }, true);
  const plain = at({}, true);
  return {
    prevented: press.prevented,
    byTheContextMenu: press.early && right.early && !plain.early,
  };
}

async function open(editor: Editor, view: 'clean' | 'simple' | 'redlines' | 'raw'): Promise<void> {
  editor.setTracking(false, { inFile: false });
  editor.reloadDoc(DOC);
  editor.setViewMode(view);
  // Down to the change, so that lines above it are drawn too. The page scrolls in an element
  // around the editor, not in the editor's own scroller, so the change is scrolled to as the
  // page's own scrolling would be.
  const at = editor.getDoc().indexOf('A <!--ins k3x9');
  editor.view.dispatch({
    selection: { anchor: at },
    effects: EditorView.scrollIntoView(at, { y: 'center' }),
  });
  await frames();
  barLine(editor)?.scrollIntoView({ block: 'center' });
  await frames();
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const CHECKS: { name: string; run: (editor: Editor) => Promise<Result> }[] = [
  {
    name: 'draws-no-markup-looks',
    async run(editor) {
      await open(editor, 'simple');
      const found = drawing(editor);
      const { ins, del, fmt, split, comment } = found.drawn;
      if (ins + del + fmt + split + comment > 0) return { found: found.drawn };
      if (found.drawn.cmt === 0 || found.drawn.cmtPoint < 0) return { found: found.drawn };
      if (!found.editorClass.includes('rl-view-simple')) return { editorClass: found.editorClass };
      // The rail shows, as notes in a wide window and as dots in a narrow one.
      if (!found.rail.shown && !(found.rail.compact && found.rail.dots))
        return { rail: found.rail };
      return found.bars.length ? null : { bars: found.bars };
    },
  },
  {
    name: 'same-bars-as-redlines-and-text-as-clean',
    async run(editor) {
      await open(editor, 'simple');
      const simple = drawing(editor);
      editor.setViewMode('redlines');
      await frames();
      const redlines = drawing(editor);
      // Redlines draws a block deleted whole as a block with a bar of its own, where Simple marks
      // the line after it: those are the bars Redlines' lines lack, and it has no others.
      const struck = editor.view.contentDOM.querySelectorAll('.rl-struck').length;
      editor.setViewMode('clean');
      await frames();
      const clean = drawing(editor);
      const missing = simple.bars.filter((bar) => !redlines.bars.some((each) => same(each, bar)));
      const extra = redlines.bars.filter((bar) => !simple.bars.some((each) => same(each, bar)));
      if (extra.length || missing.length !== struck) {
        return { simple: simple.bars, redlines: redlines.bars, struck };
      }
      return same(simple.text, clean.text) ? null : { simple: simple.text, clean: clean.text };
    },
  },
  {
    name: 'click-in-simple-switches-back-to-redlines-and-keeps-the-line',
    async run(editor) {
      await open(editor, 'simple');
      const target = barTarget(editor);
      if (!target) return { note: 'no bar drawn' };
      const taken = click(editor, target.x, target.y);
      await frames();
      const after = editor.getUiState();
      // In Simple, a click on a change's bar is the way back to the full markup (#1156).
      if (!taken || after.view !== 'redlines' || after.markupView !== 'redlines') {
        return { taken, view: after.view, markupView: after.markupView };
      }
      // The line that was under the pointer is where it was, to the pixel.
      const next = barTarget(editor);
      const drift = next ? next.top - target.top : null;
      return drift === null || Math.abs(drift) > 1 ? { drift } : null;
    },
  },
  {
    name: 'a-journey-from-redlines-to-simple-and-back-by-the-bar-and-by-the-menu',
    async run(editor) {
      const problems: Problem = {};
      for (const way of ['bar', 'view-redlines', 'simple-look'] as const) {
        await open(editor, 'redlines');
        const target = barTarget(editor);
        if (!target) return { note: 'no bar drawn' };
        click(editor, target.x, target.y);
        await frames();
        if (editor.getUiState().view !== 'simple') problems[`${way}-in`] = editor.getUiState().view;
        const inSimple = barTarget(editor);
        if (!inSimple) return { note: 'no bar drawn in Simple' };
        if (way === 'bar') click(editor, inSimple.x, inSimple.y);
        else if (way === 'view-redlines') editor.showView('redlines');
        else editor.switchLook();
        await frames();
        const ui = editor.getUiState();
        if (ui.view !== 'redlines' || ui.markupView !== 'redlines') {
          problems[`${way}-back`] = { view: ui.view, markupView: ui.markupView };
        }
        const back = barTarget(editor);
        const drift = back ? back.top - target.top : null;
        if (drift === null || Math.abs(drift) > 1) problems[`${way}-drift`] = drift;
      }
      return Object.keys(problems).length ? problems : null;
    },
  },
  {
    name: 'click-in-redlines-switches-to-simple-and-keeps-the-line',
    async run(editor) {
      await open(editor, 'redlines');
      const target = barTarget(editor);
      if (!target) return { note: 'no bar drawn' };
      const taken = click(editor, target.x, target.y);
      await frames();
      const after = editor.getUiState();
      if (!taken || after.markupView !== 'simple') {
        return { taken, view: after.view, markupView: after.markupView };
      }
      const next = barTarget(editor);
      const drift = next ? next.top - target.top : null;
      return drift === null || Math.abs(drift) > 1 ? { drift } : null;
    },
  },
  {
    name: 'click-moves-no-selection-or-focus',
    async run(editor) {
      await open(editor, 'simple');
      const target = barTarget(editor);
      if (!target) return { note: 'no bar drawn' };
      // The word "new", an edge of the selection on the bar's own line, visible in both views.
      const start = editor.getDoc().indexOf('new<!--/k3x9-->');
      editor.view.dispatch({ selection: { anchor: start, head: start + 3 } });
      editor.view.focus();
      await frames();
      const focused = editor.view.hasFocus;
      const before = [
        editor.view.state.selection.main.anchor,
        editor.view.state.selection.main.head,
      ];
      click(editor, target.x, target.y);
      await frames();
      const range = editor.view.state.selection.main;
      return same([range.anchor, range.head], before) && editor.view.hasFocus === focused
        ? null
        : { before, after: [range.anchor, range.head], focused, now: editor.view.hasFocus };
    },
  },
  {
    name: 'click-ignores-moves-modifiers-clean-raw-and-the-second-click',
    async run(editor) {
      await open(editor, 'simple');
      const target = barTarget(editor)!;
      const problems: Problem = {};
      // A press that moves 5 px.
      editor.view.scrollDOM.dispatchEvent(mouse('mousedown', target.x, target.y));
      document.dispatchEvent(mouse('mouseup', target.x + 5, target.y));
      if (editor.getUiState().view !== 'simple') problems['moved'] = true;
      for (const init of [
        { metaKey: true },
        { altKey: true },
        { shiftKey: true },
        { ctrlKey: true },
      ]) {
        // A Control-click on a Mac is the right-click's press: the window's context menu takes it
        // on its way down, at the document, and keeps it from moving the selection
        // (`ui/context-menu.ts`, #1575). So it may come back prevented, but only if the context
        // menu prevented it, before it reached the bar; the bar doesn't take it either way.
        const way = pressedThrough(editor, target.x, target.y, init);
        const taken = way.prevented && !('ctrlKey' in init && way.byTheContextMenu);
        if (taken || editor.getUiState().view !== 'simple') {
          problems['modifier'] = Object.keys(init)[0];
        }
      }
      // Away from the bar.
      if (click(editor, target.x + 40, target.y)) problems['beside'] = true;
      for (const view of ['clean', 'raw'] as const) {
        editor.setViewMode(view);
        await frames();
        click(editor, target.x, target.y);
        if (editor.getUiState().view !== view) problems[view] = editor.getUiState().view;
      }
      // A double-click in Redlines switches once, to Simple, and not back.
      await open(editor, 'redlines');
      const again = barTarget(editor)!;
      click(editor, again.x, again.y);
      click(editor, again.x, again.y, { detail: 2 });
      if (editor.getUiState().markupView !== 'simple') {
        problems['double'] = editor.getUiState().markupView;
      }
      return Object.keys(problems).length ? problems : null;
    },
  },
  {
    name: 'hover-gives-the-hot-bar-the-hand-and-no-hint',
    async run(editor) {
      await open(editor, 'simple');
      const target = barTarget(editor)!;
      editor.view.scrollDOM.dispatchEvent(mouse('mousemove', target.x, target.y));
      await new Promise((resolve) => setTimeout(resolve, 700));
      measureNow(editor);
      const hot = editor.view.scrollDOM.querySelectorAll('.rl-bar-seg.rl-bar-hot');
      const cursor = editor.view.scrollDOM.style.cursor;
      const width = hot[0]?.getBoundingClientRect().width;
      // No hint, however long the pointer rests.
      const hint = document.querySelector('.rl-bar-hint') ?? document.querySelector('.cm-tooltip');
      editor.view.scrollDOM.dispatchEvent(mouse('mouseleave', target.x, target.y));
      await new Promise((resolve) => setTimeout(resolve, 100));
      measureNow(editor);
      const left = editor.view.scrollDOM.querySelectorAll('.rl-bar-seg.rl-bar-hot').length;
      return hot.length === 1 && width === 3 && cursor === 'pointer' && !hint && left === 0
        ? null
        : { hot: hot.length, width, cursor, hint: !!hint, left };
    },
  },
  {
    name: 'a-bar-marks-only-the-screen-lines-a-change-is-on',
    async run(editor) {
      await open(editor, 'redlines');
      // A paragraph that wraps over many screen lines, with one word changed on one of them.
      const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod. ';
      const doc = [
        `${filler.repeat(14)}<!--ins k3x9-->three changed words<!--/k3x9--> ${filler.repeat(10)}`,
        '',
        'Plain.',
        '',
        '<!-- redlines',
        'version: 1',
        'people:',
        '  ada: {name: Ada Lovelace}',
        'marks:',
        '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
        '-->',
        '',
      ].join('\n');
      editor.reloadDoc(doc);
      editor.setViewMode('redlines');
      await frames();
      const line = editor.view.contentDOM.querySelector<HTMLElement>('.cm-line.rl-bar');
      const ins = editor.view.contentDOM.querySelector<HTMLElement>('.rl-ins');
      const seg = editor.view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg');
      if (!line || !ins || seg.length !== 1)
        return { line: !!line, ins: !!ins, segments: seg.length };
      const lineBox = line.getBoundingClientRect();
      const insBox = ins.getBoundingClientRect();
      const bar = seg[0]!.getBoundingClientRect();
      // Far shorter than the paragraph, and level with the changed words.
      const covers = bar.top <= insBox.top + 2 && bar.bottom >= insBox.bottom - 2;
      const short = bar.height < lineBox.height / 3;
      const left = Math.abs(bar.left - (lineBox.left - 24)) < 1;
      return covers && short && left
        ? null
        : {
            covers,
            short,
            left,
            bar: [bar.top, bar.bottom],
            ins: [insBox.top, insBox.bottom],
            line: [lineBox.top, lineBox.bottom],
          };
    },
  },
  {
    name: 'a-change-at-the-edge-of-a-paragraph-has-a-bar-as-tall-as-its-lines',
    async run(editor) {
      await open(editor, 'redlines');
      // The markers the page hides stand at the ends of these paragraphs: one ends in a closer, one
      // starts with an opener, and one wraps over screen lines with its change at the very end.
      const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod. ';
      const doc = [
        'Ends with <!--ins k3x9-->a change<!--/k3x9-->',
        '',
        '<!--ins q3q3-->Begins<!--/q3q3--> with one',
        '',
        `${filler.repeat(12)}<!--ins r2r2-->the last words<!--/r2r2-->`,
        '',
        '<!-- redlines',
        'version: 1',
        'people:',
        '  ada: {name: Ada Lovelace}',
        'marks:',
        '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
        '  q3q3: {by: ada, at: 2026-10-31T09:31Z}',
        '  r2r2: {by: ada, at: 2026-10-31T09:32Z}',
        '-->',
        '',
      ].join('\n');
      editor.reloadDoc(doc);
      editor.setViewMode('redlines');
      await frames();
      const lines = [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.cm-line.rl-bar')];
      const segs = [...editor.view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg')];
      if (lines.length !== 3 || segs.length !== 3) {
        return { lines: lines.length, segments: segs.length };
      }
      const problems: Problem = {};
      const [ends, begins, long] = lines.map((el) => el.getBoundingClientRect());
      const [endsBar, beginsBar, longBar] = segs.map((el) => el.getBoundingClientRect());
      // A paragraph of one screen line: its bar is as tall as the line, not half of it.
      if (Math.abs(endsBar!.height - ends!.height) > 3)
        problems['ends'] = [endsBar!.height, ends!.height];
      if (Math.abs(beginsBar!.height - begins!.height) > 3)
        problems['begins'] = [beginsBar!.height, begins!.height];
      // The long one: only its last screen lines, down to the bottom of the paragraph.
      if (longBar!.bottom < long!.bottom - 3 || longBar!.height > long!.height / 2)
        problems['long'] = [longBar!.top, longBar!.bottom, long!.top, long!.bottom];
      return Object.keys(problems).length ? problems : null;
    },
  },
  {
    name: 'a-bar-stays-on-the-rows-of-its-change-where-markers-and-widgets-start-rows',
    async run(editor) {
      await open(editor, 'redlines');
      // A paragraph with one change and, before it, a marker the page hides or a widget it draws,
      // after a number of words that moves where the line wraps: for some numbers the marker or
      // widget starts a row. The bar must be beside the rows of the change, and no row beyond.
      const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
      const markers = [
        '**bold words**',
        '`code span`',
        '[a link](https://example.org)',
        '<sup>raised</sup>',
        '<!--del m3m3 struck words in a widget-->',
      ];
      const ledger = (deleting: boolean) =>
        [
          '<!-- redlines',
          'version: 1',
          'people:',
          '  ada: {name: Ada Lovelace}',
          'marks:',
          ...(deleting ? ['  m3m3: {by: ada, at: 2026-10-31T09:31Z}'] : []),
          '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
          '-->',
          '',
        ].join('\n');
      const failures: unknown[] = [];
      let tried = 0;
      for (const marker of markers) {
        for (let n = 0; n < 26; n++) {
          const doc = `${words(n)} ${marker} ${words(30)} <!--ins k3x9-->CHANGED words<!--/k3x9--> ${words(8)}\n\n${ledger(marker.startsWith('<!--del'))}`;
          editor.reloadDoc(doc);
          editor.setViewMode('redlines');
          measureNow(editor);
          measureNow(editor);
          const changed = [
            ...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-ins, .rl-del'),
          ].flatMap((el) => [...el.getClientRects()]);
          const segs = [...editor.view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg')].map(
            (el) => el.getBoundingClientRect(),
          );
          if (!changed.length || !segs.length) {
            failures.push({ marker, n, changed: changed.length, segments: segs.length });
            continue;
          }
          tried++;
          const top = Math.min(...changed.map((r) => r.top));
          const bottom = Math.max(...changed.map((r) => r.bottom));
          // A bar's band reaches the line's own top and bottom, spacing included: less than a row.
          const stray = segs.filter((r) => r.top < top - 12 || r.bottom > bottom + 12);
          if (stray.length) {
            failures.push({
              marker,
              n,
              change: [Math.round(top), Math.round(bottom)],
              bars: segs.map((r) => [Math.round(r.top), Math.round(r.bottom)]),
            });
          }
        }
      }
      // Right-to-left text: a bar down its paragraph is all it promises, but beside the change.
      const hebrew = Array.from({ length: 60 }, (_, i) => `מילה${i}`).join(' ');
      editor.reloadDoc(`${hebrew} <!--ins k3x9-->שונה<!--/k3x9--> ${hebrew}\n\n${ledger(false)}`);
      editor.setViewMode('redlines');
      measureNow(editor);
      measureNow(editor);
      const inserted = editor.view.contentDOM.querySelector('.rl-ins')?.getBoundingClientRect();
      const bars = [...editor.view.scrollDOM.querySelectorAll<HTMLElement>('.rl-bar-seg')].map(
        (el) => el.getBoundingClientRect(),
      );
      const beside = bars.some(
        (bar) => !!inserted && bar.top <= inserted.top + 2 && bar.bottom >= inserted.bottom - 2,
      );
      if (!beside) {
        failures.push({
          rtl: true,
          change: inserted && [inserted.top, inserted.bottom],
          bars: bars.map((r) => [r.top, r.bottom]),
        });
      }
      return failures.length
        ? { tried, failed: failures.length, first: failures.slice(0, 4) }
        : null;
    },
  },
  {
    name: 'accept-on-a-note-in-simple-decides-in-place',
    async run(editor) {
      await open(editor, 'simple');
      const before = editor.getDoc();
      const note = [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')].find((el) =>
        el.textContent?.includes('Tense'),
      );
      const accept =
        note &&
        [...note.querySelectorAll('button')].find((b) =>
          /Accept/.test(b.textContent + (b.getAttribute('aria-label') ?? '')),
        );
      if (!accept) return { note: 'no note with an Accept button was drawn' };
      // What the note says it decides, before the click: in words, as a card does.
      const says = note.querySelector('.rl-note-change')?.textContent ?? null;
      // Whatever scrolls, and where it is: a decision leaves every one of them there.
      const scrollers = [...document.querySelectorAll<HTMLElement>('*')].filter(
        (el) =>
          el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY),
      );
      const scrolled = scrollers.map((el) => el.scrollTop);
      accept.click();
      await frames();
      const problems: Problem = {};
      if (!says || !/^(Replaced|Inserted|Deleted)/.test(says)) problems['says'] = says;
      if (editor.getDoc() === before || editor.getDoc().includes('<!--sub p7qd')) {
        problems['decided'] = false;
      }
      if (editor.getUiState().view !== 'simple') problems['view'] = editor.getUiState().view;
      if (editor.getUiState().markupView !== 'simple')
        problems['markupView'] = editor.getUiState().markupView;
      const moved = scrollers.map((el, i) => el.scrollTop - (scrolled[i] ?? 0));
      if (moved.some((by) => Math.abs(by) > 1)) problems['scroll'] = moved;
      if (!scrollers.length) problems['scrollers'] = 'nothing scrolls, so the page was not tried';
      return Object.keys(problems).length ? problems : null;
    },
  },
];

export async function runSimpleCheck(editor: Editor): Promise<void> {
  measuring = editor;
  await new Promise((resolve) => setTimeout(resolve, 800));
  const run = async () => {
    let passed = 0;
    let failed = 0;
    for (const check of CHECKS) {
      try {
        const failure = await check.run(editor);
        if (failure) {
          failed++;
          console.log(`SIMPLE-CHECK ${check.name} FAIL ${JSON.stringify(failure)}`);
        } else {
          passed++;
          console.log(`SIMPLE-CHECK ${check.name} pass`);
        }
      } catch (error) {
        failed++;
        console.log(`SIMPLE-CHECK ${check.name} FAIL ${JSON.stringify({ threw: String(error) })}`);
      }
    }
    console.log(`SIMPLE-CHECK done ${passed} passed, ${failed} failed`);
  };
  (window as unknown as Record<string, unknown>)['__REDLINES_SIMPLE__'] = {
    editor,
    drawing: () => drawing(editor),
    run,
  };
  await run();
}
