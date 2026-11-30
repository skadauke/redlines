// @vitest-environment happy-dom
// A comment whose text was deleted (#1376, format §4): while the deletion is pending its note is as
// it was; once the deletion is accepted (or the insertion rejected) the note begins "On deleted
// text" with the old words struck through, from the thread's quote, and comes back as it was if
// the decision is undone. A thread with no anchor at all says "Detached", shows its quote, sits at
// the end, and is anchored again on the selection with Attach to Selection.
import { type Editor, undo } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { notesIn } from './rail.ts';
import { button, file, mount, PEOPLE, unmountAll } from './test-helpers.ts';
import { encodePayload, parse } from '@redlines/format';

afterEach(unmountAll);

const commentOn = (id: string, quote: string, text: string) => [
  `  ${id}:`,
  '    by: bo',
  '    at: 2026-10-31T09:41Z',
  '    quote: |-',
  `      ${quote}`,
  '    text: |-',
  `      ${text}`,
];

/** Bo's comment on words that Ada's pending deletion strikes. */
const pending = file(
  'Keep <!--cmt c2dk--><!--del b4rt these old words--><!--/c2dk--> here.\n\nMore text.',
  [
    ...PEOPLE,
    'marks:',
    '  b4rt: {by: ada, at: 2026-10-31T09:45Z}',
    'comments:',
    ...commentOn('c2dk', 'these old words', 'Are these right?'),
  ],
);

/** The same comment on words Ada inserted, pending. */
const inserted = file(
  'Keep <!--cmt c2dk--><!--ins k3x9-->these new words<!--/k3x9--><!--/c2dk--> here.',
  [
    ...PEOPLE,
    'marks:',
    '  k3x9: {by: ada, at: 2026-10-31T09:45Z}',
    'comments:',
    ...commentOn('c2dk', 'these new words', 'Are these right?'),
  ],
);

/** A thread whose anchor a hand edit took away, and one that is anchored. */
const detached = file('Keep these words here.\n\nMore <!--cmt c3fm-->text<!--/c3fm-->.', [
  ...PEOPLE,
  'comments:',
  ...commentOn('c2dk', 'the old words', 'Are these right?'),
  ...commentOn('c3fm', 'text', 'Which text?'),
]);

const notes = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')];
const noteOf = (editor: Editor, text: string) =>
  notes(editor).find((note) => note.textContent?.includes(text));
const placeOf = (note: HTMLElement | undefined) =>
  note?.querySelector<HTMLElement>('.rl-note-place');

describe('a comment whose text was deleted', () => {
  it('is as it was while the deletion is pending', () => {
    const { editor } = mount(pending, { real: true });
    const note = noteOf(editor, 'Are these right?');
    expect(note).toBeDefined();
    expect(placeOf(note)).toBeNull();
    expect(notesIn(parse(pending), []).map((each) => each.place)).toEqual([undefined]);
  });

  it('says "On deleted text" with the old words struck, once the deletion is accepted', () => {
    const { editor } = mount(pending, { real: true });
    editor.accept('b4rt');
    // A point comment now, with its quote.
    expect(editor.getDoc()).toContain('Keep <!--cmt c2dk--> here.');
    const place = placeOf(noteOf(editor, 'Are these right?'));
    expect(place?.querySelector('.rl-note-place-label')?.textContent).toBe('On deleted text');
    const quote = place?.querySelector('del.rl-note-quote');
    expect(quote?.textContent).toBe('these old words');
    // The comment's own text is still there, under the line.
    expect(noteOf(editor, 'Are these right?')?.querySelector('.rl-note-text')?.textContent).toBe(
      'Are these right?',
    );
    // Undone, the note is as it was.
    undo(editor.view);
    expect(placeOf(noteOf(editor, 'Are these right?'))).toBeNull();
  });

  it('is as it was when the deletion is rejected', () => {
    const { editor } = mount(pending, { real: true });
    editor.reject('b4rt');
    expect(editor.getDoc()).toContain('<!--cmt c2dk-->these old words<!--/c2dk-->');
    expect(placeOf(noteOf(editor, 'Are these right?'))).toBeNull();
  });

  it('says so too when the insertion it was on is rejected', () => {
    const { editor } = mount(inserted, { real: true });
    editor.reject('k3x9');
    const place = placeOf(noteOf(editor, 'Are these right?'));
    expect(place?.textContent).toContain('On deleted text');
    expect(place?.querySelector('del.rl-note-quote')?.textContent).toBe('these new words');
  });

  it('is not said of a comment made on a point, which has no quote', () => {
    const point = file('Keep <!--cmt c2dk--> here.', [
      ...PEOPLE,
      'comments:',
      '  c2dk:',
      '    by: bo',
      '    at: 2026-10-31T09:41Z',
      '    text: |-',
      '      Something goes here.',
    ]);
    expect(notesIn(parse(point), []).map((each) => each.place)).toEqual([undefined]);
    const { editor } = mount(point);
    expect(placeOf(noteOf(editor, 'Something goes here.'))).toBeNull();
  });
});

describe('a detached thread', () => {
  it('says "Detached" with its quote, at the end of the document', () => {
    const { editor } = mount(detached);
    const found = notesIn(parse(detached), []);
    expect(found.map((each) => [each.id, each.place])).toEqual([
      ['c3fm', undefined],
      ['c2dk', 'detached'],
    ]);
    const place = placeOf(noteOf(editor, 'Are these right?'));
    expect(place?.querySelector('.rl-note-place-label')?.textContent).toBe('Detached');
    expect(place?.querySelector('.rl-note-quote')?.textContent).toBe('“the old words”');
  });

  it('is attached to the selection, as one step to undo; grayed while nothing is selected', () => {
    const { editor } = mount(detached);
    const attach = () => button(noteOf(editor, 'Are these right?')!, 'Attach to Selection');
    expect(attach().getAttribute('aria-disabled')).toBe('true');
    expect(attach().title).toBe('Select the text to attach this comment to.');
    attach().click();
    expect(editor.getDoc()).toBe(detached);
    const from = editor.getDoc().indexOf('these words');
    editor.view.dispatch({ selection: { anchor: from, head: from + 'these words'.length } });
    expect(attach().getAttribute('aria-disabled')).toBeNull();
    attach().click();
    expect(editor.getDoc()).toContain('Keep <!--cmt c2dk-->these words<!--/c2dk--> here.');
    const thread = editor.getParsed().ledger.comments.find((each) => each.id === 'c2dk');
    expect(thread?.quote).toBe('these words');
    expect(thread?.by).toBe('bo');
    // No longer detached: the line is gone and the note is at its words, first.
    expect(placeOf(noteOf(editor, 'Are these right?'))).toBeNull();
    expect(notes(editor)[0]?.textContent).toContain('Are these right?');
    undo(editor.view);
    expect(editor.getDoc()).toBe(detached);
  });

  it('is not said of a thread anchored in a pending replacement’s old text, which sits at it', () => {
    const old = encodePayload('these <!--cmt c2dk-->old<!--/c2dk--> words');
    const inside = file(`Keep <!--sub r2zd ${old}-->new words<!--/r2zd--> here.\n\nMore text.`, [
      ...PEOPLE,
      'marks:',
      '  r2zd: {by: ada, at: 2026-10-31T09:45Z}',
      'comments:',
      ...commentOn('c2dk', 'old', 'Are these right?'),
    ]);
    const [note] = notesIn(parse(inside), []);
    expect(note?.place).toBeUndefined();
    expect(note?.pos).toBe(inside.indexOf('<!--sub'));
    const { editor } = mount(inside);
    const shown = noteOf(editor, 'Are these right?');
    expect(placeOf(shown)).toBeNull();
    expect(shown?.textContent).not.toContain('Attach to Selection');
  });

  it('shows the whole quote under the two-line cut, with all of it as the hint', () => {
    const long =
      'with the old exporter that ran every night and wrote its files to the shared drive';
    const text = file('Keep these words here.', [
      ...PEOPLE,
      'comments:',
      ...commentOn('c2dk', long, 'Are these right?'),
    ]);
    const { editor } = mount(text);
    const quote = placeOf(noteOf(editor, 'Are these right?'))?.querySelector<HTMLElement>(
      '.rl-note-quote',
    );
    expect(quote?.textContent).toBe(`“${long}”`);
    expect(quote?.title).toBe(long);
  });
});

describe('the dot of a comment whose text was deleted (#1578)', () => {
  /** Ada's deletion accepted: Bo's comment is a point comment now, drawn as a dot in the text. */
  const accepted = () => {
    const mounted = mount(pending, { real: true });
    mounted.editor.accept('b4rt');
    const text = mounted.editor.view.state.doc.toString();
    const from = text.indexOf('<!--cmt c2dk-->');
    expect(from, 'the marker is left').toBeGreaterThanOrEqual(0);
    return { ...mounted, from, to: from + '<!--cmt c2dk-->'.length };
  };
  const caretAt = (editor: Editor, pos: number) =>
    editor.view.dispatch({ selection: { anchor: pos } });

  it('opens and selects its note where a click on the dot puts the caret, before the marker', () => {
    const { editor, from } = accepted();
    const note = () => noteOf(editor, 'Are these right?');
    // At rest the note is compact, and not selected.
    expect(note()?.classList).toContain('rl-note-compact');
    expect(note()?.classList).not.toContain('rl-note-selected');
    caretAt(editor, from);
    expect(note()?.classList).toContain('rl-note-selected');
    expect(note()?.classList).not.toContain('rl-note-compact');
  });

  it('does as much from the other side of the marker, which is the same place on the page', () => {
    const { editor, to } = accepted();
    caretAt(editor, to);
    expect(noteOf(editor, 'Are these right?')?.classList).toContain('rl-note-selected');
  });

  it('leaves the note alone with the caret anywhere else', () => {
    const { editor, from } = accepted();
    caretAt(editor, 2);
    expect(noteOf(editor, 'Are these right?')?.classList).not.toContain('rl-note-selected');
    caretAt(editor, from + '<!--cmt c2dk-->'.length + 4);
    expect(noteOf(editor, 'Are these right?')?.classList).not.toContain('rl-note-selected');
  });
});
