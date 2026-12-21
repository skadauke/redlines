import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { changeTexts, describeChange, formatLabel } from './shared.ts';
import { file, PEOPLE } from './test-helpers.ts';

describe('formatLabel', () => {
  it('names inline formats, links and clearing', () => {
    expect(formatLabel([{ kind: 'inline', format: 'bold', on: true }])).toBe('Bold');
    expect(formatLabel([{ kind: 'inline', format: 'italic', on: false }])).toBe('Not italic');
    expect(formatLabel([{ kind: 'inline', format: 'strike', on: true }])).toBe('Strikethrough');
    expect(formatLabel([{ kind: 'inline', format: 'code', on: true }])).toBe('Code');
    expect(formatLabel([{ kind: 'link', url: 'https://a.example' }])).toBe('Link');
    expect(formatLabel([{ kind: 'link', url: null }])).toBe('No link');
    expect(formatLabel([{ kind: 'clear' }])).toBe('Plain text');
  });

  it('names the type an alert was changed to, as a person reads it', () => {
    expect(formatLabel([{ kind: 'callout', type: 'tip' }])).toBe('Alert: Tip');
    expect(formatLabel([{ kind: 'callout', type: 'important' }])).toBe('Alert: Important');
    expect(formatLabel([{ kind: 'callout', type: 'info' }])).toBe('Alert: Info');
  });

  it('names subscript and superscript', () => {
    expect(formatLabel([{ kind: 'inline', format: 'sub', on: true }])).toBe('Subscript');
    expect(formatLabel([{ kind: 'inline', format: 'sup', on: false }])).toBe('Not superscript');
  });

  it('names block types, indents and boxes', () => {
    const names = (['p', 'h2', 'ul', 'ol', 'task', 'quote'] as const).map((to) =>
      formatLabel([{ kind: 'block', to }]),
    );
    expect(names).toEqual([
      'Paragraph',
      'Heading 2',
      'Bulleted list',
      'Numbered list',
      'Task list',
      'Quote',
    ]);
    expect(formatLabel([{ kind: 'indent', by: 1 }])).toBe('Indent');
    expect(formatLabel([{ kind: 'indent', by: -1 }])).toBe('Outdent');
    expect(formatLabel([{ kind: 'check', checked: true }])).toBe('Checked');
    expect(formatLabel([{ kind: 'check', checked: false }])).toBe('Unchecked');
  });

  it('joins several operations of one mark', () => {
    expect(
      formatLabel([
        { kind: 'inline', format: 'bold', on: false },
        { kind: 'inline', format: 'italic', on: false },
      ]),
    ).toBe('Not bold, not italic');
    expect(formatLabel([])).toBe('Formatted');
  });

  it('names every operation of a mark, from all its segments', () => {
    // Clearing `a **b** *i* \`c\` z` takes one mark with a segment for each format.
    const parsed = parse(
      file(
        'a <!--fmt m2bd -bold-->b<!--/m2bd--> <!--fmt m2bd -italic-->i<!--/m2bd--> <!--fmt m2bd -code-->c<!--/m2bd--> z',
        [...PEOPLE, 'marks:', '  m2bd: {by: bo, at: 2026-10-31T09:30Z}'],
      ),
    );
    expect(changeTexts(parsed, parsed.marks[0]!).label).toBe('Not bold, not italic, not code');
  });

  it('is what changeTexts gives a format change as its label', () => {
    const parsed = parse(
      file('A <!--fmt m2bd +bold-->**bold**<!--/m2bd--> word.', [
        ...PEOPLE,
        'marks:',
        '  m2bd: {by: bo, at: 2026-10-31T09:30Z}',
      ]),
    );
    expect(changeTexts(parsed, parsed.marks[0]!)).toEqual({ old: '', added: '', label: 'Bold' });
  });
});

describe("a replacement's old text on the card (#1740)", () => {
  // Bo's insertion, deletion and comment in the old text of Ada's replacement: the card quotes the
  // old text as it read, as the struck run draws it, never its markers.
  it.each([
    [
      'an insertion and a deletion',
      'One <!-\\-ins m2bd-\\->new<!-\\-/m2bd-\\-> <!-\\-del p5q6 gone -\\->word.',
      'One new word.',
    ],
    ['a comment', 'One <!-\\-cmt c8d2-\\->two<!-\\-/c8d2-\\-> word.', 'One two word.'],
    ['a highlight', 'One <!-\\-hl r7s8-\\->two<!-\\-/r7s8-\\-> word.', 'One two word.'],
  ])('%s', (_, old, wanted) => {
    const parsed = parse(
      file(`Intro. <!--sub k3x9 ${old}-->Replaced.<!--/k3x9--> End.`, [
        ...PEOPLE,
        'marks:',
        '  k3x9: {by: ada, at: 2026-10-31T09:30Z}',
        '  m2bd: {by: bo, at: 2026-10-31T09:30Z}',
        '  p5q6: {by: bo, at: 2026-10-31T09:30Z}',
        '  r7s8: {by: bo, at: 2026-10-31T09:30Z}',
        'comments:',
        '  c8d2:',
        '    by: bo',
        '    at: 2026-10-31T09:00Z',
        '    text: |-',
        '      Hm.',
      ]),
    );
    const change = parsed.marks.find((mark) => mark.id === 'k3x9')!;
    expect(changeTexts(parsed, change).old).toBe(wanted);
    expect(describeChange(parsed, change)).toBe(`Replaced “${wanted}” with “Replaced.”`);
  });
});
