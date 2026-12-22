// A change on disk written as its writer's tracked changes (#1352), and placed under unsaved edits.

import {
  accept,
  applyChanges,
  EditError,
  newestView,
  parse,
  reject,
  rejectMarks,
  suggestReplace,
  type EditContext,
  type Person,
} from '@redlines/format';
import { readAs, readsAsNewest } from '@redlines/format/oracle';
import { describe, expect, it } from 'vitest';
import { fuzzCount, randomDocument, seeded } from '../../../format/src/random-docs.ts';
import { rebaseAgentEdit } from './agent-rebase.ts';
import { CHANGED_ON_DISK_NAME, outsideChange, placedWhole } from './outside-change.ts';

const TIME = '2026-11-29T10:00Z';
const ada: Person = { handle: 'ada', name: 'Ada Lovelace' };
const claude: Person = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };
const bo: Person = { handle: 'bo', name: 'Bo Chen' };

/** Ids from a fixed source, with no vowels, `y`, `l`, `0` or `1` in what they come to. */
function ids(seed: number) {
  const next = seeded(seed);
  return (n: number) => Uint8Array.from({ length: n }, () => Math.floor(next() * 256));
}

const ctx = (author: Person, seed = 7): EditContext => ({ author, time: TIME, random: ids(seed) });

const suggest = (text: string, old: string, added: string, author: Person, seed = 7) =>
  applyChanges(text, suggestReplace(text, old, added, ctx(author, seed)).changes);

const options = { time: TIME, random: ids(3) };

/** The marks of `text` that `base` doesn't have. */
const newMarks = (base: string, text: string) => {
  const known = new Set(parse(base).marks.map((mark) => mark.id));
  return parse(text).marks.filter((mark) => !known.has(mark.id));
};

describe('outsideChange', () => {
  it('writes a plain edit made elsewhere as a suggestion by “Changed on disk”', () => {
    const base = 'The importer ships in April.\n\nIt reads CSV.\n';
    const disk = 'The importer ships in May.\n\nIt reads CSV and JSON.\n';
    const change = outsideChange(base, disk, options);
    expect(change.writer).toBe(CHANGED_ON_DISK_NAME);
    expect(change.marks).toBe(2);
    expect(newestView(change.text).text).toBe(newestView(disk).text);
    const marks = newMarks(base, change.text);
    expect(marks.map((mark) => mark.entry.by)).toEqual(['unknown', 'unknown']);
    expect(parse(change.text).ledger.people).toEqual([
      { handle: 'unknown', name: 'Changed on disk' },
    ]);
    // Rejecting what came in gives back what was saved, to the word.
    const rejected = applyChanges(
      change.text,
      rejectMarks(
        change.text,
        marks.map((mark) => mark.id),
      ),
    );
    expect(newestView(rejected).text).toBe(newestView(base).text);
    expect(readsAsNewest(change.text)).toBe(true);
  });

  it('takes an agent’s suggestions written with the command line as they are', () => {
    const base = 'The importer ships in April.\n';
    const disk = suggest(base, 'April', 'May', claude);
    const change = outsideChange(base, disk, options);
    expect(change).toEqual({ text: disk, writer: 'Claude', marks: 1, untracked: 0 });
  });

  it('credits the plain part to the agent the new marks name', () => {
    const base = 'The importer ships in April.\n\nIt reads CSV.\n';
    // The agent suggested one change and wrote the other with its own tool.
    const disk = suggest(base, 'April', 'May', claude).replace('CSV', 'CSV and JSON');
    const change = outsideChange(base, disk, options);
    expect(change.writer).toBe('Claude');
    expect(newMarks(base, change.text).map((mark) => mark.entry.by)).toEqual([
      'claude-ada',
      'claude-ada',
    ]);
    expect(newestView(change.text).text).toBe(newestView(disk).text);
  });

  it('credits it to “Changed on disk” when the new marks are a person’s', () => {
    const base = 'The importer ships in April.\n\nIt reads CSV.\n';
    const disk = suggest(base, 'April', 'May', bo).replace('CSV', 'CSV and JSON');
    const change = outsideChange(base, disk, options);
    // The plain part is the change's to name: no one.
    expect(change.writer).toBe(CHANGED_ON_DISK_NAME);
    const by = newMarks(base, change.text).map((mark) => mark.entry.by);
    expect(by.toSorted()).toEqual(['bo', 'unknown']);
  });

  it('tracks a plain edit on a line that has a mark, around the mark', () => {
    const base = suggest('The importer ships in April, they say.\n', 'April', 'May', bo);
    const disk = base.replace('The importer', 'Our importer').replace('they say', 'we hope');
    const change = outsideChange(base, disk, options);
    // Word by word, as an agent's edit is.
    expect(change.marks).toBe(2);
    expect(newestView(change.text).text).toBe('Our importer ships in May, we hope.\n');
    // Bo's suggestion is still his, and still pending.
    expect(parse(change.text).marks.filter((mark) => mark.entry.by === 'bo')).toHaveLength(1);
  });

  it('brings in a decision made elsewhere as it was made', () => {
    const base = suggest('The importer ships in April.\n', 'April', 'May', bo);
    const id = parse(base).marks[0]!.id;
    const disk = applyChanges(base, accept(base, id));
    expect(outsideChange(base, disk, options)).toEqual({
      text: disk,
      writer: CHANGED_ON_DISK_NAME,
      marks: 0,
      untracked: 0,
    });
    const rejected = applyChanges(base, reject(base, id));
    expect(outsideChange(base, rejected, options).text).toBe(rejected);
  });

  it('brings in what the tracked write refuses as it was written, such as front matter', () => {
    const base = '---\ntitle: Plan\n---\n\nThe importer ships in April.\n';
    const disk = '---\ntitle: The plan\n---\n\nThe importer ships in May.\n';
    const change = outsideChange(base, disk, options);
    // The title is in as written; the date is a suggestion.
    expect(change.text.startsWith('---\ntitle: The plan\n---\n')).toBe(true);
    expect(change).toMatchObject({ marks: 1, untracked: 1 });
    expect(newestView(change.text).text).toBe(newestView(disk).text);
  });

  it('brings in a change that leaves a space no view shows as it was written (#1608)', () => {
    // The first word of a heading deleted, its space left behind: no view shows that space, and the
    // tracked write leaves it out (format §3.2), so what it writes is not the file's text to the
    // character, and the file's text is the change. It was written as a substitution of the word
    // by a space, which read as a heading that starts with one.
    const base = '## gamma 42\n\nThe importer ships in April.\n';
    const disk = '##  42\n\nThe importer ships in May.\n';
    const change = outsideChange(base, disk, options);
    expect(change).toMatchObject({ text: disk, marks: 0, untracked: 2 });
    expect(readsAsNewest(change.text)).toBe(true);
    // With the space gone too, it is a suggestion.
    const whole = outsideChange(base, '## 42\n\nThe importer ships in May.\n', options);
    expect(whole).toMatchObject({ marks: 2, untracked: 0 });
    expect(readsAsNewest(whole.text)).toBe(true);
  });

  it('tracks a new paragraph and a paragraph taken out', () => {
    const base = 'One two.\n\nThree four.\n\nFive six.\n';
    const disk = 'One two.\n\nFive six.\n\nSeven eight.\n';
    const change = outsideChange(base, disk, options);
    expect(change.marks).toBeGreaterThanOrEqual(2);
    expect(newestView(change.text).text).toBe(newestView(disk).text);
    expect(readsAsNewest(change.text)).toBe(true);
  });

  it('keeps the file’s CRLF line breaks', () => {
    const base = 'The importer ships in April.\r\n\r\nIt reads CSV.\r\n';
    const disk = 'The importer ships in May.\r\n\r\nIt reads CSV.\r\n';
    const change = outsideChange(base, disk, options);
    expect(change.marks).toBe(1);
    expect(change.text.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('places what came in under unsaved edits, which stay', () => {
    const base = 'The importer ships in April.\n\nIt reads CSV.\n';
    const mine = suggest(base, 'CSV', 'CSV files', ada, 11);
    const disk = base.replace('April', 'May');
    const change = outsideChange(base, disk, options);
    const placed = rebaseAgentEdit(mine, base, change.text);
    expect(placed.dropped).toEqual([]);
    expect(newestView(placed.text).text).toBe(
      'The importer ships in May.\n\nIt reads CSV files.\n',
    );
    const by = parse(placed.text).marks.map((mark) => mark.entry.by);
    expect(by.toSorted()).toEqual(['ada', 'unknown']);
    expect(readsAsNewest(placed.text)).toBe(true);
  });
});

describe('placedWhole', () => {
  const plan = 'It reads CSV files and nothing else.\n';
  const taken = (author: Person, seed: number) =>
    suggest(plan, 'files and nothing else.', 'files.', author, seed);

  it('holds a change placed among other edits', () => {
    const mine = suggest(plan, 'CSV', 'CSV and JSON', ada, 11);
    const incoming = suggest(
      plan,
      'nothing else',
      'more',
      { handle: 'unknown', name: 'Changed on disk' },
      5,
    );
    const placed = rebaseAgentEdit(mine, plan, incoming);
    expect(placed.dropped).toEqual([]);
    expect(placedWhole(mine, plan, incoming, placed.text)).toBe(true);
  });

  it('refuses a marker written inside another’s payload, and a mark that went missing', () => {
    const mine = taken(ada, 11);
    const incoming = taken({ handle: 'unknown', name: 'Changed on disk' }, 5);
    const id = parse(incoming).marks[0]!.id;
    // What the rebase once made of it: the file's deletion inside Ada's.
    const inside = mine.replace(' and nothing else-->', ` <!--del ${id}  and nothing else-->-->`);
    expect(placedWhole(mine, plan, incoming, inside)).toBe(false);
    // Ada's text alone: the file's mark is lost.
    expect(placedWhole(mine, plan, incoming, mine)).toBe(false);
  });
});

/** A word of the body of `text` outside every comment, at random: where it starts and ends. */
function randomWord(
  text: string,
  below: (n: number) => number,
): { from: number; to: number } | null {
  const end = parse(text).ledgerRange?.from ?? text.length;
  const comments: [number, number][] = [];
  for (const match of text.matchAll(/<!--[\s\S]*?-->/g)) {
    comments.push([match.index, match.index + match[0].length]);
  }
  // Front matter, code and other constructs are left to the fixed tests: plain words of prose.
  const words = [...text.slice(0, end).matchAll(/(?<=[ \n])[a-z]{3,}(?=[ .,\n])/g)].filter(
    (match) =>
      !comments.some(([from, to]) => from <= match.index + match[0].length && match.index <= to),
  );
  if (words.length === 0) return null;
  const word = words[below(words.length)]!;
  return { from: word.index, to: word.index + word[0].length };
}

const REPLACEMENTS = ['alpha', 'beta words', '', 'gamma.\n\nDelta'];

/**
 * `text` without its front matter, which micromark, knowing none, reads as Markdown: a `...` closer
 * with the body's first line under it is one paragraph to it, and two to every reader that knows
 * front matter.
 */
const unfronted = (text: string) => text.replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)\n/, '');
const reads = (text: string) => readsAsNewest(unfronted(text));

describe('outsideChange, at random', () => {
  // Random documents with every kind of mark; a few plain edits of their words made elsewhere, and
  // sometimes an agent's suggestion; and unsaved suggestions of Ada's. What comes in reads as the
  // file does, rejecting it gives back what was saved, and placed under Ada's edits it reads as its
  // newest view (micromark) with no more problems than either side had.
  const count = fuzzCount(40);
  for (let seed = 1; seed <= count; seed++) {
    it(`seed ${seed}`, () => {
      const random = seeded(seed * 7907);
      const below = (n: number) => Math.floor(random() * n);
      const base = randomDocument(seeded(seed));
      if (!reads(base)) return;
      let disk = base;
      const agent = below(3) === 0;
      if (agent) {
        const word = randomWord(disk, below);
        if (word) {
          const shown = disk.slice(word.from, word.to);
          try {
            disk = suggest(disk, shown, `${shown}s`, claude, seed);
          } catch {
            // A word that isn't unique in the view: no suggestion.
          }
        }
      }
      // The first word the file's writer edits, as it stands in the saved text, for Ada's edit to
      // overlap now and then.
      let overlap: { from: number; to: number } | null = null;
      for (let n = 1 + below(3); n > 0; n--) {
        const word = randomWord(disk, below);
        if (!word) break;
        if (disk === base) overlap = word;
        const insert = REPLACEMENTS[below(REPLACEMENTS.length)]!;
        // A word deleted goes with its space, or, in every other document, leaves it behind: at
        // the start of a heading's text that space made the word-by-word write read otherwise
        // (#1608).
        const to = insert === '' && disk[word.to] === ' ' && seed % 2 === 1 ? word.to + 1 : word.to;
        disk = disk.slice(0, word.from) + insert + disk.slice(to);
      }
      if (disk === base) return;
      const change = outsideChange(base, disk, { time: TIME, random: ids(seed) });
      const label = `seed ${seed}: ${JSON.stringify(change.text)}`;
      expect(newestView(change.text).text, label).toBe(newestView(disk).text);
      expect(parse(change.text).warnings.length, label).toBeLessThanOrEqual(
        parse(disk).warnings.length,
      );
      if (reads(disk)) expect(reads(change.text), label).toBe(true);
      if (change.text !== disk && !agent && change.untracked === 0) {
        // Only plain edits: rejecting all that came in gives back the text that was saved.
        // (Where a neighbour of another person's must be decided first, the format says so.)
        const fresh = newMarks(base, change.text).map((mark) => mark.id);
        let back: string | null = null;
        try {
          back = applyChanges(change.text, rejectMarks(change.text, fresh));
        } catch (error) {
          if (!(error instanceof EditError && error.code === 'no-legal-placement')) throw error;
        }
        if (back !== null) {
          expect(readAs(unfronted(newestView(back).text)), label).toBe(
            readAs(unfronted(newestView(base).text)),
          );
        }
      }

      // Ada's unsaved edit, a deletion or a replacement, of another word or, half the time, of the
      // word the file's writer edited too; the change on disk placed under it, as the window would.
      const word = overlap && below(2) === 0 ? overlap : randomWord(base, below);
      if (!word) return;
      let mine: string;
      try {
        const shown = base.slice(word.from, word.to);
        mine = suggest(base, shown, below(2) === 0 ? '' : 'mine', ada, seed + 1);
      } catch {
        return;
      }
      const placed = rebaseAgentEdit(mine, base, change.text);
      const problems = (text: string) => parse(text).warnings.length;
      expect(problems(placed.text), label).toBeLessThanOrEqual(
        Math.max(problems(mine), problems(change.text)),
      );
      const merges =
        placed.dropped.length === 0 && placedWhole(mine, base, change.text, placed.text);
      if (!merges) return;
      // What the window takes, it holds whole and sound: no marker inside another (#1620), every
      // new mark of the file's, of its kind, read as its newest view, and rejecting what came in
      // gives back Ada's view.
      const placedLabel = `${label} placed ${JSON.stringify(placed.text)}`;
      expect(
        /<!--(?:(?!-->)[\s\S])*<!--/.test(placed.text.split('<!-- redlines')[0]!),
        placedLabel,
      ).toBe(false);
      const kinds = new Map(parse(placed.text).marks.map((mark) => [mark.id, mark.kind]));
      for (const mark of newMarks(base, change.text)) {
        expect(kinds.get(mark.id), placedLabel).toBe(mark.kind);
      }
      if (reads(mine) && reads(change.text)) expect(reads(placed.text), placedLabel).toBe(true);
      if (change.untracked === 0) {
        const fresh = newMarks(base, change.text)
          .filter((mark) => mark.kind !== 'cmt' && mark.kind !== 'hl')
          .map((mark) => mark.id);
        const back = applyChanges(placed.text, rejectMarks(placed.text, [...new Set(fresh)]));
        expect(newestView(back).text, placedLabel).toBe(newestView(mine).text);
      }
    }, 60_000);
  }
});
