// The narrowed reading of a write (`readsOtherMicromark` over the paragraphs it changes) resolves
// references as the whole file does: the link reference definitions outside the paragraphs are read
// after them (the review of #2162, finding M1). Without them, an edit inside a reference's label
// read the link as text in both the file and its newest view, and the write looked alike where the
// whole file reads it otherwise.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { definitionsUsed } from './definitions.ts';
import { TIME, ada, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { readsOtherMicromark } from './widen.ts';

/** Paragraphs enough that the reading is narrowed (more than 2,000 characters of body). */
const FILLER = Array.from({ length: 30 }, (_, n) => `Filler paragraph ${n} has some words.`).join(
  '\n\n',
);

function doc(paragraph: string, definitions: string): string {
  return `${FILLER}\n\n${paragraph}\n\n${FILLER}\n\n${definitions}\n`;
}

const DEFINITIONS = '[food]: https://x.org\n[foo]: https://y.org\n\n[^1]: A note.';

// [name, paragraph with ‸ where `d` is typed, Ada's insertion written at ‸ by hand]
const ROWS: [string, string][] = [
  ['in a full reference’s label', 'See [the text][foo‸] here.'],
  ['in a full reference’s text', 'See [the te‸xt][foo] here.'],
  ['in a collapsed reference', 'See [foo‸][] here.'],
  ['in a shortcut reference', 'See [foo‸] here.'],
  ['beside a footnote’s reference', 'See this‸[^1] here.'],
];

describe('the narrowed reading resolves references as the whole file does', () => {
  // (In a CRLF file as in an LF one: its blank lines are found as `\r\n\r\n`, and it is read narrowed.)
  for (const eol of ['\n', '\r\n'] as const)
    for (const [name, paragraph] of ROWS) {
      const crlf = (s: string) => s.replace(/\n/g, eol);
      const tag = eol === '\n' ? '' : ' (CRLF)';
      it(`a fine insertion ${name}${tag}`, () => {
        const text = crlf(file(doc(paragraph.replace('‸', ''), DEFINITIONS), { k3x9: 'ada' }));
        const at =
          text.indexOf(paragraph.slice(0, paragraph.indexOf('‸'))) + paragraph.indexOf('‸');
        const changes = [{ from: at, to: at, insert: '<!--ins k3x9-->d<!--/k3x9-->' }];
        expect(readsOtherMicromark(text, changes), 'narrowed').toBe(
          readsOtherMicromark(text, changes, true),
        );
      });
      it(`the writer's insertion ${name} reads as its newest view in the whole file${tag}`, () => {
        const text = crlf(file(doc(paragraph.replace('‸', ''), DEFINITIONS)));
        const at =
          text.indexOf(paragraph.slice(0, paragraph.indexOf('‸'))) + paragraph.indexOf('‸');
        const written = trackedEdits(text, [{ from: at, to: at, insert: 'd' }], {
          author: ada,
          time: TIME,
        });
        expect(applyChanges(text, written.changes)).not.toBe(text);
        expect(readsOtherMicromark(text, written.changes, true)).toBe(false);
      });
    }

  it('an edit on the definition’s line, read narrowed and whole alike', () => {
    const text = file(doc('See [the text][foo] here.', DEFINITIONS));
    const at = text.indexOf('https://y.org') + 9;
    const changes = [{ from: at, to: at, insert: '<!--ins k3x9-->d<!--/k3x9-->' }];
    expect(readsOtherMicromark(text, changes)).toBe(readsOtherMicromark(text, changes, true));
    expect(readsOtherMicromark(text, changes, true)).toBe(true);
  });

  it('carries the definitions of the labels the stretch uses, and none in code or with a marker', () => {
    const body =
      '[a]: x\n\n[unused]: u\n\n```\n[b]: y\n```\n\n    [c]: z\n\n> [d]: w\n\n[e]: <!--ins k3x9-->v\n\nText.';
    const from = body.indexOf('Text.');
    const uses = 'Text [a] [b][] [x][c] [D] [e].';
    expect(definitionsUsed(body, from, body.length, uses)).toBe(
      '[a]: x\n> [d]: w'.replace('> ', ''),
    );
    expect(definitionsUsed(body, from, body.length, 'Text.')).toBe('');
    expect(definitionsUsed('No definitions.', 0, 3, '[a]')).toBe('');
  });

  it('matches labels as CommonMark does: case folded, white space collapsed', () => {
    const body = 'Text.\n\n[The  Docs]: https://x.org\n';
    expect(definitionsUsed(body, 0, 5, 'See [the docs][].')).toBe('[The  Docs]: https://x.org');
    expect(definitionsUsed(body, 0, 5, 'See [the\ndocs].')).toBe('[The  Docs]: https://x.org');
    expect(definitionsUsed(body, 0, 5, 'See [other].')).toBe('');
  });

  it('a label over two lines is a definition', () => {
    const body = 'Text.\n\n[the\ndocs]: https://x.org\n';
    expect(definitionsUsed(body, 0, 5, 'See [the docs].')).toBe('[the\ndocs]: https://x.org');
  });

  it('reads the stretch whole where it defines a label defined before it too', () => {
    const body = '[a]: first\n\nText [a].\n\n[a]: second\n';
    const from = body.indexOf('Text');
    const to = body.indexOf('\n\n[a]: second');
    expect(definitionsUsed(body, from, to, 'Text [a].')).toBe('[a]: first\n[a]: second');
    expect(definitionsUsed(body, from, to, 'Text [a].\n\n[a]: mine')).toBeUndefined();
  });

  it('takes the places of the last body read only where it differs from it inside the stretch', () => {
    const body = 'Text [a] [b].\n\n[a]: x\n';
    const to = body.indexOf('\n\n');
    expect(definitionsUsed(body, 0, to, 'Text [a] [b].')).toBe('[a]: x');
    // (the same body with a key typed in the stretch, then with a definition added outside it)
    const typed = `Text [a] [b]!${body.slice(to)}`;
    expect(definitionsUsed(typed, 0, to + 1, 'Text [a] [b]!')).toBe('[a]: x');
    const added = `${typed}[b]: y\n`;
    expect(definitionsUsed(added, 0, to + 1, 'Text [a] [b]!')).toBe('[a]: x\n[b]: y');
    expect(definitionsUsed(`${body}[b]: z\n`, 0, to, 'Text [a] [b].')).toBe('[a]: x\n[b]: z');
  });
});
