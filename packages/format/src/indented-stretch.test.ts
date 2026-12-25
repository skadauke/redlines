// The narrowed readings (`stretchOf` for a key's micromark reading, `ordersReadNear` for the orders
// of deciding the marks near a write) read the paragraphs between blank lines, not the file. A
// stretch that starts indented is the rest of a container past a blank line in it: read alone,
// four spaces or a tab make it indented code, where the markers are text, and two spaces can make
// a Return's new paragraph no part of the item. Each is read from its container's own line, however
// far up (#2182, #2204). Each row here states the narrowed reading and the file's, and fails with
// that walk taken out.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { readsAsNewest } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { looseItemsDocument, seeded } from './random-docs.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { ordersReadNear, readsOtherMicromark } from './widen.ts';

const FILLER = Array.from(
  { length: 30 },
  (_, i) => `Filler paragraph ${i} with plain words that pad the file past two kilobytes.`,
).join('\n\n');

/** `snippet` between 2 KB of filler on each side, with Bo's mark k3x9 if it holds one. */
function padded(snippet: string): string {
  const marks: Record<string, string> = snippet.includes('k3x9') ? { k3x9: 'bo' } : {};
  return file(`${FILLER}\n\n${snippet}\n\n${FILLER}`, marks);
}

/** The whole file's reading of the orders: every paragraph from the start, every mark. */
function ordersReadWhole(text: string): ReturnType<typeof ordersReadNear> {
  const end = parse(text).ledgerRange?.from ?? text.length;
  return ordersReadNear(text, 0, end);
}

const IDS = ['p9q8', 'p9q7', 'p9q6', 'p9q5'];

function tracked(text: string, from: number, to: number, insert: string): string {
  return applyChanges(
    text,
    trackedEdits(text, [{ from, to, insert }], context(ada, [...IDS])).changes,
  );
}

describe('the orders near a write, in an indented stretch', () => {
  // Nine spaces under a nested numbered item: read alone, indented code, where Bo's insertion is
  // text and reads otherwise than its newest view. In the file it is the item's paragraph.
  const NINE =
    '1. gamma\n   1. beta\n      1. alpha\n\n         text <!--ins k3x9-->review<!--/k3x9--> plan\n\n2. delta';
  // The same under a tab, and under a nested item's own continuation.
  const TAB = '- gamma\n\n\ttext <!--ins k3x9-->review<!--/k3x9--> plan\n\n- delta';
  const NESTED = '- gamma\n  - beta\n\n    text <!--ins k3x9-->review<!--/k3x9--> plan\n\n- delta';

  for (const [name, snippet] of [
    ['nine spaces under nested numbered items', NINE],
    ['a tab under an item', TAB],
    ['four spaces under a nested item', NESTED],
  ] as const) {
    it(`${name}: alike, as the file reads`, () => {
      const text = padded(snippet);
      const at = text.indexOf('review');
      expect(ordersReadWhole(text)).toBe('alike');
      expect(ordersReadNear(text, at, at)).toBe('alike');
    });
  }

  // The fifth paragraph of a loose item, five blank lines below the item's own line, with Bo's
  // italic in it (#2204): the walk to the container's line has no cap, so the orders are read, and
  // alike, where three blank lines at most gave no reading and a write that needed none was widened.
  it('the fifth paragraph of a loose item: alike, however far up its line is', () => {
    const item = [
      '- item one',
      ...Array.from({ length: 4 }, (_, i) => `  mid para ${i}`),
      '  last para with <!--fmt k3x9 +italic-->*em*<!--/k3x9--> more words',
    ].join('\n\n');
    const text = padded(item);
    const at = text.indexOf('*em*');
    expect(ordersReadWhole(text)).toBe('alike');
    expect(ordersReadNear(text, at, at)).toBe('alike');
  });

  // The review's case (#2204): Ada types `x` over the space before Bo's italic in that fifth
  // paragraph, or presses Return right before his italic. The fine form is written, and Bo's change stays his own,
  // where the capped walk gave no reading, the write was widened to a replacement of the
  // paragraph, and his italic was text in its old side.
  for (const [what, insert, from, over] of [
    ['a letter over the space before', 'x', ' <!--fmt k3x9', 1],
    ['Return right before', '\n\n', '<!--fmt k3x9', 0],
  ] as const) {
    it(`the fifth paragraph of a loose item, ${what} Bo's italic: his change stays his`, () => {
      const item = [
        '- item one',
        ...Array.from({ length: 4 }, (_, i) => `  mid para ${i}`),
        '  last para with <!--fmt k3x9 +italic-->*em*<!--/k3x9--> more words',
      ].join('\n\n');
      const text = padded(item);
      const at = text.indexOf(from);
      const after = tracked(text, at, at + over, insert);
      const parsed = parse(after);
      expect(parsed.marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
      expect(payloadMarksOf(parsed)).toEqual([]);
    });
  }

  // Two blank lines between a paragraph and an indented line under it: the walk up to the
  // container's line passes over both and ends (it once came back to where it began, and never
  // ended).
  it('two blank lines above an indented line: read, and the walk ends', () => {
    const text = file('Para\n\n\n\n   - x\n\n\n     y <!--ins k3x9-->z<!--/k3x9-->\n', {
      k3x9: 'bo',
    });
    const at = text.indexOf('z<');
    expect(ordersReadNear(text, at, at)).toBe(ordersReadWhole(text));
  }, 5_000);

  // Return inside a word of an item's later paragraph, in a loose list whose next item holds Bo's
  // italic (#2204's differential, loose 3): written in the paragraph alone, its second half stands
  // at the first column, which ends the list, and the next item's paragraphs read as code, his
  // italic's markers as text. Read from the list's first item to its last, that is seen, and the
  // write is wider; the file reads as its newest view.
  it('Return that would end a loose list: the next item is read too', () => {
    const filler = Array.from(
      { length: 24 },
      (_, i) => `Filler paragraph ${i} with plain words that pad the file past two kilobytes.`,
    ).join('\n\n');
    const text = `${filler}\n\n${looseItemsDocument(seeded(3 * 11 + 3))}`;
    const at = text.indexOf('    delta beta gamma alpha ship') + 17;
    expect(text.slice(at - 13, at + 3)).toBe('delta beta gamma');
    const after = tracked(text, at, at, '\n\n');
    expect(readsAsNewest(after)).toBe(true);
  });

  // `**` typed at the start of an item's later paragraph that holds Bo's italic (#2204's
  // differential, loose 39): the orders near the write are read in its paragraphs, not to the end
  // of the body, which the ledger's change in the written changes reached; past four marks that gave
  // no reading, and the write was widened over his italic. It stays his.
  it("`**` beside Bo's italic in a long loose list: his change stays his", () => {
    const filler = Array.from(
      { length: 24 },
      (_, i) => `Filler paragraph ${i} with plain words that pad the file past two kilobytes.`,
    ).join('\n\n');
    const text = `${filler}\n\n${looseItemsDocument(seeded(39 * 11 + 3))}`;
    const at = text.indexOf('    text alpha beta plan <!--fmt bdhn') + 4;
    expect(at).toBeGreaterThan(4);
    const after = tracked(text, at, at, '**');
    const parsed = parse(after);
    expect(parsed.marks.find((mark) => mark.id === 'bdhn')?.entry.by).toBe('bo');
    expect(payloadMarksOf(parsed)).toEqual([]);
  });

  // Return at the start of a two-space paragraph of an item, after a plain one: read alone, the
  // new paragraph would be read at the top level, and the orders falsely alike. In the file the
  // split's sides are read in the item, and otherwise than its newest view in some order.
  it('Return at the start of a 2-space paragraph of an item: as the file reads', () => {
    const text = padded('- item one\n\n  Plain para with some words here.');
    const at = text.indexOf('Plain');
    const after = tracked(text, at, at, '\n\n');
    const mark = parse(after).marks.find((m) => m.entry.by === 'ada');
    expect(mark).toBeDefined();
    const where = mark!.segments[0]!.open.from;
    expect(ordersReadNear(after, where, where)).toBe(ordersReadWhole(after));
  });
});

describe('a key in an indented stretch: the narrowed reading is the file’s', () => {
  // Every key (a letter, `*`, Backspace, Return) at every column of the indented line, with Bo's
  // insertion in it and without: `readsOtherMicromark` on the paragraphs reads as on the file. In a
  // CRLF file too, which is read narrowed as an LF one is (its blank lines found as `\r\n\r\n`).
  for (const eol of ['\n', '\r\n'] as const)
    for (const [name, snippet] of [
      [
        'nine spaces under nested numbered items',
        '1. gamma\n   1. beta\n      1. alpha\n\n         text <!--ins k3x9-->review<!--/k3x9--> plan\n\n2. delta',
      ],
      [
        'a tab under an item',
        '- gamma\n\n\ttext <!--ins k3x9-->review<!--/k3x9--> plan\n\n- delta',
      ],
      ['a 2-space paragraph of an item', '- item one\n\n  Plain para with some words here.'],
    ] as const) {
      it(`${name}${eol === '\n' ? '' : ' (CRLF)'}`, () => {
        const text = padded(snippet).replace(/\n/g, eol);
        const line = text.indexOf(
          snippet.includes('\t')
            ? '\ttext'
            : snippet.includes('Plain')
              ? '  Plain'
              : '         text',
        );
        const end = text.indexOf('\n', line);
        let read = 0;
        for (let at = line; at <= end; at++) {
          for (const [insert, back] of [
            ['x', 0],
            ['*', 0],
            [`${eol}${eol}`, 0],
            ['', 1],
          ] as const) {
            if (at - back < line) continue;
            let changes;
            try {
              changes = trackedEdits(
                text,
                [{ from: at - back, to: at, insert }],
                context(ada, [...IDS]),
              ).changes;
            } catch {
              continue;
            }
            read++;
            expect(
              readsOtherMicromark(text, changes),
              `${JSON.stringify(insert || 'Backspace')} at column ${at - line}`,
            ).toBe(readsOtherMicromark(text, changes, true));
          }
        }
        expect(read).toBeGreaterThan(40);
      }, 60_000);
    }
});
