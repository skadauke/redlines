import { describe, expect, it, vi } from 'vitest';
import {
  type Along,
  carriedText,
  carryAlong,
  type Carried,
  foundText,
  localPictureLinks,
  missingText,
  outsideCarryText,
  outsideText,
  PICTURES_NOT_CARRIED,
  type Found,
} from './pictures-along.ts';
import type { Notification, NotificationOptions } from './ui/notifications.ts';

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
    expect(carriedText({ relinked: [], copied: 1, refused: [], outside: [] }, 0)).toBe(
      'Copied 1 picture to the new folder.',
    );
    expect(
      carriedText(
        {
          relinked: [{ from: '../a.png', to: 'images/a.png' }],
          copied: 3,
          refused: [],
          outside: [],
        },
        2,
      ),
    ).toBe('Copied 3 pictures to the new folder. 2 links now point to their copies.');
    expect(
      carriedText({ relinked: [], copied: 0, refused: ['“x.png” is too large.'], outside: [] }, 0),
    ).toBe('“x.png” is too large.');
    expect(carriedText({ relinked: [], copied: 0, refused: [], outside: [] }, 0)).toBeNull();
  });
});

describe('the question before pictures from outside the folder go along (#1557)', () => {
  it('names the folder, and says how many, and asks', () => {
    expect(outsideCarryText([{ folder: '~/shared', links: ['../shared/map.png'] }])).toBe(
      'A picture this document links to is outside its folder, in ~/shared. Copy it to the new folder?',
    );
    expect(
      outsideCarryText([{ folder: '~/shared', links: ['../shared/a.png', '../shared/b.png'] }]),
    ).toBe(
      '2 pictures this document links to are outside its folder, in ~/shared. Copy them to the new folder?',
    );
    expect(
      outsideCarryText([
        { folder: '~/shared', links: ['../shared/a.png', '../shared/b.png'] },
        { folder: '~/figures', links: ['../figures/c.png'] },
      ]),
    ).toBe(
      '3 pictures this document links to are outside its folder: 2 in ~/shared and 1 in ~/figures. Copy them to the new folder?',
    );
  });

  it('asks nothing when no picture is outside', () => {
    expect(outsideCarryText([])).toBeNull();
    expect(outsideCarryText([{ folder: '~/shared', links: [] }])).toBeNull();
  });
});

describe('carrying the pictures along with Save As and Move To (#1350, #1557)', () => {
  const none: Carried = { relinked: [], copied: 0, refused: [], outside: [] };

  /** The page, as a test stands in for it: what the app answers, in turn, and what was shown. */
  function page(answers: Carried[], holds = true) {
    const shown: NotificationOptions[] = [];
    const asked: { links: string[]; outside: boolean }[] = [];
    const relinked: Map<string, string>[] = [];
    const along: Along = {
      carry: (links, outside) => {
        asked.push({ links, outside });
        const answer = answers.shift();
        return answer ? Promise.resolve(answer) : Promise.reject(new Error('no answer'));
      },
      relink: (links) => {
        relinked.push(new Map(links));
        return links.size;
      },
      show: (options) => shown.push(options),
      holds: () => holds,
    };
    return { along, shown, asked, relinked };
  }
  /** A notification that remembers what it was told. */
  function card() {
    const setBusy = vi.fn();
    const close = vi.fn();
    return { card: { setBusy, close } as unknown as Notification, setBusy, close };
  }

  it('says what was copied and relinked, and passes by', async () => {
    const { along, shown, relinked } = page([
      {
        ...none,
        copied: 1,
        relinked: [{ from: '../images/a.png', to: 'images/a.png' }],
      },
    ]);
    expect(await carryAlong(along, '/new/plan.md', ['../images/a.png'])).toBe(true);
    expect(relinked).toEqual([new Map([['../images/a.png', 'images/a.png']])]);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      text: 'Copied 1 picture to the new folder. One link now points to its copy.',
      key: 'pictures-along',
      kind: 'news',
    });
    expect(shown[0]?.timeout).toBeGreaterThan(0);
    expect(shown[0]?.action).toBeUndefined();
  });

  it('asks before it copies pictures from outside, with a button, and leaves them where they are', async () => {
    const { along, shown, asked, relinked } = page([
      { ...none, outside: [{ folder: '~/shared', links: ['../shared/map.png'] }] },
    ]);
    expect(await carryAlong(along, '/new/plan.md', ['../shared/map.png', 'a.png'])).toBe(false);
    // Asked of the app once, for every link; nothing was copied or linked anew.
    expect(asked).toEqual([{ links: ['../shared/map.png', 'a.png'], outside: false }]);
    expect(relinked).toEqual([]);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      text: 'A picture this document links to is outside its folder, in ~/shared. Copy it to the new folder?',
      key: 'pictures-along',
      kind: 'ask',
      action: { label: 'Copy' },
    });
    // It stays until it is answered.
    expect(shown[0]?.timeout).toBeUndefined();
  });

  it('says what it copied before it asks about the rest, in one card', async () => {
    const { along, shown } = page([
      {
        ...none,
        copied: 2,
        outside: [{ folder: '~/shared', links: ['../shared/map.png'] }],
      },
    ]);
    await carryAlong(along, '/new/plan.md', ['a.png', 'b.png', '../shared/map.png']);
    expect(shown[0]?.text).toBe(
      'Copied 2 pictures to the new folder. A picture this document links to is outside its folder, in ~/shared. Copy it to the new folder?',
    );
  });

  it('copies them when the button is pressed, and links the copies', async () => {
    const { along, shown, asked, relinked } = page([
      { ...none, outside: [{ folder: '~/shared', links: ['../shared/map.png'] }] },
      { ...none, copied: 1, relinked: [{ from: '../shared/map.png', to: 'images/map.png' }] },
    ]);
    await carryAlong(along, '/new/plan.md', ['../shared/map.png']);
    const { card: button, setBusy, close } = card();
    await vi.waitFor(() => expect(shown).toHaveLength(1));
    shown[0]!.action!.run(button);
    // Busy while the app copies, and then gone.
    expect(setBusy).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(close).toHaveBeenCalled());
    // The second ask names only what the person was asked about, and says it may be copied.
    expect(asked[1]).toEqual({ links: ['../shared/map.png'], outside: true });
    expect(relinked).toEqual([new Map([['../shared/map.png', 'images/map.png']])]);
    expect(shown[1]).toMatchObject({
      text: 'Copied 1 picture to the new folder. One link now points to its copy.',
    });
    // Not asked a second time.
    expect(shown[1]?.action).toBeUndefined();
  });

  it('keeps what it couldn’t copy said, as a warning, until it is read (#1556)', async () => {
    const { along, shown } = page([{ ...none, copied: 1, refused: ['“big.png” is too large.'] }]);
    await carryAlong(along, '/new/plan.md', ['a.png', 'big.png']);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      text: 'Copied 1 picture to the new folder. “big.png” is too large.',
      kind: 'warning',
    });
    expect(shown[0]?.timeout).toBeUndefined();
  });

  it('does nothing to a document that another has taken the place of', async () => {
    const { along, shown, relinked } = page(
      [{ ...none, copied: 1, relinked: [{ from: '../a.png', to: 'images/a.png' }] }],
      false,
    );
    expect(await carryAlong(along, '/new/plan.md', ['../a.png'])).toBe(false);
    expect(relinked).toEqual([]);
    expect(shown).toEqual([]);
  });

  it('says when the pictures couldn’t be copied at all, and has nothing to do with no links', async () => {
    const { along, shown } = page([]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await carryAlong(along, '/new/plan.md', ['a.png'])).toBe(false);
    expect(shown).toEqual([{ text: PICTURES_NOT_CARRIED, key: 'pictures-along', kind: 'warning' }]);
    shown.length = 0;
    expect(await carryAlong(along, '/new/plan.md', [])).toBe(false);
    expect(shown).toEqual([]);
  });
});
