// The excerpt a check after a write reads in place of a long file (`excerptOf`, moved out of
// kept-out.ts for #2252).

import { describe, expect, it } from 'vitest';
import { excerptOf } from './excerpt.ts';
import { parse } from './parse.ts';
import { file } from './test-helpers.ts';

const filler = (n: number, eol: string) =>
  Array.from({ length: n }, (_, i) => `Filler paragraph ${i} with some words in it.`).join(
    eol + eol,
  );

describe('excerptOf', () => {
  for (const eol of ['\n', '\r\n']) {
    const name = eol === '\n' ? 'LF' : 'CRLF';
    const body = `${filler(400, '\n')}\n\nBefore.\n\nThe <!--ins k3x9-->new<!--/k3x9--> lamp.\n\nAfter.\n\n${filler(400, '\n')}`;
    const text = file(body, { k3x9: 'bo' }).replaceAll('\n', eol);
    const at = text.indexOf('lamp');

    it(`reads a block on each side of the change's, with the ledger (${name})`, () => {
      const part = excerptOf(text, parse(text), [{ from: at, to: at, insert: 'x' }]);
      expect(part).toBeDefined();
      const head = part!.text.slice(0, part!.ledgerAt);
      expect(head.split(eol + eol).filter((block) => block.trim() !== '')).toEqual([
        'Before.',
        'The <!--ins k3x9-->new<!--/k3x9--> lamp.',
        'After.',
      ]);
      expect(part!.text.slice(part!.ledgerAt)).toBe(text.slice(parse(text).ledgerRange!.from));
      expect(part!.toFile(part!.toExcerpt(at))).toBe(at);
    });

    it(`reads the change's block alone with \`blocks: 1\` (${name})`, () => {
      const part = excerptOf(text, parse(text), [{ from: at, to: at, insert: 'x' }], { blocks: 1 });
      const head = part!.text.slice(0, part!.ledgerAt);
      expect(head.split(eol + eol).filter((block) => block.trim() !== '')).toEqual([
        'The <!--ins k3x9-->new<!--/k3x9--> lamp.',
      ]);
    });

    it(`reads a short file whole, with \`shortest: 0\` too where the blocks are half its body (${name})`, () => {
      const short = file('Before.\n\nThe <!--ins k3x9-->new<!--/k3x9--> lamp.\n\nAfter.', {
        k3x9: 'bo',
      }).replaceAll('\n', eol);
      const near = short.indexOf('lamp');
      const edit = [{ from: near, to: near, insert: 'x' }];
      expect(excerptOf(short, parse(short), edit)).toBeUndefined();
      expect(excerptOf(short, parse(short), edit, { shortest: 0 })).toBeUndefined();
    });
  }

  for (const eol of ['\n', '\r\n']) {
    const list = Array.from({ length: 3000 }, (_, i) => `- item ${i} of the list`).join(eol);
    const name = eol === '\n' ? 'LF' : 'CRLF';
    it(`reads a tight list beside the changes from its item next to them, with \`items\` (${name})`, () => {
      for (const [where, body] of [
        ['above', `${list}${eol}${eol}The <!--ins k3x9-->new<!--/k3x9--> lamp.`],
        ['below', `The <!--ins k3x9-->new<!--/k3x9--> lamp.${eol}${eol}${list}`],
      ] as const) {
        const text = file(body, { k3x9: 'bo' }).replaceAll(/\r?\n/g, eol);
        const at = text.indexOf('lamp');
        const edit = [{ from: at, to: at, insert: 'x' }];
        const part = excerptOf(text, parse(text), edit, { shortest: 0, items: true })!;
        const head = part.text.slice(0, part.ledgerAt);
        expect(head, where).toContain('The <!--ins k3x9-->new<!--/k3x9--> lamp.');
        // One item of the list, the one next to the paragraph.
        expect(head.match(/^- item /gm), where).toHaveLength(1);
        expect(head, where).toContain(where === 'above' ? '- item 2999 ' : '- item 0 ');
        expect(part.toFile(part.toExcerpt(at)), where).toBe(at);
        // Without `items`, the list is more than half the body: the file is read whole.
        expect(excerptOf(text, parse(text), edit, { shortest: 0 }), where).toBeUndefined();
      }
    });
  }

  it('reads a file that mixes its line breaks whole', () => {
    const body = `${filler(400, '\n')}\r\n\r\nThe <!--ins k3x9-->new<!--/k3x9--> lamp.\n\nAfter.`;
    const text = file(body, { k3x9: 'bo' });
    const at = text.indexOf('lamp');
    expect(excerptOf(text, parse(text), [{ from: at, to: at, insert: 'x' }])).toBeUndefined();
  });
});
