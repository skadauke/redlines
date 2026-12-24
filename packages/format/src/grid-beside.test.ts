// A tracked edit beside a grid table, or from the text beside it into the table's edge (format §9.7,
// #2289): a replacement never takes another person's pending change into its old text, which
// accepting it would decide. It is written around their mark, and where it can't be, the editor asks
// to make the edit without tracking (GRID_TRACK). The shapes: one and two of Bo's marks, around the
// table, beside it, and with the table in the old text of his change.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll } from './decide.ts';
import { EditError } from './errors.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bodyOf, context, file, thread } from './test-helpers.ts';
import { trackedFormat } from './formatting.ts';
import { GRID_THEIRS } from './grid-beside.ts';
import { GRID_TRACK, gridTableAt } from './grid-read.ts';
import { tierOfCode } from './refusals.ts';
import { untrackedEdit } from './untracked.ts';
import { pendingInTheWay, trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';
import type { TextChange } from './types.ts';

const FRUIT = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Apples  | - red   |',
  '|         | - green |',
  '+---------+---------+',
  '| Pears   | soft    |',
  '+---------+---------+',
].join('\n');

const IDS = ['kmr5', 'd43v', 'ws9s', 'dg8j', 'mps5', 'nf2s'];
const pandoc = () => context(ada, [...IDS], { dialect: 'pandoc' });

/** The table written as the old text of a mark: escaped as a payload is (format §2.5). */
const payload = (text: string) =>
  text.replace(/\|/g, '\\|').replace(/\n/g, '\\n').replace(/--/g, '-\\-');

const SHAPES: Record<string, string> = {
  'Bo’s insertion around the table': file(
    `Before.\n\n<!--ins qbrb-->\n\n${FRUIT}\n<!--/qbrb-->\nAfter.`,
    { qbrb: 'bo' },
  ),
  'Bo’s comment around the table': file(
    `Before.\n\n<!--cmt fqrt-->\n\n${FRUIT}\n<!--/fqrt-->\nAfter.`,
    {},
    thread('fqrt', 'bo', 'Which?'),
  ),
  'Bo’s highlight around the table': file(
    `Before.\n\n<!--hl p23t-->\n\n${FRUIT}\n<!--/p23t-->\nAfter.`,
    { p23t: 'bo' },
  ),
  'two of Bo’s changes beside the table': file(
    `Before<!--ins xnvb--> more<!--/xnvb-->.\n\n${FRUIT}\n\n<!--sub ck53 After-->\n\nLater<!--/ck53-->.`,
    { xnvb: 'bo', ck53: 'bo' },
  ),
  'Bo’s deletion of the table': file(
    `Before.\n\n<!--del dq3f ${payload(FRUIT)}\\n\\n-->\n\nAfter.`,
    { dq3f: 'bo' },
  ),
  'Bo’s replacement of the table': file(
    `Before.\n\n<!--sub w72q ${payload(FRUIT)}\\n-->\n\n${FRUIT}\n<!--/w72q-->\n\nAfter.`,
    { w72q: 'bo' },
  ),
};

/** Bo's marks of a file, by id. */
const bosMarks = (text: string) =>
  parse(text)
    .marks.filter((mark) => mark.entry.by === 'bo' || mark.kind === 'cmt')
    .map((mark) => mark.id);

/** The ids of the marks in the old text of the file's replacements. */
const held = (text: string) => payloadMarksOf(parse(text)).map((found) => found.mark.id);

/** Edits in the text around the table: every offset of the first and last lines, and selections
 * from them into the table's first and last lines. */
function editsOf(text: string): TextChange[] {
  const body = bodyOf(text);
  // Where the table is only in the old text of a change, the lines around that change.
  const shown = body.indexOf('+---') >= 0;
  const top = shown ? body.indexOf('+---') : body.indexOf('<!--');
  const bottom = shown
    ? body.lastIndexOf('+---') + FRUIT.split('\n').at(-1)!.length
    : body.lastIndexOf('-->') + 3;
  const edits: TextChange[] = [];
  const near = [
    ...Array.from({ length: Math.min(top, 40) }, (_, i) => i),
    ...Array.from({ length: Math.min(body.length - bottom, 40) }, (_, i) => body.length - i),
  ];
  for (const at of near) {
    for (const insert of [' ', '\t', 'x', '\n', '\n\n']) edits.push({ from: at, to: at, insert });
    if (at < body.length) edits.push({ from: at, to: at + 1, insert: '' });
  }
  for (const from of [0, 3, top - 2, top - 1]) {
    if (from < 0 || from > top) continue;
    edits.push({ from, to: top + 3, insert: '' }, { from, to: top + 3, insert: 'z' });
  }
  for (const to of [bottom + 1, bottom + 3, body.length]) {
    if (to > body.length) continue;
    edits.push({ from: bottom - 3, to, insert: '' }, { from: bottom - 3, to, insert: 'z' });
  }
  return edits;
}

const BOLD = { kind: 'inline', format: 'bold', on: true } as const;

/** Bo's marks stay marks of the body, in no old text, and accepting every change of Ada's leaves
 * each of them. */
function keepsBos(out: string, bo: readonly string[], what: string): void {
  const kept = parse(out).marks.map((mark) => mark.id);
  for (const id of bo) {
    expect(kept, `${what}: ${id} stays a mark of the body`).toContain(id);
    expect(held(out), `${what}: ${id} is in no old text`).not.toContain(id);
  }
  const ours = parse(out)
    .marks.filter((mark) => mark.entry.by === 'ada')
    .map((mark) => mark.id);
  let accepted: string;
  try {
    accepted = applyChanges(
      out,
      acceptAll(out, (mark) => ours.includes(mark.id), 'pandoc'),
    );
  } catch (error) {
    // A decision that would join Bo's change to the block beside it waits for his.
    if (!(error instanceof EditError)) throw error;
    return;
  }
  const left = parse(accepted).marks.map((mark) => mark.id);
  for (const id of bo) expect(left, `${what}: accepting Ada’s keeps ${id}`).toContain(id);
}

/**
 * What a refused tracked edit beside the table comes to: `GRID_TRACK` is asked about, and the edit
 * made without tracking then keeps every change of Bo's (or is refused too, and nothing is asked);
 * `GRID_THEIRS` asks to accept his change first; any other refusal is of the widen tier, which the
 * editor asks about in its words.
 */
function answers(text: string, edit: TextChange, error: EditError, bo: string[], what: string) {
  if (error.message === GRID_THEIRS) {
    expect(pendingInTheWay(error), what).toBe(true);
    return;
  }
  expect(tierOfCode(error.code), `${what}: ${error.message}`).toBe('widen');
  // An edit into the table's own text is the table's write (§9.7's cells), whose ask is older than
  // #2289 and is listed in hardening.md, under what isn't held.
  if (error.message !== GRID_TRACK || reachesTable(text, edit)) return;
  let off: string;
  try {
    off = applyChanges(text, untrackedEdit(text, edit, { dialect: 'pandoc' }));
  } catch (refused) {
    if (!(refused instanceof EditError)) throw refused;
    return;
  }
  const kept = parse(off).marks.map((mark) => mark.id);
  const changes = parse(text).marks.filter(
    (mark) => bo.includes(mark.id) && mark.kind !== 'cmt' && mark.kind !== 'hl',
  );
  for (const mark of changes) {
    expect(kept, `${what}: made without tracking, ${mark.id} stays`).toContain(mark.id);
  }
}

/** Whether an edit reaches into the text of a grid table of the file. */
function reachesTable(text: string, edit: TextChange): boolean {
  for (let at = 0; ;) {
    const table = gridTableAt(text, at);
    if (table && edit.to > table.from && edit.from < table.to) return true;
    const end = text.indexOf('\n', at);
    if (end === -1) return false;
    at = end + 1;
  }
}

/** The newest view the write makes holds as many grid tables as the edit made without tracking
 * leaves: a tracked edit never breaks a table that Track Changes off keeps. */
function tablesKept(text: string, edit: TextChange, out: string, what: string): void {
  const count = (view: string) =>
    view.split('\n').filter((_, i, lines) => {
      const at = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
      return gridTableAt(view, at) !== undefined;
    }).length;
  let off: string;
  try {
    off = applyChanges(text, untrackedEdit(text, edit, { dialect: 'pandoc' }));
  } catch (refused) {
    if (!(refused instanceof EditError)) throw refused;
    return;
  }
  expect(count(newestView(out).text), `${what}: the tables stand`).toBe(
    count(newestView(off).text),
  );
}

describe('a tracked edit beside a grid table leaves other people’s changes theirs (#2289)', () => {
  for (const [name, text] of Object.entries(SHAPES)) {
    it(`${name}: no replacement takes them in, and accepting hers leaves them`, () => {
      const bo = bosMarks(text);
      expect(bo.length).toBeGreaterThan(0);
      let written = 0;
      for (const edit of editsOf(text)) {
        const what = `${JSON.stringify(edit)}`;
        let out: string;
        try {
          out = applyChanges(text, trackedEdits(text, [edit], pandoc()).changes);
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          answers(text, edit, error, bo, what);
          continue;
        }
        written++;
        keepsBos(out, bo, what);
        tablesKept(text, edit, out, what);
      }
      expect(written).toBeGreaterThan(0);
    });

    it(`${name}: a format change beside the table leaves them too`, () => {
      const bo = bosMarks(text);
      const body = bodyOf(text);
      const line = body.indexOf('\n');
      let written = 0;
      for (let from = 0; from < line; from++) {
        for (const to of [from + 1, line]) {
          const what = `bold ${from}..${to}`;
          let out: string;
          try {
            out = applyChanges(text, trackedFormat(text, { from, to }, BOLD, pandoc()).changes);
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            // A format change whose replacement would take theirs in is asked about, or is theirs
            // to accept first; any other refusal is one Track Changes off has too.
            if (error.message === GRID_THEIRS) expect(pendingInTheWay(error), what).toBe(true);
            else expect(tierOfCode(error.code), `${what}: ${error.message}`).toBe('widen');
            continue;
          }
          written++;
          keepsBos(out, bo, what);
        }
      }
      expect(written).toBeGreaterThan(0);
    });
  }

  it('a tab typed on the line of Bo’s opener is written inside his insertion', () => {
    const text = SHAPES['Bo’s insertion around the table']!;
    const at = text.indexOf('<!--ins');
    const out = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at, insert: '\t' }], pandoc()).changes,
    );
    // The ids the first write drew are drawn again for this one.
    const id = /^Before\.\n\n<!--ins qbrb-->\n\n<!--sub (\w{4}) /.exec(bodyOf(out))?.[1];
    expect(id).toBeDefined();
    expect(held(out)).toEqual([]);
    const accepted = applyChanges(out, accept(out, id!, 'pandoc'));
    expect(parse(accepted).marks.map((mark) => mark.id)).toEqual(['qbrb']);
  });

  // The review of #2396: the smallest inputs of its three findings.
  const SMALL = '+----+----+\n| a  | b  |\n+----+----+';

  /** A grid table stands at the start of `table` in `text`. */
  const tableIn = (text: string) => {
    const at = text.indexOf('+----');
    return at >= 0 && gridTableAt(text, at) !== undefined;
  };

  it('a letter at the end of the table’s last rule, Bo’s format change below: the table stands', () => {
    const text = file(`Before.\n\n${SMALL}\n\n<!--fmt kb45 +bold-->\n\n**After**<!--/kb45-->.`, {
      kb45: 'bo',
    });
    const at = text.indexOf(SMALL) + SMALL.length;
    const out = applyChanges(
      text,
      trackedEdits(text, [{ from: at, to: at, insert: 'x' }], pandoc()).changes,
    );
    keepsBos(out, ['kb45'], 'x after the rule');
    expect(tableIn(newestView(out).text), newestView(out).text).toBe(true);
    expect(tableIn(originalView(out).text)).toBe(true);
    // The letter is a paragraph of its own under the table, as Track Changes off writes it.
    expect(newestView(out).text).toContain(`${SMALL}\n\nx\n`);
    const ours = parse(out)
      .marks.filter((mark) => mark.entry.by === 'ada')
      .map((mark) => mark.id);
    const accepted = applyChanges(
      out,
      acceptAll(out, (mark) => ours.includes(mark.id), 'pandoc'),
    );
    expect(tableIn(bodyOf(accepted))).toBe(true);
  });

  it('deleting a paragraph that holds Bo’s insertion beside the table asks to accept his first', () => {
    const text = file(`Before<!--ins tftf--> more<!--/tftf-->.\n\n${SMALL}\n\nAfter.`, {
      tftf: 'bo',
    });
    // The paragraph and its line break, as a selection of it from its start to the next line.
    const to = text.indexOf('.\n') + 2;
    let error: unknown;
    let out: string | undefined;
    try {
      out = applyChanges(text, trackedEdits(text, [{ from: 0, to, insert: '' }], pandoc()).changes);
    } catch (caught) {
      error = caught;
    }
    // His insertion would be deleted with the paragraph: never into Ada's old text, and never made
    // without tracking (which would lose it); the editor asks to accept it first, and names him.
    expect(out, out).toBeUndefined();
    expect(error).toBeInstanceOf(EditError);
    expect(pendingInTheWay(error as EditError), (error as Error).message).toBe(true);
  });

  it('a heading on the paragraph under a commented table is written, the comment Bo’s', () => {
    const text = file(
      `Before.\n\n<!--cmt kb45-->\n\n${SMALL}\n<!--/kb45-->\nAfter.`,
      {},
      thread('kb45', 'bo', 'Which?'),
    );
    const at = text.indexOf('After.');
    for (const to of ['h2', 'ul'] as const) {
      const out = applyChanges(
        text,
        trackedFormat(text, { from: at, to: at + 6 }, { kind: 'block', to }, pandoc()).changes,
      );
      keepsBos(out, ['kb45'], to);
      expect(newestView(out).text).toContain(to === 'h2' ? '## After.' : '- After.');
      expect(tableIn(newestView(out).text)).toBe(true);
      expect(tableIn(originalView(out).text)).toBe(true);
    }
  });

  it('the question names what the untracked write does to Bo’s work (the review of #2396)', () => {
    const hl = file(`Above.\n\n<!--hl q2tt-->\n\nBefore<!--/q2tt-->.\n\n${SMALL}\n\nAfter.`, {
      q2tt: 'bo',
    });
    const sub = file(
      `- Item.\n\n  ${SMALL.replaceAll('\n', '\n  ')}\n\n  <!--sub n9ss More-->\n\n  Most<!--/n9ss--> words.`,
      {
        n9ss: 'bo',
      },
    );
    const rows: [string, number, number, string][] = [
      [hl, 0, hl.indexOf('<!--/q2tt-->'), "removes Bo Chen's highlight."],
      [
        sub,
        sub.indexOf('e-->\n\n  Most'),
        sub.indexOf('Most') + 4,
        "changes the text of Bo Chen's pending replacement.",
      ],
    ];
    for (const [text, from, to, words] of rows) {
      let error: unknown;
      try {
        trackedEdits(text, [{ from, to, insert: '' }], pandoc());
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(EditError);
      expect((error as Error).message).toBe(
        `${GRID_TRACK} Making it without tracking also ${words}`,
      );
      expect(tierOfCode((error as EditError).code)).toBe('widen');
      expect(pendingInTheWay(error as EditError)).toBe(false);
    }
  });

  it('an untracked write that would part Bo’s insertion in two is never offered (#2467)', () => {
    const text = file(
      `Before.\n\n<!--ins qbrb-->\n\n\`\`\`\ncode\n\`\`\`\n\n${SMALL}\n<!--/qbrb-->\nAfter.`,
      {
        qbrb: 'bo',
      },
    );
    const from = text.indexOf('```') + 2;
    let error: unknown;
    try {
      trackedEdits(text, [{ from, to: text.indexOf('\n\n+--') + 2, insert: 'z' }], pandoc());
    } catch (caught) {
      error = caught;
    }
    expect((error as Error).message).toBe(GRID_THEIRS);
    expect(pendingInTheWay(error as EditError)).toBe(true);
  });
});
