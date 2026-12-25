// @whole-tree: reads docs/format.md, whose example of a parted quote level it checks
// format.md §2.6 *Deeper*: its example of a quote level written apart from another person's mark is
// bytes the format reads: no warning, every mark a mark of the file, and sound (#2423's round 2).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { file } from './test-helpers.ts';

const spec = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../../docs/format.md'),
  'utf8',
);

it('the example of a quote level parted around a mark reads, with no warning', () => {
  // The code span, its source lines joined as Markdown joins them, `⏎` a line break of the file.
  const span = /`(> <!--sub p5q6 [^`]*)`/.exec(spec.replace(/\n {2}/g, ' '))?.[1];
  expect(span, 'the example in §2.6').toBeDefined();
  const body = `${span!.replaceAll('⏎', '\n')}\n`;
  const text = file(body, { p5q6: 'ada', m2bd: 'bo' });
  const read = parse(text);
  expect(read.warnings).toEqual([]);
  expect(read.marks.map((mark) => mark.id).toSorted()).toEqual(['m2bd', 'p5q6']);
  expect(text).not.toMatch(/<!--split /);
  expectSound('the example', text);
});
