// An edit made inside another person's pending insertion or replacement whose fine write takes
// their change into the author's old text (#2472): the first word of a line deleted in front of
// their closer, where the rest of the line would start with the closer, an HTML block. Accepting
// the author's change would accept theirs. It is written as a deletion of the line break and the
// word inside their text, and the author's own line break after their closer; where that doesn't
// read as the newest view, it is refused with words that name whose changes it would take, and
// their ids, which the editor asks to accept first. It is never written as a fold.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, acceptMarks, reject, rejectAll, rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound, readAs, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits, withoutAskAround } from './track.ts';
import { suggestionOf } from './suggestion.ts';
import { newestView } from './views.ts';

/** [shape, body, what deleting `bee` writes after the line's break inside Cy's text] */
const SHAPES: [string, string, string][] = [
  [
    'an item, their insertion',
    '- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n- third\n',
    '- a <!--ins n8fx-->is<!--del k3x7 \\n- bee--><!--/n8fx--><!--split k3x8-->\n-  cat\n- third\n',
  ],
  [
    'an item, their replacement',
    '- a <!--sub n8fx was-->is\n- bee<!--/n8fx--> cat\n- third\n',
    '- a <!--sub n8fx was-->is<!--del k3x7 \\n- bee--><!--/n8fx--><!--split k3x8-->\n-  cat\n- third\n',
  ],
  [
    'a paragraph, their insertion',
    'a <!--ins n8fx-->is\n\nbee<!--/n8fx--> cat\n',
    'a <!--ins n8fx-->is<!--del k3x7 \\n\\nbee--><!--/n8fx--><!--split k3x8-->\n\n cat\n',
  ],
  [
    'a paragraph, their replacement',
    'a <!--sub n8fx was-->is\n\nbee<!--/n8fx--> cat\n',
    'a <!--sub n8fx was-->is<!--del k3x7 \\n\\nbee--><!--/n8fx--><!--split k3x8-->\n\n cat\n',
  ],
  [
    'a quote',
    '> a <!--ins n8fx-->is\n>\n> bee<!--/n8fx--> cat\n',
    '> a <!--ins n8fx-->is<!--del k3x7 \\n>\\n> bee--><!--/n8fx--><!--split k3x8-->\n>\n>  cat\n',
  ],
  [
    'Dee’s insertion inside Cy’s, both closing after the word',
    '- a <!--ins n8fx-->is <!--ins k3x9-->more\n- bee<!--/k3x9--><!--/n8fx--> cat\n- third\n',
    '- a <!--ins n8fx-->is <!--ins k3x9-->more<!--del k3x7 \\n- bee--><!--/k3x9--><!--/n8fx--><!--split k3x8-->\n-  cat\n- third\n',
  ],
  [
    'Dee’s insertion inside Cy’s, Dee’s closing after the word and Cy’s at the line’s end',
    '- a <!--ins n8fx-->is <!--ins k3x9-->x\n- bee<!--/k3x9--> cat<!--/n8fx-->\n',
    '- a <!--ins n8fx-->is <!--ins k3x9-->x<!--del k3x7 \\n- bee--><!--/k3x9--><!--split k3x8-->\n-  cat<!--/n8fx-->\n',
  ],
  [
    'a nested item',
    '- top\n  - a <!--ins n8fx-->is\n  - bee<!--/n8fx--> cat\n',
    '- top\n  - a <!--ins n8fx-->is<!--del k3x7 \\n  - bee--><!--/n8fx--><!--split k3x8-->\n  -  cat\n',
  ],
  [
    'a task item',
    '- [ ] a <!--ins n8fx-->is\n- [ ] bee<!--/n8fx--> cat\n',
    '- [ ] a <!--ins n8fx-->is<!--del k3x7 \\n- [ ] bee--><!--/n8fx--><!--split k3x8-->\n- [ ]  cat\n',
  ],
  [
    'their insertion over three lines',
    '- a <!--ins n8fx-->is\n- mid\n- bee<!--/n8fx--> cat\n',
    '- a <!--ins n8fx-->is\n- mid<!--del k3x7 \\n- bee--><!--/n8fx--><!--split k3x8-->\n-  cat\n',
  ],
  [
    'an item, their closer a space later',
    '- a <!--ins n8fx-->is\n- bee <!--/n8fx-->cat\n',
    '- a <!--ins n8fx-->is<!--del k3x7 \\n- bee--> <!--/n8fx--><!--split k3x8-->\n- cat\n',
  ],
];

/** Where the narrower write doesn't hold: [shape, body, the refusal, the ids it names]. */
const ASKED: [string, string, string, string[]][] = [
  [
    'Dee’s highlight between the word and Cy’s closer on a soft line',
    'a <!--ins n8fx-->is\nbee <!--hl k3x9-->x<!--/k3x9--> cat<!--/n8fx-->\n',
    'Tracking this change would take cy’s pending change into yours.',
    ['n8fx'],
  ],
  [
    'Dee’s insertion inside Cy’s on a soft line, a highlight between the word and their closers',
    'a <!--ins n8fx-->is <!--ins k3x9-->x\nbee <!--hl q7hl-->y<!--/q7hl--> cat<!--/k3x9--><!--/n8fx-->\n',
    'Tracking this change would take cy’s and dee’s pending changes into yours.',
    ['n8fx', 'k3x9'],
  ],
  [
    'Dee’s insertion between, and another of hers after theirs in the paragraph, named nowhere',
    'a <!--ins n8fx-->is\nbee <!--ins k3x9-->x<!--/k3x9--> cat<!--/n8fx--> <!--ins q7hl-->dee<!--/q7hl-->\n',
    'Tracking this change would take cy’s pending change into yours.',
    ['n8fx'],
  ],
];

const crlf = (s: string) => s.replaceAll('\n', '\r\n');
const PEOPLE = { n8fx: 'cy', k3x9: 'dee', q7hl: 'dee' } as const;

function write(doc: string, from: number, to: number, insert = ''): string {
  try {
    return applyChanges(
      doc,
      trackedEdits(
        doc,
        [{ from, to, insert }],
        context(bo, ['p2bd', 'g4tz', 'k3x7', 'k3x8', 'k3xa']),
      ).changes,
    );
  } catch (error) {
    if (error instanceof EditError) return `refused: ${error.message}`;
    throw error;
  }
}

/** Rejecting Bo's changes gives the file back; accepting them reads as the newest view with the
 * word deleted (made untracked, the edit would start the line with their closer, and is refused). */
function expectDecisions(doc: string, after: string, word: string) {
  const back = applyChanges(
    after,
    rejectAll(after, (mark) => mark.entry.by === 'bo'),
  );
  expect(bodyOf(back)).toBe(bodyOf(doc));
  const kept = applyChanges(
    after,
    acceptAll(after, (mark) => mark.entry.by === 'bo'),
  );
  expect(readAs(newestView(kept).text)).toBe(readAs(newestView(doc).text.replace(word, '')));
}

/** Bo's two marks are one suggestion: one group in the ledger, and either one's id decides both
 * (`suggestionOf`, as the review bar and the cards decide): alone, the split leaves a line that
 * reads as neither the old text nor the new, and the deletion an item of the word alone. */
function expectOneSuggestion(doc: string, after: string, word: string) {
  const parsed = parse(after);
  const pair = parsed.marks.filter((mark) => mark.entry.by === 'bo');
  expect(pair.map((mark) => mark.kind).toSorted()).toEqual(['del', 'split']);
  expect(pair[0]!.entry.group).toBeDefined();
  expect(pair[1]!.entry.group).toBe(pair[0]!.entry.group);
  for (const mark of pair) {
    const ids = suggestionOf(parsed, mark.id);
    expect(ids.toSorted()).toEqual(pair.map((m) => m.id).toSorted());
    expect(bodyOf(applyChanges(after, rejectMarks(after, ids)))).toBe(bodyOf(doc));
    const kept = applyChanges(after, acceptMarks(after, ids));
    expect(readAs(newestView(kept).text)).toBe(readAs(newestView(doc).text.replace(word, '')));
    // Decided by its id alone, either half decides both, as a move's halves are; the other id is
    // then gone, as any decided mark's is.
    const other = pair.find((m) => m.id !== mark.id)!.id;
    for (const [one, both] of [
      [accept, acceptMarks],
      [reject, rejectMarks],
    ] as const) {
      const decided = applyChanges(after, one(after, mark.id));
      expect(decided).toBe(applyChanges(after, both(after, ids)));
      expect(() => one(decided, other)).toThrow(
        expect.objectContaining({ code: 'unknown-id' }) as Error,
      );
    }
  }
}

/** Not the pair: its halves by two people, or a group with a third mark (a hand-edited file). */
function expectDecidedAlone(after: string) {
  const parsed = parse(after);
  const [del, split] = ['del', 'split'].map((kind) =>
    parsed.marks.find((mark) => mark.entry.by === 'bo' && mark.kind === kind)!,
  );
  const twoPeople = after.replace(`  ${split!.id}: {by: bo,`, `  ${split!.id}: {by: ada,`);
  const group = del!.entry.group!;
  const third = after
    .replace('<!--/n8fx-->', '<!--/n8fx--><!--ins q9zz-->!<!--/q9zz-->')
    .replace(/(\nmarks:(\r?\n))/, `$1  q9zz: {by: bo, at: 2026-10-31T09:30Z, group: ${group}}$2`);
  for (const file of [twoPeople, third]) {
    expect(file).not.toBe(after);
    const left = parse(applyChanges(file, reject(file, del!.id))).marks.map((mark) => mark.id);
    expect(left).toContain(split!.id);
    expect(left).not.toContain(del!.id);
  }
}

describe('deleting the first word of a line in front of another person’s closer (#2472)', () => {
  for (const [shape, body, written] of SHAPES)
    for (const eol of ['LF', 'CRLF'] as const) {
      const conv = eol === 'LF' ? (s: string) => s : crlf;
      const doc = conv(file(body, PEOPLE));
      const at = doc.indexOf('bee');
      it(`${shape}, ${eol}: the break and the word deleted inside their text, a split after it`, () => {
        expect(withoutAskAround(() => write(doc, at, at + 3))).toContain('<!-\\-');
        const after = write(doc, at, at + 3);
        expect(bodyOf(after)).toBe(conv(written));
        expect(
          parse(after).marks.map((mark) => `${mark.id} ${mark.kind} ${mark.entry.by}`),
        ).toEqual(expect.arrayContaining([expect.stringMatching(/^n8fx (?:ins|sub) cy$/)]));
        expectSound(shape, after);
        expectDecisions(doc, after, 'bee');
        expectOneSuggestion(doc, after, 'bee');
        expectDecidedAlone(after);
      });
      it(`${shape}, ${eol}: a letter of the word is written as before`, () => {
        const one = write(doc, at + 1, at + 2);
        expect(one).toBe(withoutAskAround(() => write(doc, at + 1, at + 2)));
        expect(one).not.toContain('<!-\\-');
        expectSound(shape, one);
      });
    }
  for (const [shape, body, refusal, ids] of ASKED)
    it(`${shape}: refused, naming whose changes and their ids`, () => {
      const doc = file(body, PEOPLE);
      const at = doc.indexOf('bee');
      expect(withoutAskAround(() => write(doc, at, at + 3))).toContain('<!-\\-');
      let thrown: unknown;
      try {
        trackedEdits(
          doc,
          [{ from: at, to: at + 3, insert: '' }],
          context(bo, ['p2bd', 'g4tz', 'k3x7', 'k3x8', 'k3xa']),
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(EditError);
      expect((thrown as EditError).message).toBe(refusal);
      expect((thrown as EditError).marks).toEqual(ids);
    });
  it('names the person by their name in the ledger', () => {
    const doc = file('a <!--ins n8fx-->is\nbee <!--hl k3x9-->x<!--/k3x9--> cat<!--/n8fx-->\n', {
      n8fx: 'ada',
      k3x9: 'dee',
    });
    const at = doc.indexOf('bee');
    expect(write(doc, at, at + 3)).toMatch(/take Ada Lovelace’s pending change/);
  });
});

type Verdict = 'sound' | 'fold' | 'asked' | 'other';

function verdict(doc: string, from: number, to: number, insert: string): Verdict {
  let after: string;
  try {
    after = applyChanges(
      doc,
      trackedEdits(
        doc,
        [{ from, to, insert }],
        context(bo, ['p2bd', 'g4tz', 'k3x7', 'k3x8', 'k3xa']),
      ).changes,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'asked';
  }
  const live = new Set(parse(after).marks.map((mark) => mark.id));
  if (
    !parse(doc).marks.every((mark) => live.has(mark.id)) ||
    /<!-\\-(?:ins|sub) /.test(bodyOf(after))
  )
    return 'fold';
  // Sound: it reads as the newest view, and rejecting Bo's changes gives the file back.
  const back = applyChanges(
    after,
    rejectAll(after, (mark) => mark.entry.by === 'bo'),
  );
  return readsAsNewest(after) && bodyOf(back) === bodyOf(doc) ? 'sound' : 'other';
}

/** The random edits' files: the shapes, and the ones whose deletion is still asked about. */
const RANDOM = [...SHAPES.map(([, body]) => body), ...ASKED.map(([, body]) => body)];

describe('edits inside another person’s change, against before #2472', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random edits`,
    () => {
      const random = seeded(2472);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const counts = { before: {} as Record<string, number>, now: {} as Record<string, number> };
      const failures: string[] = [];
      for (let n = 0; n < draws; n++) {
        const body = pick(RANDOM);
        const word = pick(['bee', 'b', 'bee two', 'x1']);
        const conv = random() < 0.3 ? crlf : (t: string) => t;
        const doc = conv(file(body.replace('bee', word), PEOPLE));
        const at = doc.indexOf(word);
        const from = at + Math.floor(random() * (word.length + 1));
        const to = Math.min(at + word.length, from + Math.floor(random() * (word.length + 1)));
        const insert = pick(['', '', 'Z', ' ']);
        if (from === to && insert === '') continue;
        const before = withoutAskAround(() => verdict(doc, from, to, insert));
        const now = verdict(doc, from, to, insert);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} ${from}-${to} ${JSON.stringify(insert)}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if (now === 'asked' && before !== 'fold' && before !== 'asked')
          failures.push(`asked now: ${where}`);
        // Nothing folds now; text typed there is written as before, but where it folded or asked.
        if (now === 'fold') failures.push(`fold now: ${where}`);
        if (insert !== '' && now !== before && before !== 'fold' && before !== 'asked')
          failures.push(`typed text written otherwise: ${where}`);
      }
      console.log(`#2472 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
