// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { MARKDOWN_STYLE, renderMarkdown } from './markdown.ts';

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
});

/** A table's rows as their cells' words, the head first. */
const rows = (root: HTMLElement) =>
  [...root.querySelectorAll('tr')].map((tr) => [...tr.children].map((cell) => cell.textContent));

describe('one renderer for every answer (#1956)', () => {
  it('draws a table: its head, its rows, and each column aligned as asked', () => {
    const root = renderMarkdown(
      'Two dates:\n\n| Step | When | Cost |\n| :--- | :---: | ---: |\n| Draft | **June** | $10 |\n| Sign | July | `$0` |\n\nThat is all.',
    );
    expect([...root.children].map((child) => child.tagName)).toEqual(['P', 'DIV', 'P']);
    const wrap = root.querySelector('.rl-md-table');
    expect(wrap?.firstElementChild?.tagName).toBe('TABLE');
    expect(rows(root)).toEqual([
      ['Step', 'When', 'Cost'],
      ['Draft', 'June', '$10'],
      ['Sign', 'July', '$0'],
    ]);
    expect([...root.querySelectorAll('th')].map((th) => th.style.textAlign)).toEqual([
      'left',
      'center',
      'right',
    ]);
    // A cell's words are drawn as any line's are.
    expect(root.querySelector('td strong')?.textContent).toBe('June');
    expect(root.querySelector('td code')?.textContent).toBe('$0');
  });

  it('draws a table without outer pipes, a row as wide as its head, and an escaped pipe', () => {
    const root = renderMarkdown('a | b\n--- | ---\n1 \\| 2 | 3 | 4\nonly');
    expect(rows(root)).toEqual([
      ['a', 'b'],
      ['1 | 2', '3'],
    ]);
    // A line with no pipe ends the table.
    expect(root.querySelector('p')?.textContent).toBe('only');
  });

  it('draws a head alone, and no table where the rule doesn’t match the head', () => {
    expect(rows(renderMarkdown('| a | b |\n|---|---|'))).toEqual([['a', 'b']]);
    for (const text of ['| a | b |\n|---|', 'a | b\nnot a rule', 'x - y | z\n- item']) {
      expect(renderMarkdown(text).querySelector('table'), text).toBeNull();
    }
  });

  it('draws a citation marker with `cite`, and as written without it or when it says so', () => {
    const cited = renderMarkdown('A claim [1], and [2], and [link](https://example.com/a) [3]', {
      cite: (n, written) => {
        if (n === 2) return null;
        const mark = document.createElement('button');
        mark.textContent = written;
        return mark;
      },
    });
    expect([...cited.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['[1]', '[3]']);
    expect(cited.textContent).toContain('[2]');
    expect(renderMarkdown('A claim [1].').textContent).toBe('A claim [1].');
    expect(renderMarkdown('A claim [1].').querySelector('button')).toBeNull();
  });

  it('never makes HTML of the text, in a table either', () => {
    const root = renderMarkdown(
      '| <b>x</b> | <img src=x onerror=alert(1)> |\n|---|---|\n| <i>y</i> | z |',
    );
    expect(root.querySelector('b, img, i, script')).toBeNull();
    expect(rows(root)[0]).toEqual(['<b>x</b>', '<img src=x onerror=alert(1)>']);
  });

  it('puts its look in the page once, at the classes it is asked for', () => {
    const one = renderMarkdown('a');
    renderMarkdown('b', {}, 'rl-qa-prose');
    expect(one.className).toBe('rl-md rl-chat-md');
    expect(document.querySelectorAll('#rl-md-style')).toHaveLength(1);
    expect(document.getElementById('rl-md-style')?.textContent).toBe(MARKDOWN_STYLE);
  });
});

describe('the rules read without backtracking, and draw as before (review of #2032)', () => {
  const headings = (text: string) =>
    [...renderMarkdown(text).querySelectorAll('[role="heading"]')].map((h) => [
      h.getAttribute('aria-level'),
      h.textContent,
    ]);

  it('takes a heading’s closing #s off, and keeps a # that is part of a word', () => {
    expect(headings('# Plan #')).toEqual([['1', 'Plan']]);
    expect(headings('## Plan ##   ')).toEqual([['2', 'Plan']]);
    expect(headings('### Plan\t#')).toEqual([['3', 'Plan']]);
    expect(headings('# In C#')).toEqual([['1', 'In C#']]);
    expect(headings('#  Spaced   ')).toEqual([['1', 'Spaced']]);
    expect(headings('   # Indented')).toEqual([['1', 'Indented']]);
    // An empty heading is drawn empty; #s with no space are a paragraph.
    expect(headings('#')).toEqual([['1', '']]);
    expect(headings('#hashtag')).toEqual([]);
    expect(headings('    # four spaces')).toEqual([]);
  });

  it('draws a rule of three or more of one mark, spaced or not', () => {
    for (const rule of ['---', '***', '___', '- - -', ' * * * * ', '-----']) {
      expect(renderMarkdown(rule).querySelector('hr'), rule).not.toBeNull();
    }
    for (const text of ['--', '-*-', '- - x', '    ---']) {
      expect(renderMarkdown(text).querySelector('hr'), text).toBeNull();
    }
  });

  it('opens a fence with white space after it', () => {
    const root = renderMarkdown('```ts   \nconst a = 1;\n```  ');
    expect(root.querySelector('pre code')?.textContent).toBe('const a = 1;');
  });

  it('starts a table only on a rule of dashes in every column', () => {
    expect(renderMarkdown('a | b\n:-- | --:').querySelector('table')).not.toBeNull();
    expect(renderMarkdown('a | b\n| - | x |').querySelector('table')).toBeNull();
    expect(renderMarkdown('a | b\n| -- | |').querySelector('table')).toBeNull();
  });
});
