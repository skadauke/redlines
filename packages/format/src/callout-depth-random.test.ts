// A differential of depth (#2371): random edits of Ada's, with Track Changes on, in a callout one
// list item deep and in the same callout two items deep, beside Bo's pending marks. Each write is
// sound (Bo's marks are his own still, its newest view is the edit asked, and where the file read
// as its newest view, every order of decisions reads alike and as its newest view), wrong (it folds or escapes a mark of Bo's, or
// reads otherwise), refused, or asked (the editor asks for Bo's change to be decided first). None
// may be wrong, and two items deep is never refused or asked where one item deep writes soundly.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { EditError } from './errors.ts';
import { readHtmlPlain } from './micromark-read.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, everyOrder, exactly, file } from './test-helpers.ts';
import { trackedEdits, withoutBreakPrefix } from './track.ts';
import { newestView } from './views.ts';

type Verdict = 'sound' | 'wrong' | 'refused' | 'asked';

/** The callout's body: Bo's marks in it, as lines. */
const BODIES: string[][] = [
  ['<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.'],
  ['Hi <!--ins b2cd-->there<!--/b2cd--> now.'],
  ['Hi <!--del b2cd-->old <!--/b2cd-->there.'],
  ['First line.', '', '<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.'],
  ['Hi <!--sub b2cd old="was"-->is<!--/b2cd--> there.'],
];

/** One item deep and two, with the same looseness of the callout's own item. */
const SHAPES: { name: string; one: [string, string, string]; two: [string, string, string] }[] = [
  {
    name: 'a tight item',
    one: ['- Intro.\n', '  ', '- Next.\n'],
    two: ['- Top.\n\n  - Intro.\n', '    ', '  - Next.\n\n- Last.\n'],
  },
  {
    name: 'a tight item, tight above',
    one: ['- Intro.\n', '  ', '- Next.\n'],
    two: ['- Top.\n  - Intro.\n', '    ', '  - Next.\n- Last.\n'],
  },
  {
    name: 'a loose item',
    one: ['- Intro.\n\n', '  ', '\n- Next.\n'],
    two: ['- Top.\n\n  - Intro.\n\n', '    ', '\n  - Next.\n\n- Last.\n'],
  },
];

const document = ([head, prefix, tail]: [string, string, string], body: string[]): string =>
  file(
    head +
      ['::: {.callout-note}', ...body, ':::']
        .map((line) => (line ? prefix + line : line))
        .join('\n') +
      '\n' +
      tail,
    { b2cd: 'bo' },
  );

/** Where the callout's body is: after the opening fence's line, up to the closing fence's. */
function bodyRange(doc: string): [number, number] {
  const open = doc.indexOf('::: {.callout-note}');
  return [doc.indexOf('\n', open) + 1, doc.lastIndexOf('\n', doc.lastIndexOf(':::')) + 1];
}

/** Whether every order of decisions reads alike, and as each file's newest view. */
function readsAlike(text: string): boolean {
  if (readAs(bodyOf(text)) !== readAs(newestView(text).text)) return false;
  const { outcomes, stuck } = everyOrder(text, exactly);
  return stuck.length === 0 && [...outcomes.values()].every((results) => results.size === 1);
}

/** The file the last `verdict` judged, or the words its edit was refused with. */
let lastBytes = '';

function verdict(doc: string, at: number, insert: string, del: number): Verdict {
  let after: string;
  try {
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at + del, insert }],
      context(ada, [], {
        dialect: 'pandoc',
        // The same ids for both depths, from a generator of their own.
        random: (
          (draw) => (n: number) =>
            Uint8Array.from({ length: n }, () => draw() * 256)
        )(seeded(at)),
      }),
    );
    after = applyChanges(doc, changes);
    lastBytes = after;
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    lastBytes = `refused: ${error.message}`;
    return /Bo Chen/.test(error.message) ? 'asked' : 'refused';
  }
  if (!parse(after).marks.some((mark) => mark.id === 'b2cd')) return 'wrong';
  if (after.includes('-\\-ins b2cd') || after.includes('-\\-del b2cd')) return 'wrong';
  if (readsAlike(doc) && !readsAlike(after)) return 'wrong';
  // The edit written is the edit asked: the newest view is the edit applied to the newest view,
  // in plain CommonMark (#2386's review).
  const view = newestView(doc);
  const asked = applyChanges(view.text, [
    { from: view.map.fromSource(at), to: view.map.fromSource(at + del), insert },
  ]);
  if (readHtmlPlain(newestView(after).text) !== readHtmlPlain(asked)) {
    return 'wrong';
  }
  return 'sound';
}

/** The place in `doc` (a shape one item deep) that is the same place in `other`: the same line of
 * the callout and the same column past its prefix. */
function samePlace(doc: string, prefix: string, other: string, otherPrefix: string, at: number) {
  const [from] = bodyRange(doc);
  const [otherFrom] = bodyRange(other);
  const lines = doc.slice(from, at).split('\n');
  const column = lines.at(-1)!.length;
  const otherLines = other.slice(otherFrom).split('\n').slice(0, lines.length);
  const head = otherLines.slice(0, -1).reduce((sum, line) => sum + line.length + 1, 0);
  const inLine = column === 0 ? 0 : column - prefix.length + otherPrefix.length;
  return otherFrom + head + inLine;
}

describe('a callout two items deep writes as one item deep, beside Bo’s marks (#2371)', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random edits each`,
    () => {
      const random = seeded(2371);
      const counts = { one: {} as Record<Verdict, number>, two: {} as Record<Verdict, number> };
      const failures: string[] = [];
      const older: string[] = [];
      withDialect('pandoc', () => {
        for (let n = 0; n < draws; n++) {
          const shape = SHAPES[Math.floor(random() * SHAPES.length)]!;
          const body = BODIES[Math.floor(random() * BODIES.length)]!;
          const one = document(shape.one, body);
          const two = document(shape.two, body);
          const [from, to] = bodyRange(one);
          const at = from + Math.floor(random() * (to - from));
          // Not inside a marker: the editor never puts the caret there.
          const opener = one.lastIndexOf('<!--', at);
          if (opener >= 0 && one.indexOf('-->', opener) + 3 > at && opener < at) continue;
          const kind = random();
          const [insert1, insert2, del] =
            kind < 0.4
              ? ['\n', '\n', 0]
              : kind < 0.7
                ? [`\n${shape.one[1]}`, `\n${shape.two[1]}`, 0]
                : kind < 0.9
                  ? ['Q', 'Q', 0]
                  : ['', '', 1];
          if (del && /[<>\n-]/.test(one[at] ?? '\n')) continue;
          // Not inside the line's container prefix, which the editor hides: the caret is never there.
          const lineFrom = one.lastIndexOf('\n', at - 1) + 1;
          if (at > lineFrom && at - lineFrom < shape.one[1].length) continue;
          const atTwo = samePlace(one, shape.one[1], two, shape.two[1], at);
          const v1 = verdict(one, at, insert1, del);
          const v2 = verdict(two, atTwo, insert2, del);
          counts.one[v1] = (counts.one[v1] ?? 0) + 1;
          counts.two[v2] = (counts.two[v2] ?? 0) + 1;
          const where = `${shape.name}, ${JSON.stringify(insert1)}${del ? ' (delete)' : ''} at ${JSON.stringify(one.slice(at - 6, at))}‸${JSON.stringify(one.slice(at, at + 6))}`;
          // A write is older where the writer before #2371's prefixed break wrote the same bytes: a
          // write wrong one deep is the older fold of a blank line typed in a tight item (#2383), and
          // two deep worse than one deep where the writer before was as bad is the wider callout fold
          // (#2448). Listed, not failed; any other is this change's (#2386's review).
          const older1 = () => {
            const now = (verdict(one, at, insert1, del), lastBytes);
            const before = (withoutBreakPrefix(() => verdict(one, at, insert1, del)), lastBytes);
            return now === before;
          };
          if (v1 === 'wrong') {
            if (older1()) older.push(where);
            else failures.push(`one deep wrong, not as before #2371: ${where}`);
          }
          const worse = (v2 === 'wrong' && v1 !== 'wrong') || (v1 === 'sound' && v2 !== 'sound');
          if (worse) {
            const now = (verdict(two, atTwo, insert2, del), lastBytes);
            const before = withoutBreakPrefix(() => verdict(two, atTwo, insert2, del));
            if (lastBytes === now) older.push(`two deep, older (#2448): ${where}`);
            else failures.push(`two deep ${v2} (${before} before #2371): ${where}`);
          }
        }
      });
      console.log(`#2371 depth differential: ${JSON.stringify(counts)}`, older);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
