// @whole-tree: it reads every source of the format, so a change to any of them reruns it
// A search for `'\n\n'` misses every blank line of a CRLF file (`\r\n\r\n`) and of one whose blank
// lines hold spaces, and then reads from the file's start or to its end: the whole file is the
// paragraph, a reading past four marks gives up, and a key that LF writes narrowly asks to go
// untracked in CRLF (#2553, #2194). Blank lines are found with `blank-lines.ts` (`blankBefore`,
// `blankAfter`). This holds the format's sources to that: a `'\n\n'` (or `"\n\n"`) given to
// `indexOf`, `lastIndexOf`, `split`, `includes`, `startsWith` or `endsWith`, or compared with `===`
// or `!==`, outside `blank-lines.ts` and the tests fails, unless it is below with the reason.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HERE = import.meta.dirname;

/** The places that search a text that is LF whatever the file's line breaks, or that a CRLF file
 * doesn't reach yet, with the reason. */
const LF_ONLY: Record<string, { count: number; reason: string }> = {
  'emphasis-orders.ts': {
    count: 1,
    reason:
      'a decoded payload (`segment.payload`), whose `\\n` is the line break of the file whatever its kind (format §2.5)',
  },
  'grid-beside.ts': {
    count: 1,
    reason:
      "a block typed at a blank line's start above a table, moved to the line above's end: a CRLF file doesn't take that path yet (not the widening's; named in #2596)",
  },
  'track.ts': {
    count: 1,
    reason:
      "a line typed in front of the reviewer's own split: a CRLF file doesn't take that path yet (not the widening's; named in #2596)",
  },
};

const SEARCH =
  /(?:\.(?:indexOf|lastIndexOf|split|includes|startsWith|endsWith)\(\s*|[!=]==\s*)(['"])\\n\\n\1/g;

describe("blank lines are never searched for as '\\n\\n' (#2553)", () => {
  const sources = readdirSync(HERE).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'blank-lines.ts',
  );
  it('reads the sources', () => {
    expect(sources.length).toBeGreaterThan(50);
  });
  for (const name of sources) {
    it(name, () => {
      const found = [...readFileSync(join(HERE, name), 'utf8').matchAll(SEARCH)].length;
      expect(found, LF_ONLY[name]?.reason ?? 'use blankBefore or blankAfter (blank-lines.ts)').toBe(
        LF_ONLY[name]?.count ?? 0,
      );
    });
  }
});
