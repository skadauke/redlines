// @vitest-environment happy-dom
// Delete at the end of an ATX heading with a closing run (`# Above. #‸`), or Backspace at the start
// of the block under it (#2128): the text joined after the run was the heading's text, `#` and all
// (`# Above. #two`). The run goes with the break, with the spaces in front of it (`# Above.two`):
// Track Changes off writes that file, and Track Changes on reads alike in every order of decisions,
// LF and CRLF, with no heading made.
import {
  acceptMarks,
  applyChanges,
  EditError,
  newestView,
  originalView,
  parse,
  rejectMarks,
} from '@redlines/format';
import { micromark } from 'micromark';
import { describe, expect, it } from 'vitest';
import { runScript, scriptRows } from './script.ts';

// headingsMadeByDecisions, as in decision-headings.ts, which comes in with #2156: when it is in,
// this copy goes.
/** The headings micromark reads in a file's text, front matter left out. */
const headings = (markdown: string): string[] =>
  [
    ...micromark(markdown.replace(/^---\r?\ntitle: T\r?\n---\r?\n/, '')).matchAll(
      /<h\d>([^]*?)<\/h\d>/g,
    ),
  ].map((m) => m[1]!.replace(/\s+/g, ' '));

/**
 * The headings that some order of up to three decisions (a group decided as one, as people decide
 * it) makes in the newest or the original view, and that neither `before` (the file before the key,
 * either view) nor `off` (the file Track Changes off writes) has.
 */
function headingsMadeByDecisions(before: string, off: string, file: string): string[] {
  const known = new Set([
    ...headings(newestView(before).text),
    ...headings(originalView(before).text),
    ...headings(off),
  ]);
  const found = new Set<string>();
  const look = (text: string) => {
    for (const view of [newestView(text).text, originalView(text).text]) {
      for (const h of headings(view)) if (!known.has(h)) found.add(h);
    }
  };
  const units = (text: string): string[][] => {
    const byGroup = new Map<string, string[]>();
    for (const mark of parse(text).marks) {
      const key = mark.entry.group ?? `#${mark.id}`;
      byGroup.set(key, [...(byGroup.get(key) ?? []), mark.id]);
    }
    return [...byGroup.values()];
  };
  const walk = (text: string, depth: number) => {
    look(text);
    if (depth === 0) return;
    for (const ids of units(text)) {
      for (const decide of [acceptMarks, rejectMarks]) {
        let next: string;
        try {
          next = applyChanges(text, decide(text, ids));
        } catch (error) {
          if (error instanceof EditError) continue;
          throw error;
        }
        walk(next, depth - 1);
      }
    }
  };
  walk(file, 3);
  return [...found];
}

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
