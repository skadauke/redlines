import { parse, quoteLevelOf } from '@redlines/format';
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

// Blocks put in a quote, or taken out of one (#1882, format §2.6 "Quote levels"): a mark of one
// paragraph, or a replacement of the blocks, and both are named for what was done.
describe('a quote put around blocks, or taken off them', () => {
  const marks = [...PEOPLE, 'marks:', '  m2bd: {by: bo, at: 2026-10-31T09:30Z}'];
  const labelOf = (body: string) => {
    const parsed = parse(file(body, marks));
    return changeTexts(parsed, parsed.marks[0]!);
  };

  it('names the operation', () => {
    expect(formatLabel([{ kind: 'quote', on: true }])).toBe('Quote');
    expect(formatLabel([{ kind: 'quote', on: false }])).toBe('Removed quote');
  });

  it('names a paragraph made a quote, and a quote taken off its paragraph', () => {
    expect(labelOf('> <!--fmt m2bd was=p-->\n>\n> One.<!--/m2bd-->')).toEqual({
      old: '',
      added: '',
      label: 'Quote',
    });
    expect(labelOf('<!--fmt m2bd was=quote-->\n\nOne.<!--/m2bd-->')).toEqual({
      old: '',
      added: '',
      label: 'Removed quote',
    });
    // Any other block made a paragraph keeps its name.
    expect(labelOf('<!--fmt m2bd was=h2-->\n\nOne.<!--/m2bd-->').label).toBe('Paragraph');
  });

  it('names a replacement that only put blocks in a quote, or took one quote off them', () => {
    expect(
      labelOf(
        '<!--sub m2bd ## Title\\n\\n- one\\n- two-->\n\n> ## Title\n>\n> - one\n> - two<!--/m2bd-->',
      ),
    ).toEqual({ old: '', added: '', label: 'Quote' });
    expect(
      labelOf('- one\n\n<!--sub m2bd - > two\\n  >\\n  > three-->\n- two\n\n  three<!--/m2bd-->'),
    ).toEqual({ old: '', added: '', label: 'Removed quote' });
  });

  it.each([
    ['one paragraph', 'One.', '> One.', 'on'],
    ['two blocks, and the blank line between', 'One.\n\n## Two', '> One.\n>\n> ## Two', 'on'],
    [
      'an item of a list, parted from it',
      '- one\n- two\n- three',
      '- one\n\n> - two\n\n- three',
      'on',
    ],
    ['a quote in a quote', '> One.', '> > One.', 'on'],
    ['a quote with no space after its mark', '>One.\n>Two.', 'One.\nTwo.', 'off'],
    ['one level of two', '> > One.\n> > Two.', '> One.\n> Two.', 'off'],
    ['a block out of a quote of two', '> One.\n>\n> Two.', '> One.\n\nTwo.', 'off'],
    ['an alert, whose type line goes with its quote', '> [!NOTE]\n> One.', 'One.', 'off'],
    ['a quote in an item', '- > One.', '- One.', 'off'],
    ['other words', '> One.', 'Two.', null],
    ['a word more', 'One.', '> One. Two.', null],
    ['one line in and one out', '> One.\n\nTwo.', 'One.\n\n> Two.', null],
    ['two levels at once', 'One.', '> > One.', null],
    ['the same text', '> One.', '> One.', null],
    ['a bullet made a quote', '- One.', '> One.', null],
    ['two paragraphs made one', 'One.\n\nTwo.', '> One.\n> Two.', null],
    ['code made a paragraph', '    code', '> code', null],
    ['one paragraph parted in two', 'One.\nTwo.', '> One.\n>\n> Two.', null],
  ] as const)('reads %s', (_name, old, added, wanted) => {
    expect(quoteLevelOf(old, added)).toBe(wanted);
  });
});
