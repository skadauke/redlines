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

// The same paragraph under a block that would take its first line (#2471's line kinds): a fence,
// a thematic break, a link definition, an empty item or heading, front matter. And the text of a
// setext heading, whose underline stays: deleted text and nothing more.
describe('a paragraph deleted under another block, with another person’s text in it (#2487)', () => {
  const para = 'The <!--ins k3x9-->new lamp<!--/k3x9--> burns.';
  const fronts: [string, string][] = [
    ['a fence', '```\ncode\n```\n\n'],
    ['a thematic break', 'Before.\n\n---\n\n'],
    ['a link definition', '[a]: http://x.org\n\n'],
    ['an empty item', '- a\n-\n\n'],
    ['an empty heading', '#\n\n'],
    ['an indented code block', 'Before.\n\n    code\n\n'],
    ['front matter', '---\ntitle: x\n---\n\n'],
  ];
  for (const eol of ['\n', '\r\n']) {
    const crlf = eol === '\n' ? '' : ', CRLF';
    for (const [name, front] of fronts) {
      it(`under ${name}${crlf}`, () => {
        let text = file(`${front}${para}\n\nAfter.\n`, { k3x9: 'bo' });
        if (eol !== '\n') text = text.replaceAll('\n', eol);
        const from = text.indexOf('The <!--');
        const to = text.indexOf('burns.') + 'burns.'.length;
        const after = applyChanges(
          text,
          trackedEdit(text, { from, to, insert: '' }, context(ada, IDS)),
        );
        expect(after).toContain(
          `<!--del vsbr The --><!--ins k3x9--><!--del vsbr new lamp--><!--/k3x9--><!--del vsbr  burns.\\n\\n-->${eol}${eol}After.`,
        );
        expect(parse(after).marks.find((mark) => mark.id === 'k3x9')?.kind).toBe('ins');
        expectSound(name, after);
      });
    }
    for (const line of ['===', '-', '   ===', '===   ']) {
      it(`the text of a setext heading underlined ${JSON.stringify(line)}${crlf}`, () => {
        let text = file(`Before.\n\n${para}\n${line}\n\nAfter.\n`, { k3x9: 'bo' });
        if (eol !== '\n') text = text.replaceAll('\n', eol);
        const from = text.indexOf('The <!--');
        const to = text.indexOf('burns.') + 'burns.'.length;
        const after = applyChanges(
          text,
          trackedEdit(text, { from, to, insert: '' }, context(ada, IDS)),
        );
        expect(bodyOf(after)).toBe(
          `Before.${eol}${eol}<!--del vsbr The --><!--ins k3x9--><!--del vsbr new lamp--><!--/k3x9--><!--del vsbr  burns.\\n-->${eol}${line}${eol}${eol}After.${eol}`,
        );
        expectSound('setext', after);
      });
    }
  }
});
