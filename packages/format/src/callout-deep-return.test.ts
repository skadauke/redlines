// A bare line break in a callout two list items deep, beside another person's pending insertion
// (#2371, from #2286's review). Its new line falls to the left edge, a lazy line of the paragraph,
// and that write read otherwise in some order of deciding, so the list (or the callout) was
// replaced, with Bo's insertion in the replacement's old text: decided with Ada's change, no longer
// his own. It is written with the line's continuation prefix instead, the same paragraph to every
// reader: a split beside Bo's mark, as one level deep. One level deep nothing changes.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { withDialect } from './dialect.ts';
import { EditError } from './errors.ts';
import { readHtmlPlain } from './micromark-read.ts';
import { expectEveryOrderRead, expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const callout = (prefix: string) =>
  ['::: {.callout-note}', '<!--ins b2cd-->', '', 'Hi<!--/b2cd--> there.', ':::']
    .map((line) => (line ? prefix + line : line))
    .join('\n');

/** Two items deep, then one level deep and at the top, for comparison. */
const DEEP: [string, string][] = [
  [
    'a tight item in a loose list',
    `- Top.\n\n  - Intro.\n${callout('    ')}\n  - Next.\n\n- Last.\n`,
  ],
  ['a tight item in a tight list', `- Top.\n  - Intro.\n${callout('    ')}\n  - Next.\n- Last.\n`],
  [
    'a loose item in a loose list',
    `- Top.\n\n  - Intro.\n\n${callout('    ')}\n\n  - Next.\n\n- Last.\n`,
  ],
  // Three items deep, held to every order as two deep is (#2386's review).
  [
    'a loose item three deep',
    `- Top.\n\n  - Mid.\n\n    - Intro.\n\n${callout('      ')}\n\n    - Next.\n\n  - After.\n\n- Last.\n`,
  ],
];
const SHALLOW: [string, string][] = [
  ['the top level', `Intro.\n\n${callout('')}\n\nAfter.\n`],
  ['a tight item', `- Intro.\n${callout('  ')}\n- Next.\n`],
  ['a loose item', `- Intro.\n\n${callout('  ')}\n\n- Next.\n`],
];

/** Inside Bo's "Hi", right after his closer, and before the sentence's period. */
const places = (doc: string): [string, number][] => [
  ['inside his text', doc.indexOf('Hi<!--/b2cd') + 1],
  ['after his closer', doc.indexOf('<!--/b2cd-->') + '<!--/b2cd-->'.length],
  ['before the period', doc.indexOf(' there.') + ' there'.length],
];

/** Whether every order of decisions of `doc` reads as its newest view. */
const readsAsNewest = (doc: string): boolean => {
  try {
    expectEveryOrderRead('before', doc);
    return true;
  } catch {
    return false;
  }
};

/** The file Ada's tracked bare line break writes, or the words it is refused with. */
const write = (doc: string, at: number): string =>
  withDialect('pandoc', () => {
    try {
      const { changes } = trackedEdits(
        doc,
        [{ from: at, to: at, insert: '\n' }],
        context(ada, ['k3x9'], { dialect: 'pandoc' }),
      );
      return applyChanges(doc, changes);
    } catch (error) {
      if (error instanceof EditError) return `refused: ${error.message}`;
      throw error;
    }
  });

describe('a bare line break beside another person’s insertion in a callout (#2371)', () => {
  for (const [shape, body] of [...DEEP, ...SHALLOW]) {
    const doc = file(body, { b2cd: 'bo' });
    for (const [place, at] of places(doc)) {
      it(`${shape}, ${place}: a split beside Bo's mark, which stays his own`, () => {
        const written = write(doc, at);
        expect(written).not.toMatch(/^refused/);
        // Bo's insertion is a mark of the file still, decided on its own.
        expect(parse(written).marks.map((mark) => mark.id)).toContain('b2cd');
        expect(written).not.toContain('<!--sub');
        expect(written).not.toContain('<!-\\-ins b2cd');
        expect(written).toContain('<!--split k3x9-->');
        // In a tight item the blank line under Bo's lone opener makes the list loose to a reader of
        // the file, where the newest view, without the opener, reads it tight: that file reads
        // otherwise before any edit, and the write is held to every order alike only where it
        // read as its newest view.
        withDialect('pandoc', () => {
          if (readsAsNewest(doc)) expectSound(`${shape}, ${place}`, written);
        });
      });
    }
  }

  it('the loose shapes read as their newest view before the edit, so their write is held to it', () => {
    withDialect('pandoc', () => {
      for (const [shape, body] of [...DEEP, ...SHALLOW]) {
        const loose = !shape.includes('tight');
        expect(readsAsNewest(file(body, { b2cd: 'bo' })), shape).toBe(loose);
      }
    });
  });

  it('one level deep, the break is written as it was typed: no prefix added', () => {
    for (const [, body] of SHALLOW) {
      const doc = file(body, { b2cd: 'bo' });
      const at = doc.indexOf(' there.') + ' there'.length;
      expect(write(doc, at)).toContain(' there<!--split k3x9-->\n.');
    }
  });

  it('two and three items deep, the new line takes the item’s continuation prefix', () => {
    for (const [shape, body] of DEEP) {
      const doc = file(body, { b2cd: 'bo' });
      const at = doc.indexOf(' there.') + ' there'.length;
      const prefix = shape.includes('three') ? '      ' : '    ';
      expect(write(doc, at)).toContain(` there<!--split k3x9-->\n${prefix}.`);
    }
  });
});

/** The newest view of `doc` with a bare break at `at`, as plain CommonMark reads it. */
const asked = (doc: string, at: number): string => {
  const view = newestView(doc);
  const to = view.map.fromSource(at);
  return readHtmlPlain(applyChanges(view.text, [{ from: to, to, insert: '\n' }]));
};

// Where the prefixed line would not mean the bare one, the write is what it was: refused, or the
// bare break written, never the prefixed edit in its place (#2386's review). [shape, body, before
// which text the break is typed]
const OTHER: [string, string, string][] = [
  [
    'a code block’s line in an item two deep',
    '- Top.\n\n  - Intro <!--ins b2cd-->bo<!--/b2cd-->.\n\n    ```\n    code\n    ```\n\n  - Next.\n',
    'de\n',
  ],
  [
    'a code fence opened in a quote',
    '> <!--ins b2cd-->\n>\n> Hi<!--/b2cd--> there ``` more.\n',
    '```',
  ],
  [
    'a heading in a callout two deep',
    '- Top.\n\n  - Intro.\n\n    ::: {.callout-note}\n    <!--ins b2cd-->\n\n    Hi<!--/b2cd--> there.\n\n    ## Title\n    :::\n\n  - Next.\n\n- Last.\n',
    'tle\n',
  ],
  ['right after an item’s marker', `- Intro.\n${callout('  ')}\n- Next.\n`, 'Next.'],
];

describe('a break the prefix would change is written as it was asked (#2386’s review)', () => {
  for (const [shape, body, before] of OTHER) {
    it(`${shape}: refused, or its newest view is the bare break's`, () => {
      const doc = file(body, { b2cd: 'bo' });
      const at = doc.lastIndexOf(before, doc.indexOf('<!-- redlines'));
      expect(at, 'the place').toBeGreaterThan(0);
      const written = write(doc, at);
      if (written.startsWith('refused')) return;
      withDialect('pandoc', () => {
        expect(readHtmlPlain(newestView(written).text)).toBe(asked(doc, at));
      });
    });
  }
});
