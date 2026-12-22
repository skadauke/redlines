// A paragraph typed under the last block of the file where that block is a table, an image alone, a
// tag alone that is no block tag or a rule (format §3.4, #1847): its opener stands alone on the line
// right under the block, with its own line break as its carrier, and its closer alone on the line
// after the text. Rejecting it gives the file back byte for byte; accepting it leaves the blank line.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const BLOCKS: [name: string, block: string][] = [
  ['a table', '| A | B |\n| - | - |\n| 1 | 2 |'],
  ['a one-column table', '| A |\n| - |\n| 1 |'],
  ['an image', '![a picture](picture.png)'],
  ['an image with attributes', '![a](a.png){width=50%}'],
  ['an image as a tag', '<img src="a.png" width="100">'],
  ['a line break tag', '<br>'],
  ['a rule', '***'],
  ['a rule of dashes', '---'],
];

/** The file after Ada types a paragraph `x` at the end of the block's last line. */
function typedUnder(before: string, block: string, eol: string): string {
  const end = before.indexOf(block.replaceAll('\n', eol)) + block.replaceAll('\n', eol).length;
  const edit = { from: end, to: end, insert: `${eol}${eol}x` };
  return applyChanges(before, trackedEdits(before, [edit], context(ada, ['k3x9', 'm2b4'])).changes);
}

describe('a paragraph typed under the last block of the file (#1847)', () => {
  for (const [name, block] of BLOCKS) {
    for (const eol of ['\n', '\r\n']) {
      it(`${name}, ${eol === '\n' ? 'LF' : 'CRLF'}: the opener right under it, sound, and rejected byte for byte`, () => {
        const before = `Intro${eol}${eol}${block}${eol}`
          .replaceAll('\n', eol)
          .replaceAll('\r\r', '\r');
        const after = typedUnder(before, block, eol);
        const lines = block.replaceAll('\n', eol);
        expect(
          after.startsWith(
            `Intro${eol}${eol}${lines}${eol}<!--ins k3x9-->${eol}${eol}x${eol}<!--/k3x9-->`,
          ),
        ).toBe(true);
        expectSound(name, after);
        expect(applyChanges(after, reject(after, 'k3x9'))).toBe(before);
        const accepted = applyChanges(after, accept(after, 'k3x9'));
        expect(accepted).toBe(`Intro${eol}${eol}${lines}${eol}${eol}x${eol}`);
      });
    }
  }

  it('is the same typed at the start of the line under the block', () => {
    const before = 'Intro\n\n| A | B |\n| - | - |\n| 1 | 2 |\n';
    const at = before.length;
    const edit = { from: at, to: at, insert: '\n\nx' };
    const after = applyChanges(
      before,
      trackedEdits(before, [edit], context(ada, ['k3x9'])).changes,
    );
    expect(
      after.startsWith(
        'Intro\n\n| A | B |\n| - | - |\n| 1 | 2 |\n<!--ins k3x9-->\n\nx\n<!--/k3x9-->',
      ),
    ).toBe(true);
    expect(applyChanges(after, reject(after, 'k3x9'))).toBe(before);
  });

  it('keeps the split form under a block tag, whose HTML block a marker leaves as it is', () => {
    const before = 'Intro\n\n<div>\nhi\n</div>\n';
    const after = typedUnder(before, '</div>', '\n');
    expect(after).toContain('</div><!--ins k3x9--><!--split');
    expectSound('div', after);
  });
});

describe('the carrier of an insertion opener under a line (#1847)', () => {
  const carrier = (body: string, marks: Record<string, string>) => {
    const text = file(body, marks);
    const mark = parse(text).marks.find((m) => m.kind === 'ins')!;
    const segment = mark.segments[0]!;
    return text.slice(segment.open.to, segment.carrier?.to ?? segment.open.to);
  };

  it('is its own line break under a table, a picture, a tag and a rule', () => {
    for (const block of ['| 1 | 2 |', '![a](a.png)', '<img src="a.png">', '---']) {
      expect(carrier(`Intro\n\n${block}\n<!--ins k3x9-->\n\nx<!--/k3x9-->`, { k3x9: 'ada' })).toBe(
        '\n',
      );
    }
  });

  it('takes the blank lines under a heading, a paragraph, after a blank line and under front matter', () => {
    for (const body of [
      '## A heading\n<!--ins k3x9-->\n\nx<!--/k3x9-->',
      'Words.\n<!--ins k3x9-->\n\nx<!--/k3x9-->',
      '| 1 | 2 |\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->',
      '---\ntitle: Notes\n---\n<!--ins k3x9-->\n\nx<!--/k3x9-->',
    ]) {
      expect(carrier(body, { k3x9: 'ada' }), body).toBe('\n\n');
    }
  });

  it('is the same with a deleted row between it and the table, decided or not', () => {
    const text = file(
      '| A | B |\n| - | - |\n| 1 | 2 |\n\n<!--del m5nn row=2 \\| 3 \\| 4 \\|-->\n<!--ins k3x9-->\n\nx<!--/k3x9-->',
      { m5nn: 'bo', k3x9: 'ada' },
    );
    expectSound('row', text);
    const accepted = applyChanges(text, accept(text, 'm5nn'));
    expect(newestView(accepted).text).toBe(newestView(text).text);
    expect(newestView(text).text).toContain('| 1 | 2 |\n\nx');
  });
});
