// What an agent's edit makes of a document with pictures embedded as `data:` addresses (#1622),
// through the light document (`lighten`): random documents, random edits written from their
// stand-ins as a view shows them, and what must hold for every one. `embedded.test.ts` has a few
// edits, as people would write them; these are many, in every place a picture can be.
//
//  - The newest text after an edit is the newest text before it, with `old` replaced by `new`
//    where the agent saw it (a word of the visible text, never the letters of a picture), each
//    stand-in in them given back as the picture it stands for.
//  - Rejecting every change gives the document as it was: no picture was touched.
//  - A comment changes no text, and every picture is whole.

import { describe, expect, it } from 'vitest';
import { commentOnQuote, suggestReplaceAsOne } from './agent.ts';
import { applyChanges } from './changes.ts';
import { embeddedPictures, hideEmbedded, lighten, standInOf } from './embedded.ts';
import { fuzzCount, seeded } from './random-docs.ts';
import type { EditContext } from './types.ts';
import { newestView, originalView } from './views.ts';

const ctx: EditContext = {
  author: { handle: 'claude-ada', name: 'Claude' },
  time: '2026-11-05T10:30Z',
  random: (n) => Uint8Array.from({ length: n }, (_, i) => i + 3),
};

type Random = () => number;

function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

const WORDS = [
  'alpha',
  'beta',
  'gamma',
  'delta',
  'café',
  'éclair',
  'x',
  'q42',
  'a-b',
  'plan',
  'logo',
];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const HEADS = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/svg+xml;charset=utf-8;base64,',
  'data:;base64,',
];

/** A picture's `data:` address, of 12 to 360 letters of base64, with or without padding. */
function address(random: Random): string {
  const letters = (3 + Math.floor(random() * 88)) * 4;
  let body = '';
  for (let i = 0; i < letters; i++) body += ALPHABET[Math.floor(random() * 64)];
  const padding = Math.floor(random() * 3);
  if (padding > 0) body = body.slice(0, letters - padding) + '='.repeat(padding);
  return pick(random, HEADS) + body;
}

function words(random: Random): string {
  return Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(random, WORDS)).join(' ');
}

/** A document of a few paragraphs, some with one of a few pictures in the places one can be. */
function documentWithPictures(random: Random): { doc: string; pool: string[] } {
  const pool = Array.from({ length: 1 + Math.floor(random() * 3) }, () => address(random));
  const lines: string[] = [];
  const count = 2 + Math.floor(random() * 4);
  for (let i = 0; i < count; i++) {
    const at = pick(random, pool);
    const line = pick(random, [
      () => `${words(random)} ![${words(random)}](${at}) ${words(random)}`,
      () => `![${words(random)}](<${at}>) ${words(random)}`,
      () => `${words(random)} <img src="${at}" alt="${words(random)}"> ${words(random)}`,
      () => `[${words(random)}](${at}) ${words(random)}.`,
      () => `${words(random)} ![${words(random)}](${at})`,
      () => `![](${at})`,
      () => `${words(random)}. ${words(random)}`,
      () => `${words(random)} ${at} ${words(random)}`,
    ]);
    lines.push(line());
  }
  return { doc: `${lines.join('\n\n')}\n`, pool };
}

const STAND_IN = /data:[^\s"<>()]*;base64,…\([\d.]+ [KMG]?B #[0-9a-f]{6}\)/;

interface Edit {
  /** What the agent copied from the view, and what it wrote in its place. */
  old: string;
  next: string;
}

/** A span of a line of the view, which is in it once, and a change of it. */
function editOf(random: Random, doc: string, pool: readonly string[]): Edit | undefined {
  const shown = hideEmbedded(newestView(doc).text);
  const line = pick(
    random,
    shown.split('\n').filter((l) => l !== ''),
  );
  // A stand-in is one token, though it has spaces in it: an agent copies it whole.
  const guarded = line.replace(new RegExp(STAND_IN.source, 'g'), (found) =>
    found.replaceAll(' ', '\u0001'),
  );
  const tokens = guarded.split(' ').map((token) => token.replaceAll('\u0001', ' '));
  const from = Math.floor(random() * tokens.length);
  const to = Math.min(tokens.length, from + 1 + Math.floor(random() * 4));
  const span = tokens.slice(from, to);
  const old = span.join(' ');
  if (shown.split(old).length !== 2) return undefined;
  const stood = span.flatMap((token, i) => (STAND_IN.test(token) ? [i] : []));
  const plain = span.flatMap((token, i) => (STAND_IN.test(token) ? [] : [i]));
  const kind = pick(random, ['word', 'append', 'prepend', 'drop', 'dup', 'swap', 'alt']);
  let next: string[] | undefined;
  if (kind === 'word' && plain.length > 0) {
    const i = pick(random, plain);
    next = span.map((token, k) => (k === i ? `${token}ish` : token));
  } else if (kind === 'append') next = [...span, 'extra'];
  else if (kind === 'prepend') next = ['extra', ...span];
  else if (kind === 'drop' && span.length > 1) {
    const i = Math.floor(random() * span.length);
    next = span.filter((_, k) => k !== i);
  } else if (kind === 'dup') next = [...span, ...span];
  else if (kind === 'swap' && stood.length > 0 && pool.length > 1) {
    // Another picture of the document, as its own stand-in.
    const others = embeddedPictures(doc).filter(
      (picture) => !old.includes(standInOf(doc, picture)),
    );
    if (others.length === 0) return undefined;
    const other = standInOf(doc, pick(random, others));
    const i = pick(random, stood);
    next = span.map((token, k) => (k === i ? token.replace(STAND_IN, other) : token));
  } else if (kind === 'alt' && stood.length > 0) {
    const i = pick(random, stood);
    next = span.map((token, k) => (k === i ? token.replace(/^(!?\[)/, '$1Z') : token));
  }
  if (next === undefined) return undefined;
  const written = next.join(' ');
  return written === '' || written === old ? undefined : { old, next: written };
}

/** The pictures of `text`, each as its whole address, in order. */
function pictures(text: string): string[] {
  return embeddedPictures(text).map((picture) => text.slice(picture.from, picture.to));
}

describe('an agent’s edit through the light document, on random documents with pictures (#1622)', () => {
  const runs = fuzzCount(300);

  it('makes the replacement, and a reject of all changes gives the document back', () => {
    let edited = 0;
    let swapped = 0;
    let ambiguous = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed);
      const { doc, pool } = documentWithPictures(random);
      const edit = editOf(random, doc, pool);
      if (!edit) continue;
      const light = lighten(doc);
      const old = light.lightenText(edit.old);
      const next = light.lightenText(edit.next);
      if ('error' in old || 'error' in next)
        throw new Error(`seed ${seed}: a stand-in was not taken`);
      const label = `seed ${seed}: ${JSON.stringify(edit)}`;
      expect(light.heavy(light.text), label).toBe(doc);
      // The edit is made where the agent saw it: in the light text, whose pictures are a few
      // letters. A letter of a picture's base64 is no match, as it is none in the view.
      const lightNewest = newestView(light.text).text;
      if (lightNewest.split(old.text).length !== 2) {
        // Letters that the short base64 of a picture has too, as `fade` can be in `RLfade01`: more
        // matches than the view showed, and the agent is told so, as it is for any text it needs
        // more of to find once.
        ambiguous++;
        continue;
      }
      let made;
      try {
        made = suggestReplaceAsOne(light.text, old.text, next.text, ctx);
      } catch (error) {
        throw new Error(`${label}: ${String(error)}\n${hideEmbedded(doc)}`, { cause: error });
      }
      const out = applyChanges(doc, light.toDocument(made.changes));
      const expected = light.heavy(lightNewest.replace(old.text, () => next.text));
      expect(newestView(out).text, label).toBe(expected);
      expect(originalView(out).text, label).toBe(doc);
      edited++;
      if (pictures(expected).join() !== pictures(newestView(doc).text).join()) swapped++;
    }
    // Enough of the draws were edits, and enough changed the pictures that stand in the text.
    expect(edited).toBeGreaterThan(Math.floor(runs / 4));
    expect(swapped).toBeGreaterThan(0);
    expect(ambiguous).toBeLessThan(edited / 10);
  });

  it('puts a comment on a quotation of text with a stand-in in it, and no picture is touched', () => {
    let commented = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const random = seeded(seed + 100_000);
      const { doc, pool } = documentWithPictures(random);
      const edit = editOf(random, doc, pool);
      if (!edit) continue;
      const light = lighten(doc);
      const quote = light.lightenText(edit.old);
      if ('error' in quote) throw new Error(`seed ${seed}: a stand-in was not taken`);
      const label = `seed ${seed}: ${JSON.stringify(edit.old)}`;
      let made;
      try {
        made = commentOnQuote(light.text, quote.text, 'Why?', ctx);
      } catch (error) {
        throw new Error(`${label}: ${String(error)}\n${hideEmbedded(doc)}`, { cause: error });
      }
      const out = applyChanges(doc, light.toDocument(made.changes));
      expect(out, label).not.toBe(doc);
      expect(newestView(out).text, label).toBe(newestView(doc).text);
      expect(originalView(out).text, label).toBe(doc);
      expect(pictures(newestView(out).text), label).toEqual(pictures(doc));
      commented++;
    }
    expect(commented).toBeGreaterThan(Math.floor(runs / 4));
  });
});
