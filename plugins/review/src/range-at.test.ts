// @vitest-environment happy-dom
// What a right-click selects in a comment, a change or a highlight (#1576): the text of the mark
// under the pointer, in place of the word. The toolbar asks the review for it (`rangeAt`, as it asks
// for the place's card, `bubbleAt`); the card and the selection are of the same mark.
import { afterEach, describe, expect, it } from 'vitest';
import { file, mount, PEOPLE, thread, tick, unmountAll } from './test-helpers.ts';

afterEach(unmountAll);

/** An insertion, a comment, a highlight and a deletion, each on its own words. */
const BODY =
  'The <!--ins k3x9-->new <!--/k3x9-->importer <!--cmt c2dk-->ships soon<!--/c2dk--> in <!--hl h4kz-->April and May<!--/h4kz-->, with <!--del m2bd the old exporter--> next.';

const doc = file(BODY, [
  ...PEOPLE,
  'marks:',
  '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
  '  h4kz: {by: bo, at: 2026-10-31T09:41Z}',
  '  m2bd: {by: ada, at: 2026-10-31T09:50Z}',
  'comments:',
  ...thread('c2dk', 'bo', 'Which importer?'),
]);

/** Where `needle` is in the document, as a range. */
const rangeOf = (text: string, needle: string) => {
  const from = text.indexOf(needle);
  expect(from, `"${needle}" is in the document`).toBeGreaterThanOrEqual(0);
  return { from, to: from + needle.length };
};

function setup(text = doc) {
  const mounted = mount(text);
  const content = mounted.editor.view.state.doc.toString();
  /** The range a right-click on the middle of `needle` selects. */
  const at = (needle: string) => {
    const { from, to } = rangeOf(content, needle);
    return mounted.review.rangeAt({ pos: Math.floor((from + to) / 2) });
  };
  return { ...mounted, content, at };
}

describe('the text a right-click selects (#1576)', () => {
  it('is the inserted text of an insertion, without its markers', () => {
    const { at, content } = setup();
    expect(at('new ')).toEqual(rangeOf(content, 'new '));
  });

  it('is the text a comment is anchored to, all of it and not the word under the pointer', () => {
    const { at, content } = setup();
    expect(at('ships soon')).toEqual(rangeOf(content, 'ships soon'));
    // On the second word, too.
    const { from, to } = rangeOf(content, 'ships soon');
    const mounted = setup();
    expect(mounted.review.rangeAt({ pos: to - 1 })).toEqual({ from, to });
  });

  it('is the text of a highlight', () => {
    const { at, content } = setup();
    expect(at('April and May')).toEqual(rangeOf(content, 'April and May'));
  });

  it('is the whole of a deletion’s marker, which is drawn as its struck words', () => {
    const { content, review } = setup();
    const marker = rangeOf(content, '<!--del m2bd the old exporter-->');
    // The pointer over the struck words is at either edge of the marker.
    expect(review.rangeAt({ pos: marker.from })).toEqual(marker);
    expect(review.rangeAt({ pos: marker.to })).toEqual(marker);
  });

  it('is none where nothing is marked, and the word under the pointer is the toolbar’s', () => {
    const { at } = setup();
    expect(at('with')).toBeNull();
    expect(at('The ')).toBeNull();
  });

  it('is none in the Clean view, which draws no marks and has no card', () => {
    const { editor, review, content } = setup();
    editor.showView('clean');
    expect(review.rangeAt({ pos: rangeOf(content, 'ships').from + 2 })).toBeNull();
  });

  it('is the innermost of an insertion in a comment in a highlight, each from its own words', () => {
    const nested = file(
      'A <!--hl h4kz-->very <!--cmt c2dk-->good <!--ins k3x9-->new<!--/k3x9--> idea<!--/c2dk--> indeed<!--/h4kz-->.',
      [
        ...PEOPLE,
        'marks:',
        '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
        '  h4kz: {by: bo, at: 2026-10-31T09:41Z}',
        'comments:',
        ...thread('c2dk', 'bo', 'Which idea?'),
      ],
    );
    const { at, content } = setup(nested);
    expect(at('new')).toEqual(rangeOf(content, 'new'));
    expect(at('good ')).toEqual(rangeOf(content, 'good <!--ins k3x9-->new<!--/k3x9--> idea'));
    expect(at('very ')).toEqual(
      rangeOf(
        content,
        'very <!--cmt c2dk-->good <!--ins k3x9-->new<!--/k3x9--> idea<!--/c2dk--> indeed',
      ),
    );
  });

  it('is the text of a format change, which the card is of', () => {
    const formatted = file('A <!--fmt m2bd +bold-->**big**<!--/m2bd--> plan.', [
      ...PEOPLE,
      'marks:',
      '  m2bd: {by: bo, at: 2026-10-31T09:30Z}',
    ]);
    const { at, content } = setup(formatted);
    expect(at('big')).toEqual(rangeOf(content, '**big**'));
  });
});

describe('the narrowest mark wins, a comment against a change too (#1576)', () => {
  const ledger = (...more: string[]) => [
    ...PEOPLE,
    'marks:',
    '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
    'comments:',
    ...thread('c2dk', 'bo', 'Which importer?'),
    ...more,
  ];
  /** A comment on a few words in the middle of an insertion. */
  const commentInInsertion = file(
    'We <!--ins k3x9-->ship the <!--cmt c2dk-->importer<!--/c2dk--> soon<!--/k3x9-->.',
    ledger(),
  );
  /** An insertion on a few words in the middle of a comment's. */
  const insertionInComment = file(
    'We <!--cmt c2dk-->ship the <!--ins k3x9-->new<!--/k3x9--> importer soon<!--/c2dk-->.',
    ledger(),
  );

  it('is the comment’s text where the comment is over part of an insertion', () => {
    const { at, content } = setup(commentInInsertion);
    expect(at('importer')).toEqual(rangeOf(content, 'importer'));
    // On the insertion's other words it is the insertion's: its text, the comment's markers inside.
    const whole = rangeOf(content, 'ship the <!--cmt c2dk-->importer<!--/c2dk--> soon');
    expect(at('ship')).toEqual(whole);
    expect(at('soon')).toEqual(whole);
  });

  it('is the insertion’s text where the insertion is inside the comment’s range', () => {
    const { at, content } = setup(insertionInComment);
    expect(at('new')).toEqual(rangeOf(content, 'new'));
    // On the comment's other words it is the comment's, the insertion's markers inside.
    const whole = rangeOf(content, 'ship the <!--ins k3x9-->new<!--/k3x9--> importer soon');
    expect(at('ship')).toEqual(whole);
    expect(at('soon')).toEqual(whole);
  });

  it('shows the card of that same mark: the comment’s over part of an insertion, else the change’s', () => {
    const { review, content } = setup(commentInInsertion);
    const middle = (needle: string) => {
      const { from, to } = rangeOf(content, needle);
      return Math.floor((from + to) / 2);
    };
    const comment = review.bubbleAt({ pos: middle('importer') });
    expect(comment?.querySelector('.rl-bubble-text')?.textContent).toContain('Which importer?');
    expect(comment?.querySelector('.rl-bubble-what')).toBeNull();
    const change = review.bubbleAt({ pos: middle('ship') });
    expect(change?.querySelector('.rl-bubble-what')?.textContent).toMatch(/^Inserted/);
  });

  it('shows the change’s card inside a comment where the insertion is the narrower', () => {
    const { review, content } = setup(insertionInComment);
    const { from, to } = rangeOf(content, 'new');
    const card = review.bubbleAt({ pos: Math.floor((from + to) / 2) });
    expect(card?.querySelector('.rl-bubble-what')?.textContent).toMatch(/^Inserted/);
    const comment = review.bubbleAt({ pos: rangeOf(content, 'ship').from + 1 });
    expect(comment?.querySelector('.rl-bubble-text')?.textContent).toContain('Which importer?');
  });
});

describe('a selection that holds the markers of other marks (#1576)', () => {
  const nested = file(
    'We <!--cmt c2dk-->ship the <!--ins k3x9-->new<!--/k3x9--> importer soon<!--/c2dk-->.',
    [
      ...PEOPLE,
      'marks:',
      '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
      'comments:',
      ...thread('c2dk', 'bo', 'Which importer?'),
    ],
  );

  it('copies the newest text of the comment, with none of the insertion’s markers', async () => {
    const { editor, review, content } = setup(nested);
    // What the right-click selects on the comment's words: its text, the insertion's markers inside.
    const range = review.rangeAt({ pos: rangeOf(content, 'ship').from + 1 });
    expect(range).toEqual(
      rangeOf(content, 'ship the <!--ins k3x9-->new<!--/k3x9--> importer soon'),
    );
    editor.view.dispatch({ selection: { anchor: range!.from, head: range!.to } });
    // CodeMirror copies its own selection, once the page's is in the editor.
    document.getSelection()?.selectAllChildren(editor.view.contentDOM);
    await tick();
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true });
    editor.view.contentDOM.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(clipboardData.getData('text/plain')).toBe('ship the new importer soon');
  });
});
