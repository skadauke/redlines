// The Quarto check (scripts/quarto-check.ts, docs/research/quarto-check.md) needs Quarto to render,
// which CI's ordinary jobs don't have. What it feeds Quarto is built by the format library, and that
// part is held here: the marked-up probe holds changes at the hazardous places, no marker stands on a
// fence line or inside a reference, and accepting and rejecting give files that differ.

import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { gridProbe, probe, showsGrid, withMarks } from '../scripts/quarto-check.ts';

describe('the Quarto check’s probe', () => {
  for (const engine of ['markdown', 'knitr', 'jupyter'] as const) {
    it(`is marked up at the hazardous places (${engine})`, () => {
      const marked = withMarks(engine);
      expect(marked).not.toBe(probe(engine));
      // A marker never stands on a fence line, nor inside the reference (format §3.1, rule 9).
      for (const line of marked.split('\n')) {
        if (/^:::/.test(line)) expect(line).not.toContain('<!--');
      }
      expect(marked).not.toMatch(/@sec-<!--|@s<!--/);
      const accepted = applyChanges(marked, acceptAll(marked));
      const rejected = applyChanges(marked, rejectAll(marked));
      expect(accepted).not.toBe(rejected);
      expect(accepted).not.toMatch(/<!--(?:ins|del|sub|fmt|split)/);
      // The newest view of the marked file is the accepted file's text.
      expect(newestView(marked).text.trim()).toBe(newestView(accepted).text.trim());
      expect(accepted).toContain('title="Tip"');
      expect(accepted).toContain('new code');
      expect(accepted).not.toContain('old code');
      expect(rejected).toContain('old code');
    });
  }
});

describe('the Quarto check’s grid table probe', () => {
  /** The blocks of lines that start with a plus or a bar: the grid tables, or what is left of one. */
  const grids = (text: string) =>
    text
      .split(/\n{2,}/)
      .filter((block) => /^[+|]/.test(block))
      .map((block) => block.split('\n'));
  const files = gridProbe();

  it('holds two tables whose lines are equally long, with no marker on one, in every file', () => {
    for (const name of ['plain', 'edited', 'marked', 'accepted'] as const) {
      const found = grids(files[name]);
      expect(found, name).toHaveLength(2);
      for (const lines of found) {
        expect(new Set(lines.map((line) => line.length)).size, `${name}: ${lines.join('\n')}`).toBe(
          1,
        );
        expect(lines.join('\n'), name).not.toContain('<!--');
        expect(lines[0], name).toMatch(/^\+[-+]+\+$/);
      }
    }
  });

  it('has the edits it says: text typed past the padding, a line more, a cell emptied', () => {
    expect(files.edited).toContain('| Apples and plums | - red   |');
    expect(files.edited).toContain('| Pe               | soft    |');
    expect(files.edited).toContain('| Propertyx ');
    expect(files.edited).not.toContain('min');
    expect(files.marked).toMatch(/<!--sub /);
    expect(files.accepted).not.toMatch(/<!--(?:ins|del|sub|fmt|split)/);
    expect(files.accepted).toContain('| Apples and plums | - red   |');
    expect(files.accepted).toContain('| Mars ');
    expect(newestView(files.marked).text.trim()).toBe(newestView(files.accepted).text.trim());
  });

  it('has a broken table for its guard, and can tell rules in a text', () => {
    expect(grids(files.broken)[0]!.some((line) => line.length !== 21)).toBe(true);
    expect(showsGrid('+———+———+ | Fruit | Notes |')).toBe(true);
    expect(showsGrid('+\\-\\-\\-\\-+')).toBe(true);
    expect(showsGrid('Fruit Notes Apples - red')).toBe(false);
  });
});
