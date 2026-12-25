// #2543: one to three spaces and then a Tab, typed at the start of a paragraph's text with Track
// Changes on, make the text indented code, as four spaces or a Tab alone do. The write puts its
// closer alone on the line after the code, as it does for the fourth space, so that it isn't read
// as a line of the code.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { indentedCodeBlocks } from './indented-code.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, file, problemsOf, randomIds } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView } from './views.ts';

/** Types `keys` one at a time at `‸` in `body`, Ada, Track Changes on; each state is returned. */
function typed(body: string, keys: readonly string[], eol: string, marks = {}) {
  let text = file(body.replace('‸', ''), marks).replaceAll('\n', eol);
  const lf = body.indexOf('‸');
  let at = lf + (eol.length - 1) * (body.slice(0, lf).split('\n').length - 1);
  const random = randomIds(
    ...Array.from({ length: 40 }, (_, i) => `k${String(i).padStart(2, '0')}z`),
  );
  const states: string[] = [];
  for (const key of keys) {
    const p = newestView(text).map.fromSource(at);
    text = applyChanges(
      text,
      trackedEdit(
        text,
        { from: at, to: at, insert: key },
        {
          author: ada,
          time: '2026-10-31T09:00Z',
          random,
        },
      ),
    );
    states.push(text);
    at = newestView(text).map.toSource(p + key.length, 1);
  }
  return states;
}

/** Fails where the write drops a ledger entry that the file had (#2598). */
function keepsEntries(before: string, after: string) {
  const was = new Set(problemsOf(parse(before)));
  const lost = problemsOf(parse(after)).filter((p) => p.startsWith('missing-entry') && !was.has(p));
  expect(lost).toEqual([]);
}

const BODIES: [string, string][] = [
  ['a paragraph after another', 'Intro.\n\n‸alpha more'],
  ['the first paragraph', '‸alpha more'],
  ['a paragraph with one after it', 'Intro.\n\n‸alpha more\n\nAfter.'],
  ["an item's second paragraph", '- one\n\n  ‸alpha more'],
];
const KEYS = [
  [' ', '\t'],
  [' ', ' ', '\t'],
  [' ', ' ', ' ', '\t'],
  [' ', '\t', 'x'],
  [' ', ' ', '\t', 'x', 'y'],
];

describe("spaces and then a Tab at a paragraph's start are written as code (#2543)", () => {
  for (const [name, body] of BODIES) {
    for (const keys of KEYS) {
      for (const [eolName, eol] of [
        ['LF', '\n'],
        ['CRLF', '\r\n'],
      ] as const) {
        it(`${name}: ${JSON.stringify(keys.join(''))}, ${eolName}`, () => {
          for (const state of typed(body, keys, eol)) {
            expect(parse(state).warnings).toEqual([]);
            expect(readsAsNewest(state)).toBe(true);
            expectSound(name, state);
          }
          // Where the text is code, the closer of the write is alone on the line after it (in an
          // item, a space and a Tab take the text two columns in, which is no code).
          const last = typed(body, keys, eol).at(-1)!;
          if (indentedCodeBlocks(newestView(last).text).length > 0) {
            expect(last).toMatch(/\t[a-z ]*more\r?\n<!--\//);
          }
        });
      }
    }
  }

  it("another person's marks far from it keep their entries (#2598)", () => {
    const marks = { k3x7: 'bo', k3x8: 'bo' };
    const body =
      'First <!--ins k3x7-->far<!--/k3x7--> one.\n\n‸alpha more\n\nLast <!--del k3x8 far--> two.';
    for (const eol of ['\n', '\r\n']) {
      const states = typed(body, [' ', '\t', 'x'], eol, marks);
      let before = file(body.replace('‸', ''), marks).replaceAll('\n', eol);
      for (const state of states) {
        keepsEntries(before, state);
        expectSound('far', state);
        before = state;
      }
      for (const id of ['k3x7', 'k3x8']) {
        expect(parse(states.at(-1)!).marks.find((mark) => mark.id === id)?.entry.by).toBe('bo');
      }
    }
  });

  // In a quote the Tab is refused as the fourth space is there (#2323), never written wrong.
  it('in a quote, refused as the fourth space is (#2323)', () => {
    for (const body of ['> ‸alpha more', '> > ‸alpha more\n\nAfter.']) {
      for (const keys of [
        [' ', ' ', '\t'],
        [' ', ' ', ' ', ' '],
      ]) {
        expect(() => typed(body, keys, '\n')).toThrow(EditError);
      }
    }
  });
});
