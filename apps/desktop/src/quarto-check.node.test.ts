// @not-whole-tree: the script it imports lists Quarto's output folders
// The Quarto check (scripts/quarto-check.ts, docs/research/quarto-check.md) needs Quarto to render,
// which CI's ordinary jobs don't have. What it feeds Quarto is built by the format library, and that
// part is held here: the marked-up probe holds changes at the hazardous places, no marker stands on a
// fence line or inside a reference, and accepting and rejecting give files that differ.

import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import {
  calloutProbe,
  calloutsCommented,
  firstWordProbe,
  firstWordsTyped,
  GRID_WORDS,
  gridProbe,
  gridProblem,
  probe,
  withMarks,
} from '../scripts/quarto-check.ts';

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
  /** The blocks of lines that start with a plus or a bar: the grid tables, or what is left of one.
   * A line of closers alone under one, where a mark around the table ends, ends it. */
  const grids = (text: string) =>
    text
      .split(/\n{2,}|\n(?=(?:<!--\/[a-z0-9]+-->)+(?:\n|$))/)
      .filter((block) => /^[+|]/.test(block))
      .map((block) => block.split('\n'));
  const files = gridProbe();
  /** A line's width on the screen, as pandoc counts it: an emoji is two columns. */
  const columns = (line: string) =>
    [...line].reduce((n, char) => n + (/\p{Emoji_Presentation}/u.test(char) ? 2 : 1), 0);

  it('holds two tables whose lines are equally long, with no marker on one, in every file', () => {
    for (const name of ['plain', 'edited', 'marked', 'accepted'] as const) {
      const found = grids(files[name]);
      expect(found, name).toHaveLength(2);
      for (const lines of found) {
        expect(new Set(lines.map(columns)).size, `${name}: ${lines.join('\n')}`).toBe(1);
        expect(lines.join('\n'), name).not.toContain('<!--');
        expect(lines[0], name).toMatch(/^\+[-+]+\+$/);
      }
    }
  });

  it('has the edits it says: text typed past the padding, a line more, a cell emptied, emoji', () => {
    expect(files.edited).toContain('| Apples and plums | - red ✅ |');
    expect(files.edited).toContain('| Pe               | soft🚀   |');
    expect(files.edited).toContain('| Propertyx ');
    expect(files.edited).not.toContain('min');
    expect(files.marked).toMatch(/<!--sub /);
    expect(files.accepted).not.toMatch(/<!--(?:ins|del|sub|fmt|split)/);
    expect(files.accepted).toContain('| Apples and plums | - red   |');
    expect(files.accepted).toContain('| Mars ');
    expect(files.accepted).toContain('| soft🚀  |');
    expect(files.marked).toMatch(/\n<!--cmt [a-z0-9]+-->\n\n\+-/);
    expect(newestView(files.marked).text.trim()).toBe(newestView(files.accepted).text.trim());
  });

  it('holds two tables in list items and two in quotes, the prefix on every line, in every file', () => {
    // #1999: their lines start with the item's indent or the quote's marker, and are as long.
    for (const name of ['plain', 'edited', 'marked', 'accepted'] as const) {
      for (const prefix of ['  ', '> ']) {
        const tables: string[][] = [];
        let last = false;
        for (const line of files[name].split('\n')) {
          const ours = line.startsWith(prefix) && /^[+|]/.test(line.slice(prefix.length));
          if (ours && !last) tables.push([]);
          if (ours) tables.at(-1)!.push(line);
          last = ours;
        }
        expect(tables.length, `${name} ${JSON.stringify(prefix)}`).toBe(2);
        for (const lines of tables) {
          expect(lines.length, `${name} ${JSON.stringify(prefix)}`).toBe(5);
          expect(new Set(lines.map(columns)).size, `${name}: ${lines.join('\n')}`).toBe(1);
          expect(lines.join('\n'), name).not.toContain('<!--');
        }
      }
    }
    // Where a table ends its item or its quote, with text after it, a closer stands on a line of
    // the container above the empty line, never at the first column under it (pandoc's lazy lines).
    for (const name of ['marked', 'accepted'] as const) {
      expect(files[name], name).toMatch(
        /\n {2}\+-+\+-+\+\n {2}(?:<!--\/[a-z0-9]+-->)+\n\nText after the list\./,
      );
      expect(files[name], name).toMatch(
        /\n> \+-+\+-+\+\n>(?:<!--\/[a-z0-9]+-->)+\n\nText after the quote\./,
      );
    }
    expect(files.edited).toContain('  | Plums and quinces | sweet   |');
    expect(files.edited).toContain('> | Figsx   | dry     |');
    expect(files.marked).toMatch(/\n {2}<!--cmt [a-z0-9]+-->\n\n {2}\+-/);
    expect(files.marked).toMatch(/\n> <!--cmt [a-z0-9]+-->\n>\n> \+-/);
  });

  it('has two broken tables for its guards', () => {
    expect(grids(files.long)[0]!.some((line) => line.length !== 21)).toBe(true);
    expect(grids(files.marker)[0]!.join('\n')).toContain('<!--ins');
  });

  it('has the words it looks for in each file, and tells a table from its lines', () => {
    for (const name of ['plain', 'edited', 'marked'] as const) {
      const view = newestView(files[name]).text;
      for (const word of GRID_WORDS[name]) expect(view, `${name}: ${word}`).toContain(word);
    }
    const around = (inside: string) => `Before the tables. ${inside} After the tables.`;
    expect(gridProblem(around('Fruit Notes Apples red'), ['Fruit', 'Apples'])).toBeNull();
    expect(gridProblem(around('Fruit Notes'), ['Fruit', 'Apples'])).toMatch(/^"Apples" is missing/);
    expect(gridProblem(around('+———+ Fruit Apples'), ['Fruit', 'Apples'])).toMatch(/^a rule shows/);
    expect(gridProblem(around('+\\-\\-\\-\\-+ Fruit'), ['Fruit'])).toMatch(/^a rule shows/);
    expect(gridProblem(around('Fruit | Apples'), ['Fruit', 'Apples'])).toMatch(/^a bar shows/);
    expect(gridProblem('Fruit Apples', ['Fruit'])).toMatch(/^the paragraphs around/);
  });
});

describe('the Quarto check’s callout probe (#1704)', () => {
  it('has a comment at the start of each callout body, none on a fence and none before a title', () => {
    const marked = calloutsCommented();
    expect(newestView(marked).text).toBe(calloutProbe());
    expect(marked.match(/<!--cmt /g)).toHaveLength(5);
    for (const line of marked.split('\n')) {
      if (/^ *:::/.test(line)) expect(line).not.toContain('<!--');
    }
    // In the item, the opener has a line of the item's own under the fence.
    expect(marked).toContain('  ::: {.callout-note}\n  <!--cmt ');
    // A heading at the start of a body is the callout's title: the opener stands in it.
    expect(marked).toMatch(/\n## <!--cmt \w{4}-->A title<!--\/\w{4}-->\n/);
    expect(marked).toMatch(/\n {2}## <!--cmt \w{4}-->An item title<!--\/\w{4}-->\n/);
    // A triple-click on a body's first line, in a quote and in an item: the opener takes a line of
    // its own under the fence, the closer ends the line's text, and no marker starts the next line
    // (the review of #1973).
    for (const line of marked.split('\n')) {
      expect(line, line).not.toMatch(/^(?:> | {2})<!--\//);
    }
    expect(marked).toMatch(
      /\n> ::: \{\.callout-important\}\n> <!--cmt \w{4}-->\n> The first line in a quote,<!--\/\w{4}-->\n> and/,
    );
    expect(marked).toMatch(
      /\n {2}::: \{\.callout-caution\}\n {2}<!--cmt \w{4}-->\n {2}The first line in an item,<!--\/\w{4}-->\n {2}and/,
    );
  });
});

describe('the Quarto check’s first-word probe (#2268, #2286)', () => {
  it('has each first word as a plain insertion, the heading written as before, no marker on a fence', () => {
    const typed = firstWordsTyped();
    const view = newestView(typed).text;
    for (const words of [
      'Hi\n:::',
      'New The body.',
      '> New The body in a quote.',
      '  New The body in an item.',
      '## Title',
    ]) {
      expect(view).toContain(words);
    }
    for (const line of typed.split('\n')) {
      if (/^[ >]*:::/.test(line)) expect(line).not.toContain('<!--');
    }
    // An opener alone on a line under a fence, and none in front of the heading.
    expect(typed).toMatch(/::: \{\.callout-tip\}\n<!--ins [a-z0-9]{4}-->\n\nNew /);
    expect(applyChanges(typed, rejectAll(typed)).split('<!-- redlines')[0]!.trimEnd()).toBe(
      firstWordProbe().trimEnd(),
    );
    expect(newestView(firstWordProbe()).text).toBe(firstWordProbe());
  });
});
