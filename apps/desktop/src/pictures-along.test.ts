import { describe, expect, it } from 'vitest';
import { carriedText, localPictureLinks } from './pictures-along.ts';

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
