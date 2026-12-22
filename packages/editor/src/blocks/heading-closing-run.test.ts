// @vitest-environment happy-dom
// Delete at the end of an ATX heading with a closing run (`# Above. #‸`), or Backspace at the start
// of the block under it (#2128): the text joined after the run was the heading's text, `#` and all
// (`# Above. #two`). The run goes with the break, with the spaces in front of it (`# Above.two`):
// Track Changes off writes that file, and Track Changes on reads alike in every order of decisions,
// LF and CRLF, with no heading made.
import { newestView, parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { headingsMadeByDecisions } from './decision-headings.ts';
import { runScript, scriptRows } from './script.ts';

const ROWS: [string, string, 'Delete' | 'Backspace'][] = [
  ['# Above. #‸⏎⏎> two', '# Above.two', 'Delete'],
  ['## Above. ##‸⏎⏎two', '## Above.two', 'Delete'],
  ['# Above. #‸⏎⏎- two', '# Above.two', 'Delete'],
  ['# Above #‸⏎two', '# Abovetwo', 'Delete'],
  ['# Above. #  ‸⏎⏎two', '# Above.two', 'Delete'],
  ['#   Above   ##   ‸⏎two', '#   Abovetwo', 'Delete'],
  ['# Above. #‸⏎⏎two⏎--', '# Above.two', 'Delete'],
  ['> # Above. #‸⏎>⏎> two', '> # Above.two', 'Delete'],
  ['- # Above. ###‸⏎⏎  two', '- # Above.two', 'Delete'],
  ['> - ## Above. ##‸⏎>⏎>   two', '> - ## Above.two', 'Delete'],
  ['# Above. #⏎⏎‸two', '# Above.two', 'Backspace'],
  ['## Above. ##⏎⏎‸two⏎⏎After.', '## Above.two⏎⏎After.', 'Backspace'],
  // No closing run: `#` stands in the text, escaped or with no space before it.
  ['# Above.#‸⏎⏎two', '# Above.#two', 'Delete'],
  ['# Above. #\\#‸⏎⏎two', '# Above. #\\#two', 'Delete'],
];

const crlf = (doc: string) => doc.replaceAll('⏎', '\r⏎');
const text = (doc: string) => doc.replace('‸', '').replaceAll('⏎', '\n');

describe('#2128: Delete at the end of an ATX heading with a closing run', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    const at = (doc: string) => (eol === 'CRLF' ? crlf(doc) : doc);
    // The caret stands where the texts join: after the heading's text.
    const caret = (off: string, doc: string) => {
      const joined = doc
        .replace('‸', '')
        .split('⏎')
        .find((line) => /^[> -]*#/.test(line))!;
      const head = /^(.*?)(?:[ \t]+#+[ \t]*)?$/.exec(joined)![1]!;
      const kept = off.startsWith(joined) ? joined : head.replace(/[ \t]+$/, '');
      return off.replace(kept, `${kept}‸`);
    };
    scriptRows(
      ROWS.flatMap(([doc, off, key]) => [
        {
          name: `${doc}, ${key}, ${eol}, Track Changes off`,
          doc: at(doc),
          keys: [key],
          tc: false,
          expect: {
            file: eol === 'CRLF' ? off.replaceAll('⏎', '␍⏎') : off,
            caret: caret(off, doc),
          },
        },
        {
          name: `${doc}, ${key}, ${eol}, Track Changes on`,
          doc: at(doc),
          keys: [key],
          tc: true,
          expect: {},
        },
      ]),
      60_000,
    );
    for (const [doc, off, key] of ROWS) {
      it(`${doc}, ${key}, ${eol}, Track Changes on: reads as Track Changes off writes`, () => {
        const on = runScript({ name: doc, doc: at(doc), keys: [key], tc: true, expect: {} });
        expect(on.refusals).toEqual([]);
        expect(newestView(on.file).text.replace(/\r?\n$/, '')).toBe(text(at(off)));
        expect(headingsMadeByDecisions(on.start, text(at(off)), on.file)).toEqual([]);
      });
    }
  }

  // Bo's pending change in the heading or the text joined: Bo's marks stay his, or the key changes
  // nothing.
  for (const doc of [
    '# Ab<ins>x</ins>ove. #‸⏎⏎two',
    '# Above. #‸⏎⏎t<ins>x</ins>wo',
    '# Above. #‸⏎⏎> t<del x>wo',
    '## Above. ##‸⏎⏎<sub w>W</sub>two',
  ]) {
    for (const tc of [false, true]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}: Bo's marks are his, and no \`#\` in the text`, () => {
        const result = runScript({
          name: doc,
          doc,
          keys: ['Delete'],
          tc,
          expect: {},
          others: 'bo',
        });
        if (result.file === result.start) {
          expect(result.refusals).toHaveLength(1);
          return;
        }
        const bo = (file: string) =>
          parse(file)
            .marks.filter((m) => m.entry.by === 'bo')
            .map((m) => m.id)
            .sort();
        expect(bo(result.file)).toEqual(bo(result.start));
        expect(newestView(result.file).text).toMatch(/^#+ Ab(?:x)?ove\.(?!.*#)/);
      });
    }
  }
});
