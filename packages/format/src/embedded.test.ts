import { describe, expect, it } from 'vitest';
import {
  embeddedPictures,
  expandStandIns,
  hideEmbedded,
  standInOf,
  withoutEmbedded,
} from './embedded.ts';

/** A base64 payload of `bytes` bytes that is not all one letter. */
function payload(bytes: number, seed = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const length = Math.ceil((bytes * 4) / 3);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[(i * 7 + seed * 13 + (i >> 3)) % 64];
  return out;
}

const PNG = `data:image/png;base64,${payload(96_000)}`;
const OTHER = `data:image/png;base64,${payload(96_000, 5)}`;

describe('pictures embedded as data: addresses (#1622)', () => {
  it('are found where a picture or a link holds one', () => {
    const doc = [
      `A ![logo](${PNG}) in a line.`,
      `<img src="${OTHER}" alt="x"> and [a link](<${PNG}>)`,
      `[ref]: ${OTHER}`,
    ].join('\n');
    const found = embeddedPictures(doc);
    expect(found).toHaveLength(4);
    expect(found.map((p) => doc.slice(p.from, p.to))).toEqual([PNG, OTHER, PNG, OTHER]);
    // From `data:` to the end of the base64, which is where `)` or `"` or `>` or the line ends.
    expect(doc.slice(found[0]!.to, found[0]!.to + 1)).toBe(')');
    expect(doc.slice(found[1]!.to, found[1]!.to + 1)).toBe('"');
  });

  it('are the whole destination, the head and the base64 with its padding', () => {
    const doc = 'x ![](data:image/gif;base64,R0lGODlhAQABAAAAACw=) y';
    const [picture] = embeddedPictures(doc);
    expect(doc.slice(picture!.from, picture!.to)).toBe(
      'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    );
    expect(picture!.head).toBe('data:image/gif;base64,');
    expect(picture!.bytes).toBe(14);
  });

  it('are not found in words that end in data, in other kinds of data: addresses, or in a head with no base64', () => {
    const doc = [
      'metadata:image/png;base64,AAAAAAAAAAAA',
      '![](data:text/plain,hello%20there)',
      '`data:image/png;charset=utf-8,abc`',
      'the data: URI form is data:[<mediatype>][;base64],<data>',
    ].join('\n');
    expect(embeddedPictures(doc)).toEqual([]);
  });

  it('take media types with parameters, and none', () => {
    const doc =
      '![](data:image/svg+xml;charset=utf-8;base64,PHN2Zz48L3N2Zz4=) ![](data:;base64,AAAA)';
    const found = embeddedPictures(doc);
    expect(found.map((p) => p.head)).toEqual([
      'data:image/svg+xml;charset=utf-8;base64,',
      'data:;base64,',
    ]);
  });

  it('can be taken out of a text, for what counts the words and the characters', () => {
    const doc = `One ![the logo](${PNG}) two\nthree ![](${OTHER}) four\n`;
    expect(withoutEmbedded(doc)).toBe('One ![the logo]() two\nthree ![]() four\n');
    // Nothing to take out: the same text, and no copy of a long one.
    expect(withoutEmbedded('plain text')).toBe('plain text');
  });

  it('are shown as a short stand-in: the head, the size, and a mark of the bytes', () => {
    const doc = `A ![logo](${PNG}) b`;
    const shown = hideEmbedded(doc);
    expect(shown).toMatch(/^A !\[logo\]\(data:image\/png;base64,…\(96 KB #[0-9a-f]{6}\)\) b$/);
    expect(shown.length).toBeLessThan(80);
    const [picture] = embeddedPictures(doc);
    expect(standInOf(doc, picture!)).toBe(
      shown.slice(shown.indexOf('data:'), shown.indexOf(') b')),
    );
  });

  it('are told apart by what they hold, not only by their size', () => {
    const doc = `![](${PNG}) ![](${OTHER}) ![](${PNG})`;
    const shown = hideEmbedded(doc);
    const stands = shown.match(/data:image\/png;base64,…\(96 KB #[0-9a-f]{6}\)/g)!;
    expect(stands).toHaveLength(3);
    expect(stands[0]).not.toBe(stands[1]);
    expect(stands[0]).toBe(stands[2]);
  });

  it('say their size as people read it', () => {
    const size = (bytes: number) =>
      /\(([\d.]+ [A-Z]+) #/.exec(hideEmbedded(`![](data:image/png;base64,${payload(bytes)})`))?.[1];
    expect(size(812)).toBe('812 B');
    expect(size(34_000)).toBe('34 KB');
    expect(size(1_500_000)).toBe('1.5 MB');
  });

  it('come back from their stand-ins in text that an agent wrote, so that an edit keeps the picture', () => {
    const doc = `Before ![](${PNG}) after.\nAnd ![](${OTHER}).\n`;
    const shown = hideEmbedded(doc);
    expect(expandStandIns(shown, doc)).toEqual({ text: doc });
    // A piece of it, as an edit passes it.
    const piece = shown.slice(shown.indexOf('![](data'), shown.indexOf(' after'));
    expect(expandStandIns(piece, doc)).toEqual({ text: `![](${PNG})` });
    // Text with no stand-in is itself, and no copy is made.
    expect(expandStandIns('no pictures here', doc)).toEqual({ text: 'no pictures here' });
  });

  it('are given back by a stand-in that the document does not hold, or one that was changed, as a problem', () => {
    const doc = `A ![](${PNG}) b`;
    const shown = hideEmbedded(doc);
    const elsewhere = hideEmbedded(`![](${OTHER})`);
    const missing = expandStandIns(elsewhere, doc);
    expect(missing).toHaveProperty('error');
    expect((missing as { error: string }).error).toContain('not in this document');
    // A stand-in that says another media type than the picture has is not that picture's.
    const changed = shown.replace('image/png', 'image/jpeg');
    expect(expandStandIns(changed, doc)).toHaveProperty('error');
    // Not the problem's text: what the agent wrote isn't repeated in full.
    expect((missing as { error: string }).error.length).toBeLessThan(300);
  });
});
