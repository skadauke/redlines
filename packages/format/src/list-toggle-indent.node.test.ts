import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { withoutNarrowerMove } from './format-blocks.ts';
import type { BlockType } from './format-ops.ts';
import { trackedFormat, untrackedFormat } from './formatting.ts';
import { readHtml } from './micromark-read.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, context } from './test-helpers.ts';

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
