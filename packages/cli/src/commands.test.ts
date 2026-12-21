import { describe, expect, it } from 'vitest';
import { acceptAll, applyChanges, parse } from '@redlines/format';
import { redlines } from './test-helpers.ts';

const PLAIN = '# Plan\n\nWe will ship the importer in March.\n';
const AS_CLAUDE = ['--as', 'claude-ada', '--name', 'Claude', '--for', 'ada'];

describe('str-replace', () => {
  it('replaces a note on an in-place edit', async () => {
    const first = await redlines(
      [
        'str-replace',
        'plan.md',
        ...['--old', 'the importer', '--new', 'the new importer'],
        ...AS_CLAUDE,
        ...['--note', 'First'],
      ],
      { 'plan.md': PLAIN },
    );
    expect(first.code).toBe(0);
    const second = await redlines(
      [
        'str-replace',
        'plan.md',
        ...['--old', 'the new importer', '--new', 'the new, fast importer'],
        ...AS_CLAUDE,
        ...['--note', 'Second'],
      ],
      first.files,
    );
    expect(second.code).toBe(0);
    expect(second.stdout).toBe(
      `Changed in place: ${parse(first.files['plan.md'] ?? '').marks[0]?.id}\n`,
    );
    const { marks } = parse(second.files['plan.md'] ?? '');
    expect(marks.map((mark) => mark.kind)).toEqual(['ins']);
    expect(marks[0]?.entry.note).toBe('Second');
  });

  it('keeps the note of a mark that an in-place edit gives no note', async () => {
    const first = await redlines(
      [
        'str-replace',
        'plan.md',
        ...['--old', 'the importer', '--new', 'the new importer'],
        ...AS_CLAUDE,
        ...['--note', 'First'],
      ],
      { 'plan.md': PLAIN },
    );
    const second = await redlines(
      [
        'str-replace',
        'plan.md',
        ...['--old', 'the new importer', '--new', 'the new, fast importer'],
        ...AS_CLAUDE,
      ],
      first.files,
    );
    expect(parse(second.files['plan.md'] ?? '').marks[0]?.entry.note).toBe('First');
  });

  it('takes the delimiters of a bold whose text is all deleted, so that accepting leaves no `****`', async () => {
    const run = await redlines(
      ['str-replace', 'plan.md', ...['--old', 'now', '--new', ''], ...AS_CLAUDE],
      { 'plan.md': '# Plan\n\nShip **now** please.\n' },
    );
    expect(run.code).toBe(0);
    const written = run.files['plan.md'] ?? '';
    expect(applyChanges(written, acceptAll(written))).not.toContain('*');
  });
});

describe('view of a comment that a deleted row keeps (format §3.7, rule 4)', () => {
  const kept = [
    '| Fruit | Count |',
    '| ----- | ----- |',
    '| Apples | 3 |',
    '',
    '<!--del k3xv row=2 \\| <!-\\-cmt c9qf-\\->Pears<!-\\-/c9qf-\\-> \\| 5 \\|-->',
    '',
    '<!-- redlines',
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  bo: {name: Bo Chen}',
    'marks:',
    '  k3xv: {by: ada, at: 2026-10-31T09:00Z}',
    'comments:',
    '  c9qf:',
    '    by: bo',
    '    at: 2026-10-31T08:00Z',
    '    text: |-',
    '      In season?',
    '-->',
    '',
  ].join('\n');

  it('--review shows the thread after its cell, and nothing warns of a detached thread', async () => {
    const result = await redlines(['view', 'fruit.md', '--review'], { 'fruit.md': kept });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(
      '| {--Pears--}{>>[c9qf bo] In season?<<} | {--5--} |{>>[k3xv ada] Deleted row<<}',
    );
    expect(result.stderr).not.toMatch(/anchor|orphan|detached/i);
  });

  it('--original reads the row without the markers', async () => {
    const result = await redlines(['view', 'fruit.md', '--original'], { 'fruit.md': kept });
    expect(result.stdout).toContain('| Pears | 5 |');
    expect(result.stdout).not.toContain('cmt');
  });
});
