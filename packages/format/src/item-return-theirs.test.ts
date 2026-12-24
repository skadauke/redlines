// Return at the start of an item's text that begins with another person's pending change, Track
// Changes on (#2406). Bo's change there is written as the format writes what he types at an
// item's start: its opener alone on the item's line, with a carrier, the text on the next line
// (`- <!--ins k3x9-->⏎  Z<!--/k3x9-->bb cc`). Ada's split went past the opener and its carrier,
// inside Bo's change, and rejecting her changes no longer gave the file back. It stands in front of
// the opener now, from the caret on either side of it: the opener follows the new item's bullet,
// where it starts no line, and Bo’s change stays whole and theirs.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { expectSound, readAs, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { TAKES_IN } from './takes-in.ts';
import { trackedEdits, withoutBeforeTheirs } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

/** What Bo does at the text's start of `Ybb cc`: [kind, from, to, insert]. */
const BO: [string, number, number, string][] = [
  ['an insertion', 0, 0, 'Z'],
  ['a deletion', 0, 1, ''],
  ['a substitution', 0, 1, 'Z'],
];
/** [list, the item above, the item's bullet, the item below] */
const LISTS: [string, string, string, string][] = [
  ['a bullet', '- aa\n', '- ', '- dd\n'],
  ['a star', '* aa\n', '* ', '* dd\n'],
  ['a number', '1. aa\n', '2. ', '3. dd\n'],
  ['a number with a parenthesis', '1) aa\n', '2) ', '3) dd\n'],
  ['a task', '- [ ] aa\n', '- [ ] ', '- [ ] dd\n'],
  ['a done task', '- [x] aa\n', '- [x] ', '- [x] dd\n'],
  ['a quoted bullet', '> - aa\n', '> - ', '> - dd\n'],
  ['a nested bullet', '- top\n  - aa\n', '  - ', '  - dd\n'],
  ['a loose list', '- aa\n\n', '- ', '\n- dd\n'],
];

function written(doc: string, from: number, to: number, insert: string, who = ada, id = 'm2bd') {
  return applyChanges(doc, trackedEdits(doc, [{ from, to, insert }], context(who, [id])).changes);
}

describe('Return at the start of an item whose text begins with another person’s change (#2406)', () => {
  for (const eol of ['LF', 'CRLF'] as const)
    for (const [list, above, bullet, below] of LISTS)
      for (const [kind, from, to, insert] of BO) {
        const conv = (s: string) => (eol === 'LF' ? s : s.replaceAll('\n', '\r\n'));
        const plain = file(conv(`${above}${bullet}Ybb cc\n${below}`), {});
        const textAt = plain.indexOf('Ybb');
        // Bo's change, as the format writes it.
        const doc = written(plain, textAt + from, textAt + to, insert, bo, 'k3x9');
        const opener = doc.indexOf('<!--', doc.indexOf(conv(`\n${bullet}`).trimEnd()) + 1);
        const visible = /<!--[^]*?-->(?:\r?\n[ \t>]*)?/y;
        visible.lastIndex = opener;
        visible.exec(doc);
        const quote = bullet.startsWith('>') ? '> ' : '';
        const typed = `\n${quote}${bullet.slice(quote.length).trimStart()}`;
        const nested = bullet.length - bullet.trimStart().length;
        const insertBreak = conv(`\n${quote}${' '.repeat(nested)}${typed.slice(1 + quote.length)}`);
        for (const [side, at] of [
          ['in front of the opener', opener],
          ['at the text’s visible start', visible.lastIndex],
        ] as const) {
          const label = `${list}, Bo’s ${kind}, ${eol}, the caret ${side}`;
          it(label, () => {
            expect(readsAsNewest(doc), 'the start file').toBe(true);
            // A task's caret behind the carrier is asked about as before: the new item's box with
            // nothing after it reads otherwise than in the newest view (#2500).
            if (bullet.includes('[') && at !== opener) {
              expect(() => written(doc, at, at, insertBreak)).toThrow(TAKES_IN);
              expect(() => withoutBeforeTheirs(() => written(doc, at, at, insertBreak))).toThrow(
                TAKES_IN,
              );
              return;
            }
            const after = written(doc, at, at, insertBreak);
            // The split stands in front of Bo's opener, which follows the new item's bullet.
            expect(after).toContain(`<!--split m2bd-->${conv('\n')}`);
            expect(after.indexOf('<!--split m2bd-->')).toBeLessThan(after.indexOf('k3x9'));
            // Bo's change is whole and theirs: a mark of the file, in no old text of Ada's.
            expect(parse(after).marks.map((m) => `${m.id} ${m.entry.by}`)).toContain('k3x9 bo');
            expect(after).not.toContain('<!-\\-');
            // Rejecting Ada's changes gives the file back; accepting them reads as the key with
            // Track Changes off.
            const back = applyChanges(
              after,
              rejectAll(after, (m) => m.entry.by === 'ada'),
            );
            expect(bodyOf(back)).toBe(bodyOf(doc));
            const kept = applyChanges(
              after,
              acceptAll(after, (m) => m.entry.by === 'ada'),
            );
            const off = applyChanges(
              doc,
              untrackedEdit(doc, { from: at, to: at, insert: insertBreak }, {}),
            );
            expect(readAs(newestView(kept).text)).toBe(readAs(newestView(off).text));
            expectSound(label, after);
          });
        }
      }
});

describe('Return at the start of an item with no other person’s change there', () => {
  it('writes as before', () => {
    const doc = file('- aa\n- bb <!--ins k3x9-->Z<!--/k3x9--> cc\n- dd\n', { k3x9: 'bo' });
    const at = doc.indexOf('bb');
    expect(written(doc, at, at, '\n- ')).toBe(
      withoutBeforeTheirs(() => written(doc, at, at, '\n- ')),
    );
  });
});

describe('Return after the carrier of their opener, where the front of it is no narrower write (#2406)', () => {
  const crlf = (s: string) => s.replaceAll('\n', '\r\n');
  /** The file written (or the refusal's words), now and as before #2406. */
  const made = (
    body: string,
    insert: string,
    marks: Record<string, string>,
    eol: 'LF' | 'CRLF',
  ) => {
    const conv = eol === 'LF' ? (s: string) => s : crlf;
    const withCaret = conv(file(body, marks));
    const from = withCaret.indexOf('‸');
    const doc = withCaret.replace('‸', '');
    const write = () => {
      try {
        return written(doc, from, from, conv(insert));
      } catch (error) {
        return `refused: ${(error as Error).message}`;
      }
    };
    return { now: write(), before: withoutBeforeTheirs(write) };
  };
  for (const eol of ['LF', 'CRLF'] as const) {
    const conv = eol === 'LF' ? (s: string) => s : crlf;
    for (const bullet of ['-', '*']) {
      it(`Bo's deletion alone on the line, emphasis after it, ${bullet}, ${eol}: the split in front of it`, () => {
        const { now, before } = made(
          `${bullet} aa\n${bullet} <!--del k3x9 Y-->\n  ‸*em* bb cc\n${bullet} dd\n`,
          `\n${bullet} `,
          { k3x9: 'bo' },
          eol,
        );
        expect(before).toBe(`refused: ${TAKES_IN}`);
        expect(bodyOf(now)).toBe(
          bodyOf(
            conv(
              file(
                `${bullet} aa\n${bullet} <!--split m2bd-->\n${bullet} <!--del k3x9 Y-->\n  *em* bb cc\n${bullet} dd\n`,
                {},
              ),
            ),
          ),
        );
        expectSound(`${bullet} ${eol}`, now);
      });
      it(`Bo's insertion alone on a callout's first item, ${bullet}, ${eol}: refused as before, never folded`, () => {
        const { now, before } = made(
          `> [!NOTE]\n> ${bullet} <!--ins k3x9-->\n>   ‸Z<!--/k3x9-->bb cc\n> ${bullet} dd\n`,
          `\n> ${bullet} `,
          { k3x9: 'bo' },
          eol,
        );
        expect(now).toBe(before);
        expect(now).toBe(`refused: ${TAKES_IN}`);
      });
      it(`a pasted line break after Bo's deletion's carrier in a callout, ${bullet}, ${eol}: as before`, () => {
        const { now, before } = made(
          `> [!NOTE]\n> ${bullet} <!--del k3x9 Y-->\n>   ‸bb cc\n> ${bullet} dd\n`,
          '\n',
          { k3x9: 'bo' },
          eol,
        );
        expect(now).toBe(before);
      });
      it(`Ada's own insertion alone on a callout's first item, ${bullet}, ${eol}: byte for byte as before`, () => {
        const { now, before } = made(
          `> [!NOTE]\n> ${bullet} <!--ins d5f6-->\n>   ‸Z<!--/d5f6-->bb cc\n> ${bullet} dd\n`,
          `\n> ${bullet} `,
          { d5f6: 'ada' },
          eol,
        );
        expect(now).toBe(before);
      });
    }
  }
});
