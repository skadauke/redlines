// Checkboxes at an empty item through the format library with CRLF text (the command line, agents;
// the editor's text is always LF), with another person's deletions in paragraphs far from the list
// (the review of #2290): the guard against a replacement that reads otherwise in some order reads
// the paragraphs beside the change, parted at `\r\n\r\n` as at `\n\n`, so a CRLF file is written as
// its LF twin is, where it once read the whole body and held the replacement back.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import { ada, bo, context, expectEveryOrderAlike } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

/** The list with its empty item, eight far paragraphs, and Bo's deletion in the first `n`. */
function far(n: number): string {
  let text =
    'Intro.\n\n- alpha\n\n- \n\n- gamma\n\nAfter.\n\n' +
    Array.from({ length: 8 }, (_, i) => `Far paragraph ${i} here.`).join('\n\n') +
    '\n';
  const ids = ['k3x9', 'm7w2', 'h3k9', 'z5x8', 'q6r4', 't8v3'];
  for (let i = 0; i < n; i++) {
    const at = text.indexOf(`Far paragraph ${i}`) + 4;
    const edit = { from: at, to: at + 9, insert: '' };
    text = applyChanges(text, trackedEdit(text, edit, context(bo, [ids[i]!])));
  }
  return text;
}

const checkboxes = (text: string) => {
  const at = text.search(/^- \r?$/m) + 2;
  const op = { kind: 'block', to: 'task' } as const;
  return applyChanges(
    text,
    trackedFormat(text, { from: at, to: at }, op, context(ada, ['p4q8', 'g9s4', 'c3d7'])).changes,
  );
};

describe('Checkboxes at an empty item, Bo’s deletions far away, CRLF as LF (#2290 review)', () => {
  for (const n of [1, 5])
    it(`writes a CRLF file as its LF twin, ${n} far deletion${n > 1 ? 's' : ''}`, () => {
      const lf = far(n);
      const written = checkboxes(lf);
      expect(written).not.toBe(lf);
      expect(checkboxes(lf.replaceAll('\n', '\r\n'))).toBe(written.replaceAll('\n', '\r\n'));
      if (n === 1) expectEveryOrderAlike(`${n}`, written);
    });
});
