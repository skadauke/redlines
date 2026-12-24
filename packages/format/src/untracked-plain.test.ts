// The plain write of an edit with Track Changes off that the placement rules find no form for
// (format §3.10, #2536): the edit as typed, past the hidden markers where it stands or along a run
// that repeats it, and a line's indentation moved inside another person's insertion, which is its
// container's and no text of theirs. And the edits that have no legal form, which stay refused (the
// editor asks, §3.13): pinned here, one per family, with the rule that leaves them none.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { untrackedFormat } from './formatting.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

const ledger = (by: string) =>
  `\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  m2b4: {by: ${by}, at: 2026-11-01T10:00Z}\n-->\n`;
const crlf = (text: string) => text.replace(/\n/g, '\r\n');
const body = (file: string) => file.replace(/\r?\n<!-- redlines[\s\S]*$/, '');
const reads = (file: string) => readAs(body(file)) === readAs(body(newestView(file).text));

/** The file reads as its newest view, and so does each decision of its mark. */
function sound(file: string): void {
  expect(parse(file).warnings).toEqual([]);
  expect(reads(file)).toBe(true);
  for (const decide of [accept, reject])
    expect(reads(applyChanges(file, decide(file, 'm2b4')))).toBe(true);
}

describe('a plain write past the hidden markers (#2536)', () => {
  for (const eol of ['lf', 'crlf'] as const) {
    for (const by of ['bo', 'ada']) {
      it(`writes ⇧↩ in front of a pending deletion after it, ${by}, ${eol}`, () => {
        const lf = `Prev.\n\nOne  \nt<!--del m2b4 X-->wo.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const at = file.indexOf('<!--del');
        const after = applyChanges(file, untrackedEdit(file, { from: at, to: at, insert: '\\\n' }));
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        // Before it, the marker would start the line (§3.2); after it, the text is as typed.
        expect(body(after)).toBe(
          `Prev.${nl}${nl}One  ${nl}t<!--del m2b4 X-->\\${nl}wo.${nl}${nl}Next.`,
        );
        sound(after);
      });

      it(`writes a new empty item next to the one their insertion starts, ${by}, ${eol}`, () => {
        const lf = `- one item\n- <!--ins m2b4-->\n- two<!--/m2b4--> item${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        // Return at the start of "two": a new empty item above it, which reads the same next to
        // the empty item above, outside the insertion.
        const at = file.indexOf('two');
        const after = applyChanges(file, untrackedEdit(file, { from: at, to: at, insert: '\n- ' }));
        expect(newestView(after).text.startsWith(`- one item${nl}- ${nl}- ${nl}- two item`)).toBe(
          true,
        );
        expect(body(after)).toContain(`<!--ins m2b4-->${nl}- two<!--/m2b4--> item`);
        sound(after);
      });
    }
  }
});

describe('Tab and ⇧Tab in lines that another person’s item break is in (#2536)', () => {
  for (const eol of ['lf', 'crlf'] as const) {
    for (const by of ['bo', 'ada']) {
      it(`moves the item and its sub-items, the insertion as it was, ${by}, ${eol}`, () => {
        const lf = `- one item\n- <!--ins m2b4-->\n- two<!--/m2b4--> item\n  - three sub${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        const at = file.indexOf('two') + 1;
        const after = applyChanges(
          file,
          untrackedFormat(file, { from: at, to: at }, { kind: 'indent', by: 1 }),
        );
        expect(body(after)).toBe(
          ['- one item', '- <!--ins m2b4-->', '  - two<!--/m2b4--> item', '    - three sub'].join(
            nl,
          ),
        );
        sound(after);
        // The same Tab in the file with no mark: what the newest text reads as.
        const plain = `- one item\n- \n- two item\n  - three sub\n`;
        const p = plain.indexOf('two') + 1;
        const tabbed = applyChanges(
          plain,
          untrackedFormat(plain, { from: p, to: p }, { kind: 'indent', by: 1 }),
        );
        expect(readAs(body(newestView(after).text))).toBe(readAs(tabbed));
        // And back.
        const back = after.indexOf('two') + 1;
        const outdented = applyChanges(
          after,
          untrackedFormat(after, { from: back, to: back }, { kind: 'indent', by: -1 }),
        );
        expect(body(outdented)).toBe(body(file));
      });

      it(`moves an item that their insertion runs into, ${by}, ${eol}`, () => {
        const lf = `- one <!--ins m2b4-->item\n- two<!--/m2b4--> more\n- three${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const nl = eol === 'crlf' ? '\r\n' : '\n';
        const at = file.indexOf('two') + 1;
        const after = applyChanges(
          file,
          untrackedFormat(file, { from: at, to: at }, { kind: 'indent', by: 1 }),
        );
        expect(body(after)).toBe(
          ['- one <!--ins m2b4-->item', '  - two<!--/m2b4--> more', '- three'].join(nl),
        );
        sound(after);
      });
    }
  }
});

/** Throws the refusal that the editor turns into its question. */
function refusedAt(file: string, edit: { from: number; to: number; insert: string }): void {
  expect(() => untrackedEdit(file, edit)).toThrow(EditError);
  try {
    untrackedEdit(file, edit);
  } catch (error) {
    expect((error as EditError).code).toBe('no-legal-placement');
  }
}

describe('the edits with no legal form, which stay asked (#2536)', () => {
  for (const eol of ['lf', 'crlf'] as const) {
    for (const by of ['bo', 'ada']) {
      // §3.10: typed text is never part of a pending change, anyone's, the author's own included.
      // ⇧↩ after `X` in an insertion that holds a hard break: split around the typed break, the
      // part after it would open at the start of the next line (§3.2); kept whole, the typed break
      // would be the insertion's, and rejecting it would take the break away though it was never
      // suggested.
      it(`§3.10: a hard break typed inside an insertion that holds one, ${by}, ${eol}`, () => {
        const lf = `Prev.\n\nOne<!--ins m2b4-->X\\\nt<!--/m2b4-->wo.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const at = file.indexOf('X') + 1;
        refusedAt(file, { from: at, to: at, insert: '\\\n' });
      });

      // §3.2: no marker may start a line. ⌦ at the start of a wrapped line whose first word an
      // insertion follows: the opener would start the line, which micromark then reads as HTML.
      it(`§3.2: a deletion that brings an opener to the start of a line, ${by}, ${eol}`, () => {
        const lf = `Prev.\n\nOne\\\nt<!--ins m2b4-->w<!--/m2b4-->o.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const at = file.indexOf('t<!--ins');
        refusedAt(file, { from: at, to: at + 1, insert: '' });
      });

      // §3.2 again: the same with a pending deletion's marker, and with a substitution's opener.
      it(`§3.2: a deletion that brings a deletion's marker to the start of a line, ${by}, ${eol}`, () => {
        const lf = `Prev.\n\nOne\\\nt<!--del m2b4 X-->wo.\n\nNext.${ledger(by)}`;
        const file = eol === 'crlf' ? crlf(lf) : lf;
        const at = file.indexOf('t<!--del');
        refusedAt(file, { from: at, to: at + 1, insert: '' });
      });
    }
  }
});
