// @vitest-environment happy-dom
// What a right-click selects in a comment, a change or a highlight (#1576): the text of the mark
// under the pointer, in place of the word. The toolbar asks the review for it (`rangeAt`, as it asks
// for the place's card, `bubbleAt`); the card and the selection are of the same mark.
import { afterEach, describe, expect, it } from 'vitest';
import { file, mount, PEOPLE, thread, unmountAll } from './test-helpers.ts';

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

  it('is the change before the comment and the comment before the highlight, as the card is', () => {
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
});
