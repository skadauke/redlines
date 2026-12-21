// @vitest-environment happy-dom
// An empty item right under the text of an item, in the file (`  - t⏎    - ‸`): the editor reads an
// empty item at depth 3, and Markdown the setext underline of `t` (#1652). With Track Changes on,
// a word typed in it was refused ("A line that is only Markdown syntax takes no change."). It is
// written as the item's line typed again after `t`, in a replacement of the unit that holds both,
// which reads alike in every order of decisions.
import { describe, expect, it } from 'vitest';
import { micromark } from 'micromark';
import { SYNTAX_ONLY, newestView, originalView } from '@redlines/format';
import { checkInvariants, invariantProblems, notation, runScript, scriptRows } from './script.ts';

describe('typing in an empty item the file reads as an underline (#1652)', () => {
  scriptRows([
    {
      name: 'a word, Track Changes on',
      doc: '- o⏎  - t⏎    - ‸⏎- z',
      keys: [{ type: 'x' }],
      tc: true,
      expect: { newest: '- o⏎  - t⏎    - x⏎- z', original: '- o⏎  - t⏎    - ⏎- z' },
    },
    {
      name: 'a word, Track Changes off',
      doc: '- o⏎  - t⏎    - ‸⏎- z',
      keys: [{ type: 'x' }],
      tc: false,
      expect: { file: '- o⏎  - t⏎    - x⏎- z' },
    },
  ]);
});

// #1652's own case: list items pasted into that empty item, with Track Changes on, were refused (the
// paste's plan, `a⏎    - b` after the marker, was probed at the grain of the edit only, and the text
// way that follows it is refused). The plan is written as the item's line typed again, as a word is:
// the items fill the empty item, at depth 3 and 4, loose or tight, as with Track Changes off.
describe('pasting list items into an empty item the file reads as an underline (#1652)', () => {
  const rows: { name: string; doc: string; paste: string; newest: string; original: string }[] = [
    {
      name: 'at depth 3, loose, the last line of the file',
      doc: '- o⏎  - t⏎    - ‸',
      paste: '- a⏎⏎',
      newest: '- o⏎  - t⏎    - a',
      original: '- o⏎  - t⏎    -',
    },
    {
      name: 'at depth 3, loose, two items',
      doc: '- o⏎  - t⏎    - ‸⏎',
      paste: '- a⏎⏎- b⏎⏎',
      newest: '- o⏎  - t⏎    - a⏎    - b⏎',
      original: '- o⏎  - t⏎    -⏎',
    },
    {
      name: 'at depth 3, tight, cut with their indentation, before a sibling',
      doc: '- o⏎  - t⏎    - ‸⏎- z⏎',
      paste: '    - a⏎    - b',
      newest: '- o⏎  - t⏎    - a⏎    - b⏎- z⏎',
      original: '- o⏎  - t⏎    -⏎- z⏎',
    },
    {
      name: 'at depth 3, numbered items into a bullet, with a nested one',
      doc: '- o⏎  - t⏎    - ‸⏎- z⏎',
      paste: '1. a⏎   1. b⏎2. c',
      newest: '- o⏎  - t⏎    - a⏎      1. b⏎    - c⏎- z⏎',
      original: '- o⏎  - t⏎    -⏎- z⏎',
    },
    {
      name: 'at depth 4, tight',
      doc: '- o⏎  - t⏎    - u⏎      - ‸⏎- z',
      paste: '- a⏎- b',
      newest: '- o⏎  - t⏎    - u⏎      - a⏎      - b⏎- z',
      original: '- o⏎  - t⏎    - u⏎      -⏎- z',
    },
    {
      name: 'at depth 4, loose, task items',
      doc: '- o⏎  - t⏎    - u⏎      - ‸⏎',
      paste: '- [ ] a⏎⏎- [x] b⏎',
      newest: '- o⏎  - t⏎    - u⏎      - [ ] a⏎      - [x] b⏎',
      original: '- o⏎  - t⏎    - u⏎      -⏎',
    },
  ];
  const trim = (text: string) => text.replace(/[ \t]+$/gm, '');
  for (const row of rows) {
    for (const tc of [true, false]) {
      it(`${row.name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const script = {
          name: row.name,
          doc: row.doc,
          keys: [{ paste: row.paste.replaceAll('⏎', '\n') }],
          tc,
          expect: {},
        };
        const result = runScript(script, { light: true });
        expect(result.refusals).toEqual([]);
        expect(
          Object.entries(invariantProblems(result)).filter(([, found]) => found.length > 0),
        ).toEqual([]);
        // (The newest text keeps a space at the end of the file's last item, which draws nothing.)
        expect(notation(trim(newestView(result.file).text))).toBe(row.newest);
        if (tc) expect(notation(trim(originalView(result.file).text))).toBe(row.original);
        else expect(notation(trim(result.file))).toBe(row.newest);
      });
    }
  }
});

// The review of #1706: the retry above is for text typed there. A paste of items (or of lines)
// would write two markers on one line (`    - - a`) or move `t` off its marker, where the base
// refused it, so the retry leaves it to the refusal: an item at the start of the text that goes in
// stays refused (the plan of a list paste, above, starts with the first item's text). Every paste
// leaves the file's items sound.
// (An item with a second paragraph, `- a⏎⏎  more`, goes in as text with and without the retry: the
// review's finding 3, as at the base, and not tried here.)
describe('pasting into an empty item the file reads as an underline (#1706)', () => {
  const docs = [
    '- o⏎  - t⏎    - ‸⏎',
    '- o⏎  - t⏎    - ‸⏎- z⏎',
    '1. o⏎   1. t⏎      1. ‸⏎',
    '> - o⏎>   - t⏎>     - ‸⏎',
  ];
  const pastes = [
    '- a⏎⏎- b',
    '1. a⏎2. b',
    '- [ ] a⏎- [x] b',
    '  - a⏎    - b',
    '    - a⏎    - b',
    '- a',
    '  - a',
    '> a',
    '#',
    '# h',
    '```',
    '---',
    '<div>',
    '===',
    'x⏎⏎',
    'a⏎b',
    'a⏎⏎b',
    'a',
  ];
  const items = (html: string) => [...html.matchAll(/<li>\s*(?:<p>)?([^<]*)/g)].map((m) => m[1]!);
  it('writes no line with two markers, moves no text and keeps the other items', () => {
    const problems: string[] = [];
    for (const doc of docs) {
      for (const paste of pastes) {
        for (const tc of [true, false]) {
          const script = {
            name: 'p',
            doc,
            keys: [{ paste: paste.replaceAll('⏎', '\n') }],
            tc,
            expect: {},
          };
          const result = runScript(script, { light: true });
          const label = `${doc} + ${paste} (tc ${tc})`;
          if (result.refusals.length) continue;
          const newest = newestView(result.file).text;
          // The script's invariants, where the retry wrote it: not Track Changes off, nor a `#` in
          // a numbered item, which the base writes as it does (not this PR's).
          const base = !tc || (doc.startsWith('1.') && paste === '#');
          for (const [name, found] of Object.entries(base ? {} : invariantProblems(result)))
            for (const problem of found) problems.push(`${label}: ${name}: ${problem}`);
          for (const line of newest.split('\n')) {
            if (
              /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(?:[-+*]|\d{1,9}[.)])[ \t]/.test(
                line,
              )
            )
              problems.push(`${label}: two markers in ${JSON.stringify(line)}`);
          }
          const html = micromark(newest.replace(/^>[ ]?/gm, ''), { allowDangerousHtml: true });
          for (const text of items(html)) {
            if (/^(?:[-+*]|\d{1,9}[.)])(?:\s|$)/.test(text.trim()))
              problems.push(`${label}: an item starts with a marker: ${JSON.stringify(text)}`);
          }
          for (const word of ['o', 't']) {
            if (!items(html).some((text) => text.trim() === word))
              problems.push(`${label}: ${word} is no longer an item's text in ${notation(newest)}`);
          }
          if (/z/.test(doc) && !items(html).some((text) => text.trim() === 'z'))
            problems.push(`${label}: z is gone`);
        }
      }
    }
    expect(problems).toEqual([]);
  }, 60_000);
});

// The reviews of #1706 and #1732: text that starts with a line break, pasted there with Track
// Changes on, was written by the retry as a split under the item's line (`t⏎    - ⏎x`), which
// leaves `x` out of the list, and next to another person's mark in `t` reads otherwise than the
// newest view. The retry takes no such text, after white space at most (a space, a no-break space,
// a form feed): it falls back to the answer before it, the refusal of a line of syntax alone.
describe('pasting text that starts with a line break there (#1706, #1732)', () => {
  const docs = [
    '- o⏎  - <ins>t</ins>⏎    - ‸⏎',
    '- o⏎  - <sub t>u</sub>⏎    - ‸⏎',
    '- o⏎  - t⏎    - ‸⏎',
    '- o⏎  - t⏎    - ‸⏎- z⏎',
  ];
  for (const doc of docs) {
    for (const paste of ['⏎x', '⏎⏎x', ' ⏎x', '\u00a0⏎x', '\f⏎x']) {
      it(`${doc} + ${paste}`, () => {
        const result = runScript(
          { name: doc, doc, keys: [{ paste: paste.replaceAll('⏎', '\n') }], tc: true, expect: {} },
          { light: true },
        );
        expect(result.refusals).toEqual([SYNTAX_ONLY]);
        expect(result.file).toBe(result.start);
      });
    }
    // A list item after a blank line is a paste of list items (#1876: the blank lines at the ends
    // of such a paste are no part of it), which fills the empty item as `- b` alone does, with
    // every invariant of a script. It was refused with the texts above.
    it(`${doc} +  ⏎- b fills the item, as - b does`, () => {
      const pasted = (paste: string) =>
        runScript({ name: doc, doc, keys: [{ paste }], tc: true, expect: {} });
      const result = pasted(' \n- b');
      checkInvariants(result);
      expect(result.file).toBe(pasted('- b').file);
      expect(newestView(result.file).text).toContain('    - b');
    });
  }
});
