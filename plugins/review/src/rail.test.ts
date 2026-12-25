// @vitest-environment happy-dom
import { railCompact } from './rail.ts';
import { type Editor, redo, undo } from '@redlines/editor';
import { encodePayload, parse } from '@redlines/format';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeChange } from './cards.ts';
import type { FieldAttachment, PostedComment } from './index.ts';
import { notesIn, pinnedNote, stack, stackAround } from './rail.ts';
import { reviewThemeSpec } from './styles.ts';
import {
  button,
  click,
  file,
  frame,
  me,
  mount,
  PEOPLE,
  press,
  REFUSAL,
  stubHeights,
  stubWidth,
  thread,
  tick,
  unmountAll,
} from './test-helpers.ts';

afterEach(unmountAll);

/** Two threads on one line, the first with a reply. */
const threads = file(
  'The <!--cmt c2dk-->importer<!--/c2dk--> ships in <!--cmt c3fm-->April<!--/c3fm-->.\n\nMore text.',
  [
    ...PEOPLE,
    'comments:',
    ...thread('c2dk', 'bo', 'Which importer?', [
      { id: 'r5tw', by: 'claude-ada', text: 'The new one.' },
    ]),
    ...thread('c3fm', 'ada', 'Or May?'),
  ],
);

/** A change with its author's reason, and one without. */
const reasons = file(
  'The exporter <!--sub p7qd stays-->goes<!--/p7qd--> <!--ins k3x9-->now<!--/k3x9-->.',
  [
    ...PEOPLE,
    'marks:',
    '  p7qd: {by: claude-ada, at: 2026-10-31T09:31Z, note: Matches the roadmap}',
    '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
  ],
);

const notes = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note')];
const top = (note: HTMLElement) => parseFloat(note.style.top);
const texts = (note: HTMLElement) =>
  [...note.querySelectorAll('.rl-note-text')].map((text) => text.textContent);

describe('margin notes', () => {
  it('one note per thread in Redlines', () => {
    const { editor } = mount(threads);
    expect(editor.getUiState().view).toBe('redlines');
    const shown = notes(editor);
    expect(shown).toHaveLength(2);
    // The thread's replies are in its note.
    expect(texts(shown[0]!)).toEqual(['Which importer?', 'The new one.']);
    expect(texts(shown[1]!)).toEqual(['Or May?']);
    expect(shown[0]!.querySelector('.rl-note-name')?.textContent).toBe('Bo Chen');
    // The column moves left to make room.
    expect(editor.view.dom.classList).toContain('rl-has-rail');
  });

  it('no notes in Clean', () => {
    const { editor } = mount(threads);
    editor.setViewMode('clean');
    expect(notes(editor)).toHaveLength(0);
    expect(editor.view.dom.classList).not.toContain('rl-has-rail');
    editor.setViewMode('raw');
    expect(notes(editor)).toHaveLength(0);
    editor.setViewMode('redlines');
    expect(notes(editor)).toHaveLength(2);
  });

  it("notes don't overlap", async () => {
    const restore = stubHeights({ 'rl-note': 60 });
    try {
      const { editor } = mount(threads);
      await frame();
      const [first, second] = notes(editor);
      expect(top(first!)).not.toBeNaN();
      expect(top(second!)).toBeGreaterThanOrEqual(top(first!) + first!.offsetHeight + 8);
    } finally {
      restore();
    }
  });

  it('stacked notes sit 8px apart, and stay put when one is selected', async () => {
    // A note's actions sit in its head, so showing them doesn't make it taller.
    const restore = stubHeights({ 'rl-note': 60, 'rl-note-actions': 22 });
    try {
      const { editor } = mount(threads);
      await frame();
      const [first, second] = notes(editor);
      expect(top(second!)).toBe(top(first!) + 60 + 8);
      first!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await frame();
      expect(top(second!)).toBe(top(first!) + 60 + 8);
    } finally {
      restore();
    }
  });

  it("a note's actions are icons in its head, explained on hover", () => {
    const { editor } = mount(threads);
    const [first] = notes(editor);
    const head = first!.querySelector('.rl-note-head')!;
    const actions = [...head.querySelectorAll<HTMLButtonElement>('.rl-note-actions button')];
    expect(actions.map((action) => action.getAttribute('aria-label'))).toEqual([
      'Reply',
      'Resolve',
    ]);
    expect(actions.every((action) => action.querySelector('svg'))).toBe(true);
    expect(actions.map((action) => action.querySelector('.rl-hint')?.textContent)).toEqual([
      'Reply',
      'Resolve',
    ]);
    // Only the first entry's head holds them, not a reply's.
    expect(first!.querySelectorAll('.rl-note-actions')).toHaveLength(1);
  });

  it('a note gives the day of a change from an earlier day, and the full time on hover', () => {
    // Two weeks after the comment, in any time zone: the note gives its day, without the year.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
    try {
      const { editor } = mount(threads);
      const time = notes(editor)[0]!.querySelector('time')!;
      expect(time.dateTime).toBe('2026-10-31T09:41Z');
      const day = new Date('2026-10-31T09:41Z').toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });
      expect(time.textContent).toBe(day);
      expect(time.title).toContain(day);
      expect(time.title.length).toBeGreaterThan(day.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a note gives the time of day of a change from today', () => {
    // Nine minutes after the comment: the same day in every time zone.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-31T09:50:00Z'));
    try {
      const { editor } = mount(threads);
      const time = notes(editor)[0]!.querySelector('time')!;
      const shown = new Date('2026-10-31T09:41Z').toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      expect(time.textContent).toBe(shown);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a note's text can be selected; its controls keep the keyboard in the document", () => {
    const { editor } = mount(threads);
    const [first] = notes(editor);
    const text = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    first!.querySelector('.rl-note-text')!.dispatchEvent(text);
    expect(text.defaultPrevented).toBe(false);
    expect(first!.classList).toContain('rl-note-selected');
    const control = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button(first!, 'Resolve').dispatchEvent(control);
    expect(control.defaultPrevented).toBe(true);
  });

  it('follows the record of people: a note, its anchor and the text change color together', () => {
    const { editor } = mount(threads, { people: [{ handle: 'bo', color: 6 }] });
    const colored = () => {
      const [first] = notes(editor);
      first!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      return {
        note: [...first!.classList].find((name) => name.startsWith('rl-author-')),
        anchor: [...(editor.view.contentDOM.querySelector('.rl-anchor')?.classList ?? [])].find(
          (name) => name.startsWith('rl-author-'),
        ),
      };
    };
    expect(colored()).toEqual({ note: 'rl-author-6', anchor: 'rl-author-6' });
    editor.setPeople([{ handle: 'bo', color: 4 }]);
    expect(colored()).toEqual({ note: 'rl-author-4', anchor: 'rl-author-4' });
  });

  it('selecting a note outlines it in the author color', () => {
    const { editor } = mount(threads);
    const [first, second] = notes(editor);
    first!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    // Bo's handle leads to the third color.
    expect(first!.classList).toContain('rl-note-selected');
    expect(first!.classList).toContain('rl-author-3');
    expect(second!.classList).not.toContain('rl-note-selected');
    // Its anchor is tinted more strongly.
    const anchor = editor.view.contentDOM.querySelector('.rl-anchor');
    expect(anchor?.textContent).toBe('importer');
    expect(anchor?.classList).toContain('rl-author-3');

    // Putting the cursor in the other anchor selects the other note.
    const april = editor.view.state.doc.toString().indexOf('April') + 2;
    editor.view.dispatch({ selection: { anchor: april } });
    expect(first!.classList).not.toContain('rl-note-selected');
    expect(second!.classList).toContain('rl-note-selected');
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('April');
  });

  it('keeps an author’s color, in the note and the text, when changes are decided', () => {
    const doc = file(
      'The <!--ins k3x9-->new<!--/k3x9--> <!--sub p7qd old-->importer<!--/p7qd--> ships in ' +
        '<!--cmt c3fm-->April<!--/c3fm-->.',
      [
        ...PEOPLE,
        'marks:',
        '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
        '  p7qd: {by: claude-ada, at: 2026-10-31T09:31Z}',
        'comments:',
        ...thread('c3fm', 'bo', 'Or May?'),
      ],
    );
    const { editor } = mount(doc);
    const colorOf = (el: Element | null | undefined) =>
      [...(el?.classList ?? [])].find((name) => name.startsWith('rl-author-'));
    const note = () => notes(editor)[0];
    const tint = () => editor.view.contentDOM.querySelector('.rl-cmt');
    const bo = colorOf(note());
    expect(colorOf(tint())).toBe(bo);
    // The changes before Bo's comment go.
    editor.accept('k3x9');
    editor.reject('p7qd');
    expect(colorOf(note())).toBe(bo);
    expect(colorOf(tint())).toBe(bo);
  });

  it('posting a reply adds it to the ledger', () => {
    const { editor } = mount(threads);
    const [first] = notes(editor);
    button(first!, 'Reply').click();
    const box = first!.querySelector('textarea')!;
    box.value = 'Thanks, Bo.';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    press(box, 'Enter', { metaKey: true });

    const posted = editor.getParsed().ledger.comments.find(({ id }) => id === 'c2dk');
    expect(posted?.replies).toHaveLength(2);
    expect(posted?.replies[1]).toMatchObject({ by: me.handle, text: 'Thanks, Bo.' });
    expect(posted?.replies[1]?.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
    expect(editor.getParsed().ledger.people.find(({ handle }) => handle === me.handle)).toEqual(me);
    // The reply shows in the note, and the box is closed and empty.
    expect(texts(notes(editor)[0]!)).toEqual(['Which importer?', 'The new one.', 'Thanks, Bo.']);
    expect(box.value).toBe('');
    expect(box.closest<HTMLElement>('.rl-note-box')?.hidden).toBe(true);
  });

  it('an empty reply is not posted', () => {
    const { editor } = mount(threads);
    const before = editor.getDoc();
    const [first] = notes(editor);
    button(first!, 'Reply').click();
    press(first!.querySelector('textarea')!, 'Enter', { metaKey: true });
    expect(editor.getDoc()).toBe(before);
  });

  it('resolving a thread takes its note away', () => {
    const { editor } = mount(threads);
    button(notes(editor)[1]!, 'Resolve').click();
    const resolved = editor.getParsed().ledger.comments.find(({ id }) => id === 'c3fm');
    expect(resolved?.resolved?.by).toBe(me.handle);
    expect(notes(editor)).toHaveLength(1);
  });

  it("a change with its author's note has a note, with Accept and Reject", () => {
    const { editor, decided } = mount(reasons);
    const shown = notes(editor);
    expect(shown).toHaveLength(1);
    const [note] = shown;
    expect(note!.querySelector('.rl-note-name')?.textContent).toBe('Claude');
    // An agent acts for a person, named by their first name.
    expect(note!.querySelector('.rl-note-for')?.textContent).toBe('for Ada');
    // What the change did, the old text struck through, and then why.
    const change = note!.querySelector('.rl-note-change');
    expect(change?.textContent).toBe('stays → goes');
    expect(change?.querySelector('.rl-note-old')?.textContent).toBe('stays');
    expect(texts(note!)).toEqual(['Matches the roadmap']);
    button(note!, 'Accept').click();
    expect(decided).toEqual([{ id: 'p7qd', how: 'accept' }]);
    expect(notes(editor)).toHaveLength(0);
  });

  it('says under the note of a change which pending changes of others it holds (#2325)', () => {
    const old = 'Rope<!--ins t2nq--> burns<!--/t2nq--> <!--del w2rf slowly -->here.';
    const held = file(
      `Intro.\n\n<!--sub k3x9 ${encodePayload(old)}-->\n\n## Rope here.<!--/k3x9-->`,
      [
        ...PEOPLE,
        'marks:',
        '  k3x9: {by: claude-ada, at: 2026-10-31T09:31Z, note: A heading}',
        '  t2nq: {by: bo, at: 2026-10-31T09:20Z}',
        '  w2rf: {by: bo, at: 2026-10-31T09:21Z}',
      ],
    );
    const { editor } = mount(held);
    const [note] = notes(editor);
    expect(note?.querySelector('.rl-note-held')?.textContent).toBe(
      'Also holds 2 pending changes by Bo Chen',
    );
    // A change that holds none says nothing more.
    const { editor: plain } = mount(reasons);
    expect(notes(plain)[0]?.querySelector('.rl-note-held')).toBeNull();
  });

  it('says what a table deleted whole was in the note of its change, as its card does', () => {
    const table = encodePayload('| a | b |\n| - | - |\n| 1 | 2 |\n\n');
    const doc = file(`One.\n\n<!--del w2rf ${table}-->\n\nAfter.`, [
      ...PEOPLE,
      'marks:',
      '  w2rf: {by: claude-ada, at: 2026-10-31T09:31Z, note: Out of date}',
    ]);
    const { editor } = mount(doc);
    const [note] = notes(editor);
    expect(note?.querySelector('.rl-note-change')?.textContent).toBe(
      'Deleted table (2 columns, 2 rows)',
    );
    expect(note?.querySelector('.rl-note-old')).toBeNull();
    expect(texts(note!)).toEqual(['Out of date']);
  });

  describe('in Simple', () => {
    it('shows the rail, notes of noted suggestions included', () => {
      const { editor } = mount(reasons);
      editor.setViewMode('simple');
      expect(editor.view.dom.classList).toContain('rl-has-rail');
      expect(notes(editor)).toHaveLength(1);
    });

    it('says what a click would decide in the card’s words, where the page shows no old text', () => {
      const { editor } = mount(reasons);
      editor.setViewMode('simple');
      const change = () => notes(editor)[0]!.querySelector('.rl-note-change');
      expect(change()?.textContent).toBe('Replaced “stays” with “goes”');
      // The words of the card, which says the same of the same change.
      const parsed = parse(editor.getDoc());
      const mark = parsed.marks.find((each) => each.id === 'p7qd')!;
      expect(change()?.textContent).toBe(describeChange(parsed, mark));
      // In Redlines the page strikes the old text, and the note keeps its arrow.
      editor.setViewMode('redlines');
      expect(change()?.textContent).toBe('stays → goes');
      editor.setViewMode('simple');
      expect(change()?.textContent).toBe('Replaced “stays” with “goes”');
    });

    it('says a deletion and an insertion in the card’s words, shortened when long', () => {
      const long = 'The old exporter stays as it is, and so does everything that depends on it.';
      const doc = file(`A <!--del d3d3 ${long}-->new <!--ins q3q3-->plan<!--/q3q3-->.`, [
        ...PEOPLE,
        'marks:',
        '  d3d3: {by: claude-ada, at: 2026-10-31T09:31Z, note: Out of date}',
        '  q3q3: {by: claude-ada, at: 2026-10-31T09:31Z, note: Reads better}',
      ]);
      const { editor } = mount(doc);
      editor.setViewMode('simple');
      const sentences = notes(editor).map(
        (note) => note.querySelector('.rl-note-change')?.textContent,
      );
      expect(sentences).toEqual([
        'Deleted “The old exporter stays as it is, and so…”',
        'Inserted “plan”',
      ]);
    });

    it('shows dots when narrow', async () => {
      const { editor } = mount(threads);
      editor.setViewMode('simple');
      const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
      stubWidth(editor.view.scrollDOM, 700);
      editor.view.dispatch({ selection: { anchor: 1 } });
      await frame();
      await tick();
      expect(editor.view.dom.classList).not.toContain('rl-has-rail');
      expect(rail.classList).toContain('rl-rail-compact');
      expect(rail.querySelectorAll('.rl-note-dot')).toHaveLength(2);
    });

    it("selects a suggestion's note and tints its changed text", () => {
      const { editor } = mount(reasons);
      editor.setViewMode('simple');
      notes(editor)[0]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(notes(editor)[0]!.classList).toContain('rl-note-selected');
      expect(editor.view.contentDOM.querySelector('.rl-anchor')).not.toBeNull();
    });

    it.each(['Accept', 'Reject'])(
      'decides on %s where the person is: the view, the selection and the scroll stay',
      (name) => {
        const { editor, decided } = mount(reasons);
        editor.setViewMode('simple');
        const selection = editor.view.state.selection;
        const dispatched = vi.spyOn(editor.view, 'dispatch');
        button(notes(editor)[0]!, name).click();
        expect(decided).toEqual([{ id: 'p7qd', how: name.toLowerCase() }]);
        // Still the simple look, with the selection where it was and nothing scrolled into view.
        expect(editor.getUiState()).toMatchObject({ view: 'simple', markupView: 'simple' });
        expect(editor.view.state.selection.eq(selection)).toBe(true);
        const scrolled = dispatched.mock.calls.some(([spec]) =>
          JSON.stringify((spec as { effects?: unknown }).effects ?? null).includes('"y":"center"'),
        );
        expect(scrolled).toBe(false);
      },
    );

    it('decides in one step to undo, as in Redlines', () => {
      const { editor } = mount(reasons, { real: true });
      editor.setViewMode('simple');
      const before = editor.getDoc();
      const dispatched = vi.spyOn(editor.view, 'dispatch');
      button(notes(editor)[0]!, 'Accept').click();
      // The decision's own transaction, with no selection and no effect: nothing to scroll to.
      expect(dispatched).toHaveBeenCalled();
      for (const [spec] of dispatched.mock.calls) {
        expect(spec).not.toHaveProperty('selection');
        expect(spec).not.toHaveProperty('effects');
        expect(spec).not.toHaveProperty('scrollIntoView');
      }
      expect(editor.getDoc()).toContain('The exporter goes');
      expect(editor.getDoc()).not.toContain('p7qd');
      expect(editor.getUiState().view).toBe('simple');
      undo(editor.view);
      expect(editor.getDoc()).toBe(before);
      expect(editor.getUiState().view).toBe('simple');
    });
  });

  it('a note names a format change, with its author', () => {
    const doc = file('A <!--fmt m2bd +bold-->**big**<!--/m2bd--> plan.', [
      ...PEOPLE,
      'marks:',
      '  m2bd: {by: bo, at: 2026-10-31T09:30Z, note: Stands out}',
    ]);
    const { editor, decided } = mount(doc);
    const [note] = notes(editor);
    expect(note!.querySelector('.rl-note-name')?.textContent).toBe('Bo Chen');
    expect(note!.querySelector('.rl-note-change')?.textContent).toBe('Bold');
    expect(note!.querySelector('.rl-note-old')).toBeNull();
    button(note!, 'Reject').click();
    expect(decided).toEqual([{ id: 'm2bd', how: 'reject' }]);
    expect(editor.getDoc()).toContain('A big plan.');
  });

  it('a note grays Reject, with the reason, for a format change whose text has lost the format', () => {
    const doc = file('A <!--fmt m2bd +bold-->big<!--/m2bd--> plan.', [
      ...PEOPLE,
      'marks:',
      '  m2bd: {by: bo, at: 2026-10-31T09:30Z, note: Stands out}',
    ]);
    const { editor, decided } = mount(doc);
    const [note] = notes(editor);
    const reject = button(note!, 'Reject');
    expect(reject.getAttribute('aria-disabled')).toBe('true');
    expect(reject.title).toBe(
      'This change can only be accepted: its text no longer has that formatting.',
    );
    reject.click();
    expect(decided).toEqual([]);
    button(note!, 'Accept').click();
    expect(decided).toEqual([{ id: 'm2bd', how: 'accept' }]);
  });

  it('a note shows an insertion as its text and a deletion struck through', () => {
    const doc = file('A <!--ins k3x9-->new<!--/k3x9--> plan.<!--del w2rf  Old words.-->', [
      ...PEOPLE,
      'marks:',
      '  k3x9: {by: bo, at: 2026-10-31T09:30Z, note: Clearer}',
      '  w2rf: {by: bo, at: 2026-10-31T09:31Z, note: Not needed}',
    ]);
    const { editor } = mount(doc);
    const changes = notes(editor).map((note) => note.querySelector('.rl-note-change')!);
    expect(changes.map((change) => change.textContent)).toEqual(['new', 'Old words.']);
    expect(changes[0]!.querySelector('.rl-note-old')).toBeNull();
    expect(changes[1]!.querySelector('.rl-note-old')?.textContent).toBe('Old words.');
  });

  it('a note shows a substitution with no old text as an insertion, as its card does', () => {
    // The second part of a substitution that untracked typing split (format §3.10).
    const doc = file('a <!--sub p7qd old-->new<!--/p7qd-->X<!--sub w8nn--> words<!--/w8nn--> b', [
      ...PEOPLE,
      'marks:',
      '  p7qd: {by: bo, at: 2026-10-31T09:30Z, note: Clearer}',
      '  w8nn: {by: bo, at: 2026-10-31T09:30Z, note: Clearer}',
    ]);
    const { editor } = mount(doc);
    const changes = notes(editor).map((note) => note.querySelector('.rl-note-change')!);
    expect(changes.map((change) => change.textContent)).toEqual(['old → new', 'words']);
    expect(changes[1]!.querySelector('.rl-note-old')).toBeNull();
    const parsed = parse(doc);
    expect(describeChange(parsed, parsed.marks[1]!)).toBe('Inserted “words”');
  });

  it('a note shows a change of white space as its card does', () => {
    const doc = file('One<!--sub p7qd   -->c<!--/p7qd-->two.', [
      ...PEOPLE,
      'marks:',
      '  p7qd: {by: claude-ada, at: 2026-10-31T09:31Z, note: Tighter}',
    ]);
    const { editor } = mount(doc);
    const change = notes(editor)[0]!.querySelector('.rl-note-change');
    expect(change?.querySelector('.rl-note-old')?.textContent).toBe('··');
    expect(change?.textContent).toBe('·· → c');
    const parsed = parse(doc);
    expect(describeChange(parsed, parsed.marks[0]!)).toBe('Replaced “··” with “c”');
  });

  it('a note says what a line break change is while its mark is hidden, as by default', () => {
    // An agent's paragraph break and join, each with its reason: the text draws no pilcrow.
    const doc = file('One<!--split s3vb-->\n\ntwo. Three.<!--del j7mm \\n\\n-->Four.', [
      ...PEOPLE,
      'marks:',
      '  s3vb: {by: claude-ada, at: 2026-10-31T09:31Z, note: Two points}',
      '  j7mm: {by: claude-ada, at: 2026-10-31T09:32Z, note: One point}',
    ]);
    const { editor } = mount(doc);
    expect(editor.view.contentDOM.querySelector('.rl-split, .rl-del')).toBeNull();
    const changes = notes(editor).map((note) => note.querySelector('.rl-note-change')!);
    expect(changes.map((change) => change.textContent)).toEqual(['¶', '¶¶']);
    expect(changes[1]!.querySelector('.rl-note-old')?.textContent).toBe('¶¶');
  });

  it('a refused decision changes nothing and says why', () => {
    const { editor } = mount(reasons, { refuse: true });
    const before = editor.getDoc();
    const [note] = notes(editor);
    button(note!, 'Accept').click();
    expect(editor.getDoc()).toBe(before);
    const error = note!.querySelector<HTMLElement>('.rl-note-error');
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe(REFUSAL);
  });

  it('a refused decision in the simple look says why in the note too, and changes nothing', () => {
    const { editor } = mount(reasons, { refuse: true });
    editor.setViewMode('simple');
    const before = editor.getDoc();
    const [note] = notes(editor);
    button(note!, 'Accept').click();
    expect(editor.getDoc()).toBe(before);
    expect(editor.getUiState().view).toBe('simple');
    const error = note!.querySelector<HTMLElement>('.rl-note-error');
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe(REFUSAL);
  });

  it('puts a note shown from its dot away at closePopovers()', async () => {
    const { editor, review } = mount(threads);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    const dots = [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note-dot')];
    const [first, second] = notes(editor);
    // Shown on hover, and pinned by a click.
    dots[0]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(first!.classList).toContain('rl-note-open');
    review.closePopovers();
    expect(first!.classList).not.toContain('rl-note-open');
    dots[1]!.click();
    expect(second!.classList).toContain('rl-note-open');
    review.closePopovers();
    expect(second!.classList).not.toContain('rl-note-open');
  });

  it('leaves a note being written open, with its draft and the keyboard, at closePopovers()', async () => {
    const { editor, review } = mount(threads);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    select(editor, 'More');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Half a thought');
    box.focus();
    const note = box.closest<HTMLElement>('.rl-note')!;
    expect(note.classList).toContain('rl-note-open');
    review.closePopovers();
    expect(note.classList).toContain('rl-note-open');
    expect(box.value).toBe('Half a thought');
    expect(document.activeElement).toBe(box);
  });

  it('a narrow editor shrinks the rail to dots', async () => {
    const { editor } = mount(threads);
    const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    // The column has its whole width back.
    await tick();
    expect(editor.view.dom.classList).not.toContain('rl-has-rail');
    expect(rail.classList).toContain('rl-rail-compact');
    const dots = [...rail.querySelectorAll<HTMLElement>('.rl-note-dot')];
    expect(dots.map((dot) => dot.getAttribute('aria-label'))).toEqual([
      'Note by Bo Chen',
      'Note by Ada Lovelace',
    ]);
    expect(dots[0]!.classList).toContain('rl-author-3');
    const [first, second] = notes(editor);
    expect(first!.classList).not.toContain('rl-note-open');

    // Hovering a dot shows its note, until the pointer leaves.
    dots[0]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(first!.classList).toContain('rl-note-open');
    dots[0]!.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(250);
    expect(first!.classList).not.toContain('rl-note-open');

    // Clicking a dot keeps its note open, and selects it.
    dots[1]!.click();
    dots[1]!.dispatchEvent(new MouseEvent('mouseleave'));
    await tick(250);
    expect(second!.classList).toContain('rl-note-open');
    expect(second!.classList).toContain('rl-note-selected');
    expect(dots[1]!.classList).toContain('rl-note-dot-selected');
    // An edit from outside, such as an agent's, carries the selection along and leaves it open.
    editor.view.dispatch({ changes: { from: 0, insert: 'x' }, selection: { anchor: 1 } });
    expect(second!.classList).toContain('rl-note-open');
    // Until the selection moves.
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(second!.classList).not.toContain('rl-note-open');

    // A wide editor has the rail again.
    stubWidth(editor.view.scrollDOM, 1200);
    editor.view.dispatch({ selection: { anchor: 1 } });
    await frame();
    await tick();
    expect(editor.view.dom.classList).toContain('rl-has-rail');
    expect(rail.classList).not.toContain('rl-rail-compact');
  });

  it('keeps its notes while held, however narrow the editor gets, and shrinks them to dots once let go', async () => {
    const { editor, review } = mount(threads);
    const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
    stubWidth(editor.view.scrollDOM, 1200);
    editor.view.dispatch({ selection: { anchor: 1 } });
    await frame();
    await tick();
    expect(editor.view.dom.classList).toContain('rl-has-rail');
    review.holdRail(true);
    stubWidth(editor.view.scrollDOM, 700);
    editor.view.dispatch({ selection: { anchor: 2 } });
    await frame();
    await tick();
    expect(editor.view.dom.classList).toContain('rl-has-rail');
    expect(rail.classList).not.toContain('rl-rail-compact');
    // The notes are still placed, at every size the fingers pass through.
    for (const note of notes(editor)) expect(note.style.top).not.toBe('');
    review.holdRail(false);
    await frame();
    await tick();
    expect(editor.view.dom.classList).not.toContain('rl-has-rail');
    expect(rail.classList).toContain('rl-rail-compact');
  });

  it('keeps its dots while held, and brings the notes back once let go', async () => {
    const { editor, review } = mount(threads);
    const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
    stubWidth(editor.view.scrollDOM, 700);
    editor.view.dispatch({ selection: { anchor: 1 } });
    await frame();
    await tick();
    expect(rail.classList).toContain('rl-rail-compact');
    review.holdRail(true);
    stubWidth(editor.view.scrollDOM, 1200);
    editor.view.dispatch({ selection: { anchor: 2 } });
    await frame();
    await tick();
    expect(rail.classList).toContain('rl-rail-compact');
    expect(editor.view.dom.classList).not.toContain('rl-has-rail');
    review.holdRail(false);
    await frame();
    await tick();
    expect(rail.classList).not.toContain('rl-rail-compact');
    expect(editor.view.dom.classList).toContain('rl-has-rail');
  });

  describe('while held, a far note', () => {
    /** The rail wide and held, the second thread's line (and any later text) screens below the first's. */
    async function farAndHeld(options: Parameters<typeof mount>[1] = {}) {
      const mounted = mount(threads, options);
      const { editor, review } = mounted;
      const { view } = editor;
      stubWidth(view.scrollDOM, 1200);
      view.coordsAtPos = (pos) => ({ left: 0, right: 5, top: pos > 20 ? 5000 : 10, bottom: 30 });
      const measure = async (anchor: number) => {
        view.dispatch({ selection: { anchor } });
        await frame();
        await tick();
      };
      await measure(1);
      return {
        ...mounted,
        measure,
        hold: async () => {
          review.holdRail(true);
          await measure(2);
        },
      };
    }
    const parked = (note: HTMLElement | undefined) => note!.classList.contains('rl-note-parked');

    it('is not drawn, and every note is drawn once let go', async () => {
      const { editor, review, hold } = await farAndHeld();
      const [first, second] = notes(editor);
      expect(parked(second)).toBe(false);
      await hold();
      expect(parked(first)).toBe(false);
      expect(parked(second)).toBe(true);
      review.holdRail(false);
      await frame();
      await tick();
      expect(parked(second)).toBe(false);
    });

    it('is drawn again when a scroll brings it near the screen, though no size changes', async () => {
      const { editor, hold } = await farAndHeld();
      const { view } = editor;
      const second = notes(editor)[1]!;
      await hold();
      expect(parked(second)).toBe(true);
      // The person scrolls (with the fingers down at a limit, no step measures): its line is near.
      view.coordsAtPos = () => ({ left: 0, right: 5, top: 100, bottom: 120 });
      document.dispatchEvent(new Event('scroll'));
      await frame();
      await tick();
      expect(parked(second)).toBe(false);
    });

    it('forgets the height of a note that is gone', async () => {
      const { editor, measure } = await farAndHeld();
      const heights = () => {
        const instances = (editor.view as unknown as { plugins: { value: unknown }[] }).plugins;
        const rail = instances
          .map((instance) => instance.value)
          .find((value) => value && typeof value === 'object' && 'heightOf' in value) as {
          heightOf: Map<string, number>;
        };
        return rail.heightOf;
      };
      expect([...heights().keys()].sort()).toEqual(['c2dk', 'c3fm']);
      editor.setDoc(reasons);
      await measure(1);
      expect([...heights().keys()]).not.toContain('c3fm');
    });

    it('is drawn when its box is open', async () => {
      const { editor, review, measure } = await farAndHeld();
      // The new comment's note, on a line far below, with its box open.
      select(editor, 'More');
      review.startComment();
      const box = field(editor)!;
      const at = editor.view.state.doc.toString().indexOf('More') + 1;
      // Measured once, so that its height is known (a note is parked only with one).
      await measure(at);
      // Open but without the keyboard, so that only the open box keeps it.
      box.blur();
      expect(document.activeElement).not.toBe(box);
      review.holdRail(true);
      await measure(at + 1);
      const note = box.closest<HTMLElement>('.rl-note')!;
      expect(parked(note)).toBe(false);
      expect(box.closest<HTMLElement>('.rl-note-box')!.hidden).toBe(false);
      // Another note as far is parked, so the exemption is what keeps this one.
      expect(notes(editor).some((other) => other !== note && parked(other))).toBe(true);
    });

    it('is drawn when it has the focus', async () => {
      const { editor, hold } = await farAndHeld();
      const second = notes(editor)[1]!;
      second.tabIndex = 0;
      second.focus();
      expect(second.contains(document.activeElement)).toBe(true);
      await hold();
      expect(parked(second)).toBe(false);
      expect(document.activeElement).toBe(second);
      // Without the focus it is put away at the next measure.
      second.blur();
      await hold();
      editor.view.dispatch({ selection: { anchor: 3 } });
      await frame();
      await tick();
      expect(parked(second)).toBe(true);
    });

    it("is drawn when it is a run's question, an agent asking to read files", async () => {
      const asking = new Set(['c3fm']);
      const { editor, hold } = await farAndHeld({
        review: { extras: { keepShown: (id: string) => asking.has(id) } },
      });
      const second = notes(editor)[1]!;
      await hold();
      expect(parked(second)).toBe(false);
      // Answered, it is a note like any other.
      asking.clear();
      editor.view.dispatch({ selection: { anchor: 3 } });
      await frame();
      await tick();
      expect(parked(second)).toBe(true);
    });

    it('is shown from its dot, and a rail of dots parks nothing', async () => {
      const mounted = mount(threads);
      const { editor, review } = mounted;
      const { view } = editor;
      stubWidth(view.scrollDOM, 700);
      view.coordsAtPos = (pos) => ({ left: 0, right: 5, top: pos > 20 ? 5000 : 10, bottom: 30 });
      view.dispatch({ selection: { anchor: 1 } });
      await frame();
      await tick();
      const dots = [...view.dom.querySelectorAll<HTMLElement>('.rl-note-dot')];
      dots[1]!.click();
      review.holdRail(true);
      view.requestMeasure();
      await frame();
      await tick();
      const all = notes(editor);
      expect(all[1]!.classList).toContain('rl-note-open');
      expect(all.some((note) => parked(note))).toBe(false);
    });
  });

  it('comes back from dots only with room to spare', async () => {
    const { editor } = mount(threads);
    const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
    let anchor = 0;
    const atWidth = async (width: number) => {
      stubWidth(editor.view.scrollDOM, width);
      editor.view.dispatch({ selection: { anchor: ++anchor } });
      await frame();
      await tick();
      return rail.classList.contains('rl-rail-compact');
    };
    expect(await atWidth(794)).toBe(false);
    expect(await atWidth(793)).toBe(true);
    expect(await atWidth(794)).toBe(true);
    expect(await atWidth(817)).toBe(true);
    expect(await atWidth(818)).toBe(false);
    expect(await atWidth(794)).toBe(false);
  });

  it("doesn't go back and forth when showing the notes brings the page's scroll bar", async () => {
    const { editor } = mount(threads);
    const rail = editor.view.dom.querySelector<HTMLElement>('.rl-rail')!;
    const compact = () => rail.classList.contains('rl-rail-compact');
    // The notes make the page overflow, and its bar takes 15px. Shrunk to dots, it fits again.
    Object.defineProperty(editor.view.scrollDOM, 'offsetWidth', {
      configurable: true,
      get: () => (compact() ? 800 : 785),
    });
    const seen: boolean[] = [];
    for (let anchor = 1; anchor <= 8; anchor++) {
      editor.view.dispatch({ selection: { anchor } });
      await frame();
      await tick();
      seen.push(compact());
    }
    expect(seen).toEqual(Array(8).fill(true));
  });

  it("goes by the editor's width, whatever its own scroll bar leaves of it", async () => {
    const { editor } = mount(threads);
    stubWidth(editor.view.scrollDOM, 803);
    Object.defineProperty(editor.view.scrollDOM, 'clientWidth', { get: () => 788 });
    editor.view.dispatch({ selection: { anchor: 1 } });
    await frame();
    await tick();
    expect(editor.view.dom.classList).toContain('rl-has-rail');
  });

  it('notes come back after another document is opened', () => {
    const { editor } = mount(threads);
    editor.setDoc(reasons);
    expect(notes(editor)).toHaveLength(1);
    expect(editor.view.dom.classList).toContain('rl-has-rail');
    // Opened again and again, the rail stays one rail.
    editor.setDoc(threads);
    editor.setDoc(reasons);
    expect(editor.view.dom.querySelectorAll('.rl-rail')).toHaveLength(1);
    expect(notes(editor)).toHaveLength(1);
  });

  it('a comment on a whole block is level with its text', () => {
    // The opener stands on a line of its own before the block (format §3.3).
    const parsed = parse(
      file('Para.\n\n<!--cmt c9qf-->\n\nThe importer.<!--/c9qf-->', [
        'comments:',
        ...thread('c9qf', 'ada', 'Hm.'),
      ]),
    );
    const [note] = notesIn(parsed, []);
    const [range] = note!.ranges;
    expect(parsed.text.slice(range!.from, range!.to)).toBe('The importer.');
    expect(note!.pos).toBe(range!.from);
  });

  it('stack pushes each note below the one above it', () => {
    expect(stack([0, 0, 200], [50, 40, 10], 8)).toEqual([0, 58, 200]);
    expect(stack([10, 30], [100, 20], 8)).toEqual([10, 118]);
  });
});

describe('stackAround', () => {
  it('places every note from the top when the pinned one is none of them', () => {
    // As the first being pinned does: the layout of a page whose first note keeps its place.
    expect(stackAround([0, 0, 200], [50, 40, 10], 8, -1)).toEqual([0, 58, 200]);
    expect(stackAround([0, 0, 200], [50, 40, 10], 8, 9)).toEqual([0, 58, 200]);
  });

  it('places a resolved note by the rule when it is the pinned one', () => {
    // The middle note is settled, and pinned: level with its anchor, the others around it.
    expect(stackAround([100, 105, 110], [50, 50, 50], 8, 1, [false, true, false])).toEqual([
      47, 105, 163,
    ]);
  });

  it('is the same as the plain rule of one note after another, with any notes resolved', () => {
    // A check of the placing of the resolved notes against the rule worked out the long way: each
    // takes the first place at or below its anchor that clears every note placed before it.
    const reference = (
      tops: number[],
      heights: number[],
      gap: number,
      pinned: number,
      settled: boolean[],
      floor: number | undefined,
    ) => {
      const chain = tops.flatMap((_, i) => (!settled[i] || i === pinned ? [i] : []));
      const open = stackAround(
        chain.map((i) => tops[i] ?? 0),
        chain.map((i) => heights[i] ?? 0),
        gap,
        Math.max(chain.indexOf(pinned), 0),
        undefined,
        floor,
      );
      const taken = chain.map((i, k) => ({
        top: open[k] ?? 0,
        bottom: (open[k] ?? 0) + (heights[i] ?? 0),
      }));
      const result: number[] = [];
      chain.forEach((i, k) => (result[i] = open[k] ?? 0));
      tops.forEach((top, i) => {
        if (!settled[i] || i === pinned) return;
        let place = top;
        for (const note of [...taken].sort((x, y) => x.top - y.top)) {
          if (place < note.bottom + gap && note.top < place + (heights[i] ?? 0) + gap) {
            place = note.bottom + gap;
          }
        }
        result[i] = place;
        taken.push({ top: place, bottom: place + (heights[i] ?? 0) });
      });
      return result;
    };
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 400; round++) {
      const n = 1 + Math.floor(random() * 14);
      let at = random() < 0.2 ? -30 : 0;
      const tops = Array.from({ length: n }, () => (at += Math.floor(random() * 40)));
      // Some notes have no height, and some pages have a top that the notes can't go above.
      const heights = tops.map(() => (random() < 0.15 ? 0 : 20 + Math.floor(random() * 60)));
      const settled = tops.map(() => random() < 0.4);
      const pinned = Math.floor(random() * n);
      const floor = random() < 0.5 ? 0 : undefined;
      expect(stackAround(tops, heights, 8, pinned, settled, floor)).toEqual(
        reference(tops, heights, 8, pinned, settled, floor),
      );
    }
  });

  it('puts the pinned note level with its anchor, the notes after it below and before it above', () => {
    // Three anchors 10 apart, 50 high notes, the middle one pinned: the first goes up past its
    // anchor, the last down past its own.
    expect(stackAround([90, 100, 110], [50, 50, 50], 8, 1)).toEqual([42, 100, 158]);
    // With room, no note leaves its anchor.
    expect(stackAround([0, 200, 400], [50, 50, 50], 8, 1)).toEqual([0, 200, 400]);
  });

  it('goes on upward past the top of the page for as many notes as it takes', () => {
    expect(stackAround([0, 0, 5], [40, 40, 40], 8, 2)).toEqual([-91, -43, 5]);
  });

  it('keeps every note on the page: with no room above, the pinned note is pushed down', () => {
    expect(stackAround([0, 5, 10], [50, 50, 50], 8, 2, undefined, 0)).toEqual([0, 58, 116]);
    // With room above, nothing changes.
    expect(stackAround([300, 305, 310], [50, 50, 50], 8, 2, undefined, 0)).toEqual([194, 252, 310]);
  });

  it('lets a resolved note give way: it is placed as if it were not there, clear of the rest', () => {
    // The middle note is resolved, and the last pinned: the first rises clear of the last alone,
    // and the resolved one takes the first place at or below its anchor that clears both.
    const placed = stackAround([100, 105, 110], [50, 50, 50], 8, 2, [false, true, false]);
    expect(placed[2]).toBe(110);
    expect(placed[0]).toBe(52);
    expect(placed[1]).toBe(168);
  });

  it('gives each note a place, whatever the pinned index', () => {
    expect(stackAround([], [], 8, 0)).toEqual([]);
    expect(stackAround([10, 20], [30, 30], 8, 5)).toEqual(stack([10, 20], [30, 30], 8));
  });
});

describe('pinnedNote', () => {
  // Anchors' first lines, 20 high, and a window of 100 from y = 500 to 600.
  const lines = [100, 520, 540, 900].map((top) => ({ top, bottom: top + 20 }));
  const view = { top: 500, bottom: 600 };

  it('is the first note whose anchor is in view', () => {
    expect(pinnedNote(lines, view, -1)).toBe(1);
    expect(pinnedNote(lines, { top: 0, bottom: 200 }, -1)).toBe(0);
  });

  it('is the selected note when its anchor is in view, wherever it stands among them', () => {
    expect(pinnedNote(lines, view, 2)).toBe(2);
    expect(pinnedNote(lines, view, 1)).toBe(1);
  });

  it('is the first in view when the selected note is not in view', () => {
    expect(pinnedNote(lines, view, 0)).toBe(1);
    expect(pinnedNote(lines, view, 3)).toBe(1);
  });

  it('is the first note below the view when none is in view, else the last', () => {
    expect(pinnedNote(lines, { top: 600, bottom: 700 }, -1)).toBe(3);
    expect(pinnedNote(lines, { top: 1000, bottom: 1100 }, -1)).toBe(3);
    expect(pinnedNote(lines, { top: 200, bottom: 300 }, -1)).toBe(1);
  });

  it('takes a note whose anchor is partly in view', () => {
    expect(pinnedNote(lines, { top: 550, bottom: 700 }, -1)).toBe(2);
    expect(pinnedNote(lines, { top: 110, bottom: 300 }, -1)).toBe(0);
  });

  it('is the selected note out of view too, when it is always the one, as a comment being written is', () => {
    expect(pinnedNote(lines, view, 3, true)).toBe(3);
    expect(pinnedNote(lines, view, -1, true)).toBe(1);
  });

  it('has none for no notes', () => {
    expect(pinnedNote([], view, -1)).toBe(-1);
  });
});

/** A file with no comments, which opens Clean. */
const plain = file('The importer ships in April.', PEOPLE);

/** Where `word` is in the editor's text. */
const place = (editor: Editor, word: string) => {
  const from = editor.view.state.doc.toString().indexOf(word);
  expect(from).toBeGreaterThanOrEqual(0);
  return { from, to: from + word.length };
};
const select = (editor: Editor, word: string) => {
  const { from, to } = place(editor, word);
  editor.view.dispatch({ selection: { anchor: from, head: to } });
};
const caretIn = (editor: Editor, word: string) =>
  editor.view.dispatch({ selection: { anchor: place(editor, word).from + 2 } });

/** The box a comment is being written in, when one shows. */
const field = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll<HTMLTextAreaElement>('.rl-note textarea')].find(
    (box) => !box.closest<HTMLElement>('.rl-note-box')?.hidden,
  );
const write = (box: HTMLTextAreaElement, text: string) => {
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
};
/**
 * Whether the platform checks the spelling in `el` while it checks spelling as you type, as WebKit
 * decides it: the nearest `spellcheck`, on it or around it, says, and with none it does. A browser
 * writes the `spellcheck` property to the attribute; happy-dom keeps it as a plain property.
 */
const spellChecked = (el: Element): boolean => {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const set: unknown = (at as HTMLElement).spellcheck;
    const value =
      typeof set === 'boolean' ? String(set) : at.getAttribute('spellcheck')?.toLowerCase();
    if (value === '' || value === 'true') return true;
    if (value === 'false') return false;
  }
  return true;
};
/** Writes in the box that shows, and posts with ⌘↩. */
const post = (editor: Editor, text: string) => {
  const box = field(editor)!;
  write(box, text);
  press(box, 'Enter', { metaKey: true });
};
/** A press of a shortcut in the document, where `Mod` is ⌘ on a Mac and Ctrl elsewhere. */
const shortcut = (editor: Editor, key: string, init: KeyboardEventInit = {}) => {
  const mac = /Mac/.test(navigator.platform);
  press(editor.view.contentDOM, key, { ctrlKey: !mac, metaKey: mac, ...init });
};
const thisOne = (editor: Editor) => editor.getParsed().ledger.comments.at(-1)!;

describe('a new comment', () => {
  it('opens a box level with the selection and posts a comment on it', async () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    const { from } = place(editor, 'importer');
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) => ({
      left: 0,
      right: 0,
      top: pos * 10,
      bottom: pos * 10 + 20,
    }));

    expect(review.startComment()).toBe(true);
    const box = field(editor)!;
    expect(box).toBeDefined();
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('aria-label')).toBe('Comment');
    await frame();
    // Its first line is level with the selection's, as a posted note's is with its anchor's.
    const [note] = notes(editor);
    expect(top(note!)).toBe(from * 10 - 5);
    expect(note!.querySelector('.rl-note-name')?.textContent).toBe(me.name);
    // The anchor is tinted while it is written, and nothing is in the file yet.
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
    expect(editor.getDoc()).toBe(plain);

    post(editor, ' Which importer? ');
    const thread = thisOne(editor);
    expect(thread).toMatchObject({ by: me.handle, text: 'Which importer?', quote: 'importer' });
    expect(thread.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
    expect(editor.getDoc()).toContain(`The <!--cmt ${thread.id}-->importer<!--/${thread.id}--> `);
    // The note shows it, selected, and the box is gone.
    const shown = notes(editor);
    expect(shown).toHaveLength(1);
    expect(texts(shown[0]!)).toEqual(['Which importer?']);
    expect(shown[0]!.classList).toContain('rl-note-selected');
    expect(field(editor)).toBeUndefined();
  });

  it('opens with the text it is given, the caret after it, and posts nothing', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    expect(review.startComment('@Claude why?')).toBe(true);
    const box = field(editor)!;
    expect(box.value).toBe('@Claude why?');
    expect(box.selectionStart).toBe(12);
    expect(editor.getDoc()).toBe(plain);
  });

  it('gives back what Escape set aside, not the text', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Mine');
    press(field(editor)!, 'Escape');
    expect(field(editor)).toBeUndefined();
    select(editor, 'importer');
    expect(review.startComment('Other')).toBe(true);
    expect(field(editor)!.value).toBe('Mine');
  });

  it('leaves a box being written in as it is', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Mine');
    expect(review.startComment('Other')).toBe(true);
    expect(field(editor)!.value).toBe('Mine');
  });

  it('refuses in Plain, with text too', () => {
    const { editor, review, notices } = mount(plain);
    editor.setViewMode('raw');
    select(editor, 'importer');
    expect(review.startComment('x')).toBe(false);
    expect(field(editor)).toBeUndefined();
    expect(notices.at(-1)).toContain('Plain');
  });

  it("has its spelling checked, as a reply's box does, whatever the document's spell check", () => {
    // Preferences › Editor › Spell check is the document's alone: its `spellcheck` attribute. Nothing
    // on a box or around it turns the platform's checking off.
    const { editor, review } = mount(threads);
    for (const spellCheck of [true, false]) {
      editor.setTyping({ spellCheck, smartPunctuation: false, closePairs: false });
      expect(spellChecked(editor.view.contentDOM)).toBe(spellCheck);

      select(editor, 'ships');
      expect(review.startComment()).toBe(true);
      const box = field(editor)!;
      expect(spellChecked(box)).toBe(true);
      press(box, 'Escape');

      const [first] = notes(editor);
      button(first!, 'Reply').click();
      const reply = first!.querySelector('textarea')!;
      expect(reply.closest<HTMLElement>('.rl-note-box')?.hidden).toBe(false);
      expect(spellChecked(reply)).toBe(true);
      press(reply, 'Escape');
    }
  });

  it('comments on the word under the caret with no selection', () => {
    const { editor, review } = mount(plain);
    caretIn(editor, 'importer');
    review.startComment();
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
    post(editor, 'Which?');
    const { id, quote } = thisOne(editor);
    expect(quote).toBe('importer');
    expect(editor.getDoc()).toContain(`<!--cmt ${id}-->importer<!--/${id}-->`);
  });

  it('comments on the point with no word under the caret', () => {
    const { editor, review } = mount(file('One.  Two.', PEOPLE));
    editor.view.dispatch({ selection: { anchor: 'One. '.length } });
    review.startComment();
    post(editor, 'Here.');
    const { id, quote } = thisOne(editor);
    expect(quote).toBeUndefined();
    expect(editor.getDoc()).toContain(`One. <!--cmt ${id}--> Two.`);
    expect(texts(notes(editor)[0]!)).toEqual(['Here.']);
  });

  it('calls onPosted for a new comment and a reply, with the thread and text', () => {
    const posted: PostedComment[] = [];
    const { editor, review } = mount(threads, {
      review: { onPosted: (comment) => posted.push(comment) },
    });
    select(editor, 'More');
    review.startComment();
    post(editor, ' Why more? ');
    const { id } = thisOne(editor);
    expect(posted).toEqual([{ thread: id, id, text: 'Why more?' }]);
    // It is in the file by then.
    expect(id).not.toBe('c2dk');

    button(notes(editor)[0]!, 'Reply').click();
    post(editor, 'Thanks.');
    const added = editor
      .getParsed()
      .ledger.comments.find((c) => c.id === 'c2dk')!
      .replies.at(-1)!;
    expect(posted[1]).toEqual({ thread: 'c2dk', id: added.id, text: 'Thanks.' });
    expect(posted).toHaveLength(2);
  });

  it('says what was posted: the thread’s id for a comment, the new reply’s for a reply', () => {
    const posted: PostedComment[] = [];
    const { editor, review } = mount(threads, {
      review: { onPosted: (comment) => posted.push(comment) },
    });
    select(editor, 'More');
    review.startComment();
    post(editor, 'Why more?');
    expect(posted[0]!.id).toBe(posted[0]!.thread);
    const replies = () =>
      editor
        .getParsed()
        .ledger.comments.find((c) => c.id === 'c2dk')!
        .replies.map((r) => r.id);
    const before = replies();
    button(notes(editor)[0]!, 'Reply').click();
    post(editor, 'Thanks.');
    const gained = replies().filter((id) => !before.includes(id));
    expect(gained).toHaveLength(1);
    expect(posted[1]).toMatchObject({ thread: 'c2dk', id: gained[0] });
    expect(posted[1]!.id).not.toBe('c2dk');
  });

  it('tells onPosted when the comment is in the file and the box is closed', () => {
    let seen: { doc: string; box: boolean } | undefined;
    const { editor, review } = mount(plain, {
      review: { onPosted: () => (seen = { doc: editor.getDoc(), box: !!field(editor) }) },
    });
    select(editor, 'importer');
    review.startComment();
    post(editor, 'Which?');
    expect(seen?.doc).toContain('<!--cmt ');
    expect(seen?.box).toBe(false);
  });

  it('does not call onPosted on reload, undo or setDoc', () => {
    const posted: PostedComment[] = [];
    const { editor, review } = mount(plain, {
      review: { onPosted: (comment) => posted.push(comment) },
    });
    select(editor, 'importer');
    review.startComment();
    post(editor, '@Claude which?');
    expect(posted).toHaveLength(1);
    const written = editor.getDoc();

    // Undo and redo.
    shortcut(editor, 'z');
    expect(editor.getDoc()).toBe(plain);
    // As a keyboard sends it: a capital, and the key's code, so that Redo is not mistaken for Undo.
    shortcut(editor, 'Z', { shiftKey: true, keyCode: 90 });
    expect(editor.getDoc()).toBe(written);
    // A comment that arrives with a new version of the file, or in another one.
    editor.reloadDoc(threads);
    expect(notes(editor)).toHaveLength(2);
    editor.setDoc(written);
    expect(notes(editor)).toHaveLength(1);
    expect(posted).toHaveLength(1);
  });

  it('keeps the draft and shows why when addComment refuses', () => {
    const posted: PostedComment[] = [];
    const doc = file('Run\n\n```\nthe importer\n```\n\nnow.', PEOPLE);
    const { editor, review } = mount(doc, {
      review: { onPosted: (comment) => posted.push(comment) },
    });
    select(editor, 'importer');
    review.startComment();
    post(editor, 'Which?');
    expect(editor.getDoc()).toBe(doc);
    expect(posted).toEqual([]);
    const box = field(editor)!;
    expect(box.value).toBe('Which?');
    const error = box.closest('.rl-note-box')!.querySelector<HTMLElement>('.rl-note-error')!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('To comment on code, select all of it.');
    // Typing again puts the message away.
    write(box, 'Which one?');
    expect(error.hidden).toBe(true);
  });

  it('scrolls to why it was refused, which can be past the foot of the window', async () => {
    const doc = file('Run\n\n```\nthe importer\n```\n\nnow.', PEOPLE);
    const { editor, review } = mount(doc);
    select(editor, 'importer');
    review.startComment();
    await frame();
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    try {
      post(editor, 'Which?');
      await frame();
      expect(editor.getDoc()).toBe(doc);
      // The row under the message, so that the message and the buttons both show.
      expect(scroll).toHaveBeenCalledOnce();
      expect(scroll.mock.contexts[0]).toBe(
        field(editor)!.closest('.rl-note')!.querySelector('.rl-note-box-row'),
      );
    } finally {
      scroll.mockRestore();
    }
  });

  it('moves a refused draft to the new selection, and keeps its text', () => {
    const doc = file('Run\n\n```\nthe importer\n```\n\nnow.', PEOPLE);
    const { editor, review } = mount(doc);
    caretIn(editor, 'importer');
    review.startComment();
    post(editor, 'Which?');
    expect(editor.getDoc()).toBe(doc);
    const box = field(editor)!;
    const error = box.closest('.rl-note-box')!.querySelector<HTMLElement>('.rl-note-error')!;
    expect(error.hidden).toBe(false);

    // Another place, outside the code.
    select(editor, 'now');
    expect(review.startComment()).toBe(true);
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('Which?');
    expect(error.hidden).toBe(true);
    press(box, 'Enter', { metaKey: true });
    const { id, text } = thisOne(editor);
    expect(text).toBe('Which?');
    expect(editor.getDoc()).toMatch(new RegExp(`<!--cmt ${id}-->\\s*now<!--/${id}-->`));
    expect(field(editor)).toBeUndefined();
  });

  it('moves a draft refused on a line of syntax, however much was typed since', () => {
    const { editor, review } = mount(file('One.\n\n---\n\nTwo.', PEOPLE));
    editor.view.dispatch({ selection: { anchor: 'One.\n\n-'.length } });
    review.startComment();
    post(editor, 'A rule?');
    const box = field(editor)!;
    const error = box.closest('.rl-note-box')!.querySelector<HTMLElement>('.rl-note-error')!;
    expect(error.textContent).toBe('Select other text to comment on.');
    write(box, 'A rule? Really?');
    select(editor, 'Two');
    review.startComment();
    press(box, 'Enter', { metaKey: true });
    expect(thisOne(editor)).toMatchObject({ quote: 'Two', text: 'A rule? Really?' });
  });

  it('keeps a draft that was not refused where it is', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which?');
    select(editor, 'April');
    review.startComment();
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
  });

  it('says why in one line, in words for a comment', () => {
    const refusal = (doc: string, word: string) => {
      const { editor, review } = mount(doc);
      select(editor, word);
      review.startComment();
      post(editor, 'Hm.');
      const box = field(editor)!.closest('.rl-note-box')!;
      return box.querySelector<HTMLElement>('.rl-note-error')!.textContent;
    };
    expect(refusal('Run\n\n```\nthe importer\n```\n\nnow.', 'importer')).toBe(
      'To comment on code, select all of it.',
    );
    expect(refusal('---\ntitle: Plan\n---\n\nText.', 'Plan')).toBe(
      "Comments can't go in front matter yet.",
    );
  });

  it('finds the word past a hidden marker', () => {
    const doc = file('The <!--cmt c2dk-->importer<!--/c2dk--> ships.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which?'),
    ]);
    // Left of the opener, and right of the closer: on screen, at either end of the word.
    for (const marker of ['<!--cmt c2dk-->', '<!--/c2dk-->']) {
      const { editor, review } = mount(doc);
      const { from, to } = place(editor, marker);
      const caret = marker.startsWith('<!--cmt') ? from : to;
      editor.view.dispatch({ selection: { anchor: caret } });
      review.startComment();
      post(editor, 'This one.');
      expect(thisOne(editor).quote).toBe('importer');
    }
  });

  it('takes no comment in Plain, and says so', () => {
    const { editor, review, notices } = mount(plain);
    editor.setViewMode('raw');
    select(editor, 'importer');
    expect(review.startComment()).toBe(false);
    expect(field(editor)).toBeUndefined();
    expect(editor.getDoc()).toBe(plain);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('Plain');
    expect(editor.getUiState().view).toBe('raw');
  });

  it.each(['simple', 'redlines'] as const)(
    'switches a document shown Clean to the markup view, %s',
    (markupView) => {
      const { editor, review } = mount(plain, { markupView });
      select(editor, 'importer');
      expect(review.startComment()).toBe(true);
      expect(editor.getUiState().view).toBe(markupView);
    },
  );

  it('leaves a document shown Simple in Simple, where the rail shows', () => {
    const { editor, review } = mount(plain);
    editor.setViewMode('simple');
    select(editor, 'importer');
    expect(review.startComment()).toBe(true);
    expect(editor.getUiState().view).toBe('simple');
    expect(editor.view.dom.classList).toContain('rl-has-rail');
  });

  it('switches a document shown Clean to Redlines', () => {
    const { editor, review } = mount(plain);
    expect(editor.getUiState().view).toBe('clean');
    select(editor, 'importer');
    expect(review.startComment()).toBe(true);
    expect(editor.getUiState().view).toBe('redlines');
    expect(field(editor)).toBeDefined();
    // The column makes room for the note.
    expect(editor.view.dom.classList).toContain('rl-has-rail');
  });

  it('Escape closes the box and writes nothing', () => {
    const posted: PostedComment[] = [];
    const { editor, review } = mount(plain, {
      review: { onPosted: (comment) => posted.push(comment) },
    });
    select(editor, 'importer');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Never mind.');
    press(box, 'Escape');
    expect(field(editor)).toBeUndefined();
    expect(notes(editor)).toHaveLength(0);
    expect(editor.getDoc()).toBe(plain);
    expect(posted).toEqual([]);
    expect(editor.view.contentDOM.querySelector('.rl-anchor')).toBeNull();
    expect(editor.view.dom.classList).not.toContain('rl-has-rail');
  });

  it('brings back what Escape set aside, on that anchor', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which one?');
    press(field(editor)!, 'Escape');

    // Started again on the same selection.
    review.startComment();
    const box = field(editor)!;
    expect(box.value).toBe('Which one?');
    expect(button(notes(editor)[0]!, 'Post').disabled).toBe(false);
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');

    // Once more, from a caret in it, with the text around it edited in between.
    press(box, 'Escape');
    editor.view.dispatch({ changes: { from: 0, insert: 'So: ' } });
    caretIn(editor, 'importer');
    review.startComment();
    expect(field(editor)!.value).toBe('Which one?');
    post(editor, 'Which one, then?');
    expect(thisOne(editor).quote).toBe('importer');
    // Posted, it is gone.
    select(editor, 'importer');
    review.startComment();
    expect(field(editor)!.value).toBe('');
  });

  it('keeps what Escape set aside for its anchor while another comment is written', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which one?');
    press(field(editor)!, 'Escape');

    select(editor, 'April');
    review.startComment();
    expect(field(editor)!.value).toBe('');
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('April');
    post(editor, 'Or May?');

    select(editor, 'importer');
    review.startComment();
    expect(field(editor)!.value).toBe('Which one?');
  });

  it('sets nothing aside for an empty box', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which one?');
    press(field(editor)!, 'Escape');
    select(editor, 'April');
    review.startComment();
    press(field(editor)!, 'Escape');
    // What Escape set aside on the other anchor is still there.
    select(editor, 'importer');
    review.startComment();
    expect(field(editor)!.value).toBe('Which one?');
  });

  it('goes with its document when it was set aside', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which one?');
    press(field(editor)!, 'Escape');
    editor.setDoc(plain);
    select(editor, 'importer');
    review.startComment();
    expect(field(editor)!.value).toBe('');
  });

  it('knows when a comment or a reply has text, shown or not', () => {
    const { editor, review } = mount(threads);
    expect(review.hasDraft()).toBe(false);
    select(editor, 'More');
    review.startComment();
    expect(review.hasDraft()).toBe(false);
    write(field(editor)!, 'Which?');
    expect(review.hasDraft()).toBe(true);
    // Set aside with Escape, it is still a comment not posted.
    press(field(editor)!, 'Escape');
    expect(review.hasDraft()).toBe(true);
    // Until it is started again and cleared, or posted.
    review.startComment();
    expect(review.hasDraft()).toBe(true);
    press(field(editor)!, 'Escape');
    editor.setDoc(threads);
    expect(review.hasDraft()).toBe(false);
    button(notes(editor)[0]!, 'Reply').click();
    write(field(editor)!, 'This one.');
    expect(review.hasDraft()).toBe(true);
  });

  it('has no draft once a box is cancelled, and keeps one put away or left open (#2228)', () => {
    const { editor, review } = mount(threads);
    const [first] = notes(editor);
    // A reply cancelled: nothing to ask about, and Reply opens an empty box.
    button(first!, 'Reply').click();
    write(field(editor)!, 'This one.');
    button(first!, 'Cancel').click();
    expect(review.hasDraft()).toBe(false);
    button(first!, 'Reply').click();
    expect(field(editor)!.value).toBe('');
    // A reply left open, with the keyboard back in the text, is still a draft.
    write(field(editor)!, 'That one.');
    editor.view.focus();
    expect(review.hasDraft()).toBe(true);
    // Put away with Escape, it is still a draft, and Reply brings it back.
    press(field(editor)!, 'Escape');
    expect(field(editor)).toBeUndefined();
    expect(review.hasDraft()).toBe(true);
    button(first!, 'Reply').click();
    expect(field(editor)!.value).toBe('That one.');
    button(first!, 'Cancel').click();
    expect(review.hasDraft()).toBe(false);

    // A new comment cancelled, and one set aside, then started again and cancelled.
    select(editor, 'More');
    review.startComment();
    write(field(editor)!, 'Which?');
    button(field(editor)!.closest<HTMLElement>('.rl-note')!, 'Cancel').click();
    expect(review.hasDraft()).toBe(false);
    review.startComment();
    write(field(editor)!, 'Which, then?');
    press(field(editor)!, 'Escape');
    expect(review.hasDraft()).toBe(true);
    review.startComment();
    expect(field(editor)!.value).toBe('Which, then?');
    button(field(editor)!.closest<HTMLElement>('.rl-note')!, 'Cancel').click();
    expect(review.hasDraft()).toBe(false);
    review.startComment();
    expect(field(editor)!.value).toBe('');
  });

  describe('through a reload', () => {
    const line = (text: string) => file(text, PEOPLE);
    const notice = (editor: Editor) =>
      editor.view.dom.querySelector<HTMLElement>('.rl-note-notice:not([hidden])');

    it('keeps the anchor when text on both sides of it changed in its line', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      editor.reloadDoc(line('Alpha BETA importer gamma DELTA.'));
      expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
      expect(field(editor)!.value).toBe('Which one?');
      expect(notice(editor)).toBeNull();
      post(editor, 'Which one?');
      expect(thisOne(editor).quote).toBe('importer');
      expect(editor.getDoc()).toContain('BETA <!--cmt');
    });

    it('keeps the anchor when several places around it changed', () => {
      const { editor, review } = mount(line('one two importer three four five.'));
      select(editor, 'importer');
      review.startComment();
      editor.reloadDoc(line('ONE two importer THREE four FIVE.'));
      expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
      post(editor, 'Which?');
      expect(thisOne(editor).quote).toBe('importer');
    });

    it('says so rather than follow a repeated word to another place', () => {
      const { editor, review } = mount(
        line('Intro. The importer reads files. The importer writes logs. End.'),
      );
      const at = editor.view.state.doc.toString().indexOf('importer', 20);
      editor.view.dispatch({ selection: { anchor: at, head: at + 8 } });
      review.startComment();
      editor.reloadDoc(line('Intro. The importer writes logs. The importer checks names. End.'));
      expect(notice(editor)).not.toBeNull();
    });

    it('keeps an anchor with a draft set aside by Escape', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      press(field(editor)!, 'Escape');
      editor.reloadDoc(line('Alpha BETA importer gamma DELTA.'));
      select(editor, 'importer');
      review.startComment();
      expect(field(editor)!.value).toBe('Which one?');
      expect(notice(editor)).toBeNull();
    });

    it('shows the message on a restored draft with the caret inside its changed text', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      press(field(editor)!, 'Escape');
      editor.reloadDoc(line('Alpha BETA exporter gamma DELTA.'));
      // The selection followed the changed stretch to a point; a caret inside the aside's span.
      const doc = editor.view.state.doc.toString();
      const mid = doc.indexOf('exporter');
      editor.view.dispatch({ selection: { anchor: mid } });
      review.startComment();
      expect(field(editor)!.value).toBe('Which one?');
      expect(notice(editor)).not.toBeNull();
    });

    it('says so for a repeated word when the rewrite reaches the ends of the line', () => {
      const { editor, review } = mount(
        line('Intro. The importer reads files. The importer writes logs. End.'),
      );
      const at = editor.view.state.doc.toString().indexOf('importer', 20);
      editor.view.dispatch({ selection: { anchor: at, head: at + 8 } });
      review.startComment();
      editor.reloadDoc(line('INTRO. The importer writes logs. The importer checks names. END.'));
      expect(notice(editor)).not.toBeNull();
      // The changed text is what it is on, in whole words.
      post(editor, 'Which?');
      expect(thisOne(editor).quote).toMatch(/checks names/);
      expect(editor.getDoc()).not.toMatch(/names?<!--\/\w+-->s/);
    });

    it('writes the message once, not at every keystroke', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      editor.reloadDoc(line('Alpha BETA exporter gamma DELTA.'));
      const el = notice(editor)!;
      const watch = new MutationObserver(() => {});
      watch.observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
      write(field(editor)!, 'a');
      write(field(editor)!, 'ab');
      editor.view.dispatch({ selection: { anchor: 1 } });
      expect(watch.takeRecords()).toEqual([]);
    });

    it('keeps the draft and says so when the anchored text changed', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      editor.reloadDoc(line('Alpha BETA exporter gamma DELTA.'));
      expect(field(editor)!.value).toBe('Which one?');
      expect(notice(editor)?.textContent).toMatch(/changed/);
      expect(button(notes(editor)[0]!, 'Post').disabled).toBe(false);
    });

    it('says so when the anchored text only grew', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      editor.reloadDoc(line('Alpha BETA importers gamma DELTA.'));
      expect(notice(editor)).not.toBeNull();
      expect(field(editor)!.value).toBe('Which one?');
    });

    it('does not move to the same words elsewhere when the anchored text changed', () => {
      const { editor, review } = mount(line('importer one. Alpha importer gamma.'));
      const at = editor.view.state.doc.toString().indexOf('importer', 5);
      editor.view.dispatch({ selection: { anchor: at, head: at + 8 } });
      review.startComment();
      editor.reloadDoc(line('importer ONE. Alpha exporter GAMMA.'));
      expect(notice(editor)).not.toBeNull();
      const tinted = editor.view.contentDOM.querySelector('.rl-anchor')?.textContent;
      expect(tinted === undefined || tinted !== 'importer').toBe(true);
    });

    it('lets the person post it where it now fits, or pick new text', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      editor.reloadDoc(line('Alpha BETA exporter gamma DELTA.'));
      // New text: the draft moves to it, and the message goes.
      select(editor, 'gamma');
      review.startComment();
      expect(field(editor)!.value).toBe('Which one?');
      expect(notice(editor)).toBeNull();
      expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('gamma');
      post(editor, 'Which one?');
      expect(thisOne(editor).quote).toBe('gamma');
    });

    it('posts a changed anchor where it now best fits', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      editor.reloadDoc(line('Alpha BETA exporter gamma DELTA.'));
      // The changed stretch is what the comment is on, and it is tinted while it is written.
      expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe(
        'BETA exporter gamma DELTA',
      );
      post(editor, 'Still here.');
      expect(thisOne(editor).text).toBe('Still here.');
      expect(thisOne(editor).quote).toBe('BETA exporter gamma DELTA');
    });

    it('keeps a new comment’s anchor through ⌘Z and ⇧⌘Z of an agent’s step', () => {
      const { editor, review } = mount(line('Alpha beta importer gamma delta.'));
      select(editor, 'importer');
      review.startComment();
      write(field(editor)!, 'Which one?');
      editor.applyAgentEdit(line('Alpha BETA importer gamma DELTA.'), {
        group: 'run-1',
        agent: 'Claude',
      });
      const anchored = () => editor.view.contentDOM.querySelector('.rl-anchor')?.textContent;
      expect(anchored()).toBe('importer');
      expect(notice(editor)).toBeNull();
      for (const step of [undo, redo]) {
        expect(step(editor.view)).toBe(true);
        expect(anchored()).toBe('importer');
        expect(notice(editor)).toBeNull();
      }
      expect(field(editor)!.value).toBe('Which one?');
      post(editor, 'Which one?');
      expect(thisOne(editor).quote).toBe('importer');
    });

    it('keeps an unchanged anchor when the reload touches another line', () => {
      const { editor, review } = mount(line('Top.\n\nAlpha importer beta.'));
      select(editor, 'importer');
      review.startComment();
      editor.reloadDoc(line('New top line.\n\nAlpha importer beta.'));
      expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
      expect(notice(editor)).toBeNull();
    });
  });

  it('keeps an open reply box and its text through a reload that changes its line', () => {
    const doc = file('Alpha beta <!--cmt c2dk-->importer<!--/c2dk--> gamma delta.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which importer?'),
    ]);
    const { editor } = mount(doc);
    button(notes(editor)[0]!, 'Reply').click();
    write(field(editor)!, 'This one.');
    editor.reloadDoc(doc.replace('beta', 'BETA').replace('delta', 'DELTA'));
    // A reply's box belongs to its thread, whose anchor is marks in the text: no position maps.
    expect(field(editor)?.value).toBe('This one.');
    expect(editor.getParsed().ledger.comments[0]?.id).toBe('c2dk');
  });

  it('keeps a reply being written through Clean and Plain, out of sight', () => {
    const { editor, review } = mount(threads);
    button(notes(editor)[0]!, 'Reply').click();
    const box = field(editor)!;
    write(box, 'This one.');
    editor.setViewMode('clean');
    expect(notes(editor)).toHaveLength(0);
    expect(review.hasDraft()).toBe(true);
    editor.setViewMode('raw');
    editor.setViewMode('redlines');
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('This one.');
    press(box, 'Enter', { metaKey: true });
    expect(editor.getParsed().ledger.comments[0]?.replies.at(-1)?.text).toBe('This one.');
  });

  it('keeps a reply whose thread is gone at the end, says so, and posts nothing', () => {
    const doc = file('Alpha <!--cmt c2dk-->importer<!--/c2dk--> gamma.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which importer?'),
    ]);
    const { editor, review } = mount(doc);
    button(notes(editor)[0]!, 'Reply').click();
    write(field(editor)!, 'This one.');
    editor.reloadDoc(file('Alpha importer gamma.\n\nMore.', PEOPLE));
    const shown = notes(editor);
    expect(shown).toHaveLength(1);
    const note = shown[0]!;
    expect(field(editor)?.value).toBe('This one.');
    expect(note.querySelector('.rl-note-notice:not([hidden])')?.textContent).toMatch(/gone/);
    // Only who is writing it, over the box: there is no comment to show.
    expect(texts(note)).toEqual([]);
    expect(note.querySelector('.rl-note-name')?.textContent).toBe(me.name);
    expect(button(note, 'Post').disabled).toBe(true);
    press(field(editor)!, 'Enter', { metaKey: true });
    expect(editor.getParsed().ledger.comments).toEqual([]);
    expect(() => button(note, 'Resolve')).toThrow();
    expect(review.hasDraft()).toBe(true);
    // Escape puts it away, and Reply brings it back.
    press(field(editor)!, 'Escape');
    expect(field(editor)).toBeUndefined();
    button(note, 'Reply').click();
    expect(field(editor)?.value).toBe('This one.');
    // The thread back, by Undo or another reload: an ordinary reply again.
    editor.reloadDoc(doc);
    expect(notes(editor)[0]!.querySelector('.rl-note-notice:not([hidden])')).toBeNull();
    expect(button(notes(editor)[0]!, 'Post').disabled).toBe(false);
    expect(texts(notes(editor)[0]!)).toEqual(['Which importer?']);
    // Gone again, Cancel lets it go, for there is nothing to go back to.
    editor.reloadDoc(file('Alpha importer gamma.', PEOPLE));
    button(notes(editor)[0]!, 'Cancel').click();
    expect(notes(editor)).toHaveLength(0);
    expect(review.hasDraft()).toBe(false);
  });

  it('Escape does nothing during IME composition', () => {
    const { editor, review } = mount(threads);
    select(editor, 'More');
    review.startComment();
    const box = field(editor)!;
    write(box, 'に');
    press(box, 'Escape', { isComposing: true });
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('に');
    // In a reply's box too.
    press(box, 'Escape');
    button(notes(editor)[0]!, 'Reply').click();
    const reply = field(editor)!;
    press(reply, 'Escape', { isComposing: true });
    expect(field(editor)).toBe(reply);
  });

  it('Cancel closes it and discards the draft', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Never mind.');
    button(notes(editor)[0]!, 'Cancel').click();
    expect(notes(editor)).toHaveLength(0);
    expect(editor.getDoc()).toBe(plain);
    review.startComment();
    expect(field(editor)!.value).toBe('');
  });

  it('posts nothing while the box is empty', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    const box = field(editor)!;
    expect(button(notes(editor)[0]!, 'Post').disabled).toBe(true);
    press(box, 'Enter', { metaKey: true });
    write(box, '   ');
    press(box, 'Enter', { metaKey: true });
    expect(editor.getDoc()).toBe(plain);
    expect(field(editor)).toBe(box);
  });

  it('holds its anchor through edits', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    // Text put in before the anchor, inside it, and right at either end of it.
    editor.view.dispatch({ changes: { from: 0, insert: 'So: ' } });
    editor.view.dispatch({ changes: { from: place(editor, 'importer').from + 3, insert: '-' } });
    const { from, to } = place(editor, 'imp-orter');
    editor.view.dispatch({ changes: { from: to, insert: 'B' } });
    editor.view.dispatch({ changes: { from, insert: 'A' } });
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('imp-orter');
    post(editor, 'Which?');
    const { id } = thisOne(editor);
    expect(editor.getDoc()).toContain(`A<!--cmt ${id}-->imp-orter<!--/${id}-->B`);
  });

  it('holds its anchor and its draft through a reload', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Which?');
    editor.reloadDoc(file('A new line.\n\nThe importer ships in April.', PEOPLE));
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('Which?');
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('importer');
    press(box, 'Enter', { metaKey: true });
    expect(thisOne(editor).quote).toBe('importer');
  });

  it('comes to rest on a point when its text is deleted', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    const { from, to } = place(editor, 'importer');
    editor.view.dispatch({ changes: { from, to } });
    post(editor, 'Gone?');
    const { id } = thisOne(editor);
    expect(editor.getDoc()).toContain(`The <!--cmt ${id}--> ships`);
  });

  it('stops before the ledger on a selection of the whole file', () => {
    const { editor, review } = mount(plain);
    editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    review.startComment();
    post(editor, 'All of it.');
    const { id, quote } = thisOne(editor);
    expect(quote).toBe('The importer ships in April.');
    expect(editor.getDoc()).toContain(`April.<!--/${id}-->`);
    expect(editor.getParsed().ledger.comments).toHaveLength(1);
  });

  it('is no tracked change, and one Undo takes it back to the same bytes', () => {
    const doc = `Before.\r\n\r\nThe importer ships.\r\n`;
    const { editor, review } = mount(doc);
    editor.setTracking(true);
    select(editor, 'importer');
    review.startComment();
    post(editor, 'Which?');
    expect(editor.getUiState().changes).toEqual([]);
    expect(editor.getParsed().ledger.comments).toHaveLength(1);
    shortcut(editor, 'z');
    expect(editor.getDoc()).toBe(doc);
  });

  it('keeps a draft and its anchor when started again, and moves an empty box', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    const box = field(editor)!;
    select(editor, 'April');
    review.startComment();
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('April');
    write(box, 'Or May?');
    select(editor, 'ships');
    expect(review.startComment()).toBe(true);
    expect(notes(editor)).toHaveLength(1);
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('Or May?');
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('April');
  });

  it('comments on an empty document', () => {
    const { editor, review } = mount('');
    review.startComment();
    post(editor, 'Start here.');
    const { id, text } = thisOne(editor);
    expect(text).toBe('Start here.');
    expect(editor.getDoc()).toContain(`<!--cmt ${id}-->`);
    expect(notes(editor)).toHaveLength(1);
  });

  it('stays while the selection moves in the document', () => {
    const { editor, review } = mount(threads);
    select(editor, 'More');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Draft.');
    caretIn(editor, 'April');
    expect(field(editor)).toBe(box);
    // Its anchor stays the one tinted.
    expect(editor.view.contentDOM.querySelector('.rl-anchor')?.textContent).toBe('More');
    expect(notes(editor)).toHaveLength(3);
  });

  it('sits among the notes in the order of the text', () => {
    const { editor, review } = mount(threads);
    select(editor, 'ships');
    review.startComment();
    const shown = notes(editor);
    expect(shown).toHaveLength(3);
    expect(shown[1]!.querySelector('textarea')).not.toBeNull();
    expect(texts(shown[0]!)[0]).toBe('Which importer?');
    expect(texts(shown[2]!)[0]).toBe('Or May?');
  });

  it('keeps the draft through Clean and Plain, out of sight', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Which?');
    editor.setViewMode('clean');
    expect(notes(editor)).toHaveLength(0);
    editor.setViewMode('raw');
    expect(notes(editor)).toHaveLength(0);
    editor.setViewMode('redlines');
    expect(field(editor)).toBe(box);
    expect(box.value).toBe('Which?');
    press(box, 'Enter', { metaKey: true });
    expect(thisOne(editor).text).toBe('Which?');
  });

  it('goes away with its document', () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    write(field(editor)!, 'Which?');
    editor.setDoc(threads);
    expect(field(editor)).toBeUndefined();
    expect(notes(editor)).toHaveLength(2);
    expect(editor.getDoc()).toBe(threads);
  });

  it('shows over the page in a narrow editor, with the rail shrunk to dots', async () => {
    const { editor, review } = mount(threads);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    select(editor, 'More');
    review.startComment();
    const note = field(editor)!.closest<HTMLElement>('.rl-note')!;
    expect(note.classList).toContain('rl-note-open');
    // It stays while the selection moves, until it closes.
    caretIn(editor, 'April');
    expect(note.classList).toContain('rl-note-open');
    press(field(editor)!, 'Escape');
    expect(notes(editor)).toHaveLength(2);
  });

  it('stays open when its first measure finds the editor narrow', async () => {
    const { editor, review } = mount(plain);
    stubWidth(editor.view.scrollDOM, 700);
    select(editor, 'importer');
    review.startComment();
    const note = field(editor)!.closest<HTMLElement>('.rl-note')!;
    await frame();
    await tick();
    expect(editor.view.dom.querySelector('.rl-rail')?.classList).toContain('rl-rail-compact');
    expect(note.classList).toContain('rl-note-open');
  });

  it('puts away the card of a change', async () => {
    const doc = file('We ship <!--ins k3x9-->new <!--/k3x9-->code.', [
      ...PEOPLE,
      'marks:',
      '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
    ]);
    const { editor, review } = mount(doc);
    click(editor.view.contentDOM.querySelector('.rl-ins')!, editor.view.contentDOM);
    await tick();
    expect(editor.view.dom.querySelector('.rl-card')).not.toBeNull();
    review.startComment();
    expect(editor.view.dom.querySelector('.rl-card')).toBeNull();
  });

  it('opens again after Plain or Clean, in a narrow editor', async () => {
    const { editor, review } = mount(threads);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    select(editor, 'More');
    review.startComment();
    const box = field(editor)!;
    write(box, 'Draft.');
    const note = box.closest<HTMLElement>('.rl-note')!;
    for (const away of ['raw', 'clean'] as const) {
      editor.setViewMode(away);
      expect(note.isConnected).toBe(false);
      editor.setViewMode('redlines');
      expect(note.isConnected).toBe(true);
      expect(note.classList).toContain('rl-note-open');
    }
    // A second click on its dot still puts it away, and it stays away while you work.
    const dot = [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note-dot')].find((one) =>
      one.classList.contains('rl-note-dot-selected'),
    );
    dot!.click();
    expect(note.classList).not.toContain('rl-note-open');
    caretIn(editor, 'April');
    expect(note.classList).not.toContain('rl-note-open');
  });

  it('stops measuring when it leaves the editor', async () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    review.startComment();
    review.destroy();
    await frame();
    expect(editor.view.scrollDOM.style.minHeight).toBe('');
  });

  it('reads no old positions after a shorter document opens', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const long = file(`${'Words and more words. '.repeat(40)}<!--cmt c2dk-->end<!--/c2dk-->.`, [
        ...PEOPLE,
        'comments:',
        ...thread('c2dk', 'bo', 'Hm.'),
      ]);
      const { editor } = mount(long);
      // Asks for a measure, which is still to come when the other document opens.
      editor.view.dispatch({ selection: { anchor: 1 } });
      editor.setDoc('Short.');
      await frame();
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('makes the page as long as its note, when that reaches past the text', async () => {
    const restore = stubHeights({ 'rl-note': 300 });
    try {
      const { editor, review } = mount(plain);
      select(editor, 'importer');
      vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(() => ({
        left: 0,
        right: 0,
        top: 100,
        bottom: 120,
      }));
      review.startComment();
      await frame();
      // Raised 5px to its anchor, 300px high, with 24px under it. The page scrolls that far, where
      // the editor's own scroller would have shown a second scroll bar.
      expect(editor.view.scrollDOM.style.minHeight).toBe('419px');
      // With no notes, it goes.
      press(field(editor)!, 'Escape');
      await frame();
      expect(editor.view.scrollDOM.style.minHeight).toBe('');
    } finally {
      restore();
    }
  });

  it('is scrolled into view once it is placed', async () => {
    const { editor, review } = mount(plain);
    select(editor, 'importer');
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    try {
      review.startComment();
      expect(scroll).not.toHaveBeenCalled();
      await frame();
      expect(scroll).toHaveBeenCalledOnce();
      expect(scroll.mock.contexts[0]).toBe(notes(editor)[0]);
    } finally {
      scroll.mockRestore();
    }
  });

  it('does nothing once the interface is out of the editor', () => {
    const { editor, review } = mount(plain);
    review.destroy();
    expect(review.startComment()).toBe(false);
    expect(() => review.refreshThread('c2dk')).not.toThrow();
    expect(field(editor)).toBeUndefined();
  });
});

describe('the Add Comment command', () => {
  it('is for the Review menu, with its key', () => {
    const { editor } = mount(plain);
    const command = editor.commands.list().find(({ id }) => id === 'comment.add');
    expect(command).toMatchObject({ title: 'Add Comment', shortcut: 'Mod-Alt-m', menu: 'review' });
    // Disabled in Plain and in front matter: the item is grayed, and its key says why.
    expect('disabledReason' in command!).toBe(true);
  });

  it('opens the box from the key and from a menu, and says why in Plain', () => {
    const { editor, notices } = mount(plain);
    select(editor, 'importer');
    shortcut(editor, 'm', { altKey: true });
    expect(field(editor)).toBeDefined();
    press(field(editor)!, 'Escape');

    expect(editor.commands.run('comment.add')).toBe(true);
    expect(field(editor)).toBeDefined();
    press(field(editor)!, 'Escape');

    editor.setViewMode('raw');
    expect(editor.commands.run('comment.add')).toBe(false);
    shortcut(editor, 'm', { altKey: true });
    expect(notices).toHaveLength(2);
  });

  it('goes with the review interface', () => {
    const { editor, review } = mount(plain);
    review.destroy();
    expect(editor.commands.list().map(({ id }) => id)).not.toContain('comment.add');
  });
});

describe('what a host adds to the boxes and the notes', () => {
  it('attaches to each comment box as it opens, and detaches as it closes', () => {
    const detach = vi.fn();
    const attach = vi.fn<FieldAttachment>(() => detach);
    const { editor, review } = mount(threads, { review: { attachToField: attach } });

    select(editor, 'More');
    review.startComment();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0]![0]).toBe(field(editor));
    // Started again, it is the same box.
    review.startComment();
    expect(attach).toHaveBeenCalledTimes(1);
    press(field(editor)!, 'Escape');
    expect(detach).toHaveBeenCalledTimes(1);

    // A reply's box, which opens again after it closes.
    const [first] = notes(editor);
    button(first!, 'Reply').click();
    expect(attach).toHaveBeenCalledTimes(2);
    expect(attach.mock.calls[1]![0]).toBe(field(editor));
    button(first!, 'Cancel').click();
    expect(detach).toHaveBeenCalledTimes(2);
    button(first!, 'Reply').click();
    expect(attach).toHaveBeenCalledTimes(3);
    post(editor, 'Thanks.');
    expect(detach).toHaveBeenCalledTimes(3);

    // Posting a new comment closes its box.
    select(editor, 'More');
    review.startComment();
    expect(attach).toHaveBeenCalledTimes(4);
    post(editor, 'Why?');
    expect(detach).toHaveBeenCalledTimes(4);
    expect(attach).toHaveBeenCalledTimes(4);
  });

  it('detaches a box that goes with its note, its document or the interface', () => {
    const detach = vi.fn();
    const attachToField = vi.fn(() => detach);
    const { editor, review } = mount(threads, { review: { attachToField } });

    // Its note goes when the thread is resolved from another window, say.
    button(notes(editor)[1]!, 'Reply').click();
    editor.reloadDoc(file('Nothing here.', PEOPLE));
    expect(detach).toHaveBeenCalledTimes(1);

    select(editor, 'Nothing');
    review.startComment();
    editor.setDoc(plain);
    expect(detach).toHaveBeenCalledTimes(2);

    select(editor, 'importer');
    review.startComment();
    review.destroy();
    expect(detach).toHaveBeenCalledTimes(3);
  });

  it('stays attached to a draft kept through Clean', () => {
    const detach = vi.fn();
    const attachToField = vi.fn(() => detach);
    const { editor, review } = mount(plain, { review: { attachToField } });
    select(editor, 'importer');
    review.startComment();
    editor.setViewMode('clean');
    editor.setViewMode('redlines');
    expect(attachToField).toHaveBeenCalledTimes(1);
    expect(detach).not.toHaveBeenCalled();
  });

  it("draws a comment's text with renderText, and with who wrote it", () => {
    const renderText = vi.fn(
      (entry: { by: string; text: string }, person: { name: string } | undefined) => {
        const shown = document.createElement('b');
        shown.textContent = `${person?.name ?? entry.by}: ${entry.text}`;
        return shown;
      },
    );
    const doc = file('The <!--cmt c2dk-->importer<!--/c2dk-->.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which?', [{ id: 'r5tw', by: 'nobody', text: 'Hm.' }]),
    ]);
    const { editor } = mount(doc, { review: { extras: { renderText } } });
    const [note] = notes(editor);
    expect(texts(note!)).toEqual(['Bo Chen: Which?', 'nobody: Hm.']);
    expect(note!.querySelector('.rl-note-text b')).not.toBeNull();
  });

  it('lets renderText ask for the rail to be laid out again', () => {
    let resized: (() => void) | undefined;
    const renderText = (entry: { text: string; resized: () => void }) => {
      resized = entry.resized;
      return document.createTextNode(entry.text);
    };
    const doc = file('The <!--cmt c2dk-->importer<!--/c2dk-->.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which?'),
    ]);
    const { editor } = mount(doc, { review: { extras: { renderText } } });
    const measure = vi.spyOn(editor.view, 'requestMeasure');
    resized!();
    expect(measure).toHaveBeenCalled();
  });

  it('leaves the note of a change as it is', () => {
    const renderText = vi.fn(() => document.createTextNode('never'));
    const footer = vi.fn(() => document.createElement('p'));
    const { editor, review } = mount(reasons, { review: { extras: { renderText, footer } } });
    const [note] = notes(editor);
    expect(texts(note!)).toEqual(['Matches the roadmap']);
    review.refreshThread('p7qd');
    expect(renderText).not.toHaveBeenCalled();
    expect(footer).not.toHaveBeenCalled();
  });

  it('shows the footer at the foot of the thread, and refreshThread brings it up to date', () => {
    const lines = new Map<string, HTMLElement>();
    const footer = vi.fn((id: string) => lines.get(id) ?? null);
    const { editor, review } = mount(threads, { review: { extras: { footer } } });
    const [first, second] = notes(editor);
    expect(footer.mock.calls.map(([id]) => id)).toEqual(['c2dk', 'c3fm']);
    expect(first!.querySelector('.live')).toBeNull();
    // A note with no footer has nothing for one.
    expect(first!.children).toHaveLength(2);

    const line = document.createElement('div');
    line.className = 'live';
    lines.set('c2dk', line);
    review.refreshThread('c2dk');
    expect(first!.querySelector('.live')).toBe(line);
    expect(line.previousElementSibling).toBe(first!.querySelector('.rl-note-items'));
    expect(second!.querySelector('.live')).toBeNull();

    // Below the thread, above a box being written in.
    button(first!, 'Reply').click();
    expect(line.nextElementSibling).toBe(first!.querySelector('.rl-note-box'));
    write(field(editor)!, 'Draft.');
    // Another element takes its place; the draft stays.
    const next = document.createElement('div');
    next.className = 'live';
    lines.set('c2dk', next);
    review.refreshThread('c2dk');
    expect(first!.querySelectorAll('.live')).toHaveLength(1);
    expect(first!.querySelector('.live')).toBe(next);
    expect(field(editor)!.value).toBe('Draft.');

    lines.delete('c2dk');
    review.refreshThread('c2dk');
    expect(first!.querySelector('.live')).toBeNull();
    // A thread with no note, such as one that was resolved.
    expect(() => review.refreshThread('nope')).not.toThrow();
  });

  it('asks for the footer only when the note is drawn or refreshed', () => {
    const footer = vi.fn(() => null);
    const { editor } = mount(threads, { review: { extras: { footer } } });
    const asked = footer.mock.calls.length;
    caretIn(editor, 'April');
    expect(footer).toHaveBeenCalledTimes(asked);
  });

  it('asks renderText again on refreshThread', () => {
    let word = 'first';
    const renderText = (entry: { text: string }) =>
      document.createTextNode(`${word}: ${entry.text}`);
    const { editor, review } = mount(threads, { review: { extras: { renderText } } });
    expect(texts(notes(editor)[1]!)).toEqual(['first: Or May?']);
    word = 'second';
    review.refreshThread('c3fm');
    expect(texts(notes(editor)[1]!)).toEqual(['second: Or May?']);
    // Only the thread asked for.
    expect(texts(notes(editor)[0]!)[0]).toBe('first: Which importer?');
  });

  it('lays the rail out again when a footer comes or goes', async () => {
    const restore = stubHeights({ 'rl-note': 60 });
    try {
      let live: HTMLElement | null = null;
      const { editor, review } = mount(threads, { review: { extras: { footer: () => live } } });
      await frame();
      const [first, second] = notes(editor);
      Object.defineProperty(first!, 'offsetHeight', {
        configurable: true,
        get: () => (first!.querySelector('.live') ? 90 : 60),
      });
      expect(top(second!)).toBe(top(first!) + 60 + 8);
      live = document.createElement('div');
      live.className = 'live';
      review.refreshThread('c2dk');
      await frame();
      expect(top(second!)).toBe(top(first!) + 90 + 8);
      live = null;
      review.refreshThread('c2dk');
      await frame();
      expect(top(second!)).toBe(top(first!) + 60 + 8);
    } finally {
      restore();
    }
  });
});

describe('railCompact', () => {
  it.each([
    [0.8, 703],
    [1, 794],
    [1.25, 992],
    [1.5, 1190],
    [2, 1587],
  ])(
    'at a text size of %s, keeps the notes in an editor of %i px and shrinks them to dots below',
    (textScale, width) => {
      expect(railCompact({ width, column: 680, textScale, compact: false })).toBe(false);
      expect(railCompact({ width: width - 1, column: 680, textScale, compact: false })).toBe(true);
    },
  );

  it('is dots below 67%, however wide the editor, where a note would dwarf its lines (#1389)', () => {
    for (const textScale of [0.5, 0.33, 0.25]) {
      expect(railCompact({ width: 4000, column: 680, textScale, compact: false })).toBe(true);
    }
    // At 67% the notes are beside the text where there is room.
    expect(railCompact({ width: 644, column: 680, textScale: 0.67, compact: false })).toBe(false);
    expect(railCompact({ width: 643, column: 680, textScale: 0.67, compact: false })).toBe(true);
  });

  it('brings the notes back from dots only with 24 px to spare', () => {
    expect(railCompact({ width: 817, column: 680, textScale: 1, compact: true })).toBe(true);
    expect(railCompact({ width: 818, column: 680, textScale: 1, compact: true })).toBe(false);
  });

  it("follows the theme's measure", () => {
    expect(railCompact({ width: 780, column: 660, textScale: 1, compact: false })).toBe(false);
    expect(railCompact({ width: 779, column: 660, textScale: 1, compact: false })).toBe(true);
  });
});

describe('showThread', () => {
  const noteOf = (editor: Editor, text: string) =>
    notes(editor).find((note) => texts(note).includes(text));

  it('shows a thread from Clean in the markup view, and from Simple leaves it', () => {
    const { editor, review } = mount(threads, { markupView: 'simple' });
    editor.setViewMode('clean');
    expect(review.showThread('c3fm')).toBe(true);
    expect(editor.getUiState().view).toBe('simple');
    expect(review.showThread('c3fm')).toBe(true);
    expect(editor.getUiState().view).toBe('simple');
  });

  it.each(['clean', 'raw'] as const)(
    'switches %s to Redlines, and selects the note and scrolls it into view',
    async (mode) => {
      const { editor, review } = mount(threads);
      editor.setViewMode(mode);
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
      try {
        expect(review.showThread('c3fm')).toBe(true);
        expect(editor.getUiState().view).toBe('redlines');
        await frame();
        const note = noteOf(editor, 'Or May?');
        expect(note?.classList).toContain('rl-note-selected');
        expect(scroll.mock.contexts).toContain(note);
      } finally {
        scroll.mockRestore();
      }
    },
  );

  it('pins the note over the page from its dot in a narrow editor', async () => {
    const { editor, review } = mount(threads);
    stubWidth(editor.view.scrollDOM, 700);
    await frame();
    await tick();
    expect(review.showThread('c2dk')).toBe(true);
    const note = noteOf(editor, 'Which importer?');
    expect(note?.classList).toContain('rl-note-open');
    expect(note?.classList).toContain('rl-note-selected');
  });

  it('does nothing for a thread the rail has no note for', () => {
    const doc = file('The <!--cmt c2dk-->importer<!--/c2dk--> ships.', [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'Which?', [], 'bo 2026-11-01T10:00Z'),
    ]);
    const { editor, review } = mount(doc);
    editor.setViewMode('clean');
    expect(review.showThread('zzzz')).toBe(false);
    expect(review.showThread('c2dk')).toBe(false);
    expect(editor.getUiState().view).toBe('clean');
  });

  it('keeps a resolved thread’s note while keepShown says so, and lets it go after', () => {
    const doc = file('The <!--cmt c3fm-->importer<!--/c3fm--> ships.', [
      ...PEOPLE,
      'comments:',
      ...thread('c3fm', 'ada', 'Or May?', [], 'bo 2026-11-01T10:00Z'),
    ]);
    const kept = new Set<string>();
    const { editor, review } = mount(doc, {
      review: { extras: { keepShown: (id) => kept.has(id) } },
    });
    expect(notes(editor)).toHaveLength(0);
    kept.add('c3fm');
    review.refreshThread('c3fm');
    expect(notes(editor)).toHaveLength(1);
    kept.delete('c3fm');
    review.refreshThread('c3fm');
    expect(notes(editor)).toHaveLength(0);
  });
});

describe('a new comment on selected cells', () => {
  const grid = file(
    '| Fruit | Count |\n| ----- | ----- |\n| Apples | 3 |\n| Plums | 7 |\n| Pears | 5 |',
    PEOPLE,
  );
  const selectCells = (editor: Editor, from: string, to: string) => {
    const doc = editor.view.state.doc.toString();
    editor.view.dispatch({
      selection: { anchor: doc.indexOf(from), head: doc.indexOf(to) + to.length },
    });
  };

  it('anchors on the selected cells’ text in one row, the markers standing in the cells', () => {
    const { editor, review } = mount(grid);
    selectCells(editor, 'Apples', '3');
    expect(review.startComment()).toBe(true);
    post(editor, 'Check these');
    const id = thisOne(editor).id;
    expect(editor.getDoc()).toContain(`| <!--cmt ${id}-->Apples | 3<!--/${id}--> |`);
  });

  it('anchors on whole rows across rows, from the first cell to the last', () => {
    const { editor, review } = mount(grid);
    selectCells(editor, 'Apples', '7');
    expect(review.startComment()).toBe(true);
    post(editor, 'Both rows');
    const id = thisOne(editor).id;
    expect(editor.getDoc()).toContain(`| <!--cmt ${id}-->Apples | 3 |\n| Plums | 7<!--/${id}--> |`);
  });
});

describe('margin notes in a table', () => {
  const table = (cell: string, ledger: string[]) =>
    file(`| Fruit | Count |\n| ----- | ----- |\n| ${cell} | 3 |`, [...PEOPLE, ...ledger]);

  it('has a note for a thread in a cell, placed by the cell’s text', () => {
    const doc = table('<!--cmt c2dk-->Apples<!--/c2dk-->', [
      'comments:',
      ...thread('c2dk', 'bo', 'Which apples?'),
    ]);
    const { editor } = mount(doc);
    const shown = notes(editor);
    expect(shown).toHaveLength(1);
    expect(texts(shown[0]!)).toEqual(['Which apples?']);
    // Placed like any other, by the text: no lookup of a cell's box.
    expect(shown[0]!.dataset['end']).toBeUndefined();
  });

  it('has a note for an inserted row that says so, and Accept and Reject', () => {
    const doc = table('<!--ins k3x9 row--> Pears', [
      'marks:',
      '  k3x9: {by: claude-ada, at: 2026-10-31T09:31Z, note: A fruit we sell}',
    ]);
    const { editor, decided } = mount(doc);
    const [note] = notes(editor);
    expect(note!.querySelector('.rl-note-change')?.textContent).toBe('Inserted row');
    expect(texts(note!)).toEqual(['A fruit we sell']);
    button(note!, 'Accept').click();
    expect(decided).toEqual([{ id: 'k3x9', how: 'accept' }]);
  });

  it('says Inserted 2 rows for rows inserted together', () => {
    const doc = file(
      '| Fruit | Count |\n| ----- | ----- |\n| <!--ins k3x9 row--> Pears | 5 |\n| <!--ins m2bd row--> Plums | 7 |',
      [
        ...PEOPLE,
        'marks:',
        '  k3x9: {by: claude-ada, at: 2026-10-31T09:31Z, group: g4tz, note: Two fruits}',
        '  m2bd: {by: claude-ada, at: 2026-10-31T09:31Z, group: g4tz, note: Two fruits}',
      ],
    );
    const { editor } = mount(doc);
    const shown = notes(editor);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.querySelector('.rl-note-change')?.textContent).toBe('Inserted 2 rows');
  });
});

// The notes follow the view (#328): one note is level with its anchor, and the others stack around
// it, so that the note level with the top of the screen is the one the text there is about.
describe('the notes follow the view', () => {
  /** Four threads, two on the first line and two on a line far below. */
  const four = file(
    'One <!--cmt c2dk-->alpha<!--/c2dk--> two <!--cmt c3fm-->beta<!--/c3fm-->\n\nThree <!--cmt c4gn-->gamma<!--/c4gn--> four <!--cmt c5hp-->delta<!--/c5hp-->.',
    [
      ...PEOPLE,
      'comments:',
      ...thread('c2dk', 'bo', 'A'),
      ...thread('c3fm', 'bo', 'B'),
      ...thread('c4gn', 'bo', 'C'),
      ...thread('c5hp', 'bo', 'D'),
    ],
  );

  /**
   * Anchors on a page 100, 110, 900 and 910 px down, in notes 60 high, in a window that is 768 px
   * high and scrolled `scroll.by` px: the page, not the window, is where the anchors stand.
   */
  function load(
    doc = four,
    {
      page = [100, 110, 900, 910],
      words = ['beta', 'gamma', 'delta'],
      resolved = false,
    }: { page?: number[]; words?: string[]; resolved?: boolean } = {},
  ) {
    const scroll = { by: 0 };
    const restore = stubHeights({ 'rl-note': 60, 'rl-note-actions': 22 });
    const { editor, review } = mount(doc, { review: { showResolved: resolved } });
    const starts = words.map((word) => place(editor, word).from);
    vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) => {
      const n = starts.filter((start) => pos >= start - 1).length;
      const top = (page[n] ?? page.at(-1) ?? 0) - scroll.by;
      return { left: 0, right: 5, top, bottom: top + 20 };
    });
    const scrollTo = async (by: number) => {
      scroll.by = by;
      editor.view.scrollDOM.scrollTop = by;
      editor.view.scrollDOM.dispatchEvent(new Event('scroll'));
      await frame();
    };
    // A move of the selection that is on no anchor makes the rail place its notes again.
    editor.view.dispatch({ selection: { anchor: 0 } });
    return { editor, review, scroll, scrollTo, restore };
  }
  const tops = (editor: Editor) => notes(editor).map(top);

  it('starts at the first note, as the page has always laid them out', async () => {
    const { editor, restore } = load();
    try {
      await frame();
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
    } finally {
      restore();
    }
  });

  it('brings a selected note level with its anchor and moves the others out of its way', async () => {
    const { editor, restore } = load();
    try {
      await frame();
      notes(editor)[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await frame();
      // The second note is level with its anchor (105), and the first has gone up to clear it.
      expect(tops(editor).slice(0, 2)).toEqual([37, 105]);
    } finally {
      restore();
    }
  });

  it('follows scrolling: the note level with the first anchor in view is the pinned one', async () => {
    const { editor, scrollTo, restore } = load();
    try {
      await frame();
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
      await scrollTo(700);
      // The third anchor is the first in view: its note is level with it, and the second and first
      // notes, above, are no longer pushed down past it by those before them.
      expect(tops(editor)).toEqual([37, 105, 895, 963]);
      await scrollTo(0);
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
    } finally {
      restore();
    }
  });

  it('keeps a selected note level with its anchor while it is in view, and lets go when it is not', async () => {
    const { editor, scrollTo, restore } = load();
    try {
      await frame();
      notes(editor)[3]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await scrollTo(600);
      // In view (910 is in 600 to 1368), though not the first in it: it is the pinned one, level
      // with its anchor, and the notes before it stack up from it.
      expect(tops(editor)).toEqual([37, 105, 837, 905]);
      // Scrolled away from it, the first anchor in view is the pinned one again.
      await scrollTo(0);
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
    } finally {
      restore();
    }
  });

  it('slides the notes only while the rail says so, and Reduce Motion takes every slide away', () => {
    const spec = reviewThemeSpec as unknown as Record<string, Record<string, string>>;
    // A note's own transition has no `top`: a keystroke, a resize or a reflow moves it at once.
    expect(spec['.rl-note']?.['transition']).not.toContain('top');
    const slides = Object.entries(spec)
      .filter(
        ([, rule]) => typeof rule['transition'] === 'string' && rule['transition'].includes('top'),
      )
      .map(([selector]) => selector);
    expect(slides).toEqual([
      '.rl-rail-sliding .rl-note',
      '.rl-rail-sliding.rl-rail-compact .rl-note-dot',
      // A badge (#1377) is in the stack as a note is, and slides with the notes.
      '.rl-rail-sliding .rl-badge',
    ]);
    // Every selector that moves something by a transition is among those Reduce Motion stops, and
    // each stops it.
    const reduced = spec['@media (prefers-reduced-motion: reduce)'] as unknown as Record<
      string,
      { transition?: string }
    >;
    const stopped = Object.keys(reduced).flatMap((selectors) =>
      selectors.split(',').map((selector) => selector.trim()),
    );
    for (const selector of slides) expect(stopped).toContain(selector);
    expect(Object.values(reduced).every((rule) => rule.transition === 'none')).toBe(true);
  });

  it('slides the notes for a moment when the note level with its anchor changes, and not otherwise', async () => {
    const { editor, scrollTo, restore } = load();
    try {
      await frame();
      const rail = editor.view.dom.querySelector('.rl-rail')!;
      // The first placement, and a change of the text that doesn't change which note is pinned.
      expect(rail.classList.contains('rl-rail-sliding')).toBe(false);
      editor.view.dispatch({ selection: { anchor: 1 } });
      await frame();
      expect(rail.classList.contains('rl-rail-sliding')).toBe(false);
      // A scroll to the third anchor pins another note: the others slide into place, then stop.
      await scrollTo(700);
      expect(rail.classList.contains('rl-rail-sliding')).toBe(true);
      await tick(400);
      expect(rail.classList.contains('rl-rail-sliding')).toBe(false);
      // A scroll that pins the same note leaves it off.
      await scrollTo(701);
      expect(rail.classList.contains('rl-rail-sliding')).toBe(false);
    } finally {
      restore();
    }
  });

  it('hears the scroll of the page, in the editor or an element around it, and no other', async () => {
    const { editor, scroll, restore } = load();
    try {
      await frame();
      const around = editor.view.dom.parentElement!;
      const elsewhere = document.createElement('div');
      document.body.append(elsewhere);
      scroll.by = 700;
      editor.view.scrollDOM.scrollTop = 700;
      // An element that is not the page's, such as a note's own text: nothing moves.
      elsewhere.dispatchEvent(new Event('scroll'));
      notes(editor)[0]!.dispatchEvent(new Event('scroll'));
      await frame();
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
      // The element the page scrolls in around the editor.
      around.dispatchEvent(new Event('scroll'));
      await frame();
      expect(tops(editor)).toEqual([37, 105, 895, 963]);
      // And the document's own.
      scroll.by = 0;
      editor.view.scrollDOM.scrollTop = 0;
      document.dispatchEvent(new Event('scroll'));
      await frame();
      expect(tops(editor)).toEqual([95, 163, 895, 963]);
    } finally {
      restore();
    }
  });

  it('stops listening for scrolls when it goes', async () => {
    const { editor, review, restore } = load();
    try {
      await frame();
      const removed = vi.spyOn(window, 'removeEventListener');
      review.destroy();
      expect(removed).toHaveBeenCalledWith('scroll', expect.any(Function), { capture: true });
      editor.view.scrollDOM.dispatchEvent(new Event('scroll'));
    } finally {
      restore();
    }
  });

  it('measures the page again on every scroll while the host holds the rail', async () => {
    const { editor, review, scrollTo, restore } = load();
    try {
      await frame();
      review.holdRail(true);
      await frame();
      await scrollTo(700);
      // Held: the layout is read again (a pinch parks the notes far off screen), and the notes are
      // still placed around the first anchor in view.
      expect(tops(editor)).toEqual([37, 105, 895, 963]);
      review.holdRail(false);
    } finally {
      restore();
    }
  });

  describe('the length of the page', () => {
    const lengthOf = (editor: Editor) => parseFloat(editor.view.scrollDOM.style.minHeight);

    it('holds the notes as low as they go, and does not change as the page scrolls', async () => {
      const { editor, scrollTo, restore } = load();
      try {
        await frame();
        // The notes stacked down from the first, 963 + 60 high, and a foot of 24 below the last.
        expect(lengthOf(editor)).toBe(1047);
        // A scroll that pins another note moves the page's end under the person if it changes.
        await scrollTo(700);
        expect(tops(editor)).toEqual([37, 105, 895, 963]);
        expect(lengthOf(editor)).toBe(1047);
        await scrollTo(0);
        expect(lengthOf(editor)).toBe(1047);
      } finally {
        restore();
      }
    });

    it('is as long as a resolved note needs, which a note level with its anchor can push lower', async () => {
      // Three notes 70 px apart, the first resolved: it sits above the others while the second is
      // the one level with its anchor, and goes below them both once the third is.
      const body = file(
        'One <!--cmt c2dk-->alpha<!--/c2dk--> two <!--cmt c3fm-->beta<!--/c3fm-->\n\nThree <!--cmt c4gn-->gamma<!--/c4gn-->.',
        [
          ...PEOPLE,
          'comments:',
          ...thread('c2dk', 'bo', 'A', [], 'bo 2026-11-01T10:00Z'),
          ...thread('c3fm', 'bo', 'B'),
          ...thread('c4gn', 'bo', 'C'),
        ],
      );
      const { editor, scrollTo, restore } = load(body, {
        page: [100, 170, 230],
        words: ['beta', 'gamma'],
        resolved: true,
      });
      try {
        await frame();
        expect(tops(editor)).toEqual([95, 165, 233]);
        expect(lengthOf(editor)).toBe(293 + 24);
        await scrollTo(200);
        // The resolved note takes the first place below both: bottom 293 + 60.
        expect(tops(editor)).toEqual([293, 157, 225]);
        expect(lengthOf(editor)).toBeGreaterThanOrEqual(293 + 60 + 24);
        // Back at the top, the page keeps what it needed: it changes when the notes are read again.
        await scrollTo(0);
        expect(tops(editor)).toEqual([95, 165, 233]);
        expect(lengthOf(editor)).toBeGreaterThanOrEqual(293 + 60 + 24);
      } finally {
        restore();
      }
    });

    it('holds the notes of a narrow window, shown from their dots, as low as they go', async () => {
      const { editor, restore } = load();
      try {
        await frame();
        stubWidth(editor.view.scrollDOM, 700);
        editor.view.dispatch({ selection: { anchor: 1 } });
        await frame();
        await tick();
        // Dots 106, 118, 906 and 918 high, their notes 7 above them and 60 high, and the foot.
        expect(lengthOf(editor)).toBe(911 + 60 + 24);
      } finally {
        restore();
      }
    });
  });

  it('keeps a new comment where it is while it is written, and the others out of its way', async () => {
    const { editor, review, scrollTo, restore } = load();
    try {
      await frame();
      select(editor, 'gamma');
      expect(review.startComment()).toBe(true);
      await frame();
      const written = field(editor)!.closest<HTMLElement>('.rl-note')!;
      // Level with the selection (900), as a posted note is with its anchor, and the note of the
      // thread on the same word above it, out of its way.
      expect(top(written)).toBe(895);
      write(field(editor)!, 'Which one?');
      await frame();
      expect(top(written)).toBe(895);
      // And a scroll that leaves the anchor in view doesn't move it from under the caret.
      await scrollTo(700);
      expect(top(written)).toBe(895);
      expect(tops(editor)).toEqual([37, 105, 827, 895, 963]);
    } finally {
      restore();
    }
  });

  describe('in a long document with a note for every other line', () => {
    const consonants = 'bcdfghjkmnpqrstvwxz';
    /** A valid id for each number: a letter, a digit and two consonants, as `c2dk` is. */
    const idOf = (n: number) =>
      `c${2 + (n % 8)}${consonants[Math.floor(n / 8) % 19]}${consonants[Math.floor(n / 152) % 19]}`;
    const COUNT = 300;
    /** Anchors 65 px apart on the page, from 100: notes 60 high and 8 apart reach further each time. */
    function loadDense() {
      const ids = Array.from({ length: COUNT }, (_, i) => idOf(i));
      const text = ids
        .map((id, i) => `Line ${i} <!--cmt ${id}-->word<!--/${id}--> end.`)
        .join('\n\n');
      const long = file(text, [
        ...PEOPLE,
        'comments:',
        ...ids.flatMap((id) => thread(id, 'bo', 'A')),
      ]);
      const scroll = { by: 0 };
      const restore = stubHeights({ 'rl-note': 60, 'rl-note-actions': 22 });
      const { editor } = mount(long);
      const indexAt = (pos: number) =>
        Math.floor((editor.view.state.doc.lineAt(pos).number - 1) / 2);
      vi.spyOn(editor.view, 'coordsAtPos').mockImplementation((pos) => {
        const top = 100 + 65 * indexAt(pos) - scroll.by;
        return { left: 0, right: 5, top, bottom: top + 20 };
      });
      // The editor's own estimate of a line, which the rail builds the notes near the screen by.
      vi.spyOn(editor.view, 'lineBlockAt').mockImplementation((pos) => {
        const line = editor.view.state.doc.lineAt(pos);
        const top = 100 + 65 * indexAt(pos);
        return {
          from: line.from,
          to: line.to,
          top,
          bottom: top + 20,
          height: 20,
          length: line.length,
        } as never;
      });
      const scrollTo = async (by: number) => {
        scroll.by = by;
        editor.view.scrollDOM.scrollTop = by;
        editor.view.scrollDOM.dispatchEvent(new Event('scroll'));
        await frame();
      };
      editor.view.dispatch({ selection: { anchor: 0 } });
      return { editor, scrollTo, restore };
    }

    it('writes the notes near the screen when another is level with its anchor, and the rest as they come near', async () => {
      const { editor, scrollTo, restore } = loadDense();
      try {
        await frame();
        // A note whose anchor is out of view is selected: the first note in view is level with its
        // anchor, and the others stack down from it.
        notes(editor)[20]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await frame();
        const before = tops(editor);
        // Only the notes within a screen of the page are built (#697), the rest are laid out at an
        // estimate of their height.
        expect(before.length).toBeGreaterThan(20);
        expect(before.length).toBeLessThan(COUNT / 4);
        expect(before.slice(0, 3)).toEqual([95, 163, 231]);
        // Scrolled so that its anchor is in view, the selected note is level with it, and every
        // note moves: those within a screen of the window are written, the rest wait.
        await scrollTo(700);
        const moved = tops(editor);
        expect(moved.slice(19, 22)).toEqual([1327, 1395, 1463]);
        expect(moved.filter((top, i) => top !== before[i]).length).toBeLessThan(60);
        expect(moved[30]).toBe(35 + 68 * 30);
        // The same note is level with its anchor as the page goes on: what comes near the screen
        // is written, with the place it has had since.
        await scrollTo(1000);
        expect(tops(editor)[33]).toBe(35 + 68 * 33);
        expect(tops(editor).slice(19, 22)).toEqual([1327, 1395, 1463]);
      } finally {
        restore();
      }
    });

    it('builds the notes near a far jump and drops those left behind (#697)', async () => {
      const { editor, scrollTo, restore } = loadDense();
      try {
        await frame();
        expect(notes(editor).length).toBeLessThan(COUNT / 4);
        await scrollTo(9000);
        await frame();
        const shown = notes(editor);
        // The notes around the 140th are built, and placed; those at the top are gone.
        expect(shown.length).toBeGreaterThan(15);
        expect(shown.length).toBeLessThan(COUNT / 4);
        expect(shown.every((note) => note.style.top !== '')).toBe(true);
        expect(Math.min(...shown.map(top))).toBeGreaterThan(6000);
      } finally {
        restore();
      }
    });
  });

  it('lays out the dots of a narrow window by the same rule', async () => {
    const { editor, scrollTo, restore } = load();
    try {
      await frame();
      stubWidth(editor.view.scrollDOM, 700);
      editor.view.dispatch({ selection: { anchor: 1 } });
      await frame();
      await tick();
      const dots = () =>
        [...editor.view.dom.querySelectorAll<HTMLElement>('.rl-note-dot')].map((dot) =>
          parseFloat(dot.style.top),
        );
      // Anchors 10 px apart, dots 8 high and 4 apart at the least: the second goes below the first.
      expect(dots().slice(0, 2)).toEqual([106, 118]);
      notes(editor)[1]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await frame();
      // Selected, the second is level with its anchor (116), and the first has gone above it.
      expect(dots().slice(0, 2)).toEqual([104, 116]);
      // And with the page scrolled to the third anchor, the dots go around that one's.
      await scrollTo(700);
      expect(dots()).toEqual([104, 116, 906, 918]);
    } finally {
      restore();
    }
  });
});
