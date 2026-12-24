// A differential of #2406 against the writes before it (`withoutBeforeTheirs`): random lists (`-`,
// `*`, `+`, `1.`, `1)`, numbers that change width, tasks open and done, quoted and nested lists,
// loose ones, items with a continuation paragraph or a sublist, LF and CRLF) in which Bo, Cy and
// Ada have typed, deleted and replaced text at items' starts and elsewhere, as the format writes it
// (an opener alone on its line at a text's start, with a carrier), and Cy has commented on a word.
// Ada's Return (a new item's break, as the editor sends it) goes at random places in any item,
// Track Changes on. A start file that doesn't read as its newest view is drawn again. Each write is
// sound (every other person's mark is a mark of the file still, unescaped; rejecting Ada's changes
// gives the file back; accepting them reads as the key with Track Changes off; and where the file
// read alike in every order, it still does), wrong, or refused. A write sound before is sound now,
// and none is refused now that was written.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { readAs, readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bo, bodyOf, context, everyOrder, exactly, file, thread } from './test-helpers.ts';
import { trackedEdits, withoutBeforeTheirs } from './track.ts';
import { untrackedEdit } from './untracked.ts';
import { newestView } from './views.ts';

type Verdict = 'sound' | 'wrong' | 'refused';

const BULLETS = [
  '- ',
  '* ',
  '+ ',
  '1. ',
  '1) ',
  '9. ',
  '- [ ] ',
  '- [x] ',
  '* [ ] ',
  '> - ',
  '  - ',
];

/** The bullet of the `i`th item: a number counts up, from 9 to 10 and on. */
const bulletAt = (bullet: string, i: number) => bullet.replace(/\d+/, (n) => String(Number(n) + i));

function readsAlike(text: string): boolean {
  if (readAs(bodyOf(text)) !== readAs(newestView(text).text)) return false;
  try {
    const { outcomes, stuck } = everyOrder(text, exactly);
    return stuck.length === 0 && [...outcomes.values()].every((results) => results.size === 1);
  } catch (error) {
    // A decision refused in some order: that order doesn't read alike.
    if (error instanceof EditError) return false;
    throw error;
  }
}

function verdict(doc: string, at: number, insert: string, seed: number): Verdict {
  // Ada's own marks in the start file are hers before the key: decided with Bo's, not with hers.
  const ownBefore = new Set(
    parse(doc)
      .marks.filter((mark) => mark.entry.by === 'ada')
      .map((mark) => mark.id),
  );
  let after: string;
  try {
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at, insert }],
      context(ada, [], {
        random: (
          (draw) => (n: number) =>
            Uint8Array.from({ length: n }, () => draw() * 256)
        )(seeded(seed)),
      }),
    );
    after = applyChanges(doc, changes);
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'refused';
  }
  const others = parse(doc)
    .marks.filter((mark) => mark.entry.by !== 'ada')
    .map((mark) => mark.id);
  const now = new Set(parse(after).marks.map((mark) => mark.id));
  if (others.some((id) => !now.has(id))) return 'wrong';
  if (/<!-\\-/.test(bodyOf(after)) && !/<!-\\-/.test(bodyOf(doc))) return 'wrong';
  try {
    const back = applyChanges(
      after,
      rejectAll(after, (mark) => mark.entry.by === 'ada' && !ownBefore.has(mark.id)),
    );
    if (bodyOf(back).replace(/\r?\n+$/, '') !== bodyOf(doc).replace(/\r?\n+$/, '')) return 'wrong';
    const kept = applyChanges(
      after,
      acceptAll(after, (mark) => mark.entry.by === 'ada' && !ownBefore.has(mark.id)),
    );
    const off = applyChanges(doc, untrackedEdit(doc, { from: at, to: at, insert }, {}));
    if (readAs(newestView(kept).text) !== readAs(newestView(off).text)) return 'wrong';
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return 'wrong';
  }
  if (readsAlike(doc) && !readsAlike(after)) return 'wrong';
  return 'sound';
}

describe('Return at an item’s text beside another person’s marks (#2406), against before', () => {
  const draws = fuzzCount(40);
  it(
    `${draws} random Returns`,
    () => {
      const random = seeded(2406);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const counts = {
        before: {} as Record<string, number>,
        now: {} as Record<string, number>,
        skipped: 0,
      };
      const failures: string[] = [];
      for (let n = 0; n < draws; n++) {
        const bullet = pick(BULLETS);
        const head = bullet.startsWith('  ') ? '- top\n' : '';
        const quote = bullet.startsWith('>') ? '> ' : '';
        const cont = quote + ' '.repeat(bullet.length - quote.length);
        const items = 2 + Math.floor(random() * 3);
        const loose = random() < 0.3;
        const lines = Array.from({ length: items }, (_, i) => {
          let item = `${bulletAt(bullet, i)}w${i}a w${i}b text`;
          const more = random();
          if (more < 0.15) item += `\n${cont}\n${cont}more ${i}`;
          else if (more < 0.3) item += `\n${cont}- sub ${i}`;
          return item;
        });
        const join = loose ? `\n${quote.trimEnd()}\n` : '\n';
        const crlf = random() < 0.3;
        const conv = (t: string) => (crlf ? t.replaceAll('\n', '\r\n') : t);
        let body = conv(`${head}${lines.join(join)}\n`);
        // A comment of Cy's on a word, now and then (its thread in the ledger only then).
        const word = random() < 0.3 ? body.indexOf(`w${Math.floor(random() * items)}b`) : -1;
        if (word >= 0)
          body = `${body.slice(0, word)}<!--cmt c4c4-->${body.slice(word, word + 3)}<!--/c4c4-->${body.slice(word + 3)}`;
        let doc = file(body, {}, word >= 0 ? thread('c4c4', 'cy', 'A note.') : []);
        // Changes typed by Bo, Cy and Ada, as the format writes them: at items' text starts and
        // elsewhere.
        const ids = [...'0123456789ab'].map((c) => `b7c${c}`);
        for (let k = 0; k < 1 + Math.floor(random() * 3); k++) {
          const who = pick([bo, bo, { handle: 'cy', name: 'Cy Diaz' }, ada]);
          const i = Math.floor(random() * items);
          const word = doc.indexOf(`w${i}${pick(['a', 'b'])}`);
          if (word < 0) continue;
          const [from, to, insert] = pick([
            [word, word, 'Z'],
            [word, word + 1, ''],
            [word, word + 1, 'Y'],
            [word + 1, word + 2, 'X'],
          ] as const);
          try {
            doc = applyChanges(
              doc,
              trackedEdits(doc, [{ from, to, insert }], context(who, ids.splice(0, 4))).changes,
            );
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
          }
        }
        if (parse(doc).warnings.length > 0 || !readsAsNewest(doc)) {
          counts.skipped++;
          continue;
        }
        // A place in an item: its text's start, either side of the markers there (and a carrier),
        // or inside its text.
        const starts = [...doc.matchAll(/^.*$/gm)].filter((m) =>
          /^(?:[ \t>]*)(?:[-+*]|\d{1,9}[.)])[ \t]/.test(m[0]),
        );
        const chosen = pick(starts);
        const prefix = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(
          chosen[0],
        )![0];
        const textAt = chosen.index + prefix.length;
        const past = /(?:<!--[^]*?-->)+(?:\r?\n[ \t>]*)?/y;
        past.lastIndex = textAt;
        const behind = past.exec(doc) ? past.lastIndex : textAt;
        const at = pick([textAt, behind, behind + 1, behind + 2]);
        const itemQuote = prefix.startsWith('>') ? '> ' : '';
        const nested = prefix.length - prefix.replace(/^[ \t>]*/, '').length - itemQuote.length;
        const marker = prefix.replace(/^[ \t>]*/, '');
        const insert = conv(`\n${itemQuote}${' '.repeat(Math.max(0, nested))}${marker}`);
        const before = withoutBeforeTheirs(() => verdict(doc, at, insert, n));
        const now = verdict(doc, at, insert, n);
        counts.before[before] = (counts.before[before] ?? 0) + 1;
        counts.now[now] = (counts.now[now] ?? 0) + 1;
        const where = `${JSON.stringify(bodyOf(doc))} at ${at}`;
        if (before === 'sound' && now !== 'sound')
          failures.push(`sound before, ${now} now: ${where}`);
        if (now === 'refused' && before !== 'refused') failures.push(`refused now: ${where}`);
        if (now === 'wrong' && before !== 'wrong')
          failures.push(`${before} before, wrong now: ${where}`);
      }
      console.log(`#2406 differential: ${JSON.stringify(counts)}`);
      expect(failures).toEqual([]);
    },
    fuzzTimeout(120_000, 40),
  );
});
