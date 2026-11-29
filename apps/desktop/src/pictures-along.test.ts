import { describe, expect, it } from 'vitest';
import {
  carriedText,
  foundText,
  localPictureLinks,
  missingText,
  outsideText,
  type Found,
} from './pictures-along.ts';

describe('Find Pictures… after a move made elsewhere (#1350)', () => {
  const found = (over: Partial<Found>): Found => ({
    relinked: [],
    copied: 0,
    refused: [],
    found: 0,
    missing: 2,
    stopped: false,
    ambiguous: 0,
    from: [],
    outside: [],
    ...over,
  });

  it('says how many pictures are missing', () => {
    expect(missingText(1)).toBe('1 picture in this document isn’t where its link says.');
    expect(missingText(3)).toBe('3 pictures in this document aren’t where their links say.');
  });

  it('asks before copying what it found outside the project, saying where', () => {
    expect(outsideText([{ folder: '~/old/project', count: 2 }])).toBe(
      'Found 2 in ~/old/project. Copy them here?',
    );
    expect(
      outsideText([
        { folder: '~/a', count: 1 },
        { folder: '~/b', count: 2 },
      ]),
    ).toBe('Found 1 in ~/a and 2 in ~/b. Copy them here?');
    expect(outsideText([])).toBeNull();
  });

  it('says what it found and where, what it copied and relinked, and why some stay missing', () => {
    expect(
      foundText(found({ found: 2, copied: 2, from: [{ folder: '~/old', count: 2 }] }), 0),
    ).toBe('Found 2 pictures in ~/old. Copied 2 beside the document.');
    expect(foundText(found({ found: 1, missing: 3 }), 1)).toBe(
      'Found 1 of 3 pictures. One link now points to it.',
    );
    expect(foundText(found({ ambiguous: 2, stopped: true }), 0)).toBe(
      'Couldn’t find them in the folders this document was in, or in its project. 2 have copies that differ, so they stay missing. It stopped looking before it had looked everywhere.',
    );
  });
});

describe('the pictures that go along with Save As (#1350)', () => {
  it('takes the links that name a file, and leaves web addresses and data alone', () => {
    expect(
      localPictureLinks([
        'images/a.png',
        '../images/b.png',
        '/Users/ada/c.png',
        'https://example.org/d.png',
        '//example.org/e.png',
        'data:image/png;base64,AAAA',
        '#figure',
        '',
      ]),
    ).toEqual(['images/a.png', '../images/b.png', '/Users/ada/c.png']);
  });

  it('says how many were copied and how many links changed, and nothing when nothing was', () => {
    expect(carriedText({ relinked: [], copied: 1, refused: [] }, 0)).toBe(
      'Copied 1 picture to the new folder.',
    );
    expect(
      carriedText(
        { relinked: [{ from: '../a.png', to: 'images/a.png' }], copied: 3, refused: [] },
        2,
      ),
    ).toBe('Copied 3 pictures to the new folder. 2 links now point to their copies.');
    expect(carriedText({ relinked: [], copied: 0, refused: ['“x.png” is too large.'] }, 0)).toBe(
      '“x.png” is too large.',
    );
    expect(carriedText({ relinked: [], copied: 0, refused: [] }, 0)).toBeNull();
  });
});
