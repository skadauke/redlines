// A reference-style picture in the Word file (#1849): `![alt][label]` takes the address of its
// label's definition, as micromark reads it, and is drawn as the inline picture is, not written as
// the `[Image: alt]` placeholder of a picture with no file.

import { describe, expect, it } from 'vitest';
import { partText, readParts } from '../shared/zip.ts';
import { exportDocx } from './build.ts';

/** A PNG's bytes, of a size: the header alone, which is all the export reads of it. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const files: Record<string, Uint8Array> = {
  'picture.png': png(400, 200),
  'other.png': png(200, 100),
};

/** The pictures the Word file draws, and the placeholders it writes for those it can't. */
async function drawn(text: string): Promise<{ drawings: number; placeholders: string[] }> {
  const asked: string[] = [];
  const bytes = await exportDocx(text, {
    images: (src) => {
      asked.push(src);
      return files[src];
    },
  });
  const document = partText(readParts(bytes), 'word/document.xml') ?? '';
  return {
    drawings: (document.match(/<w:drawing>/g) ?? []).length,
    placeholders: [...document.matchAll(/\[Image: ([^\]]*)\]/g)].map((m) => m[1]!),
  };
}

describe('a reference-style picture in the Word file (#1849)', () => {
  it('is drawn from its definition, in every form micromark reads', async () => {
    for (const doc of [
      '![a picture][pic]\n\n[pic]: picture.png\n',
      '![a picture][PIC]\n\n[pic]: <picture.png> "A title"\n',
      '![pic][]\n\n[pic]: picture.png\n',
      '![pic]\n\n[pic]: picture.png\n',
      '[pic]: picture.png\n\nWords ![a picture][pic] more.\n',
      '![a picture][a   b]\n\n[A B]: picture.png\n',
    ]) {
      expect(await drawn(doc), doc).toEqual({ drawings: 1, placeholders: [] });
    }
  });

  it('takes the first definition of its label, and two pictures may share one', async () => {
    expect(
      await drawn('![a][pic] and ![b][pic]\n\n[pic]: picture.png\n[pic]: missing.png\n'),
    ).toEqual({ drawings: 2, placeholders: [] });
  });

  it('is the text it reads as where nothing defines its label', async () => {
    const { drawings, placeholders } = await drawn('![a picture][pic]\n\n[other]: other.png\n');
    expect(drawings).toBe(0);
    expect(placeholders).toEqual([]);
  });
});
