import { describe, expect, it } from 'vitest';
import { expressionOf, MAX_MATCHES, replacementFor, searchDoc } from './search.ts';

const rx = { regex: true };
const texts = (doc: string, query: string, options = {}) =>
  searchDoc(doc, query, options).matches.map((m) => doc.slice(m.from, m.to));

describe('regular expressions', () => {
  it('never match nothing: empty matches are left out, and the search ends', () => {
    expect(searchDoc('abc\n', '^', rx).matches).toEqual([]);
    expect(searchDoc('abc\n', '\\b', rx).matches).toEqual([]);
    expect(texts('baab a\n', 'a*', rx)).toEqual(['aa', 'a']);
  });

  it('^ and $ match at the ends of each line', () => {
    expect(texts('one\ntwo\n', '^t\\w+$', rx)).toEqual(['two']);
    expect(texts('one\ntwo\n', '^\\w', rx)).toEqual(['o', 't']);
  });

  it('take a pattern that only a plain expression accepts', () => {
    expect(texts('a-b_c\n', '\\-', rx)).toEqual(['-']);
    expect(texts('a-b_c\n', '\\_', rx)).toEqual(['_']);
    expect(expressionOf('(', { ...rx, matchCase: false, wholeWord: false })).toBeNull();
  });

  it('work with Whole Word', () => {
    expect(texts('cat concat cat.\n', 'cat|con', { ...rx, wholeWord: true })).toEqual([
      'cat',
      'cat',
    ]);
  });

  it('that can run without end are refused, not run', () => {
    const doc = `${'a'.repeat(40)}!\n`;
    for (const bad of ['(a+)+$', '(a*)*b', '(\\w+\\s?)+$', '(a+){2,}']) {
      expect(searchDoc(doc, bad, rx).invalid, bad).toBe(true);
    }
    expect(searchDoc('a+ b\n', '(a\\+)+', rx).invalid).toBe(false);
    expect(searchDoc('ab-12\n', '([a-z]+)-(\\d+)', rx).invalid).toBe(false);
  });

  it('stop at a cap of matches', () => {
    const doc = 'a '.repeat(MAX_MATCHES + 50);
    expect(searchDoc(doc, 'a').matches).toHaveLength(MAX_MATCHES);
  });
});

describe('the replacement', () => {
  const match = (found: RegExpExecArray) => ({
    from: 0,
    to: 0,
    groups: [...found],
    ...(found.groups ? { named: found.groups } : {}),
  });

  it('fills in groups as JavaScript does', () => {
    const m = match(/(a)|(b)/.exec('b')!);
    // The group that took no part is empty, not "$1".
    expect(replacementFor(m, '[$1|$2|$&|$$]')).toBe('[|b|b|$]');
    // No such group: as written. $10 with two groups is $1 and a 0.
    expect(replacementFor(m, '$3 $10')).toBe('$3 0');
    expect(replacementFor(m, '$1x')).toBe('x');
  });

  it('fills in named groups', () => {
    const m = match(/(?<year>\d+)-(?<month>\d+)/.exec('2026-11')!);
    expect(replacementFor(m, '$<month>/$<year> $<none>.')).toBe('11/2026 .');
    expect(replacementFor({ from: 0, to: 0, groups: ['x'] }, '$<year>')).toBe('$<year>');
  });

  it('leaves a plain search’s text as it is', () => {
    expect(replacementFor({ from: 0, to: 0 }, '$1 $&')).toBe('$1 $&');
  });
});

describe('a picture embedded as a data: address (#1622)', () => {
  /** The letters of a picture: they hold e, A, image and base64, which a reader never sees. */
  const letters = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQ';
  const picture = `data:image/png;base64,${letters.repeat(300)}`;
  const doc = `Some text here.\n\n![A red caret](${picture})\n\nMore text, here too.\n`;

  it('is no part of what is found, not its letters and not the words of its address', () => {
    for (const query of ['AAA', 'image', 'base64', 'png', 'data:', 'iVBORw0K', 'Gg']) {
      expect(texts(doc, query, { matchCase: true }), query).toEqual([]);
    }
    expect(texts(doc, '^.*$', { ...rx, matchCase: true })).not.toContain(picture);
  });

  it('lets what is around it be found, its alt text too', () => {
    expect(texts(doc, 'text')).toEqual(['text', 'text']);
    expect(texts(doc, 'caret')).toEqual(['caret']);
    // The ten e of the words, and none of the picture's hundreds.
    expect(texts(doc, 'e', { matchCase: true })).toHaveLength(10);
  });

  it('does not use up the matches: the text after a picture is found, however many it holds', () => {
    // 3 thousand A in the picture, and a cap of ten thousand matches: with enough pictures the
    // cap would be used up before the text that follows them.
    const many = `![](data:image/png;base64,${'A'.repeat(4 * MAX_MATCHES)})\nAn A at the end.\n`;
    expect(texts(many, 'A', { matchCase: true })).toEqual(['A', 'A']);
  });

  it('is skipped by a regular expression, which cannot make a match across it', () => {
    expect(texts(doc, 'caret\\]\\([^)]*\\)', rx)).toEqual([]);
    expect(texts(doc, 'Some text here\\.', rx)).toEqual(['Some text here.']);
  });

  it('is skipped where it is the destination of a link, a reference or an image tag', () => {
    const other = [
      `A [link](${picture}) and [ref]: ${picture}`,
      `<img src="${picture}" alt="AAA e">`,
    ].join('\n');
    expect(texts(other, 'AAA', { matchCase: true })).toEqual(['AAA']);
    expect(texts(other, 'base64')).toEqual([]);
  });

  it('is found as text when it is not base64: a data: address of plain text is a link like any', () => {
    expect(texts('![](data:text/plain,hello%20world)\n', 'hello')).toEqual(['hello']);
  });
});
