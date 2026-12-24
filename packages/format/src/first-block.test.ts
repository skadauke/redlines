// #2487: deleting all of the body's first paragraph, which holds another person's pending text.
// There is no block in front for the markers to stand behind (#2401), and the deletion was widened
// to a replacement that held Bo's change in its old text (§3.12). It is written in pieces on the
// paragraph's line, Bo's markers where they stand and the break after the paragraph in the last
// piece; and deciding the line of an insertion emptied at the body's start takes the blank lines
// after it, so that every order of deciding gives the same text.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

const IDS = ['vsbr', 'vsbs', 'vsbt', 'vsbu', 'vsbv', 'vsbw'];

function deleteFirst(body: string, marks: Record<string, string>, last: string, eol = '\n') {
  let text = file(body, marks);
  if (eol !== '\n') text = text.replaceAll('\n', eol);
  const to = text.indexOf(last) + last.length;
  return applyChanges(text, trackedEdit(text, { from: 0, to, insert: '' }, context(ada, IDS)));
}

describe('the body’s first paragraph deleted, with another person’s text in it (#2487)', () => {
  for (const eol of ['\n', '\r\n']) {
    const crlf = eol === '\n' ? '' : ', CRLF';
    it(`is deleted in pieces around Bo’s insertion, which stays his${crlf}`, () => {
      const after = deleteFirst(
        'The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.\n',
        { k3x9: 'bo' },
        'burns.',
        eol,
      );
      expect(bodyOf(after)).toBe(
        `<!--del vsbr The --><!--ins k3x9--><!--del vsbr new lamp--><!--/k3x9--><!--del vsbr  burns.\\n\\n-->${eol}${eol}After.${eol}`,
      );
      expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.kind).toBe('ins');
      expectSound('first paragraph', after);
    });

    it(`keeps two of Bo’s marks, and his replacement${crlf}`, () => {
      const after = deleteFirst(
        'A <!--ins k3x9-->new<!--/k3x9--> lamp and <!--sub k3x8 a-->the<!--/k3x8--> wick.\n\nAfter.\n',
        { k3x9: 'bo', k3x8: 'bo' },
        'wick.',
        eol,
      );
      const kinds = parse(after).marks.map((mark) => `${mark.id} ${mark.kind}`);
      expect(kinds).toEqual(expect.arrayContaining(['k3x9 ins', 'k3x8 sub', 'vsbr del']));
      expect(after).not.toContain('<!-\\-');
      expectSound('two marks', after);
    });
  }

  it('is widened as before where the paragraph is not all deleted, or is not first', () => {
    const part = deleteFirst(
      'The <!--ins k3x9-->new lamp<!--/k3x9--> burns.\n\nAfter.\n',
      { k3x9: 'bo' },
      'lamp',
    );
    expect(bodyOf(part)).not.toMatch(/^<!--del vsbr The --><!--ins k3x9-->/);
  });
});

describe('deciding an insertion emptied at the body’s start (#2487)', () => {
  const text = file('<!--ins k3x9-->\n\n<!--/k3x9-->\n\nAfter.\n', { k3x9: 'bo' });
  it('takes the blank lines after it, accepted or rejected', () => {
    expect(bodyOf(applyChanges(text, accept(text, 'k3x9')))).toMatch(/^After\.\n/);
    expect(bodyOf(applyChanges(text, reject(text, 'k3x9')))).toMatch(/^After\.\n/);
  });
  it('leaves a body that started with a blank line as it was', () => {
    const blank = file('\n<!--ins k3x9-->x<!--/k3x9-->\n\nAfter.\n', { k3x9: 'bo' });
    expect(bodyOf(applyChanges(blank, reject(blank, 'k3x9')))).toMatch(/^\n/);
  });
});
