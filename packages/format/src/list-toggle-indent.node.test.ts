import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { withoutNarrowerMove } from './format-blocks.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { readHtml } from './micromark-read.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, bo, context } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

/**
 * A list item toggled between Numbered and Bulleted, one to six times (#2477), with the Epic's write
 * (a narrower marker leaves the lines under the item where they are) and with this one (it moves
 * them back out with its text). The differential: no toggle that the Epic writes soundly is written
 * otherwise than soundly here. Sound: Track Changes off, the file reads as before with the item's
 * list of the other type; on, accepting reads so too, and rejecting gives the file back.
 */

const WORDS = ['wick', 'lamp', 'harbor', 'oil', 'glass', 'tide'];

function listDocument(random: () => number): string {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const word = () => pick(WORDS);
  const marker = pick(['- ', '1. ', '10. ', '* ']);
  const column = marker.length;
  const pad = (n: number) => ' '.repeat(n);
  const lines = [`${marker}a ${word()}`];
  const under = 1 + Math.floor(random() * 3);
  for (let i = 0; i < under; i++) {
    const indent = column + (random() < 0.2 ? 1 : 0);
    switch (pick(['sub', 'sub', 'deep', 'para', 'fence', 'quote', 'lazy'])) {
      case 'sub':
        lines.push(`${pad(indent)}- ${word()}`);
        break;
      case 'deep':
        lines.push(`${pad(indent)}- ${word()}`, `${pad(indent + 2)}- ${word()}`);
        break;
      case 'para':
        lines.push('', `${pad(indent)}${word()} ${word()}`);
        break;
      case 'fence':
        lines.push(`${pad(indent)}\`\`\``, `${pad(indent)}${word()}`, `${pad(indent)}\`\`\``);
        break;
      case 'quote':
        lines.push(`${pad(indent)}> ${word()}`);
        break;
      default:
        lines.push(word());
    }
  }
  if (random() < 0.4) lines.push(`${marker}${word()}`);
  if (random() < 0.3) lines.push('', `${word()} ${word()}`);
  const eol = random() < 0.2 ? '\r\n' : '\n';
  return `${lines.join(eol)}${eol}`;
}

/** The reading of a file, with every list read as one kind: a toggle changes only the kind. */
const reading = (text: string) =>
  readHtml(text)
    .replace(/<ol(?: start="\d+")?>/g, '<ul>')
    .replace(/<\/ol>/g, '</ul>')
    .replace(/<input[^>]*>\s*/g, '');

const at = (text: string) => {
  const i = text.indexOf('a ');
  return { from: i, to: i };
};

type Step = { text: string; sound: boolean } | undefined;

function toggle(text: string, to: BlockType, tracked: boolean): Step {
  try {
    if (!tracked) {
      const after = applyChanges(
        text,
        untrackedFormat(text, at(text), { kind: 'block', to }, { author: ada }),
      );
      return {
        text: after,
        sound: parse(after).warnings.length === 0 && reading(after) === reading(text),
      };
    }
    const written = applyChanges(
      text,
      trackedFormat(text, at(text), { kind: 'block', to }, context(ada, ['m2bd', 'n8fx', 'p7qd']))
        .changes,
    );
    const accepted = applyChanges(written, acceptAll(written));
    const rejected = applyChanges(written, rejectAll(written));
    const sound =
      parse(written).warnings.length === 0 &&
      reading(accepted) === reading(text) &&
      rejected.trimEnd() === text.trimEnd();
    // The next toggle starts from the accepted file, as a person who decides each one would.
    return { text: accepted, sound };
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return undefined;
  }
}

/** The edit distance of two texts, in characters (Levenshtein). */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length]!;
}

describe('a list item toggled between Numbered and Bulleted, at the Epic and now (#2477)', () => {
  it(
    'is sound now wherever the Epic was, toggle by toggle, and drifts no further in',
    () => {
      const tally = {
        draws: 0,
        steps: 0,
        worse: 0,
        better: 0,
        epicDrift: 0,
        drift: 0,
        epicWalks: 0,
        walks: 0,
      };
      const worse: string[] = [];
      const walked: string[] = [];
      const farther: string[] = [];
      for (let seed = 1; seed <= fuzzCount(40); seed++) {
        const doc = listDocument(seeded(seed * 53 + 11));
        for (const tracked of [false, true]) {
          tally.draws++;
          let base: string | undefined = doc;
          let head: string | undefined = doc;
          const seenBase: (string | null)[] = [];
          const seenHead: (string | null)[] = [];
          for (let n = 1; n <= 6; n++) {
            const to: BlockType =
              n % 2 === 1 ? (doc.startsWith('1') ? 'ul' : 'ol') : doc.startsWith('1') ? 'ol' : 'ul';
            const b: Step =
              base === undefined
                ? undefined
                : withoutNarrowerMove(() => toggle(base!, to, tracked));
            const h: Step = head === undefined ? undefined : toggle(head, to, tracked);
            tally.steps++;
            const bOk = b?.sound === true;
            const hOk = h?.sound === true;
            if (bOk && !hOk) {
              tally.worse++;
              worse.push(
                `seed ${seed} ${tracked ? 'on' : 'off'} toggle ${n}: ${JSON.stringify(doc)}`,
              );
            }
            if (!bOk && hOk) tally.better++;
            base = b?.text;
            head = h?.text;
            seenBase.push(base ?? null);
            seenHead.push(head ?? null);
          }
          // After six toggles (an even number), the file is where it started.
          if (base !== undefined && base.trimEnd() !== doc.trimEnd()) tally.epicDrift++;
          if (head !== undefined && head.trimEnd() !== doc.trimEnd()) tally.drift++;
          // Walking: the file still moves after the second round trip, its runs of blank lines read
          // as one (a tracked replacement that ends in a fence leaves one more line break when it is
          // accepted, as at the Epic). A file that settles after the first is not walking.
          const walking = (seen: (string | null)[]) => {
            if (seen.includes(null)) return false;
            const flat = seen.map((one) => one!.replace(/(\r?\n){3,}/g, '$1$1').trimEnd());
            return flat[2] !== flat[4] || flat[3] !== flat[5];
          };
          const epicWalks = walking(seenBase);
          if (epicWalks) tally.epicWalks++;
          if (walking(seenHead)) {
            tally.walks++;
            // Only where the Epic walks too: a tracked narrower toggle that no write can move the
            // lines in (a fence that ends them, a bulleted list right after) is written as before.
            if (!epicWalks)
              walked.push(`seed ${seed} ${tracked ? 'on' : 'off'}: ${JSON.stringify(doc)}`);
          }
          // Bytes, not classes: the sixth file is no further from the first than the Epic's.
          if (
            base !== undefined &&
            head !== undefined &&
            distance(head.trimEnd(), doc.trimEnd()) > distance(base.trimEnd(), doc.trimEnd())
          )
            farther.push(`seed ${seed} ${tracked ? 'on' : 'off'}: ${JSON.stringify(doc)}`);
          const dump = process.env['REDLINES_DRIFT'];
          if (dump && (base?.trimEnd() !== doc.trimEnd() || head?.trimEnd() !== doc.trimEnd()))
            appendFileSync(dump, `${JSON.stringify({ seed, tracked, doc, seenBase, seenHead })}\n`);
        }
      }
      expect(worse, 'sound → anything else').toEqual([]);
      expect(
        walked,
        'a sublist that walks in with each round trip, where the Epic does not',
      ).toEqual([]);
      expect(farther, 'further from the first file than at the Epic').toEqual([]);
      expect(tally.drift, 'files not given back after six toggles').toBeLessThanOrEqual(
        tally.epicDrift,
      );
      const out = process.env['REDLINES_TALLY'];
      if (out) appendFileSync(out, `${JSON.stringify(tally)}\n`);
    },
    fuzzTimeout(600_000, 40),
  );
});

type Class = 'sound' | 'wrong' | 'fold' | 'refused';

/** One tracked toggle of `doc`, Ada's, classed against Bo's mark `k3x9`: `fold` where accepting
 * Ada's change decides his, or his mark is gone or in a payload. */
function classOf(doc: string, to: BlockType): { cls: Class; text: string } {
  let written: string;
  try {
    written = applyChanges(
      doc,
      trackedFormat(doc, at(doc), { kind: 'block', to }, context(ada, ['m2bd', 'n8fx', 'p7qd']))
        .changes,
    );
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return { cls: 'refused', text: error.message };
  }
  const read = parse(written);
  const bos = read.marks.some((mark) => mark.id === 'k3x9');
  const inPayload = payloadMarksOf(read).some((found) => found.mark.id === 'k3x9');
  let accepted = written;
  for (const mark of read.marks) {
    if (mark.id === 'k3x9' || !parse(accepted).marks.some((m) => m.id === mark.id)) continue;
    accepted = applyChanges(accepted, accept(accepted, mark.id));
  }
  if (!bos || inPayload || !parse(accepted).marks.some((mark) => mark.id === 'k3x9')) {
    return { cls: 'fold', text: written };
  }
  let rejected = written;
  for (const mark of read.marks) {
    if (mark.id === 'k3x9' || !parse(rejected).marks.some((m) => m.id === mark.id)) continue;
    rejected = applyChanges(rejected, reject(rejected, mark.id));
  }
  const sound =
    read.warnings.length === 0 &&
    reading(applyChanges(written, acceptAll(written))) ===
      reading(applyChanges(doc, acceptAll(doc))) &&
    rejected.trimEnd() === doc.trimEnd();
  return { cls: sound ? 'sound' : 'wrong', text: written };
}

describe("another person's mark under the item, at the Epic and now (#2480's review)", () => {
  it(
    'never folds his mark where the Epic kept it, nor refuses where the Epic wrote',
    () => {
      const tally: Record<string, number> = {};
      const bad: string[] = [];
      for (let seed = 1; seed <= fuzzCount(40); seed++) {
        const random = seeded(seed * 71 + 5);
        const plain = listDocument(random);
        // Bo's insertion before a word of a line under the item.
        const eol = plain.includes('\r\n') ? '\r\n' : '\n';
        const lines = plain.split(eol);
        const under = lines.slice(1).findIndex((line) => /\w/.test(line));
        if (under < 0) continue;
        const line = lines[under + 1]!;
        const offset = lines.slice(0, under + 1).join(eol).length + eol.length;
        const word = /[a-z]+/.exec(line);
        if (!word) continue;
        const where = offset + word.index;
        let doc: string;
        try {
          doc = applyChanges(
            plain,
            trackedEdit(plain, { from: where, to: where, insert: 'new ' }, context(bo, ['k3x9'])),
          );
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          continue;
        }
        if (!parse(doc).marks.some((mark) => mark.id === 'k3x9')) continue;
        const to: BlockType = /^\s*\d/.test(doc) ? 'ul' : 'ol';
        const base = withoutNarrowerMove(() => classOf(doc, to));
        const head = classOf(doc, to);
        const pair = `${base.cls}→${head.cls}`;
        tally[pair] = (tally[pair] ?? 0) + 1;
        const label = `seed ${seed} ${pair}: ${JSON.stringify(doc)}`;
        if (base.cls === 'sound' && head.cls !== 'sound') bad.push(label);
        if (head.cls === 'fold' && base.cls !== 'fold') bad.push(label);
        if (head.cls === 'refused' && base.cls !== 'refused') bad.push(label);
      }
      expect(bad, 'sound → else, → fold, or a new refusal').toEqual([]);
      const out = process.env['REDLINES_TALLY'];
      if (out) appendFileSync(out, `${JSON.stringify(tally)}\n`);
    },
    fuzzTimeout(600_000, 40),
  );
});
