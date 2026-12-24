// #2563 from the command line: `redlines reject` of a block's type change over another person's
// opener decides as the format does (packages/format/src/stacked-reject.test.ts).
import { describe, expect, it } from 'vitest';
import { applyChanges, parse, trackedEdit } from '@redlines/format';
import { redlines } from './test-helpers.ts';

const LEDGER = [
  '<!-- redlines',
  "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
  'version: 1',
  'people:',
  '  ada: {name: Ada Lovelace}',
  '  bo: {name: Bo Chen}',
  '-->',
  '',
].join('\n');

describe('redlines reject, a type change over their opener', () => {
  const text = `Above.\n\nQa1 one three.\n\nBelow.\n\n${LEDGER}`;
  const at = text.indexOf('Qa1');
  const before = applyChanges(
    text,
    trackedEdit(
      text,
      { from: at, to: at, insert: 'Z' },
      {
        author: { handle: 'bo', name: 'Bo Chen' },
        time: '2026-10-13T22:30Z',
      },
    ),
  );
  const theirs = parse(before).marks[0]!;
  const segment = theirs.segments[0]!;
  const opener = before.slice(segment.open.from, segment.open.to);
  const end = before.indexOf('\n\nBelow.');
  const kind =
    `${before.slice(0, segment.open.from)}- <!--fmt m7w2 was=p-->${opener}${before.slice(segment.carrier!.to, end)}<!--/m7w2-->${before.slice(end)}`.replace(
      'marks:\n',
      'marks:\n  m7w2: {by: ada, at: 2026-12-21T10:00Z}\n',
    );
  const body = (file: string) => file.slice(0, parse(file).ledgerRange?.from);

  it('gives back their opener alone on its line, as the file had it', async () => {
    const done = await redlines(['reject', 'plan.md', 'm7w2'], { 'plan.md': kind });
    expect(done.code, done.stderr).toBe(0);
    expect(body(done.files['plan.md']!)).toBe(body(before));
  });

  it('refuses where the opener would start a line with text, in the same words', async () => {
    const next = kind.replace('<!--fmt m7w2 was=p-->', '<!--fmt m7w2 was=p-->\n  ');
    const done = await redlines(['reject', 'plan.md', 'm7w2'], { 'plan.md': next });
    expect(done.code).not.toBe(0);
    expect(done.stderr).toMatch(/can't be rejected while another change starts the block/);
    expect(done.files['plan.md']).toBe(next);
  });
});
