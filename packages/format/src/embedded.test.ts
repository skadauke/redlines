import { describe, expect, it } from 'vitest';
import { suggestReplaceAsOne } from './agent.ts';
import { applyChanges } from './changes.ts';
import { embeddedPictures, hideEmbedded, lighten, standInOf, withoutEmbedded } from './embedded.ts';
import { newestView } from './views.ts';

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

  it('come back from their stand-ins in the text an agent wrote, as the light document has them', () => {
    const doc = `Before ![](${PNG}) after.\nAnd ![](${OTHER}).\n`;
    const light = lighten(doc);
    const shown = hideEmbedded(doc);
    expect(light.lightenText(shown)).toEqual({ text: light.text });
    expect(light.heavy(light.text)).toBe(doc);
    // A piece of it, as an edit passes it.
    const piece = shown.slice(shown.indexOf('![](data'), shown.indexOf(' after'));
    expect(light.heavy((light.lightenText(piece) as { text: string }).text)).toBe(`![](${PNG})`);
    // Text with no stand-in is itself.
    expect(light.lightenText('no pictures here')).toEqual({ text: 'no pictures here' });
  });

  it('are given back by a stand-in that the document does not hold, or one that was changed, as a problem', () => {
    const doc = `A ![](${PNG}) b`;
    const shown = hideEmbedded(doc);
    const elsewhere = hideEmbedded(`![](${OTHER})`);
    const missing = lighten(doc).lightenText(elsewhere);
    expect(missing).toHaveProperty('error');
    expect((missing as { error: string }).error).toContain('not in this document');
    // A stand-in that says another media type than the picture has is not that picture's.
    const changed = shown.replace('image/png', 'image/jpeg');
    expect(lighten(doc).lightenText(changed)).toHaveProperty('error');
    // Not the text of what the agent wrote: it isn't repeated in full.
    expect((missing as { error: string }).error.length).toBeLessThan(300);
  });
});

describe('a document with its pictures made light (#1622)', () => {
  // The same ids for the edit made to the light document and the one made to the document.
  const ctx = {
    author: { handle: 'claude-ada', name: 'Claude' },
    time: '2026-11-05T10:30Z',
    random: (n: number) => Uint8Array.from({ length: n }, (_, i) => i + 3),
  };
  const small = (seed: number) => `data:image/png;base64,${payload(300, seed)}`;
  const A = small(1);
  const B = small(2);
  const doc = `# Plan\n\nA ![A red caret](${A}) in the plan.\n\nAnd ![](${B}) too, and ${A} again.\n`;

  it('has a short base64 in place of each, and the rest as it was', () => {
    const light = lighten(doc);
    expect(light.text).toMatch(
      /^# Plan\n\nA !\[A red caret\]\(data:image\/png;base64,RL[0-9a-f]{6}\) in the plan\.\n\nAnd !\[\]\(data:image\/png;base64,RL[0-9a-f]{6}\) too, and data:image\/png;base64,RL[0-9a-f]{6} again\.\n$/,
    );
    // The same picture, the same short base64; another, another.
    const marks = light.text.match(/RL[0-9a-f]{6}/g)!;
    expect(marks[0]).toBe(marks[2]);
    expect(marks[0]).not.toBe(marks[1]);
    // A document with no picture is itself.
    expect(lighten('# Plan\n').text).toBe('# Plan\n');
  });

  it('takes the stand-ins in an agent’s text as its own short pictures, or says which it cannot', () => {
    const light = lighten(doc);
    const shown = hideEmbedded(doc);
    const line = shown.split('\n')[2]!;
    expect(light.lightenText(line)).toEqual({ text: light.text.split('\n')[2]! });
    const unknown = light.lightenText(hideEmbedded(`![](${small(9)})`));
    expect(unknown).toHaveProperty('error');
    expect((unknown as { error: string }).error).toContain('not in this document');
  });

  it('gives an edit made to it back as an edit to the document, the pictures whole', () => {
    const light = lighten(doc);
    const old = light.lightenText(hideEmbedded(doc).split('\n')[2]!);
    const next = light.lightenText(
      hideEmbedded(doc).split('\n')[2]!.replace('A red caret', 'A red caret, drawn in pen'),
    );
    expect(old).toHaveProperty('text');
    const edit = suggestReplaceAsOne(
      light.text,
      (old as { text: string }).text,
      (next as { text: string }).text,
      ctx,
    );
    const changes = light.toDocument(edit.changes);
    const written = applyChanges(doc, changes);
    // The edit that the document itself would have been given, picture and all: the same file.
    const heavy = suggestReplaceAsOne(
      doc,
      doc.split('\n')[2]!,
      doc.split('\n')[2]!.replace('A red caret', 'A red caret, drawn in pen'),
      ctx,
    );
    expect(written).toBe(applyChanges(doc, heavy.changes));
    expect(written).toContain(`![A red caret, drawn in pen](${A})`);
    expect(written).not.toContain('RL');
  });

  it('widens a change that falls inside a short base64 to the whole of it, so that a picture is given back whole', () => {
    const light = lighten(doc);
    const [first, second] = [...light.text.matchAll(/RL([0-9a-f]{6})/g)];
    // The six digits of the first picture's mark made the second's, keeping the `RL` before them:
    // a change that a diff of characters could make, whose start is inside the short base64.
    const inside = { from: first!.index + 2, to: first!.index + 8, insert: second![1]! };
    const out = applyChanges(doc, light.toDocument([inside]));
    // The first picture is the second now, whole, and nothing else of the document changed.
    expect(out).toBe(doc.replace(A, B));
    // And a change that ends inside one goes on to the end of it: no part of a picture is left,
    // and the letters of the short base64 that the change did not take are text then.
    const ends = { from: first!.index - 3, to: first!.index + 4, insert: 'x' };
    const cut = applyChanges(doc, light.toDocument([ends]));
    const tail = light.text.slice(first!.index + 4, first!.index + 8);
    const at = doc.indexOf(A);
    expect(cut).toBe(`${doc.slice(0, at + 19)}x${tail}${doc.slice(at + A.length)}`);
  });

  it('gives back an edit that takes a picture away, or puts one where another is', () => {
    const light = lighten(doc);
    // Taking the whole picture's line out.
    const first = /data:image\/png;base64,RL[0-9a-f]{6}/.exec(light.text)![0];
    const gone = suggestReplaceAsOne(
      light.text,
      `A ![A red caret](${first}) in the plan.`,
      'Nothing here.',
      ctx,
    );
    const written = applyChanges(doc, light.toDocument(gone.changes));
    expect(newestView(written).text).toContain('Nothing here.');
    expect(newestView(written).text).not.toContain('A red caret');
    // The picture that is left is whole.
    expect(written).toContain(`![](${B})`);
  });
});
