import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { itemStartSpaces } from './item-spaces.ts';
import { accept, acceptAll, reject, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import type { BlockType, FormatOp } from './format-ops.ts';
import { formatChange, TAKES_IN } from './format-blocks.ts';
import {
  fineFormat as trackedFormat,
  trackedFormat as trackedFormatOne,
  untrackedFormat,
  untrackedWhat,
} from './formatting.ts';
import { readHtml, readHtmlExactly } from './micromark-read.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { fineEdit as trackedEdit, fineEdits as trackedEdits } from './track.ts';
import {
  ada,
  bo,
  bodyOf,
  context,
  expectBlocksAs,
  expectEveryDecision,
  exactly,
  expectEveryOrderAlike,
  file,
} from './test-helpers.ts';
import type { EditContext, Range, TextChange } from './types.ts';
import { newestView, originalView } from './views.ts';

const ctx = (...ids: string[]): EditContext =>
  context(ada, ids.length > 0 ? ids : ['m2bd', 'n8fx', 'p7qd', 'd3x9', 'g3rp']);
const block = (to: BlockType): FormatOp => ({ kind: 'block', to });
const check = (checked: boolean): FormatOp => ({ kind: 'check', checked });
const indent = (by: 1 | -1): FormatOp => ({ kind: 'indent', by });

/** The body of a file, ending in one line break: a ledger leaves a blank line in front of it. */
const body = (text: string) => `${bodyOf(text).replace(/[\r\n]+$/, '')}\n`;

const rejected = (text: string, id: string) => applyChanges(text, reject(text, id));
/** Every change rejected, one after another. */
function rejectEvery(text: string): string {
  let current = text;
  for (let mark = parse(current).marks[0]; mark; mark = parse(current).marks[0]) {
    current = rejected(current, mark.id);
  }
  return current;
}
const accepted = (text: string, id: string) => applyChanges(text, accept(text, id));

/** The range of `word` in `text`, the first place it stands. */
function rangeOf(text: string, word: string): Range {
  const from = text.indexOf(word);
  if (from === -1) throw new Error(`${word} is not in the text`);
  return { from, to: from + word.length };
}

/** All of the body. */
const all = (text: string): Range => ({
  from: 0,
  to: parse(text).ledgerRange?.from ?? text.length,
});

/**
 * A tracked format change, as the new file. Its new marks are decided in every order, with the
 * other marks, and each state must read as the same decisions without it, with the block structure
 * CommonMark reads that the change asks for.
 */
function changed(text: string, range: Range, op: FormatOp, c: EditContext = ctx()): string {
  const { changes, markIds } = trackedFormat(text, range, op, c);
  const after = applyChanges(text, changes);
  if (markIds.length > 0) {
    expectEveryDecision(JSON.stringify(op), text, after, markIds, { structure: op });
  }
  return after;
}

/** The same with Track Changes off, with the block structure the change asks for. */
function typed(text: string, range: Range, op: FormatOp): string {
  const after = applyChanges(text, untrackedFormat(text, range, op, { author: ada }));
  expectBlocksAs(JSON.stringify(op), after, text, op, Infinity);
  return after;
}

/** A block change with Track Changes off, at the word `at`. */
const untypedAt = (text: string, at: string, to: BlockType) =>
  typed(text, rangeOf(text, at), block(to));

/** `text` as a pattern that matches it. */
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const message = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof EditError) return error.message;
    throw error;
  }
  return 'no error';
};

const IN_PARAGRAPH = 'Accept or reject the changes in this paragraph first.';
const BREAK_PENDING = 'A pending change to a line break is in the way. Decide it first.';
const ON_ITS_OWN = 'with a blank line before and after';

/** One block of each type, as the serializer writes it. */
const FORMS: Record<BlockType, string> = {
  p: 'Text here\n',
  h1: '# Text here\n',
  h2: '## Text here\n',
  h3: '### Text here\n',
  h4: '#### Text here\n',
  h5: '##### Text here\n',
  h6: '###### Text here\n',
  ul: '- Text here\n',
  ol: '1. Text here\n',
  task: '- [ ] Text here\n',
  quote: '> Text here\n',
};
const TYPES = Object.keys(FORMS) as BlockType[];

describe('block types (format §2.6)', () => {
  it('turns a paragraph into a heading as in §2.6', () => {
    const text = 'This paragraph\n';
    const after = changed(text, all(text), block('h2'));
    expect(body(after)).toBe('<!--fmt m2bd was=p-->\n\n## This paragraph<!--/m2bd-->\n');
    expect(rejected(after, 'm2bd')).toBe(text);
    expect(accepted(after, 'm2bd')).toBe('## This paragraph\n');
  });

  it('turns every type into every other, and back by rejecting', () => {
    for (const from of TYPES) {
      for (const to of TYPES) {
        if (from === to) continue;
        const text = FORMS[from];
        const label = `${from} to ${to}`;
        const after = changed(text, all(text), block(to));
        expect(
          parse(after).marks.map((mark) => mark.payload),
          label,
        ).toEqual([`was=${from}`]);
        expect(rejected(after, 'm2bd'), label).toBe(text);
        expect(accepted(after, 'm2bd'), label).toBe(FORMS[to]);
      }
    }
  });

  it('puts the mark where a mark that starts the block goes (format §3.3)', () => {
    const cases: [BlockType, BlockType, string][] = [
      ['p', 'ul', '- <!--fmt m2bd was=p-->\n  Text here<!--/m2bd-->\n'],
      ['p', 'ol', '1. <!--fmt m2bd was=p-->\n   Text here<!--/m2bd-->\n'],
      ['p', 'task', '- [ ] <!--fmt m2bd was=p-->\n  Text here<!--/m2bd-->\n'],
      ['p', 'quote', '> <!--fmt m2bd was=p-->\n>\n> Text here<!--/m2bd-->\n'],
      ['ul', 'p', '<!--fmt m2bd was=ul-->\n\nText here<!--/m2bd-->\n'],
      ['quote', 'h3', '<!--fmt m2bd was=quote-->\n\n### Text here<!--/m2bd-->\n'],
      ['h2', 'ol', '1. <!--fmt m2bd was=h2-->\n   Text here<!--/m2bd-->\n'],
    ];
    for (const [from, to, written] of cases) {
      expect(body(changed(FORMS[from], all(FORMS[from]), block(to))), `${from} to ${to}`).toBe(
        written,
      );
    }
  });

  it('writes > on every line of a quote, and takes it from every line', () => {
    const text = 'Line one\nline two\n';
    const quoted = changed(text, all(text), block('quote'));
    expect(body(quoted)).toBe('> <!--fmt m2bd was=p-->\n>\n> Line one\n> line two<!--/m2bd-->\n');
    expect(rejected(quoted, 'm2bd')).toBe(text);
    expect(accepted(quoted, 'm2bd')).toBe('> Line one\n> line two\n');
    const quote = '> Line one\n> line two\n';
    const plain = changed(quote, all(quote), block('p'));
    expect(body(plain)).toBe('<!--fmt m2bd was=quote-->\n\nLine one\nline two<!--/m2bd-->\n');
    expect(rejected(plain, 'm2bd')).toBe(quote);
    // A list item keeps its other lines as they are: they go on from the first.
    const item = changed(text, all(text), block('ul'));
    expect(accepted(item, 'm2bd')).toBe('- Line one\nline two\n');
    expect(rejected(item, 'm2bd')).toBe(text);
  });

  it('keeps old syntax that the serializer would write otherwise, to give back the bytes', () => {
    const cases: [string, BlockType, string][] = [
      ['* Item here\n', 'p', 'was=ul=*\\x20'],
      ['3. Item here\n', 'ul', 'was=ol=3.\\x20'],
      ['1) Item here\n', 'p', 'was=ol=1)\\x20'],
      ['#  Two spaces\n', 'p', 'was=h1=#\\x20\\x20'],
      ['- [x] Done here\n', 'p', 'was=task=-\\x20[x]\\x20'],
      ['-   Wide item\n', 'h2', 'was=ul=-\\x20\\x20\\x20'],
    ];
    for (const [text, to, payload] of cases) {
      const after = changed(text, all(text), block(to));
      expect(parse(after).marks[0]?.payload, text).toBe(payload);
      expect(rejected(after, 'm2bd'), text).toBe(text);
    }
  });

  it('changes each selected block with its own mark, in one group', () => {
    const text = 'One\n\nTwo\n';
    const { changes, markIds } = trackedFormat(text, all(text), block('h2'), ctx());
    expect(markIds).toEqual(['m2bd', 'n8fx']);
    const after = applyChanges(text, changes);
    expect(body(after)).toBe(
      '<!--fmt m2bd was=p-->\n\n## One<!--/m2bd-->\n\n<!--fmt n8fx was=p-->\n\n## Two<!--/n8fx-->\n',
    );
    const { marks } = parse(after).ledger;
    expect(marks['m2bd']?.group).toBe('p7qd');
    expect(marks['n8fx']?.group).toBe('p7qd');
    expect(rejected(rejected(after, 'm2bd'), 'n8fx')).toBe(text);
  });

  it('keeps a CRLF file CRLF', () => {
    const text = 'This paragraph\r\n\r\nLine one\r\nline two\r\n';
    for (const to of ['h2', 'quote', 'ul'] as const) {
      const range = to === 'h2' ? rangeOf(text, 'This') : all(text);
      const after = changed(text, range, block(to));
      expect(after.replace(/\r\n/g, ''), to).not.toContain('\n');
      for (const id of parse(after).marks.map((mark) => mark.id)) {
        expect(rejected(after, id).replace(/\r\n/g, ''), to).not.toContain('\n');
      }
      expect(
        parse(after).marks.reduce((t, mark) => rejected(t, mark.id), after),
        to,
      ).toBe(text);
    }
  });

  it('changes nothing where the block has the type already', () => {
    const text = '## Heading\n';
    expect(trackedFormat(text, all(text), block('h2'), ctx()).changes).toEqual([]);
  });

  it('changes a list item between the types of list where it stands', () => {
    const list = '- a\n- b\n- c\n';
    const numbered = changed(list, rangeOf(list, 'b'), block('ol'));
    expect(body(numbered)).toBe('- a\n1. <!--fmt m2bd was=ul-->\n   b<!--/m2bd-->\n- c\n');
    expect(rejected(numbered, 'm2bd')).toBe(list);
    expect(accepted(numbered, 'm2bd')).toBe('- a\n1. b\n- c\n');
    const tasks = changed(list, all(list), block('task'));
    expect(accepted(tasks, 'm2bd')).toContain('- [ ] a');
    expect(parse(tasks).marks).toHaveLength(3);
    // A nested item stays nested.
    const nested = '- a\n  - b\n';
    expect(accepted(changed(nested, rangeOf(nested, 'b'), block('ol')), 'm2bd')).toBe(
      '- a\n  1. b\n',
    );
    // An item with lines under it moves them back with its text when its bullet gets narrower, as a
    // wider one moves them in (#2477), and rejecting moves them in again.
    const parent = '1. a\n   - child\n';
    const bulleted = changed(parent, rangeOf(parent, 'a'), block('ul'));
    expect(body(bulleted)).toBe(
      '- <!--fmt m2bd was=ol was=column=3-->\n  a\n  - child<!--/m2bd-->\n',
    );
    expect(accepted(bulleted, 'm2bd')).toBe('- a\n  - child\n');
    expect(rejected(bulleted, 'm2bd')).toBe(parent);
  });

  it('refuses a list type that would read the next item, or the lines under it, otherwise', () => {
    const numbered = '1. a\n2. b\n3. c\n';
    expect(message(() => changed(numbered, rangeOf(numbered, 'b'), block('ul')))).toMatch(
      /numbered item after it/,
    );
    expect(message(() => changed(numbered, rangeOf(numbered, 'b'), block('ul')))).toMatch(
      /Turn off Track Changes to renumber this list/,
    );
    // With Track Changes off, the whole list changes together.
    expect(typed(numbered, all(numbered), block('ul'))).toBe('- a\n- b\n- c\n');
    // More than six items at a time are too many to check together.
    const six = '- a\n- b\n- c\n- d\n- e\n- f\n- g\n';
    const ids = ctx('m2bd', 'n8fx', 'p7qd', 'd3x9', 'g3rp', 'h4kz', 'k3x9', 'b2c3');
    expect(message(() => changed(six, all(six), block('ol'), ids))).toMatch(
      /Change up to six items at a time/,
    );
  });

  it('moves the lines under an item with its text when its bullet gets wider (#1601)', () => {
    // `1. ` puts the text a column further in than `- `: the lines under the item move with it, in
    // the same change, and rejecting moves them back (`was=column=2`).
    const parent = '- a\n  - child\n    - grand\n\n  more\n- b\n';
    const numbered = changed(parent, rangeOf(parent, 'a'), block('ol'));
    expect(body(numbered)).toBe(
      '1. <!--fmt m2bd was=ul was=column=2-->\n   a\n   - child\n     - grand\n\n   more<!--/m2bd-->\n- b\n',
    );
    expect(rejected(numbered, 'm2bd')).toBe(parent);
    expect(body(accepted(numbered, 'm2bd'))).toBe(
      '1. a\n   - child\n     - grand\n\n   more\n- b\n',
    );
    expect(formatChange(parse(numbered), parse(numbered).marks[0]!)).toEqual([block('ol')]);
    expect(untypedAt(parent, 'a', 'ol')).toBe('1. a\n   - child\n     - grand\n\n   more\n- b\n');
    // A quote and a fence under it, a task, a nested item, a lazy line of its own text, CRLF.
    for (const [text, to] of [
      ['- target\n  > q\n', 'ol'],
      ['- [ ] target\n  - child\n', 'ol'],
      ['- p\n  - target\n    - child\n', 'ol'],
      ['- target\nlazy\n  - child\n', 'ol'],
      ['- target\r\n  - child\r\n', 'ol'],
    ] as const) {
      const after = changed(text, rangeOf(text, 'target'), block(to));
      const id = parse(after).marks[0]!.id;
      expect(rejected(after, id), JSON.stringify(text)).toBe(text);
      typed(text, rangeOf(text, 'target'), block(to));
    }
    // Your own change goes back whole when the item gets its old type again.
    const back = changed(numbered, rangeOf(numbered, 'a'), block('ul'));
    expect(back).toBe(parent);
    // With Track Changes off a fence under it moves too; with it on, a closer can't end a fence,
    // and the old words stay.
    const fence = '- target\n  ```\n  c\n  ```\n';
    expect(untypedAt(fence, 'target', 'ol')).toBe('1. target\n   ```\n   c\n   ```\n');
    expect(message(() => changed(fence, rangeOf(fence, 'target'), block('ol')))).toMatch(
      /wider bullet/,
    );
    // A lazy line goes on a paragraph of the item, its own or a child's, at any indent: it is the
    // item's, and so are the lines after it at the item's text, which move with it (CommonMark's
    // extent of the item). At the top level, under a sublist, after a quote, and in a nested item.
    for (const [text, moved] of [
      ['- target\n  - sub\nlazy\n  - x\n', '1. target\n   - sub\n lazy\n   - x\n'],
      ['- target\n  - sub\nlazy\n  > q\n', '1. target\n   - sub\n lazy\n   > q\n'],
      ['- target\n  > q\nlazy\n  - x\n', '1. target\n   > q\n lazy\n   - x\n'],
      ['- target\nlazy\n  - x\n', '1. target\n lazy\n   - x\n'],
      ['- target\n  - sub\n lazy\n', '1. target\n   - sub\n  lazy\n'],
      [
        '- p\n  - target\n    - sub\n  lazy\n    - x\n',
        '- p\n  1. target\n     - sub\n   lazy\n     - x\n',
      ],
    ] as const) {
      const after = changed(text, rangeOf(text, 'target'), block('ol'));
      expect(rejected(after, 'm2bd'), JSON.stringify(text)).toBe(text);
      expect(body(accepted(after, 'm2bd')), JSON.stringify(text)).toBe(moved);
      expect(untypedAt(text, 'target', 'ol'), JSON.stringify(text)).toBe(moved);
    }
    // A line that starts a block of its own ends the item there: what follows is not moved.
    const sibling = '- target\n  - sub\n- y\n  - x\n';
    expect(untypedAt(sibling, 'target', 'ol')).toBe('1. target\n   - sub\n- y\n  - x\n');
    // An item in a quote doesn't change type at all, as before.
    const quoted = '> - target\n>   - sub\n> lazy\n>   - x\n';
    expect(message(() => changed(quoted, rangeOf(quoted, 'target'), block('ol')))).toMatch(
      /inside a list or a quote/,
    );
    // A lazy line that a reading could take as a heading's underline, or as the next item of the
    // numbered list, can't move with it and read as it did, nor a line indented with a tab.
    for (const text of [
      '- target\n  - sub\n===\n  - x\n',
      '- target\n  - sub\n2. two\n  - x\n',
      '- target\n\t- child\n',
    ]) {
      expect(
        message(() => changed(text, rangeOf(text, 'target'), block('ol'))),
        JSON.stringify(text),
      ).toMatch(/wider bullet/);
      expect(
        message(() => untypedAt(text, 'target', 'ol')),
        JSON.stringify(text),
      ).toMatch(/wider bullet/);
    }
  });

  it('keeps the column of the text with a narrower bullet (#263, #1601)', () => {
    // The bullet at two columns is a list of its own under `1. ` (text at three), and an item of
    // the item once it is `- ` or `- [ ] `: the bullet gets the spaces that keep the text at three,
    // `-  `, so that every line under it is read as it was.
    for (const [head, word, bullet] of [
      ['1. _f_ k, target', 'target', '-  '],
      ['10. word', 'word', '-   '],
    ] as const) {
      const text = `${head}\n  - alpha (b)\n`;
      for (const to of ['ul', 'task'] as const) {
        const label = `${head} to ${to}`;
        const after = changed(text, rangeOf(text, word), block(to));
        const marker = to === 'task' ? `${bullet}[ ] ` : bullet;
        expect(accepted(after, 'm2bd'), label).toMatch(new RegExp(`^${escape(marker)}`));
        expect(rejected(after, 'm2bd'), label).toBe(text);
        expect(untypedAt(text, word, to), `off: ${label}`).toMatch(
          new RegExp(`^${escape(marker)}`),
        );
      }
    }
    // What stands under the item at the columns between, in any block, is read at the column it
    // starts at, quote markers included: a quote, a fence, a bullet after a child or a blank.
    const under = [
      '1. target\n  > q\n2. nx\n',
      '1. target\n   - c\n  > q\n',
      '1. target\n\n  > q\n',
      '1. target\n  ```\n  code\n  ```\n',
      '1. target\n  - a\n    - b\n',
      '1. target\n  # h\n',
      '1. target\n  ---\n',
      '1. target\n\n  text after a blank\n',
      '10. target\n   > q\n',
      '10. target\n   - q\n',
      '1. target\r\n  > q\r\n',
    ];
    for (const text of under) {
      for (const to of ['ul', 'task'] as const) {
        const label = `${JSON.stringify(text)} to ${to}`;
        const after = changed(text, rangeOf(text, 'target'), block(to));
        expect(rejected(after, 'm2bd'), label).toBe(text);
        typed(text, rangeOf(text, 'target'), block(to));
      }
    }
    // HTML under the item is refused as HTML before it comes to columns: never written.
    const html = '1. target\n  <div>\n  x\n  </div>\n';
    expect(message(() => changed(html, rangeOf(html, 'target'), block('ul')))).toMatch(/HTML/);
    // A lazy line of the item's own paragraph is the line it is, and a line that starts a block
    // stands where it stood: at every indent of the item, with Track Changes on and off.
    for (const pad of ['', ' ', '  ', '   ']) {
      for (const lazy of ['- a', '> q', '1. a']) {
        for (const wide of [false, true]) {
          const old = wide ? '10. ' : '1. ';
          const text = `${pad}${old}target\n${' '.repeat(pad.length + 2)}${lazy}\n`;
          for (const to of ['ul', 'task'] as const) {
            changed(text, rangeOf(text, 'target'), block(to));
            typed(text, rangeOf(text, 'target'), block(to));
          }
        }
      }
    }
    // A child that stands three columns past the old text of `1. ` (or `10. `) stays three past.
    for (const pad of ['', ' ', '  ', '   ']) {
      for (const [head, width] of [
        ['1. ', 3],
        ['10. ', 4],
      ] as const) {
        for (const child of ['- a', '> q', '```\nc\n```', '1. a']) {
          const at = (past: number) =>
            child
              .split('\n')
              .map((line) => `${pad}${' '.repeat(width + past)}${line}`)
              .join('\n');
          for (const to of ['ul', 'task'] as const) {
            const text = `${pad}${head}target\n${at(3)}\n`;
            const after = changed(text, rangeOf(text, 'target'), block(to));
            expect(rejected(after, 'm2bd'), text).toBe(text);
            typed(text, rangeOf(text, 'target'), block(to));
            // Two columns past the old text (one past `10. `) it is a child in both, and the
            // bullet is the one the serializer writes.
            const near = `${pad}${head}target\n${at(width === 3 ? 2 : 1)}\n`;
            expect(untypedAt(near, 'target', to).slice(pad.length), `near ${text}`).toMatch(
              to === 'ul' ? /^- target/ : /^- \[ \] target/,
            );
          }
        }
      }
    }
    // A child's own children are the child's, and a lazy `2. a` reads alike in both: the bullet is
    // the one the serializer writes.
    expect(untypedAt('1. target\n   - a\n        - b\n', 'target', 'ul')).toMatch(/^- target/);
    expect(untypedAt('1. target\n    2. a\n', 'target', 'ul')).toMatch(/^- target/);
    // More spaces than a list item's text can start after are code: those stay refused.
    const far = '1000000. target\n       - q\n';
    expect(message(() => changed(far, rangeOf(far, 'target'), block('ul')))).toMatch(
      /narrower bullet/,
    );
    // A number other than 1 that text or code above can read as more of its own, where a bullet
    // would start a list, stays refused; one that goes on its list, or starts the body, is written.
    for (const text of [
      ' bee\n2. target\n  1. a\n    1. a\n',
      '    * code\n\n2. target\n      1. c\n     ```\n',
    ]) {
      expect(
        message(() => changed(text, rangeOf(text, 'target'), block('ul'))),
        JSON.stringify(text),
      ).toMatch(/narrower bullet|start a block of its own/);
    }
    for (const text of [
      '1. a\n2. target\n  > q\n',
      '2. target\n  > q\n',
      'Intro\n\n2. target\n  > q\n',
    ]) {
      expect(untypedAt(text, 'target', 'ul'), JSON.stringify(text)).toContain('-  target');
    }
    // Lines that read the same in both are no reason.
    for (const text of [
      '1. target\n   - child\n  lazy of child\n',
      '1. target\n   ```\n  code\n   ```\n',
      '1. target\n   > q\n',
      '1. target\n\nafter\n',
      '1. target\n >q\n',
    ]) {
      // Other rules may still refuse some of these (a numbered item after); not this one.
      expect(
        message(() => untypedAt(text, 'target', 'ul')),
        text,
      ).not.toMatch(/narrower|wider/);
    }
    // Lines at or past its text stay its own, and move back with its text as the bullet narrows
    // (#2477).
    const inside = '1. a\n   - child\n';
    expect(accepted(changed(inside, rangeOf(inside, 'a'), block('task')), 'm2bd')).toBe(
      '- [ ] a\n  - child\n',
    );
    const same = '- a\n  - child\n';
    expect(accepted(changed(same, rangeOf(same, 'a'), block('task')), 'm2bd')).toBe(
      '- [ ] a\n  - child\n',
    );
  });

  it('changes a block right under a heading, a thematic break or a closing fence (rule 2)', () => {
    const cases: [string, string][] = [
      ['## Heading\nText under it.\n', 'Text'],
      ['# Heading #\nText under it.\n\nNext.\n', 'Text'],
      ['Intro.\n\n---\nText under it.\n', 'Text'],
      ['Intro.\n\n* * *\nText under it.\n', 'Text'],
      ['Intro.\n\n___\n> Quoted under it.\n', 'Quoted'],
      ['```\ncode\n```\nText under it.\n', 'Text'],
      ['~~~~ js\ncode\n~~~~~\nText under it.\n', 'Text'],
      ['```\ncode\n```\n- item under it\n', 'item'],
    ];
    for (const [text, word] of cases) {
      for (const to of ['p', 'h2', 'quote', 'ul', 'ol'] as const) {
        const range = rangeOf(text, word);
        const here = word === 'item' || word === 'Quoted';
        if (to === 'p' && !here) continue;
        if (to === 'quote' && word === 'Quoted') continue;
        if (to === 'ul' && word === 'item') continue;
        const label = `${JSON.stringify(text)} to ${to}`;
        const after = changed(text, range, block(to));
        const ids = parse(after).marks.map((mark) => mark.id);
        expect(ids.length, label).toBe(1);
        expect(rejected(after, ids[0]!), label).toBe(text);
      }
    }
  });

  it('still refuses a block that has text or a list item right above it (rule 2)', () => {
    for (const [text, word] of [
      ['Text\n- item\n', 'item'],
      ['```\ncode\n``` js\nText in the fence.\n', 'Text'],
      ['    code\nText under it.\n', 'Text'],
    ] as const) {
      const said = message(() => changed(text, rangeOf(text, word), block('quote')));
      expect(said, JSON.stringify(text)).not.toBe('no error');
    }
  });

  it('refuses a block that does not stand on its own, or that is in another block', () => {
    for (const [text, word, to] of [
      ['- a\n- b\n', 'b', 'h2'],
      ['Text\n- b\n', 'Text', 'quote'],
      ['## Heading\nText under it.\n', 'Heading', 'p'],
    ] as const) {
      expect(
        message(() => changed(text, rangeOf(text, word), block(to))),
        text,
      ).toContain(ON_ITS_OWN);
    }
    for (const [text, word] of [
      ['- a\n\n  more here\n', 'more'],
      ['> - a\n', 'a'],
      ['> > a\n', 'a'],
    ] as const) {
      expect(
        message(() => changed(text, rangeOf(text, word), block('h2'))),
        text,
      ).toMatch(/inside a list or a quote/);
    }
  });

  it('joins the lines of a paragraph made a heading (#1601)', () => {
    // A heading is one line. With Track Changes off the lines are joined with a space, a hard break
    // of two spaces and a quote's `> ` with them; tracked, the line breaks can't be given back by a
    // change of format, and the block is replaced, one change that rejecting takes back.
    for (const [text, word, to, joined] of [
      ['Line one\nline two\n', 'one', 'h2', '## Line one line two\n'],
      ['Intro\n\none  \ntwo\n  three\n', 'one', 'h1', 'Intro\n\n# one two three\n'],
      ['Intro\n\n> one\n> two\n', 'one', 'h2', 'Intro\n\n## one two\n'],
      ['one *it\ntwo* end\n', 'one', 'h3', '### one *it two* end\n'],
      ['one\r\ntwo\r\n', 'one', 'h2', '## one two\r\n'],
      ['Intro\n\n- one\n  two\n', 'one', 'h2', 'Intro\n\n## one two\n'],
    ] as const) {
      expect(untypedAt(text, word, to), JSON.stringify(text)).toBe(joined);
    }
    for (const text of ['Line one\nline two\n', 'one\r\ntwo\r\n', 'Intro\n\none\ntwo\n\nnext\n']) {
      const range = rangeOf(text, 'one');
      const { changes, markIds } = trackedFormatOne(text, range, block('h2'), ctx());
      const after = applyChanges(text, changes);
      expect(markIds, JSON.stringify(text)).toHaveLength(1);
      expectEveryDecision('h2', text, after, markIds, { structure: block('h2') });
      expect(rejected(after, markIds[0]!), JSON.stringify(text)).toBe(text);
      expect(body(accepted(after, markIds[0]!))).toMatch(/^## (?:Line )?one (?:line )?two/m);
    }
    // A line that ends in a hard break's backslash would read otherwise joined: refused as before.
    const hard = 'Intro\n\none\\\ntwo\n';
    expect(message(() => untypedAt(hard, 'one', 'h2'))).toContain('A heading is one line');
    // In a document typed in one go, a line break between the lines that is your own split's can't
    // be joined as typed text: rejecting the split joins them with no space, and the join would take
    // its decision away (own-block-random seed 148). As for any block with a pending line break,
    // the fine form is refused; the unit's replacement would fold your own changes in, and
    // rejecting it would lose them (C3 of #1899's sweep). The paragraph is all your own typing, so
    // it is typed again as a heading, in one go (#2170 review): rejected, it is gone, as before you
    // typed it; accepted, the heading.
    const typedDoc = file(
      'Intro<!--ins k3x9--><!--split s3vb-->\n\nA Zq<!--split q4wz-->\nNext words<!--/k3x9-->',
      { k3x9: 'ada', s3vb: 'ada', q4wz: 'ada' },
    );
    const caret = { from: typedDoc.indexOf('Zq') + 2, to: typedDoc.indexOf('Zq') + 2 };
    expect(message(() => trackedFormat(typedDoc, caret, block('h2'), ctx('n8fx')))).toBe(
      BREAK_PENDING,
    );
    const retyped = trackedFormatOne(
      typedDoc,
      caret,
      block('h2'),
      ctx('n8fx', 'g3rp', 'h4kz', 'q6r4', 't8v3', 'w2c4', 'x5d6', 'y7f8'),
    );
    const retypedOn = applyChanges(typedDoc, retyped.changes);
    expectSound('h2 typed again', retypedOn);
    expect(retypedOn).not.toContain('<!-\\-');
    expect(body(rejectEvery(retypedOn))).toBe('Intro\n');
    expect(body(newestView(retypedOn).text)).toBe('Intro\n\n## A Zq Next words\n');
    // Without tracking, the split's pending line break is in the way as well: the person decides it.
    expect(message(() => untrackedFormat(typedDoc, caret, block('h2'), { author: ada }))).toBe(
      'A pending change to a line break is in the way. Decide it first.',
    );
  });

  it('takes an item at the left edge out of its list to be a heading or a quote (#1601)', () => {
    // With Track Changes off the item's bullet goes and the heading's #s or the quote's > take its
    // place: a heading starts a block of its own after any line, and the items after it start a
    // list again. Tracked, the list is replaced where a unit holds it.
    for (const [text, word, to, out] of [
      ['- One\n- Two\n', 'One', 'h2', '## One\n- Two\n'],
      ['- One\n- Two\n', 'Two', 'h2', '- One\n## Two\n'],
      ['1. One\n2. Two\n3. Three\n', 'Two', 'h3', '1. One\n### Two\n3. Three\n'],
      ['- [ ] One\n- [x] Two\n', 'Two', 'h1', '- [ ] One\n# Two\n'],
      ['Intro.\n\n- One\n- Two\n', 'One', 'quote', 'Intro.\n\n> One\n- Two\n'],
      ['- One\r\n- Two\r\n', 'Two', 'h2', '- One\r\n## Two\r\n'],
    ] as const) {
      expect(untypedAt(text, word, to), JSON.stringify(text)).toBe(out);
    }
    const first = '- One\n- Two\n';
    const { changes, markIds } = trackedFormatOne(first, rangeOf(first, 'One'), block('h2'), ctx());
    const after = applyChanges(first, changes);
    expectEveryDecision('h2', first, after, markIds, { structure: block('h2') });
    expect(rejected(after, markIds[0]!)).toBe(first);
    // Not an item with lines under it, nor one nested in another; not a quote right under a line,
    // which a quote above would take in; nor a number from 2 right under text, which is that text.
    for (const [text, word, to] of [
      ['- One\n  - sub\n- Two\n', 'One', 'h2'],
      ['- One\n  - Two\n', 'Two', 'h2'],
      ['* eff\n > q\n* see\n', 'see', 'quote'],
      ['- One\n- Two\n', 'Two', 'quote'],
      ['text a\n10. bee\n', 'bee', 'h2'],
      ['- One\n\n- Two\n2. Three\n', 'Two', 'quote'],
      // Nor under indented code, after which a number from 2 starts no list, and the lines are text
      // (#1813 review).
      ['    - w0\n10. w1\n3) w2\n3) w3\n', 'w3', 'h2'],
      ['    - w0\n10. w1\n3) w2\n', 'w2', 'h2'],
      ['## Title\n    code\n10. w1\n3) w2\n', 'w2', 'h2'],
    ] as const) {
      expect(
        message(() => untypedAt(text, word, to)),
        JSON.stringify(text),
      ).not.toBe('no error');
    }
  });

  it('refuses what it cannot give back the bytes of, or a heading of more than one line', () => {
    // The fine form of a tracked change can't take line breaks away.
    expect(
      message(() => changed('Line one\nline two\n', rangeOf('Line one', 'one'), block('h2'))),
    ).toContain('A heading is one line');
    for (const text of ['Title\n===\n', '## Title ##\n', '> a\nb\n', '>a\n']) {
      expect(
        message(() => changed(text, all(text), block('p'))),
        text,
      ).toMatch(/can't change type/);
    }
    expect(
      message(() => changed('| a | b |\n| - | - |\n| c | d |\n', { from: 2, to: 3 }, block('h2'))),
    ).toMatch(/can't change type/);
  });

  it("refuses another person's pending change in the block, and makes it with Track Changes off", () => {
    const text = file('Some <!--ins k3x9-->new <!--/k3x9-->text.', { k3x9: 'bo' });
    expect(message(() => changed(text, rangeOf(text, 'Some'), block('h2')))).toBe(IN_PARAGRAPH);
    // With Track Changes off the block's syntax is written, and Bo's insertion stays pending: every
    // order of the decisions reads alike (format §2.6, "Track Changes off").
    for (const to of ['h2', 'quote', 'ul', 'task'] as const) {
      const after = typed(text, rangeOf(text, 'Some'), block(to));
      expect(body(after), to).toMatch(
        /^(?:## |> |- |- \[ \] )Some <!--ins k3x9-->new <!--\/k3x9-->text\.\n$/,
      );
      expectEveryDecision(to, text, after, [], {
        inPlace: true,
        structure: block(to),
        alsoChanged: 1,
      });
    }
  });

  it('tries every decision of your own changes in the block with the new mark', () => {
    const text = file('Some <!--ins k3x9-->new <!--/k3x9-->text <!--del n8fx old -->here.', {
      k3x9: 'ada',
      n8fx: 'ada',
    });
    for (const to of ['h2', 'ul', 'quote'] as const) {
      const after = changed(text, rangeOf(text, 'Some'), block(to), ctx('p7qd'));
      expect(expectEveryDecision(to, text, after, ['p7qd'])).toBe(27);
    }
  });

  it('changes your own block change in place', () => {
    const text = 'Text here\n';
    const heading = changed(text, all(text), block('h2'));
    // Back to what it was: the mark goes.
    expect(changed(heading, all(heading), block('p'), ctx('n8fx'))).toBe(text);
    // To a third type: the mark keeps the type it was.
    const smaller = changed(heading, all(heading), block('h3'), ctx('n8fx'));
    expect(parse(smaller).marks.map((mark) => mark.payload)).toEqual(['was=p']);
    expect(accepted(smaller, parse(smaller).marks[0]?.id ?? '')).toBe('### Text here\n');
    expect(rejected(smaller, parse(smaller).marks[0]?.id ?? '')).toBe(text);
    const item = changed(heading, all(heading), block('ul'), ctx('n8fx'));
    expect(parse(item).marks.map((mark) => mark.payload)).toEqual(['was=p']);
    expect(rejected(item, parse(item).marks[0]?.id ?? '')).toBe(text);
    expect(accepted(item, parse(item).marks[0]?.id ?? '')).toBe('- Text here\n');
  });

  it('changes your own quote and list items in place, in a CRLF file too', () => {
    for (const eol of ['\n', '\r\n']) {
      const text = `Line one${eol}line two${eol}`;
      const quoted = changed(text, all(text), block('quote'));
      expect(changed(quoted, all(quoted), block('p'), ctx('n8fx')), eol).toBe(text);
      const item = changed(quoted, all(quoted), block('ul'), ctx('n8fx'));
      const [mark] = parse(item).marks;
      expect(mark?.payload, eol).toBe('was=p');
      expect(rejected(item, mark?.id ?? ''), eol).toBe(text);
      expect(accepted(item, mark?.id ?? ''), eol).toBe(`- Line one${eol}line two${eol}`);
    }
    // Two items of your own, each turned into a task with its mark kept.
    const two = 'One\n\nTwo\n';
    const items = changed(two, all(two), block('ul'));
    const tasks = changed(items, all(items), block('task'), ctx('d3x9'));
    expect(parse(tasks).marks.map((mark) => mark.payload)).toEqual(['was=p', 'was=p']);
    const back = parse(tasks).marks.reduce((t, mark) => rejected(t, mark.id), tasks);
    expect(back).toBe(two);
  });

  it('types the syntax with Track Changes off', () => {
    expect(typed('This paragraph\n', all('This paragraph\n'), block('h2'))).toBe(
      '## This paragraph\n',
    );
    expect(typed('Line one\nline two\n', all('Line one\nline two\n'), block('quote'))).toBe(
      '> Line one\n> line two\n',
    );
    expect(typed('> Line one\n> line two\n', all('> Line one\n'), block('ul'))).toBe(
      '- Line one\nline two\n',
    );
    expect(typed('- a\n- b\n- c\n', rangeOf('- a\n- b\n- c\n', 'b'), block('ol'))).toBe(
      '- a\n1. b\n- c\n',
    );
  });
});

// Body on an item of a tight list (#2082): with Track Changes off the item leaves its list as a
// paragraph, with a blank line above and below it where its neighbors have text, and each half of
// the list stays tight; tracked, the list is replaced (format §3.12), in every order as it reads.
describe('Body on an item of a tight list (#2082)', () => {
  const rows: [doc: string, word: string, off: string][] = [
    ['- a\n- b\n- c\n', 'b', '- a\n\nb\n\n- c\n'],
    ['- a\n- b\n- c\n', 'a', 'a\n\n- b\n- c\n'],
    ['- a\n- b\n- c\n', 'c', '- a\n- b\n\nc\n'],
    ['# Notes\n\n- a\n- b\n- c\n\nAfter.\n', 'b', '# Notes\n\n- a\n\nb\n\n- c\n\nAfter.\n'],
    ['1. a\n2. b\n3. c\n', 'b', '1. a\n\nb\n\n3. c\n'],
    ['- a\n- b\n  more\n- c\n', 'b', '- a\n\nb\n  more\n\n- c\n'],
    ['- [ ] a\n- [ ] b\n- [ ] c\n', 'b', '- [ ] a\n\nb\n\n- [ ] c\n'],
  ];
  // With CRLF line breaks too: the first item's sibling under it was looked for at the `\n` of its
  // line's `\r\n`, and Body there was refused (C3 of #1899's sweep).
  for (const [lf, word, lfOff] of rows) {
    for (const eol of ['\n', '\r\n']) {
      const doc = lf.replaceAll('\n', eol);
      const off = lfOff.replaceAll('\n', eol);
      it(`${JSON.stringify(doc)} at ${word}`, () => {
        const range = { from: doc.indexOf(` ${word}`) + 1, to: doc.indexOf(` ${word}`) + 1 };
        expect(typed(doc, range, block('p')), 'Track Changes off').toBe(off);
        const { changes, markIds } = trackedFormatOne(doc, range, block('p'), ctx('n8fx'));
        const on = applyChanges(doc, changes);
        expectEveryDecision('Body', doc, on, markIds, { structure: block('p') });
        expect(
          newestView(on)
            .text.replace(/\r?\n$/, '')
            .replace(/(\r?\n)+$/, ''),
          'tracked, newest',
        ).toBe(off.replace(/(\r?\n)+$/, ''));
        expect(on, 'one replacement of the list').toMatch(/<!--sub n8fx /);
      });
    }
  }

  it('still refuses an item with a block under it, which would go with it', () => {
    const doc = '- a\n- b\n\n  more\n- c\n';
    expect(message(() => typed(doc, rangeOf(doc, 'b'), block('p')))).toContain(ON_ITS_OWN);
  });

  it('writes a change of kind of your own typing, tracked and unasked (C3 of #1899’s sweep)', () => {
    // A paragraph or an item typed whole, then made another kind: written in the insertion. Words
    // typed into an older paragraph, heading or quote, then a change of its kind: a kind mark, the
    // insertion live in it. Only an item that the change takes out of a tight list is asked about
    // (the next test): its kind mark would need a blank line, which parts the list.
    const shapes: [string, string, string, string][] = [
      ['Intro.\n\nAfter.\n', 'Intro.', '\n\nNew words here.', 'New words'],
      ['- one\n- two\n', 'two', '\n- new words', 'new words'],
      ['1. one\n2. two\n', 'two', '\n3. new words', 'new words'],
      ['Intro.\n\nOld words here.\n\nAfter.\n', 'Old words', ' and more', 'here'],
      ['Intro.\n\n## Old words\n\nAfter.\n', 'Old', ' and more', 'words'],
      ['Intro.\n\n> Old words here.\n\nAfter.\n', 'Old', ' and more', 'here'],
    ];
    for (const eol of ['\n', '\r\n']) {
      for (const [lf, after, typed, caret] of shapes) {
        const base = lf.replaceAll('\n', eol);
        const at = base.indexOf(after) + after.length;
        const insert = typed.replaceAll('\n', eol);
        const doc = applyChanges(
          base,
          trackedEdit(base, { from: at, to: at, insert }, ctx('k3x9', 'm7w2', 'h3k9', 'z5x8')),
        );
        const c = doc.indexOf(caret) + 1;
        for (const to of ['h1', 'h2', 'h3', 'p', 'ul', 'ol', 'task', 'quote'] as const) {
          const label = `${JSON.stringify(doc)} to ${to}`;
          let changes: readonly TextChange[];
          try {
            ({ changes } = trackedFormatOne(
              doc,
              { from: c, to: c },
              block(to),
              ctx('n8fx', 'g3rp', 'h4kz', 'q6r4', 't8v3'),
            ));
          } catch (error) {
            // Quote on an item of a tight list is refused as before, for its blank lines.
            expect(lf.startsWith('- ') || lf.startsWith('1. '), label).toBe(true);
            expect(to, label).toBe('quote');
            expect((error as Error).message, label).not.toBe(TAKES_IN);
            continue;
          }
          const on = applyChanges(doc, changes);
          expect(on, label).not.toMatch(/<!--sub /);
          expect(
            parse(on).marks.some((mark) => mark.id === 'k3x9'),
            label,
          ).toBe(true);
        }
      }
    }
  });

  it('asks about a change of kind that takes your own typing out of a tight list', () => {
    // A heading or Body on an item with your words in it: the list's replacement would take your
    // insertion into its old text, and rejecting the change of kind would lose it. No kind mark
    // can say it in a tight list. An item typed whole is written again (the next test).
    for (const [base, after, typed, caret, tos] of [
      ['- one\n- old words\n- three\n', 'old', ' and more', 'words', ['h1', 'h2', 'h3', 'p']],
    ] as const) {
      const at = base.indexOf(after) + after.length;
      const doc = applyChanges(
        base,
        trackedEdit(base, { from: at, to: at, insert: typed }, ctx('k3x9', 'm7w2', 'h3k9', 'z5x8')),
      );
      const c = doc.indexOf(caret) + 1;
      for (const to of tos) {
        expect(
          message(() =>
            trackedFormatOne(
              doc,
              { from: c, to: c },
              block(to),
              ctx('n8fx', 'g3rp', 'h4kz', 'q6r4', 't8v3'),
            ),
          ),
          to,
        ).toBe(TAKES_IN);
      }
    }
  });

  it('writes Body on an item of your own typing in a tight list as typing it would (#2170 review)', () => {
    // The new item and the line break before it are one insertion of yours: Body (Bullets off)
    // writes it again as typing the paragraph in one go writes it, `- a<!--ins--><!--split-->⏎⏎fresh
    // <!--/ins-->⏎- b`, with Bo's words beside it left his. Accepted, it reads as the Track Changes
    // off bytes; rejected, it is the list as it was before the item was typed; alike in every order.
    // A numbered item in the middle has no such write (the test before), nor one without tracking:
    // the pending line break before it is in the way.
    for (const eol of ['\n', '\r\n'])
      for (const marker of ['- ', '1. ', '- [ ] '])
        for (const where of ['first', 'middle', 'last'])
          for (const near of ['none', 'above', 'below']) {
            const [m1, m2] = marker === '1. ' ? ['1. ', '2. '] : [marker, marker];
            // Bo's words on the item next to where Ada types hers (the first item's is below it
            // either way), then Ada's item, typed.
            let doc = `${m1}one${eol}${m2}two${eol}`;
            if (near !== 'none') {
              const word = {
                first: { above: 'one', below: 'two' },
                middle: { above: 'one', below: 'two' },
                last: { above: 'two', below: 'one' },
              }[where]![near as 'above' | 'below'];
              const end = doc.indexOf(word) + word.length;
              doc = applyChanges(
                doc,
                trackedEdit(doc, { from: end, to: end, insert: ' his' }, context(bo, ['qbx9'])),
              );
            }
            // The first is typed at the start of `one`'s text: "fresh" and Return.
            const at =
              where === 'first'
                ? m1.length
                : doc.indexOf(eol, doc.indexOf(where === 'middle' ? 'one' : 'two'));
            const insert = where === 'first' ? `fresh${eol}${m2}` : `${eol}${m2}fresh`;
            doc = applyChanges(
              doc,
              trackedEdit(doc, { from: at, to: at, insert }, ctx('mbx9', 'mcx9', 'mdx9')),
            );
            const label = `${JSON.stringify(doc)} Body`;
            const c = doc.indexOf('fresh') + 1;
            const write = () =>
              trackedFormatOne(
                doc,
                { from: c, to: c },
                block('p'),
                ctx(
                  ...'n8fx g3rp h4kz q6r4 t8v3 w2c4 x5d6 y7f8 b2c3 d4f5 g6h7 j8k9 m2n3 p4q5 r6s7 t8u9'.split(
                    ' ',
                  ),
                ),
              );
            // Not written, nor without tracking (the pending line break of the person's own is in
            // the way, and they decide it first): the first item, with Bo's words in the list,
            // which a replacement of the list would take in and no insertion can say before it;
            // a numbered item in the middle beside Bo's words.
            // The first item with Bo's words further down the list is taken out alone, from its
            // marker, Bo's words left out of the replacement (#2252); with his words in the item
            // right under it, which the item's replacement would reach, refused as before.
            const refused =
              (where === 'first' && near === 'above') ||
              (marker === '1. ' && where === 'middle' && near !== 'none');
            if (refused) {
              expect(() => write(), label).toThrow(EditError);
              expect(
                message(() =>
                  untrackedFormat(doc, { from: c, to: c }, block('p'), { author: ada }),
                ),
                label,
              ).toBe('A pending change to a line break is in the way. Decide it first.');
              continue;
            }
            const made = write();
            const { changes } = made;
            const on = applyChanges(doc, changes);
            // No mark taken into a replacement's old text.
            expect(on, label).not.toContain('<!-\\-');
            if (near !== 'none') {
              expect(
                parse(on).marks.some((mark) => mark.id === 'qbx9'),
                label,
              ).toBe(true);
            }
            expectSound(label, on);
            if (where === 'middle' && marker !== '1. ') {
              expect(on, label).toMatch(
                new RegExp(`<!--ins (\\w+)--><!--split \\w+-->${eol}${eol}fresh<!--/\\1-->${eol}`),
              );
            }
            // Accepted, as the command with Track Changes off; rejected, as before the item.
            const view = newestView(doc);
            const vc = view.text.indexOf('fresh') + 1;
            const off = applyChanges(
              view.text,
              untrackedFormat(view.text, { from: vc, to: vc }, block('p')),
            );
            expect(readHtml(newestView(on).text), label).toBe(readHtml(off));
            expect(body(rejectEvery(on)), label).toBe(body(rejectEvery(doc)));
          }
  });

  it('keeps the refusal, tracked, where the list holds a pending change of your own', () => {
    // The list's replacement would fold it in, and rejecting Body or a heading alone would lose
    // " mine" (the review of #2135): refused on every item, in words the editor asks about (C3 of
    // #1899's sweep), and made without tracking the mark stays live. Bo's insertion there is no
    // fold: it stays his, beside the replacement.
    const mine = file('- alpha\n- beta<!--ins p9q8--> mine<!--/p9q8-->\n- gamma', { p9q8: 'ada' });
    for (const item of ['alpha', 'beta', 'gamma']) {
      const at = { from: mine.indexOf(item), to: mine.indexOf(item) };
      for (const to of ['p', 'h1', 'h2', 'h3'] as const) {
        expect(
          message(() => trackedFormatOne(mine, at, block(to), ctx('n8fx', 'g3rp', 'h4kz', 'z5x8'))),
          item,
        ).toBe(TAKES_IN);
      }
    }
    expect(untrackedWhat(TAKES_IN)).toBeDefined();
    const range = { from: mine.indexOf('beta'), to: mine.indexOf('beta') };
    const made = applyChanges(mine, untrackedFormat(mine, range, block('p'), { author: ada }));
    expect(body(made)).toBe('- alpha\n\nbeta<!--ins p9q8--> mine<!--/p9q8-->\n\n- gamma\n');
    const bos = file('- alpha\n- beta<!--ins p9q8--> his<!--/p9q8-->\n- gamma', { p9q8: 'bo' });
    const { changes, markIds } = trackedFormatOne(bos, range, block('p'), ctx('n8fx'));
    const on = applyChanges(bos, changes);
    expectEveryDecision('Body', bos, on, markIds, { structure: block('p') });
    expect(rejected(on, 'n8fx'), 'his insertion kept').toContain('beta<!--ins p9q8--> his');
  });

  it('still refuses an item whose text a lazy line goes on, or that is alone in its list', () => {
    // `--` is more of b's text: a blank line above it would make it a line of its own.
    for (const [doc, word] of [
      ['- a\n- b\n--\n', 'b'],
      ['- a\n1. b\n', 'a'],
    ] as const) {
      expect(
        message(() => typed(doc, rangeOf(doc, word), block('p'))),
        doc,
      ).toContain(ON_ITS_OWN);
    }
  });
});

describe('deciding a block change that stands where none can', () => {
  it('accepts it, and refuses to reject it', () => {
    for (const payload of ['was=p', '+check']) {
      const text = file(
        `a <!--fmt m2bd ${payload}-->b${payload === 'was=p' ? '<!--/m2bd-->' : ''} c`,
        {
          m2bd: 'ada',
        },
      );
      expect(accepted(text, 'm2bd'), payload).toBe('a b c\n');
      expect(
        message(() => reject(text, 'm2bd')),
        payload,
      ).toMatch(/type change can't be rejected/);
    }
  });
});

describe('blocks Markdown would read otherwise (format §2.6)', () => {
  it('refuses a line that would start a block of its own in the new block', () => {
    for (const [text, to] of [
      ['Line one\n2. two\n', 'ol'],
      ['Line one\n2. two\n', 'ul'],
      ['Line one\n2. two\n', 'task'],
      ['> a\n> 2. b\n', 'ol'],
      ['# 1. Intro\n', 'p'],
      ['## - x\n', 'p'],
      ['## > x\n', 'p'],
      ['## ---\n', 'p'],
      ['## <div>x</div>\n', 'p'],
      ['[ ] x\n', 'ul'],
      ['## [ ] x\n', 'ol'],
    ] as const) {
      expect(
        message(() => changed(text, all(text), block(to))),
        `${text} to ${to}`,
      ).toMatch(/would start a block of its own/);
    }
    // A lazy line that becomes the next item of a numbered list.
    const lazy = '- a\n2. b\n';
    expect(message(() => changed(lazy, rangeOf(lazy, 'a'), block('ol')))).toMatch(
      /would start a block of its own/,
    );
  });

  it('refuses to make a list item of a block whose indented next block would join it', () => {
    for (const [text, to] of [
      ['Text\n\n  more\n', 'ul'],
      ['Text\n\n   more\n', 'ol'],
      ['Text\n\n    code\n', 'ul'],
      ['## Text\n\n  more\n', 'task'],
    ] as const) {
      expect(
        message(() => changed(text, rangeOf(text, 'Text'), block(to))),
        text,
      ).toMatch(/indented block after it would become part of the item/);
    }
    // Into a quote it stays apart.
    const code = 'Text\n\n    code\n';
    expect(accepted(changed(code, rangeOf(code, 'Text'), block('quote')), 'm2bd')).toBe(
      '> Text\n\n    code\n',
    );
  });

  // #1827: Bo's pending change of the next block's indentation reads it otherwise in one of his
  // decisions, which the text as it stands doesn't show.
  // Two columns join a bullet's item, three a number's too.
  const indentedByBo: [string, BlockType[]][] = [
    // Bo took the spaces away: rejecting him brings them back.
    ['Text\n\n<!--sub bbbb   more-->\n\nmore<!--/bbbb-->', ['ul', 'task']],
    ['Text\n\n<!--sub bbbb    more-->\n\nmore<!--/bbbb-->', ['ul', 'ol', 'task']],
    // Bo indented it: accepting him indents it.
    ['Text\n\n<!--sub bbbb more-->\n\n  more<!--/bbbb-->', ['ul', 'task']],
    ['Text\n\n<!--sub bbbb more-->\n\n    more\n<!--/bbbb-->', ['ul', 'ol', 'task']],
    // Bo inserted an indented paragraph after it.
    ['Text\n\n<!--ins bbbb-->\n\n   more<!--/bbbb-->\n\nLast.', ['ul', 'ol', 'task']],
    // Bo deleted the paragraph that stood in front of an indented one.
    ['## Text\n\n<!--del bbbb Mid.-->\n\n   more', ['ul', 'ol', 'task']],
  ];

  it('refuses to make a list item of a block that a change of the next one would join (#1827)', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [shape, types] of indentedByBo) {
        const text = file(shape.replace(/\n/g, eol), { bbbb: 'bo' });
        for (const to of types) {
          const label = `${JSON.stringify(shape)} to ${to}`;
          expect(
            message(() => changed(text, rangeOf(text, 'Text'), block(to))),
            label,
          ).toMatch(/indented block after it would become part of the item/);
          expect(
            message(() => untypedAt(text, 'Text', to)),
            label,
          ).toMatch(/indented block after it would become part of the item/);
        }
      }
    }
  }, 60_000);

  it('makes a list item of a block beside a change of the next one that keeps it apart (#1827)', () => {
    for (const [shape, types] of [
      // Bo's change leaves the next block at the margin in every decision.
      ['Text\n\n<!--sub bbbb more-->\n\nmost<!--/bbbb-->', ['ul', 'ol']],
      ['Text\n\n<!--del bbbb Mid.-->\n\nmore', ['ul', 'ol']],
      // Two columns are short of a number's item in every decision.
      ['Text\n\n<!--sub bbbb   more-->\n\nmore<!--/bbbb-->', ['ol']],
      ['Text\n\n<!--sub bbbb more-->\n\n  more<!--/bbbb-->', ['ol']],
    ] as const) {
      const text = file(shape, { bbbb: 'bo' });
      for (const to of types) {
        changed(text, rangeOf(text, 'Text'), block(to));
        const after = untypedAt(text, 'Text', to);
        for (const decide of [accepted, rejected]) {
          expectBlocksAs(
            `${shape} to ${to}`,
            decide(after, 'bbbb'),
            decide(text, 'bbbb'),
            block(to),
            1,
          );
        }
      }
    }
  });

  it('keeps the column of a narrower item where a change under it would bring a line between (#1827)', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const shape of [
        '1. item\nZed one.\n\n<!--sub bbbb indented-->\n\n  zz indented<!--/bbbb-->',
        '1. item\n\n<!--sub bbbb   indented-->\n\nindented<!--/bbbb-->',
        '1. item\n\n<!--sub bbbb indented-->\n\n  indented<!--/bbbb-->',
      ]) {
        const text = file(shape.replace(/\n/g, eol), { bbbb: 'bo' });
        const label = JSON.stringify(shape);
        // Tracked: every decision reads as the change asks (`changed`).
        const after = changed(text, rangeOf(text, 'item'), block('ul'));
        expect(after, label).toContain(`-  <!--fmt m2bd was=ol-->${eol}   item`);
        // Off: Bo's decisions read as they did, the item a bullet.
        const off = untypedAt(text, 'item', 'ul');
        expect(off, label).toContain('-  item');
        for (const decide of [accepted, rejected]) {
          expectBlocksAs(label, decide(off, 'bbbb'), decide(text, 'bbbb'), block('ul'), 1);
        }
      }
    }
  }, 60_000);

  it('refuses a wider item where a change under it would bring a line between (#1827)', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const shape of [
        '- item\n\n<!--sub bbbb indented-->\n\n  indented<!--/bbbb-->',
        '- item\n\n<!--sub bbbb   indented-->\n\nindented<!--/bbbb-->',
      ]) {
        const text = file(shape.replace(/\n/g, eol), { bbbb: 'bo' });
        const label = JSON.stringify(shape);
        expect(
          message(() => changed(text, rangeOf(text, 'item'), block('ol'))),
          label,
        ).toMatch(/can't get a wider bullet/);
        expect(
          message(() => untypedAt(text, 'item', 'ol')),
          label,
        ).toMatch(/can't get a wider bullet/);
      }
    }
  }, 60_000);

  it('refuses a heading while a pending change adds or takes away a line break', () => {
    for (const edit of [
      { from: 10, to: 11, insert: '' },
      { from: 5, to: 5, insert: '\nnew' },
    ]) {
      const base = 'alpha beta\ngamma\n';
      const text = applyChanges(base, trackedEdit(base, edit, ctx('k3x9', 'g3rp', 'h4kz')));
      expect(
        message(() => changed(text, all(text), block('h2'), ctx('n8fx'))),
        JSON.stringify(edit),
      ).toMatch(/one line|pending change/);
    }
  });

  it('refuses a change of a block while a pending change to a line break stands at its edges', () => {
    // Ada's own deletion of the blank line after the paragraph: with it rejected, the lines after
    // would read as code, or as more of the item.
    for (const [base, to] of [
      ['Text here\n\n    code\n', 'ul'],
      ['Text here\n\n  more text\n', 'ul'],
      ['Text here\n\n   more text\n', 'ol'],
    ] as const) {
      const at = base.indexOf('\n\n');
      const edit = { from: at, to: at + 2, insert: ' ' };
      const text = applyChanges(base, trackedEdit(base, edit, ctx('k3x9', 'm7w2', 'h3k9')));
      expect(
        message(() =>
          changed(text, { from: 0, to: 4 }, block(to), ctx('n8fx', 'g3rp', 'h4kz', 'z5x8')),
        ),
        base,
      ).toBe(BREAK_PENDING);
    }
    // Ada's own paragraph split after the item before, with blank lines between them.
    const list = '1. a\n2. b\n';
    const split = applyChanges(
      list,
      trackedEdit(list, { from: 4, to: 4, insert: '\n\n' }, ctx('k3x9')),
    );
    expect(bodyOf(split)).toMatch(/^1\. a<!--split k3x9-->\n\n\n2\. b/);
    expect(message(() => changed(split, rangeOf(split, 'b'), indent(1), ctx('n8fx')))).toBe(
      BREAK_PENDING,
    );
    // A break within the block, too.
    const lines = 'one\ntwo\n';
    const joined = applyChanges(
      lines,
      trackedEdit(lines, { from: 3, to: 4, insert: ' ' }, ctx('k3x9')),
    );
    expect(message(() => changed(joined, all(joined), block('quote'), ctx('n8fx')))).toBe(
      BREAK_PENDING,
    );
  });

  it("refuses a line break inside another person's change of a block, and lets them type in a line", () => {
    const base = 'one\ntwo\n\nEnd\n';
    const quote = changed(base, rangeOf(base, 'one'), block('quote'));
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    const two = quote.indexOf('two');
    for (const edit of [
      // At the start of the second line, which would take the line's `> ` into the change.
      { from: two, to: two, insert: 'x' },
      // A new line, and the break between the two taken away.
      { from: two + 3, to: two + 3, insert: '\nthree' },
      { from: quote.indexOf('one') + 3, to: two, insert: ' ' },
    ]) {
      expect(
        message(() => trackedEdit(quote, edit, bos())),
        JSON.stringify(edit),
      ).toBe("This edit can't be tracked inside Ada Lovelace's change to this block.");
    }
    // Within a line it is an edit like any other, decided in any order.
    for (const at of [two + 1, two + 3, quote.indexOf('one') + 3]) {
      const typed = applyChanges(
        quote,
        trackedEdit(quote, { from: at, to: at, insert: 'x' }, bos()),
      );
      expect(applyChanges(typed, rejectAll(typed))).toBe(base);
      for (const quoted of [accepted, rejected]) {
        for (const kept of [accepted, rejected]) {
          const end = kept(quoted(typed, 'm2bd'), 'k3x9');
          expect(quoted(kept(typed, 'k3x9'), 'm2bd'), String(at)).toBe(end);
          expect(body(end).includes('>'), String(at)).toBe(quoted === accepted);
        }
      }
    }
    // Once the change is decided, a line break is fine.
    const done = accepted(quote, 'm2bd');
    const at = done.indexOf('two');
    expect(() => trackedEdit(done, { from: at, to: at, insert: 'x' }, bos())).not.toThrow();
  });

  it("refuses a line break at the edges of another person's change of a block (#87)", () => {
    const DECIDE = "This edit can't be tracked inside Ada Lovelace's change to this block.";
    const TAKES_NEXT = "A line break at the end of this text can't be tracked.";
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    for (const [base, op] of [
      ['Intro\n\n## Title here\n\nEnd\nmore\n', block('ol')],
      ['Intro\n\n- Title here\n\nEnd\nmore\n', block('p')],
      ['Intro\n\nTitle here\n\nEnd\nmore\n', block('h2')],
      ['Intro\n\nTitle here\n\nEnd\nmore\n', block('quote')],
      ['Intro\n\n- Title here\n\nEnd\nmore\n', block('ol')],
    ] as const) {
      const made = changed(base, rangeOf(base, 'Title here'), op);
      const view = newestView(made);
      const source = (at: number, side: -1 | 1) => view.map.toSource(at, side);
      const line = view.text.lastIndexOf('\n', view.text.indexOf('Title')) + 1;
      const text = view.text.indexOf('Title');
      const end = view.text.indexOf('here') + 4;
      const next = view.text.indexOf('End');
      const label = (what: string) => `${JSON.stringify(base)} ${JSON.stringify(op)} ${what}`;
      for (const [what, edit] of [
        // A line typed after the block's text, on either side of its closer: with the change
        // accepted it can be more of the block, with it rejected a paragraph of its own.
        ['line before closer', { from: source(end, -1), to: source(end, -1), insert: '\nmore' }],
        ['line after closer', { from: source(end, 1), to: source(end, 1), insert: '\nmore' }],
        // Backspace at the start of the next block joins its lines to the block's.
        ['join next', { from: source(next - 1, -1), to: source(next, 1), insert: '' }],
        ['join next whole', { from: source(end, 1), to: source(next, -1), insert: '' }],
        ['join next inside', { from: source(end, -1), to: source(next, -1), insert: '' }],
        // The mirror in front of the opener: the block joined to the one before it.
        ['join before', { from: source(line - 1, -1), to: source(line, -1), insert: '' }],
        ['join before whole', { from: source(line - 2, -1), to: source(line, -1), insert: '' }],
        ['join text before', { from: source(line - 2, -1), to: source(text, -1), insert: '' }],
      ] as const) {
        expect(
          message(() => trackedEdit(made, edit, bos())),
          label(what),
        ).toBe(DECIDE);
      }
      // A line typed in front of the block is refused too, by this rule or by the one for a break
      // that would take the start of the block after it.
      const before = { from: source(line, -1), to: source(line, -1), insert: 'more\n' };
      expect([DECIDE, TAKES_NEXT], label('line in front')).toContain(
        message(() => trackedEdit(made, before, bos())),
      );
      // Words typed at the start of the block's text on the left of its opener go behind it, as
      // they do from its right (format §2.6, and the test below).
      const left = { from: source(text, -1), to: source(text, -1), insert: 'x' };
      const right = { from: source(text, 1), to: source(text, 1), insert: 'x' };
      expect(trackedEdit(made, left, bos()), label('words in front')).toEqual(
        trackedEdit(made, right, bos()),
      );
      // Words typed at the end of the block's text, on either side of its closer, a line added at
      // the end of the block before, and one in front of the next, are edits like any other.
      for (const [what, edit] of [
        ['words before closer', { from: source(end, -1), to: source(end, -1), insert: ' more' }],
        ['words after closer', { from: source(end, 1), to: source(end, 1), insert: ' more' }],
        ['line before block', { from: source(5, -1), to: source(5, -1), insert: '\nmore' }],
        ['line after block', { from: source(next, 1), to: source(next, 1), insert: 'more\n' }],
      ] as const) {
        const typed = applyChanges(made, trackedEdit(made, edit, bos()));
        expect(applyChanges(typed, rejectAll(typed)), label(what)).toBe(base);
        expect(applyChanges(typed, acceptAll(typed)), label(what)).toBe(newestView(typed).text);
        for (const quoted of [accepted, rejected]) {
          for (const kept of [accepted, rejected]) {
            expect(quoted(kept(typed, 'k3x9'), 'm2bd'), label(what)).toBe(
              kept(quoted(typed, 'm2bd'), 'k3x9'),
            );
          }
        }
      }
    }
  });

  it("puts words typed in front of another person's block opener behind it, from either side", () => {
    // The arrow keys and Home leave the caret on the left of the hidden opener at the start of an
    // item's or a quote's text, and an agent's insertion after the words before it lands there too.
    // In front of the opener the words would start the block, and the change could no longer be
    // rejected once they were accepted. They go where the caret on its right puts them.
    const STACKED =
      "This change of a block's type can't be rejected while another change starts the block. Decide that one first.";
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    for (const [base, op, file, rejectFirst] of [
      [
        'Intro\n\nTitle here\n\nEnd\n',
        block('ul'),
        'Intro\n\n- <!--fmt m2bd was=p-->\n  <!--ins k3x9-->\n  New <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        'Intro\n\n- Title here\n\nEnd\n',
        block('ol'),
        'Intro\n\n1. <!--fmt m2bd was=ul-->\n   <!--ins k3x9-->\n   New <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        'Intro\n\n- first\n- Title here\n\nEnd\n',
        block('task'),
        'Intro\n\n- first\n- [ ] <!--fmt m2bd was=ul-->\n  <!--ins k3x9-->\n  New <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        'Intro\n\nTitle here\n\nEnd\n',
        block('quote'),
        'Intro\n\n> <!--fmt m2bd was=p-->\n>\n> <!--ins k3x9-->\n>\n> New <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        'Intro\n\n> Title here\n\nEnd\n',
        block('p'),
        'Intro\n\n<!--fmt m2bd was=quote-->\n\n<!--ins k3x9-->\n\nNew <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        'Intro\n\n## Title here\n\nEnd\n',
        block('p'),
        'Intro\n\n<!--fmt m2bd was=h2-->\n\n<!--ins k3x9-->\n\nNew <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        STACKED,
      ],
      [
        '- first\n- Title here\n\nEnd\n',
        indent(1),
        '- first\n  - <!--fmt m2bd was=indent=0-->\n    <!--ins k3x9-->\n    New <!--/k3x9-->Title here<!--/m2bd-->\n\nEnd\n',
        // An indentation keeps the bullet: rejected first, Bo's opener comes up after it (#1444).
        null,
      ],
    ] as const) {
      const label = `${JSON.stringify(base)} ${JSON.stringify(op)}`;
      const made = changed(base, rangeOf(base, 'Title here'), op);
      const view = newestView(made);
      const at = view.text.indexOf('Title here');
      const edit = (side: -1 | 1) => ({
        from: view.map.toSource(at, side),
        to: view.map.toSource(at, side),
        insert: 'New ',
      });
      const typed = applyChanges(made, trackedEdit(made, edit(-1), bos()));
      expect(body(typed), label).toBe(file);
      expect(applyChanges(made, trackedEdit(made, edit(1), bos())), label).toBe(typed);
      // Every order of deciding the two reads as the decisions say. Ada's change is rejected once
      // Bo's insertion is decided, either way; before that, rejecting it is refused and says why.
      const asTyped = base.replace('Title here', 'New Title here');
      const ada = applyChanges(made, acceptAll(made));
      for (const [first, then, end] of [
        [accepted, accepted, newestView(typed).text],
        [accepted, rejected, asTyped],
        [rejected, accepted, ada],
        [rejected, rejected, base],
      ] as const) {
        expect(then(first(typed, 'k3x9'), 'm2bd'), label).toBe(end);
        if (then === accepted) expect(first(accepted(typed, 'm2bd'), 'k3x9'), label).toBe(end);
      }
      if (rejectFirst === null) {
        const back = rejected(typed, 'm2bd');
        expect(accepted(back, 'k3x9'), label).toBe(asTyped);
        expect(rejected(back, 'k3x9'), label).toBe(base);
      } else {
        expect(
          message(() => reject(typed, 'm2bd')),
          label,
        ).toBe(rejectFirst);
      }
      expect(applyChanges(typed, rejectAll(typed)), label).toBe(base);
      expect(applyChanges(typed, acceptAll(typed)), label).toBe(newestView(typed).text);
    }
  });

  it('reads every order of deciding alike when another person retypes a block under a block change (#87 item 2)', () => {
    // Ada changed a quote into a paragraph, and Bo typed `!` at its end and then retyped it with a
    // paragraph break: a deletion of all its text inside her mark, standing on its own line, and a
    // block of his after her closer. (That edit is refused now, as the break goes into the lines
    // that touched her block; the test of #87 item 3 has it. A file can still hold the form, from
    // before, or from a merge.) Rejecting his insertion and then accepting her change would take
    // away the closer that stood between the deletion's carrier and the paragraph after it, so that
    // rejecting the deletion joined `x gamma` to `End`. That decision is refused, and the others
    // read alike.
    const base = 'Intro\n\n> x gamma\n\nEnd\n';
    const retyped = file(
      'Intro\n\n<!--fmt m2bd was=quote-->\n\n<!--del h4kz x gamma-->\n\n<!--/m2bd--><!--ins k3x9-->\n\nx gamma<!--split g3rp-->\n\ndelta beta<!--/k3x9-->\n\nEnd',
      { m2bd: 'ada', h4kz: 'bo', k3x9: 'bo', g3rp: 'bo' },
    );
    expectEveryOrderAlike('item 2', retyped);
    expect(applyChanges(retyped, acceptAll(retyped))).toBe(
      'Intro\n\nx gamma\n\ndelta beta\n\nEnd\n',
    );
    expect(applyChanges(retyped, rejectAll(retyped))).toBe(base);
    expect(message(() => accepted(rejected(retyped, 'k3x9'), 'm2bd'))).toBe(
      "Decide Bo Chen's deletion next to it first: decided now, this change would join the text of that deletion to the block after it.",
    );
    expect(accepted(rejected(rejected(retyped, 'k3x9'), 'h4kz'), 'm2bd')).toBe(
      'Intro\n\nx gamma\n\nEnd\n',
    );
    // The same with the whole text retyped from the left of her opener (random seed 2476).
    const quote = '> x gamma\n\ndelta beta\n';
    const p = changed(quote, rangeOf(quote, 'x gamma'), block('p'));
    const shown = newestView(p);
    const from = shown.text.indexOf('x gamma');
    const over = {
      from: shown.map.toSource(from, -1),
      to: shown.map.toSource(from + 7, -1),
      insert: 'Other words',
    };
    expectEveryOrderAlike(
      'seed 2476',
      applyChanges(p, trackedEdit(p, over, context(bo, ['h4kz', 'g3rp']))),
    );
  });

  it('refuses a block change where a pending break in a block it touches decides how it reads (#87 item 3)', () => {
    // Bo's split at the start of the item before: accepted, that item is empty and `gamma beta`
    // a paragraph, which `2. delta` can't interrupt; rejected, `2. delta` is the list's second
    // item. Changing it to a bullet would read otherwise as the split is decided.
    const split = file('1. <!--split s3vb-->\ngamma beta\n2. delta', { s3vb: 'bo' });
    expect(message(() => changed(split, rangeOf(split, 'delta'), block('ul'), ctx('n8fx')))).toBe(
      BREAK_PENDING,
    );
    // With a blank line between them, a break in the block before decides nothing about it.
    const apart = file('1. <!--split s3vb-->\ngamma beta\n\nEnd', { s3vb: 'bo' });
    expect(message(() => changed(apart, rangeOf(apart, 'End'), block('h2'), ctx('n8fx')))).toBe(
      'no error',
    );
    // A break in the lines next to her block, not on its own lines, says so.
    const NEXT = "This edit can't be tracked beside Ada Lovelace's change to the block next to it.";
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp', 'd3x9']);
    // Everyday list editing next to Ada's pending change of an item goes through, and reads alike
    // in every order, with her decision changing only her item: Enter (with the list's marker, as
    // the editor types it) in the items around hers, near or far, a soft line break, Backspace
    // joining two items, Enter in the paragraph right above the list, in a nested list, in a task
    // list. What these breaks leave is an item, a line of an item, or a paragraph above the list.
    for (const [base, word, op, edits] of [
      [
        '- alpha one\n- beta two\n- gamma three\n\nEnd\n',
        'beta',
        block('task'),
        [
          ['alpha one', 9, 9, '\n- '],
          ['gamma three', 11, 11, '\n- '],
          ['alpha one', 5, 6, '\n- '],
          ['gamma three', 5, 6, '\n- '],
          ['alpha one', 5, 5, '\n'],
          ['gamma three', 5, 5, '\n'],
        ],
      ],
      [
        '- a1 one\n- a2 two\n- a3 three\n- a4 four\n- beta two\n\nEnd\n',
        'beta',
        indent(1),
        [
          ['a1 one', 2, 3, '\n- '],
          ['a1 one', 6, 9, ''],
        ],
      ],
      [
        'Steps here:\n- one item\n- two item\n\nEnd\n',
        'two',
        block('task'),
        [
          ['Steps here:', 5, 6, '\n'],
          ['Steps here:', 5, 6, '\n\n'],
        ],
      ],
      [
        '- top one\n  - sub a\n  - sub beta\n\nEnd\n',
        'sub beta',
        block('task'),
        [
          ['sub a', 5, 5, '\n  - '],
          ['top one', 7, 7, '\n- '],
        ],
      ],
      [
        '- [ ] alpha one\n- [ ] beta two\n- [ ] gamma\n\nEnd\n',
        'beta',
        block('ul'),
        [['alpha one', 9, 9, '\n- [ ] ']],
      ],
    ] as const) {
      const made = changed(base, rangeOf(base, word), op);
      const view = newestView(made);
      for (const [at, from, to, insert] of edits) {
        const label = `${JSON.stringify(base)} ${JSON.stringify(op)} ${at} ${JSON.stringify(insert)}`;
        const where = view.text.indexOf(at);
        const edit = {
          from: view.map.toSource(where + from, 1),
          to: view.map.toSource(where + to, from === to ? 1 : -1),
          insert,
        };
        const typed = applyChanges(made, trackedEdit(made, edit, bos()));
        expectEveryOrderAlike(label, typed);
        const others = applyChanges(
          typed,
          acceptAll(typed, (mark) => mark.id !== 'm2bd'),
        );
        expectBlocksAs(label, accepted(others, 'm2bd'), rejected(others, 'm2bd'), op, 1);
      }
    }
    // Making the change after such an edit is no different: Ada changes the first item after Bo
    // added one at the end of the list.
    const added = '- alpha one\n- beta two\n';
    const more = applyChanges(
      added,
      trackedEdit(
        added,
        { from: 20, to: 20, insert: '\n- new item' },
        context(bo, ['k3x9', 'h4kz']),
      ),
    );
    expect(message(() => changed(more, rangeOf(more, 'alpha'), block('task'), ctx('n8fx')))).toBe(
      'no error',
    );
    // A paragraph break that leaves a line at the list's column, which ends the list, is refused
    // above an item numbered from 2, now or once the change is rejected: `3.` could not
    // interrupt that paragraph, and would be text (random seed 185). Above a bullet, the item
    // starts a list of its own either way.
    const three = '1. beta alpha gamma\n2. beta gamma\n3. gamma beta\n\nEnd\n';
    const third = changed(three, rangeOf(three, 'gamma beta'), block('ul'));
    let shown = newestView(third);
    const cut = shown.text.indexOf('beta alpha') + 4;
    const paragraph = {
      from: shown.map.toSource(cut, 1),
      to: shown.map.toSource(cut + 1, -1),
      insert: '\n\n',
    };
    expect(message(() => trackedEdit(third, paragraph, bos()))).toBe(NEXT);
    const bullets = '- x beta\n- beta delta delta\n- beta alpha\n\nEnd\n';
    const task = changed(bullets, rangeOf(bullets, 'beta alpha'), block('task'));
    shown = newestView(task);
    const gap = shown.text.indexOf('delta delta') - 1;
    const parts = {
      from: shown.map.toSource(gap, 1),
      to: shown.map.toSource(gap + 1, -1),
      insert: '\n\n',
    };
    expectEveryOrderAlike('bullets', applyChanges(task, trackedEdit(task, parts, bos())));
    // A deletion of a block and the break after it, right before Ada's block, joins the two as the
    // other changes are decided (random seed 1982): refused.
    const base = '1. gamma beta\n2. x alpha alpha\n\n> delta alpha\n> beta gamma\n';
    const ol = changed(base, rangeOf(base, 'delta alpha'), block('ol'));
    shown = newestView(ol);
    const space = shown.text.indexOf('x alpha') + 1;
    const enter = {
      from: shown.map.toSource(space, 1),
      to: shown.map.toSource(space + 1, -1),
      insert: '\n\n',
    };
    const parted = applyChanges(ol, trackedEdit(ol, enter, bos()));
    shown = newestView(parted);
    const from = shown.text.indexOf('alpha alpha');
    const to = shown.text.indexOf('1. delta');
    const join = { from: shown.map.toSource(from, 1), to: shown.map.toSource(to, -1), insert: '' };
    expect(message(() => trackedEdit(parted, join, context(bo, ['d3x9'])))).toBe(NEXT);
    // A paragraph break put into the item before parts it from Ada's item, which touched it: with
    // the break accepted, a paragraph comes between, and `2.` could not start the item there
    // (random seed 6341). The lines that touched her block before the edit count.
    const numbered = '1. gamma gamma\n2. x alpha\n\nEnd\n';
    const box = changed(numbered, rangeOf(numbered, 'x alpha'), block('task'));
    shown = newestView(box);
    const space2 = shown.text.indexOf('gamma gamma') + 5;
    const parting = {
      from: shown.map.toSource(space2, 1),
      to: shown.map.toSource(space2 + 1, -1),
      insert: '\n\n',
    };
    expect(message(() => trackedEdit(box, parting, bos()))).toBe(NEXT);
    // So is a paragraph break put into the text that Bo had typed on the last line of her block,
    // right after her closer, retyping it whole (#87 item 2).
    const quote = 'Intro\n\n> x gamma\n\nEnd\n';
    const p = changed(quote, rangeOf(quote, 'x gamma'), block('p'));
    shown = newestView(p);
    const end = shown.text.indexOf('x gamma') + 7;
    const bang = { from: shown.map.toSource(end, 1), to: shown.map.toSource(end, 1), insert: '!' };
    const typed = applyChanges(p, trackedEdit(p, bang, context(bo, ['k3x9'])));
    shown = newestView(typed);
    const at = shown.text.indexOf('x gamma');
    const retype = {
      from: shown.map.toSource(at, 1),
      to: shown.map.toSource(at + 8, -1),
      insert: 'x gamma\n\ndelta beta',
    };
    expect(message(() => trackedEdit(typed, retype, context(bo, ['h4kz', 'g3rp'])))).toBe(NEXT);
  });

  it('reads the lines above a numbered item from 2 in every decision of the changes there', () => {
    const NEXT = "This edit can't be tracked beside Ada Lovelace's change to the block next to it.";
    const ids = ['k3x9', 'h4kz', 'g3rp', 'd3x9', 'q7wd', 'c2vn'];
    // An edit in offsets of the newest view: after `find`, `offset` on, `length` long.
    const edit = (
      text: string,
      find: string,
      offset: number,
      length: number,
      insert: string,
      side: 1 | -1 = 1,
    ) => {
      const view = newestView(text);
      const from = view.text.indexOf(find) + offset;
      return {
        from: view.map.toSource(from, side),
        to: length > 0 ? view.map.toSource(from + length, -1) : view.map.toSource(from, side),
        insert,
      };
    };
    const typed = (text: string, change: ReturnType<typeof edit>) =>
      applyChanges(text, trackedEdit(text, change, context(bo, [...ids])));
    const base = '1. gamma beta\n2. delta\n\nEnd\n';
    for (const side of [1, -1] as const) {
      for (const line of ['\n1. new', '\n# new']) {
        // Under Ada's change of `2. delta`, Bo types a line under `gamma beta`, then a line break at
        // its start. The newest view reads `1. ⏎gamma beta⏎1. new⏎- delta` and the original view
        // `1. gamma beta⏎2. delta`: in both, `delta` goes on with a numbered list. With the break
        // accepted and his line rejected, `gamma beta` is a paragraph after an empty item, which
        // `2. delta` can't interrupt: an item with her change accepted, text with it rejected.
        const label = `${JSON.stringify(line)} ${side}`;
        const made = changed(base, rangeOf(base, 'delta'), block('ul'));
        const first = typed(made, edit(made, 'gamma beta', 10, 0, line, side));
        expectEveryOrderAlike(label, first);
        expect(
          message(() => typed(first, edit(first, 'gamma beta', 0, 0, '\n', side))),
          label,
        ).toBe(NEXT);
        // The two edits the other way round: the break alone ends the list in the newest view.
        expect(
          message(() => typed(made, edit(made, 'gamma beta', 0, 0, '\n', side))),
          label,
        ).toBe(NEXT);
        // Bo's two edits first, and Ada's change after them.
        const bos = typed(base, edit(base, 'gamma beta', 10, 0, line, side));
        const both = typed(bos, edit(bos, 'gamma beta', 0, 0, '\n', side));
        expect(
          message(() => changed(both, rangeOf(both, 'delta'), block('ul'))),
          label,
        ).toBe(BREAK_PENDING);
      }
    }
    // A heading typed under an item, with a line after it, ends the list: a heading can't be a
    // lazy line of the item's paragraph, and `3.` can't interrupt the paragraph after it.
    const three = '1. beta beta gamma\n2. beta gamma\n3. zz gamma\n\nEnd\n';
    const heading = typed(three, edit(three, 'beta beta gamma', 15, 0, '\n# new\nnew words'));
    expect(message(() => changed(heading, rangeOf(heading, 'zz'), block('ul')))).toBe(
      BREAK_PENDING,
    );
    // A pending deletion of the list marker of the first item, which holds no line break: with it
    // accepted, `delta beta` is a paragraph, and neither `2.` nor `3.` can interrupt it. Bo made
    // the item empty with a line break at the start of its text, then took its marker away.
    const marked = '1. delta beta\n2. alpha delta\n3. zz alpha\n\nEnd\n';
    const emptied = typed(marked, edit(marked, '1. delta', 3, 0, '\n'));
    const unmarked = typed(emptied, edit(emptied, '1. ', 0, 3, ''));
    expect(bodyOf(unmarked)).toMatch(/^<!--del [a-z0-9]{4} 1\. -->\n\ndelta beta\n/);
    expect(message(() => changed(unmarked, rangeOf(unmarked, 'zz'), block('ul')))).toBe(
      BREAK_PENDING,
    );
    // Everyday editing in the list above her item goes through, and reads alike in every order:
    // Enter with the list's marker and the items after it renumbered, as the editor writes it in
    // one edit; Enter and a word typed on the new item; Backspace joining two items; a soft line
    // break; a word typed at the start of an item's text.
    const four = '1. alpha one\n2. beta two\n3. gamma three\n4. delta four\n\nEnd\n';
    const ada4 = changed(four, rangeOf(four, 'delta four'), block('task'));
    const renumbered = applyChanges(
      ada4,
      trackedEdits(
        ada4,
        [
          edit(ada4, 'alpha', 5, 1, '\n2. '),
          edit(ada4, '2. beta', 0, 1, '3'),
          edit(ada4, '3. gamma', 0, 1, '4'),
        ],
        context(bo, [...ids]),
      ).changes,
    );
    expectEveryOrderAlike('renumbered', renumbered);
    for (const [label, change] of [
      ['Enter and a word', edit(ada4, 'alpha one', 9, 0, '\n2. foo')],
      ['Backspace', edit(ada4, 'alpha one', 9, 4, '')],
      ['soft break', edit(ada4, 'alpha one', 5, 1, '\n')],
      ['word at the start', edit(ada4, 'beta two', 0, 0, 'very ')],
      ['paragraph break', edit(ada4, 'alpha one', 9, 0, '\n\n')],
    ] as const) {
      expectEveryOrderAlike(label, typed(ada4, change));
    }
    // New items typed one after another above her item: Enter, a word, Enter, a word, thirty
    // times, each a change of its own. Before and after her change. Each Enter reads the lines
    // above her item in every decision of the changes there; with the states of the list kept by
    // what the reading can see of each line, not its words, that costs the same at the thirtieth
    // item as at the first.
    const short = '1. alpha\n2. beta\n3. zz end\n\nEnd\n';
    const REST = 'bcdfghjkmnpqrstvwxz23456789';
    const many = Array.from(
      { length: 80 },
      (_, k) => `b${[0, 1, 2].map((i) => REST[Math.floor(k / 27 ** i) % 27]).join('')}`,
    );
    const typeItems = (start: string, count: number, side: 1 | -1) => {
      let now = start;
      const slow: string[] = [];
      for (let n = 1; n <= count; n++) {
        const view = newestView(now);
        const end = view.text.lastIndexOf('\n', view.text.indexOf('zz end')) - 0;
        const at = view.map.toSource(end, side);
        const began = performance.now();
        const enter = trackedEdit(
          now,
          { from: at, to: at, insert: `\n${n + 2}. ` },
          context(bo, many),
        );
        const took = performance.now() - began;
        // Stop at the first slow step: once each one takes twice as long, the last would take hours.
        // A step costs a few milliseconds; the bound leaves room for a loaded machine, and a reading
        // that doubles with each item passes it by the sixteenth.
        if (took >= 250) {
          slow.push(`Enter for item ${n}: ${took.toFixed(0)} ms`);
          break;
        }
        now = applyChanges(now, enter);
        const typedView = newestView(now);
        const after = typedView.text.lastIndexOf('\n', typedView.text.indexOf('zz end'));
        const word = typedView.map.toSource(after, side);
        now = applyChanges(
          now,
          trackedEdit(now, { from: word, to: word, insert: `item${n}` }, context(bo, many)),
        );
      }
      expect(slow, `${count} items, caret ${side}`).toEqual([]);
      return now;
    };
    for (const side of [1, -1] as const) {
      const ada3 = changed(short, rangeOf(short, 'zz'), block('ul'));
      const two = typeItems(ada3, 2, side);
      expectEveryOrderAlike(`two items ${side}`, two);
      const three = typeItems(ada3, 3, side);
      expectEveryOrderAlike(`three items ${side}`, three);
      const thirty = typeItems(ada3, 30, side);
      expect(newestView(thirty).text).toContain('32. item30\n- zz end');
      // Ada's change after Bo's items. (With three, more pending changes in the list than a change
      // of a block's type checks itself against, on main too.)
      const bos2 = typeItems(short, 2, side);
      expect(message(() => changed(bos2, rangeOf(bos2, 'zz'), block('ul')))).toBe('no error');
    }
    // An item with a second paragraph above hers: its content goes on over the blank line, and
    // everyday edits in the items after it go through.
    const paragraphs = '1. delta gamma\n\n   alpha alpha\n2. delta delta\n3. zz alpha\n\nEnd\n';
    const ada2p = changed(paragraphs, rangeOf(paragraphs, 'zz'), block('ul'));
    for (const [label, change] of [
      ['Enter after the next item', edit(ada2p, 'delta delta', 11, 0, '\n3. ')],
      ['a word at its start', edit(ada2p, 'delta delta', 0, 0, 'New ')],
      ['a soft break in it', edit(ada2p, 'delta delta', 5, 1, '\n')],
      ['Enter in the second paragraph', edit(ada2p, 'alpha alpha', 5, 1, '\n')],
    ] as const) {
      expectEveryOrderAlike(label, typed(ada2p, change));
    }
    // A bullet nested four spaces deep is code or, after a paragraph, more of it, which a numbered
    // item from 2 can't interrupt: Enter at the start of `alpha` leaves `alpha` a paragraph, and
    // `2. zz` text. So does a numbered sub-item from 2. Refused from both sides. Three spaces deep
    // the bullet starts a list of its own, after which `2. zz` starts one again: that goes through.
    for (const side of [1, -1] as const) {
      for (const sub of ['    - sub', '   2. sub']) {
        const nested = `1. alpha\n${sub}\n2. zz end\n\nEnd\n`;
        const madeNested = changed(nested, rangeOf(nested, 'zz'), block('ul'));
        const label = `${JSON.stringify(sub)} ${side}`;
        expect(
          message(() => typed(madeNested, edit(madeNested, 'alpha', 0, 0, '\n', side))),
          label,
        ).toBe(NEXT);
        const bosNested = typed(nested, edit(nested, 'alpha', 0, 0, '\n', side));
        expect(
          message(() => changed(bosNested, rangeOf(bosNested, 'zz'), block('ul'))),
          label,
        ).toBe(BREAK_PENDING);
      }
      const three = '1. one\n   - sub\n2. delta\n\nEnd\n';
      const madeThree = changed(three, rangeOf(three, 'delta'), block('ul'));
      expectEveryOrderAlike(
        `three ${side}`,
        typed(madeThree, edit(madeThree, 'one', 0, 0, '\n', side)),
      );
    }
    // A new empty item right above an indented paragraph that Bo inserted after a blank line: an
    // item that starts empty takes nothing after a blank line, so the paragraph ends the list.
    const loose = '1. item\n2. zz end\n\nEnd\n';
    const madeLoose = changed(loose, rangeOf(loose, 'zz'), block('ul'));
    const para = typed(madeLoose, edit(madeLoose, '1. item', 7, 0, '\n\n   para'));
    expect(message(() => typed(para, edit(para, '1. item', 7, 0, '\n2. ')))).toBe(NEXT);
    // Many readings in every decision order: slower than most tests on a slow machine.
  }, 60_000);

  it("refuses indentation or syntax at a block's start under another person's block change (#87 item 5)", () => {
    const DECIDE = "This edit can't be tracked inside Ada Lovelace's change to this block.";
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    // Four spaces typed at the start of a heading's text: with Ada's change rejected they would
    // make the text code, or go. White space of four columns there is refused, from either side of
    // her opener, as block syntax is; one space, which Markdown reads past, is not (another rule
    // may still refuse it, where a marker would start a line).
    for (const [base, op] of [
      ['Intro\n\nTitle here\n\nEnd\n', block('h2')],
      ['Intro\n\n- Title here\n\nEnd\n', block('ol')],
      ['Intro\n\nTitle here\n\nEnd\n', block('quote')],
    ] as const) {
      const made = changed(base, rangeOf(base, 'Title'), op);
      const view = newestView(made);
      const at = view.text.indexOf('Title');
      for (const side of [-1, 1] as const) {
        for (const [insert, refused] of [
          ['    ', true],
          ['\t', true],
          [' ', false],
        ] as const) {
          const edit = {
            from: view.map.toSource(at, side),
            to: view.map.toSource(at, side),
            insert,
          };
          const label = JSON.stringify([base, op, side, insert]);
          const refusal = message(() => trackedEdit(made, edit, bos()));
          // At an item's text start, right after the marker (`1. ‸<!--fmt …-->`) or after Ada's
          // opener on the line under it, typed spaces are left out (format §3.2, #1565, #1993):
          // they show in no view, and four would make code. Nothing is written, so there is
          // nothing to refuse. White space at the start of a heading's text, on either side of her
          // opener, is left out too (#1608).
          const heading = op.kind === 'block' && op.to === 'h2';
          if (refused && (heading || (insert === '    ' && base.includes('- Title')))) {
            expect(refusal, label).toBe('no error');
            expect(trackedEdit(made, edit, bos()), label).toEqual([]);
          } else if (refused) expect(refusal, label).toBe(DECIDE);
          else expect(refusal, label).not.toBe(DECIDE);
        }
      }
    }
    // The text of the line is judged as the edit leaves it, not by what is typed: two edits can't
    // come to what one may not. `x    ` typed and then the `x` taken out (his own insertion, so
    // it goes); four spaces typed after `Title` and then `Title` deleted, which some orders of
    // deciding read as code; `1`, `.` and a space typed one at a time.
    const heading2 = 'Intro\n\nTitle here\n\nEnd\n';
    const h2 = changed(heading2, rangeOf(heading2, 'Title'), block('h2'));
    const steps = (text: string, list: readonly [string, number, number, string][]) => {
      let current = text;
      for (const [word, from, to, insert] of list) {
        const view = newestView(current);
        const at = view.text.indexOf(word);
        const edit = {
          from: view.map.toSource(at + from, 1),
          to: view.map.toSource(at + to, from === to ? 1 : -1),
          insert,
        };
        const refusal = message(() =>
          trackedEdit(current, edit, context(bo, ['k3x9', 'h4kz', 'g3rp'])),
        );
        if (refusal !== 'no error') return refusal;
        current = applyChanges(
          current,
          trackedEdit(current, edit, context(bo, ['k3x9', 'h4kz', 'g3rp'])),
        );
      }
      return 'no error';
    };
    // His `x` taken out at the start of the heading's text takes the spaces after it, which show in
    // no view (#1608): his insertion goes whole, and nothing is left that could read as code.
    expect(
      steps(h2, [
        ['Title', 0, 0, 'x    '],
        ['x    Title', 0, 1, ''],
      ]),
    ).toBe('no error');
    {
      const typed = trackedEdit(
        h2,
        (() => {
          const view = newestView(h2);
          const at = view.text.indexOf('Title');
          const to = view.map.toSource(at, 1);
          return { from: to, to, insert: 'x    ' };
        })(),
        context(bo, ['k3x9', 'h4kz', 'g3rp']),
      );
      const once = applyChanges(h2, typed);
      const view = newestView(once);
      const at = view.text.indexOf('x    Title');
      const taken = applyChanges(
        once,
        trackedEdit(
          once,
          { from: view.map.toSource(at, 1), to: view.map.toSource(at + 1, -1), insert: '' },
          context(bo, ['k3x9', 'h4kz', 'g3rp']),
        ),
      );
      expect(bodyOf(taken)).toBe(bodyOf(h2));
    }
    expect(
      steps(h2, [
        ['Title', 5, 5, '    '],
        ['Title', 0, 5, ''],
      ]),
    ).toBe(DECIDE);
    expect(
      steps(h2, [
        ['Title', 0, 0, '1'],
        ['1Title', 1, 1, '.'],
        ['1.Title', 2, 2, ' '],
      ]),
    ).toBe(DECIDE);
    // A deletion at the start of the text that leaves white space there is refused where the text
    // follows a bullet in one reading and not the same way in the other, and a block is under the
    // item: the space would move the item's content, and the block out of the item, once the change
    // is decided one way (random seed 8120). A nested list, right under it or after a blank line, a
    // second paragraph, a quote, a fence, a heading. The word with the space after it can go.
    for (const [base, word, op] of [
      ['- x gamma beta\n  - gamma alpha\n\nEnd\n', 'x', block('task')],
      ['- x gamma beta\n\n  - gamma alpha\n\nEnd\n', 'x', block('task')],
      ['- x gamma beta\n\n  second para\n\nEnd\n', 'x', block('task')],
      ['- Title here\n  > quoted\n\nEnd\n', 'Title', block('task')],
      ['- Title here\n  ```\n  code\n  ```\n\nEnd\n', 'Title', block('task')],
      ['- Title here\n  # Head\n\nEnd\n', 'Title', block('task')],
      ['Intro\n\n- [ ] Title here\n  - sub\n\nEnd\n', 'Title', block('ul')],
      // With Windows line breaks (the formatting suite at REDLINES_FUZZ=6000).
      ['- x gamma beta\r\n\r\n  second para\r\n\r\nEnd\r\n', 'x', block('task')],
    ] as const) {
      const made = changed(base, rangeOf(base, word), op);
      const view = newestView(made);
      const at = view.text.indexOf(`${word} `);
      for (const side of [-1, 1] as const) {
        const edit = {
          from: view.map.toSource(at, side),
          to: view.map.toSource(at + word.length, -1),
          insert: '',
        };
        // Where the word starts the item's text in the file (Ada's change took the box out), the
        // deletion takes the space after it too (format §3.2, #1639): it is the word with its space,
        // which can go (below).
        const takes = itemStartSpaces(made, edit).to > edit.to;
        expect(
          message(() => trackedEdit(made, edit, bos())),
          `${base} ${side}`,
        ).toBe(takes ? 'no error' : DECIDE);
      }
      const both = {
        from: view.map.toSource(at, 1),
        to: view.map.toSource(at + word.length + 1, -1),
        insert: '',
      };
      expect(
        message(() => trackedEdit(made, both, bos())),
        base,
      ).toBe('no error');
    }
    // Under an indent change the item keeps its bullet in both readings, so the space moves its
    // content the same way in each: the deletion goes through, and every order reads alike.
    const moved = '- a\n- x gamma beta\n\n  - gamma alpha\n\nEnd\n';
    const indented = changed(moved, rangeOf(moved, 'x gamma'), indent(1));
    let view = newestView(indented);
    let at = view.text.indexOf('x gamma');
    const first = { from: view.map.toSource(at, 1), to: view.map.toSource(at + 1, -1), insert: '' };
    expectEveryOrderAlike('indent', applyChanges(indented, trackedEdit(indented, first, bos())));
    // With nothing under it the space moves nothing, and the word can go; but block syntax typed in
    // front of the space, at the start of the text, is refused (seed 377): the start of a line's
    // text is anywhere in the white space after its prefix.
    const plain = 'alpha beta gamma\n\nEnd\n';
    const item = changed(plain, rangeOf(plain, 'alpha'), block('ul'));
    view = newestView(item);
    at = view.text.indexOf('alpha');
    const word = { from: view.map.toSource(at, 1), to: view.map.toSource(at + 5, -1), insert: '' };
    const gone = applyChanges(item, trackedEdit(item, word, bos()));
    view = newestView(gone);
    expect(view.text.startsWith('-  beta')).toBe(true);
    for (const side of [-1, 1] as const) {
      const hash = {
        from: view.map.toSource(2, side),
        to: view.map.toSource(2, side),
        insert: '# ',
      };
      expect(
        message(() => trackedEdit(gone, hash, context(bo, ['h4kz']))),
        String(side),
      ).toBe(DECIDE);
    }
    // The heading's `#`s taken away (seed 1816). Other rules refuse it as well, with another
    // message: this one pins that the prefix rule speaks first.
    const quote = '> delta x gamma\n\nEnd\n';
    const heading = changed(quote, rangeOf(quote, 'delta'), block('h2'));
    view = newestView(heading);
    const hashes = { from: view.map.toSource(0, 1), to: view.map.toSource(3, -1), insert: '' };
    expect(message(() => trackedEdit(heading, hashes, bos()))).toBe(DECIDE);
    // A word replaced from the left of the opener is replaced behind it, a substitution of the
    // word, and every order of deciding reads alike: as a deletion and an insertion standing at the
    // start of the item's text, a decision left its text with a space in front, which moved the
    // item's content and took the list under it out of the item (random seed 764).
    const under = '- x delta\n  - gamma beta\n\nEnd\n';
    const task = changed(under, rangeOf(under, 'x delta'), block('task'));
    view = newestView(task);
    at = view.text.indexOf('x delta');
    const name = {
      from: view.map.toSource(at, -1),
      to: view.map.toSource(at + 1, -1),
      insert: 'Name',
    };
    const renamed = applyChanges(task, trackedEdit(task, name, bos()));
    expect(body(renamed)).toBe(
      '- [ ] <!--fmt m2bd was=ul-->\n  <!--sub k3x9 x-->\n  Name<!--/k3x9--> delta<!--/m2bd-->\n  - gamma beta\n\nEnd\n',
    );
    expectEveryOrderAlike('seed 764', renamed);
  });

  it("lets another person type at the start of a block's text, or retype it, under a block change", () => {
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    for (const [base, op] of [
      ['Intro\n\nTitle here\n\nEnd\n', block('ul')],
      ['Intro\n\n- Title here\n\nEnd\n', block('ol')],
      ['Intro\n\n- first\n- Title here\n\nEnd\n', block('task')],
      ['Intro\n\nTitle here\n\nEnd\n', block('quote')],
      ['Intro\n\n> Title here\n\nEnd\n', block('p')],
      ['- first\n- Title here\n\nEnd\n', indent(1)],
    ] as const) {
      const made = changed(base, rangeOf(base, 'Title here'), op);
      const view = newestView(made);
      const at = view.text.indexOf('Title here');
      for (const [to, insert] of [
        [at, 'New '],
        [at + 5, 'Name'],
        [at + 10, 'Other words'],
      ] as const) {
        const label = `${JSON.stringify(base)} ${JSON.stringify(op)} ${insert}`;
        const edit = {
          from: view.map.toSource(at, 1),
          to: to === at ? view.map.toSource(at, 1) : view.map.toSource(to, -1),
          insert,
        };
        const typed = applyChanges(made, trackedEdit(made, edit, bos()));
        expect(applyChanges(typed, rejectAll(typed)), label).toBe(base);
        expect(applyChanges(typed, acceptAll(typed)), label).toBe(newestView(typed).text);
      }
      // A line break typed in the text is still refused.
      const split = {
        from: view.map.toSource(at + 5, 1),
        to: view.map.toSource(at + 6, -1),
        insert: '\n\n',
      };
      expect(
        message(() => trackedEdit(made, split, bos())),
        JSON.stringify(op),
      ).toBe("This edit can't be tracked inside Ada Lovelace's change to this block.");
    }
  });

  it("refuses a whole line retyped, or block syntax typed, under another person's block change", () => {
    const DECIDE = "This edit can't be tracked inside Ada Lovelace's change to this block.";
    const bos = () => context(bo, ['k3x9', 'h4kz', 'g3rp']);
    // Retyping the whole text of a line of a block of more than one line.
    for (const [base, op] of [
      ['one two\nthree\n\nEnd\n', block('ul')],
      ['one two\nthree\n\nEnd\n', block('quote')],
      ['> one two\n> three\n\nEnd\n', block('ol')],
      ['> one two\n> three\n\nEnd\n', block('ul')],
    ] as const) {
      const made = changed(base, rangeOf(base, 'one'), op);
      const view = newestView(made);
      const from = view.text.indexOf('one');
      const edit = {
        from: view.map.toSource(from, 1),
        to: view.map.toSource(from + 7, -1),
        insert: 'Other words',
      };
      expect(
        message(() => trackedEdit(made, edit, bos())),
        JSON.stringify([base, op]),
      ).toBe(DECIDE);
    }
    // A block of one line can still be retyped.
    const one = changed('> one two\n\nEnd\n', { from: 2, to: 5 }, block('ol'));
    const view = newestView(one);
    const from = view.text.indexOf('one');
    const retyped = {
      from: view.map.toSource(from, 1),
      to: view.map.toSource(from + 7, -1),
      insert: 'Other words',
    };
    expect(() => trackedEdit(one, retyped, bos())).not.toThrow();
    // Block syntax typed at the start of a line's text: rejecting the change would read it as syntax.
    for (const [base, op] of [
      ['Intro\n\n> Title here\n\nEnd\n', block('p')],
      ['Intro\n\n- Title here\n\nEnd\n', block('p')],
      ['Intro\n\n## Title here\n\nEnd\n', block('p')],
      ['Intro\n\n> Title here\n> more words\n\nEnd\n', block('p')],
      ['Intro\n\n## Title here\n\nEnd\n', block('ul')],
    ] as const) {
      const made = changed(base, rangeOf(base, 'Title'), op);
      const shown = newestView(made);
      for (const word of ['Title', 'more']) {
        const at = shown.text.indexOf(word);
        if (at === -1) continue;
        for (const insert of ['# ', '- ', '> ', '1. ', '```', '|']) {
          const edit = { from: shown.map.toSource(at, 1), to: shown.map.toSource(at, 1), insert };
          expect(
            message(() => trackedEdit(made, edit, bos())),
            JSON.stringify([base, op, word, insert]),
          ).toBe(DECIDE);
        }
        // Words typed at the start of the first line are fine. On a later line the change would take
        // the line's break, which is refused as above.
        if (word !== 'Title') continue;
        const words = {
          from: shown.map.toSource(at, 1),
          to: shown.map.toSource(at, 1),
          insert: 'New ',
        };
        expect(
          () => trackedEdit(made, words, bos()),
          JSON.stringify([base, op, word]),
        ).not.toThrow();
      }
    }
  });

  it('lets a change next to a block be, where no break that a view reads comes between them', () => {
    const base = '# Title\n\nFirst para has words.\n\n## Next\n';
    const view = newestView(base).text;
    const first = view.indexOf('First');
    const end = view.indexOf('words.') + 6;
    for (const who of [ada, bo]) {
      for (const [from, to, insert] of [
        [first, first, 'New '],
        [first, first + 5, 'Last'],
        [first, end, 'Other text.'],
        // A new paragraph just before the heading, and a line at the end of the paragraph.
        [end, end, '\n\nNew para.'],
        [end, end, '\nmore line'],
      ] as const) {
        const text = applyChanges(
          base,
          trackedEdit(base, { from, to, insert }, context(who, ['k3x9', 'h4kz', 'g3rp'])),
        );
        const label = `${who.handle} ${JSON.stringify(insert)}`;
        expect(
          message(() => changed(text, rangeOf(text, 'Title'), block('h2'), ctx('n8fx'))),
          label,
        ).toBe('no error');
        expect(
          message(() => changed(text, rangeOf(text, 'Next'), block('h3'), ctx('n8fx'))),
          label,
        ).toBe('no error');
      }
    }
  });

  it('refuses a marker where Markdown would read it otherwise (format §3.1)', () => {
    for (const text of [
      '- [ ] Buy milk\\\n  and bread\n',
      '- [ ] Buy milk  \n  and bread\n',
      '- [ ] Buy [milk](\n  /url) now\n',
      '- [ ] Buy <span\n  class="a">milk</span>\n',
    ]) {
      expect(
        message(() => changed(text, rangeOf(text, 'Buy'), check(true))),
        text,
      ).not.toBe('no error');
    }
    for (const to of ['h2', 'ul', 'quote'] as const) {
      expect(
        message(() => changed('Text\\\n', all('Text\\\n'), block(to))),
        to,
      ).toMatch(/marker can't go/);
    }
  });

  it('refuses a quote that holds other blocks, and an indented paragraph, each in its words', () => {
    for (const text of ['> a\n> - b\n', '> a\n> > b\n']) {
      expect(
        message(() => changed(text, rangeOf(text, 'a'), block('p'))),
        text,
      ).toMatch(/quote that holds a list or another quote/);
    }
    expect(message(() => changed('  Text\n', all('  Text\n'), block('h2')))).toMatch(
      /indented by spaces/,
    );
    expect(message(() => changed('> a\n>\n> b\n', { from: 2, to: 3 }, block('p')))).toBe(
      "A quote of more than one paragraph can't change type.",
    );
  });

  it('refuses to reject a change of type while another change starts the block', () => {
    const item = '- Text here\n';
    const plain = changed(item, all(item), block('p'));
    const at = plain.indexOf('Text');
    const typed = applyChanges(
      plain,
      trackedEdit(plain, { from: at, to: at, insert: 'New ' }, ctx('k3x9')),
    );
    expect(message(() => reject(typed, 'm2bd'))).toMatch(/another change starts the block/);
    // Deciding the insertion first lets it be rejected.
    expect(rejected(rejected(typed, 'k3x9'), 'm2bd')).toBe(item);
    // And formatting the start of that block is refused, as rejecting it could not be done.
    expect(
      message(() =>
        changed(
          plain,
          rangeOf(plain, 'Text'),
          { kind: 'inline', format: 'bold', on: true },
          ctx('n8fx'),
        ),
      ),
    ).not.toBe('no error');
  });

  it('changes only the blocks a range holds text of', () => {
    const list = '- a\n- b\n';
    expect(accepted(changed(list, { from: 0, to: 4 }, block('ol')), 'm2bd')).toBe('1. a\n- b\n');
  });

  it('keeps old syntax that no type could have written, and never throws on it', () => {
    for (const body of [
      '- <!--fmt m2bd was=ul=Hello\\x20world\\x20-->\n  Text<!--/m2bd-->',
      '<!--fmt m2bd was=h2=Oops\\x20-->\n\nText<!--/m2bd-->',
      '<!--fmt m2bd was=p=junk-->\n\n## Text<!--/m2bd-->',
      '<!--fmt m2bd was=h2=#\\x20-->\n\nText<!--/m2bd-->',
      '- a\n  - <!--fmt m2bd was=indent=600000000-->\n    b<!--/m2bd-->',
      '- a\n  - <!--fmt m2bd was=indent=8-->\n    b<!--/m2bd-->',
    ]) {
      const text = file(body, { m2bd: 'ada' });
      expect(
        message(() => reject(text, 'm2bd')),
        body,
      ).not.toBe('no error');
      expect(applyChanges(text, rejectAll(text)), body).toBe(text);
      expect(() => originalView(text), body).not.toThrow();
    }
  });
});

describe('task boxes (format §2.6)', () => {
  it('records a checked box as a point change at the end of the first line', () => {
    const text = '- [ ] Buy milk\n  and bread\n';
    const after = changed(text, rangeOf(text, 'milk'), check(true));
    expect(body(after)).toBe('- [x] Buy milk<!--fmt m2bd +check-->\n  and bread\n');
    expect(rejected(after, 'm2bd')).toBe(text);
    expect(accepted(after, 'm2bd')).toBe('- [x] Buy milk\n  and bread\n');
  });

  it('records an unchecked box, and a box written [X]', () => {
    const done = '- [x] Done\n';
    const open = changed(done, all(done), check(false));
    expect(body(open)).toBe('- [ ] Done<!--fmt m2bd -check-->\n');
    expect(rejected(open, 'm2bd')).toBe(done);
    const capital = '- [X] Done\n';
    const reopened = changed(capital, all(capital), check(false));
    expect(parse(reopened).marks[0]?.payload).toBe('-check=X');
    expect(rejected(reopened, 'm2bd')).toBe(capital);
  });

  it('checks every box in the range, each with its own mark, and leaves the rest', () => {
    const text = '- [ ] One\n- [x] Two\n- Three\n- [ ] Four\n';
    const { markIds, changes } = trackedFormat(text, all(text), check(true), ctx());
    expect(markIds).toEqual(['m2bd', 'n8fx']);
    expect(body(applyChanges(text, changes))).toBe(
      '- [x] One<!--fmt m2bd +check-->\n- [x] Two\n- Three\n- [x] Four<!--fmt n8fx +check-->\n',
    );
    expect(trackedFormat('- Plain\n', all('- Plain\n'), check(true), ctx()).changes).toEqual([]);
    // Another person's change in a block it leaves as it is is not in the way.
    const near = file('Some <!--ins k3x9-->new <!--/k3x9-->text.\n\n- [ ] Box', { k3x9: 'bo' });
    expect(body(changed(near, all(near), check(true)))).toContain(
      '- [x] Box<!--fmt m2bd +check-->',
    );
  });

  it('takes your own box change away when the box goes back', () => {
    const text = '- [ ] Buy milk\n';
    const after = changed(text, all(text), check(true));
    expect(changed(after, all(after), check(false), ctx('n8fx'))).toBe(text);
  });

  it('checks and unchecks a box in a quote, at depths 1 and 2, in every order of decisions', () => {
    for (const quote of ['> ', '> > ']) {
      for (const marker of ['- ', '* ', '1. ']) {
        const text = [
          `${quote}${marker}[ ] milk`,
          `${quote}${marker.replace('1', '2')}[x] eggs`,
          '',
        ].join('\n');
        const checked = changed(text, rangeOf(text, 'milk'), check(true));
        expect(body(checked), quote + marker).toContain(`[x] milk<!--fmt m2bd +check-->`);
        expect(rejected(checked, 'm2bd')).toBe(text);
        expect(accepted(checked, 'm2bd')).toBe(text.replace('[ ] milk', '[x] milk'));
        // Unchecked again, a box of the author's own goes back, and one that was there is a mark.
        expect(changed(checked, rangeOf(checked, 'milk'), check(false), ctx('n8fx'))).toBe(text);
        const open = changed(text, rangeOf(text, 'eggs'), check(false));
        expect(body(open), quote + marker).toContain('[ ] eggs<!--fmt m2bd -check-->');
        expect(rejected(open, 'm2bd')).toBe(text);
        expect(typed(text, rangeOf(text, 'milk'), check(true))).toBe(
          text.replace('[ ] milk', '[x] milk'),
        );
        // Both boxes by one change, and the two decided in every order.
        const both = changed(checked, all(checked), check(true), ctx('n8fx', 'p7qd'));
        expect(both).toBe(checked);
        const twice = changed(text, all(text), check(true), ctx('n8fx', 'p7qd'));
        expect(parse(twice).marks).toHaveLength(1);
      }
    }
  });

  it("checks a box in a quote beside another person's pending changes", () => {
    const text = file('> - [ ] milk\n> - [ ] eggs <!--ins k3x9-->and <!--/k3x9-->bread', {
      k3x9: 'bo',
    });
    const after = changed(text, rangeOf(text, 'milk'), check(true));
    expect(body(after)).toContain('> - [x] milk<!--fmt m2bd +check-->');
    // A change in its own item is in the way, in a quote as anywhere.
    const own = file('> - [ ] mi<!--ins k3x9-->l<!--/k3x9-->k', { k3x9: 'bo' });
    expect(message(() => changed(own, rangeOf(own, 'mi'), check(true)))).toBe(IN_PARAGRAPH);
  });

  it("refuses another person's change in the item, and checks with Track Changes off", () => {
    const text = file('- [ ] Buy <!--ins k3x9-->oat <!--/k3x9-->milk', { k3x9: 'bo' });
    expect(message(() => changed(text, all(text), check(true)))).toBe(IN_PARAGRAPH);
    expect(typed('- [ ] Buy milk\n', all('- [ ] Buy milk\n'), check(true))).toBe(
      '- [x] Buy milk\n',
    );
  });
});

describe('indent (format §2.6)', () => {
  it('records indent as indent=N and restores it', () => {
    const text = '- a\n- b\n';
    const after = changed(text, rangeOf(text, 'b'), indent(1));
    expect(body(after)).toBe('- a\n  - <!--fmt m2bd was=indent=0-->\n    b<!--/m2bd-->\n');
    expect(rejected(after, 'm2bd')).toBe(text);
    expect(accepted(after, 'm2bd')).toBe('- a\n  - b\n');
    const nested = '- a\n  - b\n';
    const out = changed(nested, rangeOf(nested, 'b'), indent(-1));
    expect(body(out)).toBe('- a\n- <!--fmt m2bd was=indent=2-->\n  b<!--/m2bd-->\n');
    expect(rejected(out, 'm2bd')).toBe(nested);
    expect(accepted(out, 'm2bd')).toBe('- a\n- b\n');
  });

  it('moves the lines under an item with it, to the content column of the item before', () => {
    const text = '1. a\n\n2. b\n   - c\n';
    const after = changed(text, rangeOf(text, 'b'), indent(1));
    expect(accepted(after, 'm2bd')).toBe('1. a\n\n   2. b\n      - c\n');
    expect(rejected(after, 'm2bd')).toBe(text);
    const bullets = '- a\n- b\n  - c\n';
    expect(accepted(changed(bullets, rangeOf(bullets, 'b'), indent(1)), 'm2bd')).toBe(
      '- a\n  - b\n    - c\n',
    );
  });

  it('refuses a numbered item that would land right after text, which would read it as text', () => {
    // An ordered item that doesn't start at 1 can't interrupt a paragraph.
    for (const [text, word, by] of [
      ['- a\n  1. x\n  2. y\n', 'y', -1],
      // Not the first of a new sublist, and the sublist is not numbered alike.
      ['1. a\n   - x\n2. b\n', 'b', 1],
      ['1. a\n   1) x\n2. b\n', 'b', 1],
    ] as const) {
      expect(
        message(() => changed(text, rangeOf(text, word), indent(by))),
        text,
      ).toMatch(/can.t go right under a line of text/);
    }
  });

  it('refuses the first item, tabs, and an outdent where there is no room', () => {
    expect(message(() => changed('- a\n- b\n', rangeOf('- a\n', 'a'), indent(1)))).toMatch(
      /first item/,
    );
    expect(
      message(() => changed('- a\n\t- b\n', rangeOf('- a\n\t- b\n', 'b'), indent(-1))),
    ).toMatch(/tab/);
    expect(message(() => changed('- a\n', rangeOf('- a\n', 'a'), indent(-1)))).toMatch(/outdent/);
    expect(message(() => changed('Text\n', all('Text\n'), indent(1)))).toMatch(/list item/);
  });

  it("refuses another person's change in the item it would move", () => {
    const text = file('- a\n- b <!--ins k3x9-->new<!--/k3x9-->', { k3x9: 'bo' });
    expect(message(() => changed(text, rangeOf(text, 'b'), indent(1)))).toBe(IN_PARAGRAPH);
  });

  it('indents with Track Changes off', () => {
    expect(typed('- a\n- b\n', rangeOf('- a\n- b\n', 'b'), indent(1))).toBe('- a\n  - b\n');
  });
});

describe('formatChange', () => {
  it('says what each change did, as what a person would ask for', () => {
    const text = file(
      'a <!--fmt m2bd +bold -italic-->**b**<!--/m2bd--> <!--fmt n8fx -link=u.md-->c<!--/n8fx-->\n\n<!--fmt q2hw was=p-->\n\n## Head<!--/q2hw-->\n\n- [x] Buy<!--fmt p7qd +check-->\n- a\n  - <!--fmt d3x9 was=indent=0-->\n    b<!--/d3x9-->\n\n1. <!--fmt g3rp was=ul-->\n   c<!--/g3rp-->',
      { m2bd: 'ada', n8fx: 'ada', q2hw: 'ada', p7qd: 'ada', d3x9: 'ada', g3rp: 'ada' },
    );
    const parsed = parse(text);
    const done = Object.fromEntries(
      parsed.marks.map((mark) => [mark.id, formatChange(parsed, mark)]),
    );
    expect(done).toEqual({
      m2bd: [
        { kind: 'inline', format: 'bold', on: true },
        { kind: 'inline', format: 'italic', on: false },
      ],
      n8fx: [{ kind: 'link', url: null }],
      q2hw: [{ kind: 'block', to: 'h2' }],
      p7qd: [{ kind: 'check', checked: true }],
      d3x9: [{ kind: 'indent', by: 1 }],
      g3rp: [{ kind: 'block', to: 'ol' }],
    });
  });
});

describe('a block change of your own new block is an edit of it (format §2.6, #173)', () => {
  const own = (text: string, range: Range, op: FormatOp, c = ctx('p7qd')) => {
    const { changes, markIds } = trackedFormat(text, range, op, c);
    expect(markIds, 'no mark of its own').toEqual([]);
    const after = applyChanges(text, changes);
    expectEveryOrderAlike(JSON.stringify(op), after, exactly);
    return after;
  };

  it('types the syntax into your own new paragraph', () => {
    for (const start of [
      'One.\n\n<!--ins k3x9-->\n\n',
      'One.<!--ins k3x9--><!--split d3x9-->\n\n',
    ]) {
      const marks: Record<string, string> = start.includes('split')
        ? { k3x9: 'ada', d3x9: 'ada' }
        : { k3x9: 'ada' };
      const text = file(`${start}A paragraph<!--/k3x9-->`, marks);
      const after = own(text, rangeOf(text, 'A paragraph'), block('h2'));
      expect(bodyOf(after)).toBe(`${start}## A paragraph<!--/k3x9-->`);
      expect(newestView(after).text).toBe('One.\n\n## A paragraph\n');
      expect(originalView(after).text).toBe(originalView(text).text);
      expect(body(rejected(after, 'k3x9'))).toBe('One.\n');
      expect(parse(after).marks.filter((mark) => mark.kind === 'fmt')).toEqual([]);
    }
  });

  it("still refuses a change of another person's new paragraph", () => {
    const text = file('One.\n\n<!--ins k3x9-->\n\nA paragraph<!--/k3x9-->', { k3x9: 'bo' });
    expect(message(() => changed(text, rangeOf(text, 'A paragraph'), block('h2')))).toBe(
      IN_PARAGRAPH,
    );
  });

  it('is a block change as before where another mark stands between the block and the text', () => {
    // Deciding Bo's insertion could bring the paragraph into the text above it, where `## ` typed
    // into Ada's insertion would read as text (found at REDLINES_FUZZ=1500, seed 396).
    const text = file(
      'One.<!--ins b2b2-->\n\nTwo.<!--/b2b2--><!--ins k3x9-->\n\nA paragraph<!--/k3x9-->',
      { b2b2: 'bo', k3x9: 'ada' },
    );
    const marks = (() => {
      try {
        return trackedFormat(text, rangeOf(text, 'A paragraph'), block('h2'), ctx('p7qd')).markIds;
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
        return ['refused'];
      }
    })();
    expect(marks).not.toEqual([]);
  });

  it('indents the item your own split made', () => {
    const text = file('- one\n- two<!--ins k3x9--><!--split d3x9-->\n- X<!--/k3x9-->', {
      k3x9: 'ada',
      d3x9: 'ada',
    });
    const after = own(text, rangeOf(text, 'X'), indent(1));
    expect(bodyOf(after)).toBe('- one\n- two<!--ins k3x9--><!--split d3x9-->\n  - X<!--/k3x9-->');
    expect(newestView(after).text).toBe('- one\n- two\n  - X\n');
    expect(originalView(after).text).toBe('- one\n- two\n');
  });
});

describe('indenting a numbered item (format §2.6, rule 3, #171)', () => {
  it('writes 1 and keeps the old number in the same mark, which rejecting writes back', () => {
    const text = '1. one\n2. two\n3. three\n';
    const after = changed(text, rangeOf(text, 'three'), indent(1));
    expect(body(after)).toBe(
      '1. one\n2. two\n   1. <!--fmt m2bd was=indent=0 was=ol=3.\\x20-->\n      three<!--/m2bd-->\n',
    );
    expect(rejected(after, 'm2bd')).toBe(text);
    expect(accepted(after, 'm2bd')).toBe('1. one\n2. two\n   1. three\n');
    expect(newestView(after).text).toBe('1. one\n2. two\n   1. three\n');
    expect(originalView(after).text).toBe(text);
    expect(formatChange(parse(after), parse(after).marks[0]!)).toEqual([{ kind: 'indent', by: 1 }]);
  });

  it('joins a sublist of items numbered alike, with the number it has', () => {
    const text = '1. a\n   1. b\n2. c\n';
    const after = changed(text, rangeOf(text, 'c'), indent(1));
    expect(accepted(after, 'm2bd')).toBe('1. a\n   1. b\n   2. c\n');
    expect(body(after)).not.toContain('was=ol');
    expect(rejected(after, 'm2bd')).toBe(text);
  });

  it('keeps the delimiter, the spaces and the lines under the item', () => {
    const text = '1) one\n2)  two\n   - sub\n';
    const after = changed(text, rangeOf(text, 'two'), indent(1));
    expect(accepted(after, 'm2bd')).toBe('1) one\n   1)  two\n      - sub\n');
    expect(rejected(after, 'm2bd')).toBe(text);
  });

  it('renumbers a tenth item, whose number is wider than the one it gets', () => {
    const text = '9. nine\n10. ten\n\nEnd.\n';
    const after = changed(text, rangeOf(text, 'ten'), indent(1));
    expect(accepted(after, 'm2bd')).toBe('9. nine\n   1. ten\n\nEnd.\n');
    expect(rejected(after, 'm2bd')).toBe(text);
  });

  it('writes nothing of the kind where the item is already numbered 1, or has a blank line above', () => {
    for (const text of ['1. a\n1. b\n', '1. a\n\n2. b\n']) {
      const after = changed(text, rangeOf(text, 'b'), indent(1));
      expect(body(after)).not.toContain('was=ol');
      expect(rejected(after, 'm2bd')).toBe(text);
    }
  });

  it('is taken back by outdenting it again, the number too', () => {
    const text = '1. one\n2. two\n3. three\n';
    const once = changed(text, rangeOf(text, 'three'), indent(1));
    const back = trackedFormat(once, rangeOf(once, 'three'), indent(-1), ctx('p7qd'));
    expect(applyChanges(once, back.changes)).toBe(text);
  });

  it('indents with Track Changes off, as the same number', () => {
    const text = '1. one\n2. two\n3. three\n';
    expect(typed(text, rangeOf(text, 'three'), indent(1))).toBe('1. one\n2. two\n   1. three\n');
  });
});

describe('outdenting an item whose numbered sibling would become its child', () => {
  it('refuses, in words that say why, and outdents where the child reads as an item', () => {
    for (const text of ['1. one\n   1. a\n   2. b\n', '1) one\n   1) a\n   3) b\n']) {
      expect(
        message(() => changed(text, rangeOf(text, 'a'), indent(-1))),
        text,
      ).toMatch(/the next item would join its text/);
    }
    // Numbered 1, after a blank line, a bullet, or its own child item: an item or a sibling.
    for (const text of [
      '1. one\n   1. a\n   1. b\n',
      '1. one\n   1. a\n\n   2. b\n',
      '1. one\n   1. a\n   - b\n',
      '1. one\n   1. a\n      1. c\n   2. b\n',
    ]) {
      const after = changed(text, rangeOf(text, 'a'), indent(-1));
      expect(rejected(after, 'm2bd'), text).toBe(text);
    }
  });
});

describe('outdenting where a child is text already', () => {
  it('refuses, and never turns the sibling into text', () => {
    const text = '1. one\n   1. a\n      2. x\n   2. b\n';
    expect(message(() => changed(text, rangeOf(text, 'a'), indent(-1)))).toMatch(
      /the next item would join its text/,
    );
    expect(message(() => typed(text, rangeOf(text, 'a'), indent(-1)))).toMatch(
      /the next item would join its text/,
    );
  });
});

describe('the region of a block change is the list CommonMark reads (rule 4, #172)', () => {
  const ids = ['k3x9', 'n8fx', 'p7qd', 'd3x9', 'g3rp', 'h4kz', 'q2hw'];
  const marks = Object.fromEntries(ids.map((id) => [id, 'bo']));
  // Each insertion is at the first character of its item's text, which a decision could make reach
  // the line's start: none is apart from a block change (rule 6), so each counts.
  const pending = ids.map((id) => `<!--ins ${id}-->x <!--/${id}-->y`);

  it('does not count the pending changes of another list, ended by a different marker', () => {
    // The other list's changes are in its items' text, which no decision brings to a line's start;
    // marks at the start of its items could make the lists one (below) and are counted.
    const pending = ids.map((id) => `x <!--ins ${id}-->y<!--/${id}-->`);
    for (const [other, first] of [
      ['* ', '- '],
      ['1. ', '- '],
      ['1) ', '1. '],
      ['- ', '* '],
    ] as const) {
      const text = file(
        `${first}a\n${first}b\n\n${pending.map((line) => `${other}${line}`).join('\n')}\n`,
        marks,
      );
      expect(() => trackedFormat(text, rangeOf(text, 'b'), indent(1), ctx('m2bd'))).not.toThrow();
    }
  });

  it('keeps the lists as one where a pending change could make them one', () => {
    // Bo's deletion takes the start of the other list's first item, its space too, as it is decided.
    const text = file(
      `- a\n- b\n\n* <!--del k3x9-->z<!--/k3x9-->\n${pending
        .slice(1)
        .map((line) => `* ${line}`)
        .join('\n')}\n`,
      marks,
    );
    expect(message(() => trackedFormat(text, rangeOf(text, 'b'), indent(1), ctx('m2bd')))).toMatch(
      /^There are 7 pending changes in this list/,
    );
  });

  it('is one list across blank lines where the marker stays', () => {
    const text = file(`- a\n- b\n\n${pending.map((line) => `- ${line}`).join('\n')}\n`, marks);
    expect(message(() => trackedFormat(text, rangeOf(text, 'b'), indent(1), ctx('m2bd')))).toMatch(
      /^There are 7 pending changes in this list/,
    );
  });
});

describe('a refusal says how many changes stand in the list (rule 5, #172)', () => {
  it('names the count', () => {
    const ids = ['k3x9', 'n8fx', 'p7qd', 'd3x9', 'g3rp', 'h4kz', 'q2hw'];
    const text = file(
      `- a\n- b\n${ids.map((id) => `- <!--ins ${id}-->x <!--/${id}-->y`).join('\n')}\n`,
      Object.fromEntries(ids.map((id) => [id, 'bo'])),
    );
    expect(message(() => trackedFormat(text, rangeOf(text, 'b'), indent(1), ctx('m2bd')))).toBe(
      'There are 7 pending changes in this list, too many to check this change against. Accept or reject some of them first.',
    );
    expect(
      message(() => trackedFormat(text, rangeOf(text, 'b'), block('ol'), ctx('m2bd'))),
    ).toMatch(/^There are 7 pending changes in this list, too many/);
  });
});

describe('indenting and outdenting an item of a list in a quote (#171, #172)', () => {
  const cases: [string, string, 1 | -1, string][] = [
    ['> - one\n> - two\n', 'two', 1, '> - one\n>   - two\n'],
    ['> - one\n>   - two\n', 'two', -1, '> - one\n> - two\n'],
    ['> > - one\n> > - two\n', 'two', 1, '> > - one\n> >   - two\n'],
    ['> > - one\n> >   - two\n', 'two', -1, '> > - one\n> > - two\n'],
    ['> 1. one\n> 2. two\n> 3. three\n', 'three', 1, '> 1. one\n> 2. two\n>    1. three\n'],
    [
      '> - one\n> - two\n>   - sub\n> - three\n',
      'two',
      1,
      '> - one\n>   - two\n>     - sub\n> - three\n',
    ],
    ['> - one\n>\n> - two\n', 'two', 1, '> - one\n>\n>   - two\n'],
    ['Text.\n\n> - one\n> - two\n\nMore.\n', 'two', 1, 'Text.\n\n> - one\n>   - two\n\nMore.\n'],
  ];

  it('indents and outdents, in every order of decisions, tracked and not', () => {
    for (const [text, word, by, accepted_] of cases) {
      const after = changed(text, rangeOf(text, word), indent(by));
      expect(accepted(after, 'm2bd'), text).toBe(accepted_);
      expect(rejected(after, 'm2bd'), text).toBe(text);
      expect(typed(text, rangeOf(text, word), indent(by)), text).toBe(accepted_);
    }
  });

  it('says why where a layout can’t be written, never that it is no item', () => {
    for (const [text, word, by] of [
      ['> - one\n> - two\n', 'one', 1],
      ['> - one\n', 'one', -1],
      ['> - one\n>\t- two\n', 'two', -1],
      ['>- one\n>- two\n', 'two', 1],
    ] as const) {
      const said = message(() => changed(text, rangeOf(text, word), indent(by)));
      expect(said, text).not.toMatch(/Only a list item/);
      expect(said, text).not.toBe('no error');
    }
  });
});

describe('an indent change of an item your own new text starts (#1444)', () => {
  const OWN = '- one\n- <!--ins k3x9-->\n  an<!--/k3x9-->two\n- three';
  const own = (body: string) => file(body, { k3x9: 'ada' });

  it('writes the change in front of your text, which moves with the item, and back again', () => {
    const text = own(OWN);
    const tabbed = changed(text, rangeOf(text, 'two'), indent(1));
    expect(bodyOf(tabbed).trimEnd()).toBe(
      '- one\n  - <!--fmt m2bd was=indent=0-->\n    <!--ins k3x9-->\n    an<!--/k3x9-->two<!--/m2bd-->\n- three',
    );
    expectEveryOrderAlike('tabbed', tabbed);
    const back = changed(tabbed, rangeOf(tabbed, 'two'), indent(-1));
    expect(bodyOf(back).trimEnd()).toBe(OWN);
  });

  it('keeps a CRLF file CRLF', () => {
    const text = own(OWN).replaceAll(/\r?\n/g, '\r\n');
    const tabbed = changed(text, rangeOf(text, 'two'), indent(1));
    expect(tabbed).toContain('<!--fmt m2bd');
    expect(/(^|[^\r])\n/.test(tabbed)).toBe(false);
  });

  it('is decided first where your text is all the item, or the item is numbered or a task', () => {
    const AT_START_OWN =
      'Your new text starts this block, and would have to move. Accept or reject your new text and its line breaks first.';
    for (const body of [
      '- one\n- <!--ins k3x9-->\n  new<!--/k3x9-->\n- three',
      '1. one\n2. <!--ins k3x9-->\n   an<!--/k3x9-->two\n3. three',
      '- [ ] one\n- [ ] <!--ins k3x9-->\n  an<!--/k3x9-->two',
    ]) {
      const text = own(body);
      const at = text.indexOf('<!--/k3x9-->');
      expect(
        message(() => changed(text, { from: at, to: at }, indent(1))),
        body,
      ).toBe(AT_START_OWN);
    }
  });
});

describe('a block type on a block whose whole text one pending insertion holds, with Track Changes off (#2101)', () => {
  const html = (text: string) => readHtml(text).replace(/\n/g, '');
  const NEAR =
    "This formatting can't be written next to these pending changes: deciding them could leave stray syntax. Accept or reject them first.";
  /** The blocks of the whole insertion: its body, where it stands, and the word of its text. */
  const SHAPES: [string, string, string][] = [
    ['a paragraph', 'One.\n\n<!--ins k3x9-->\n\nNew para.<!--/k3x9-->\n\nTwo.', 'New para.'],
    ['the first paragraph', '<!--ins k3x9-->\n\nNew para.<!--/k3x9-->\n\nTwo.', 'New para.'],
    ['an item', '- one\n- <!--ins k3x9-->\n  New item<!--/k3x9-->', 'New item'],
    ['a task', '- [ ] one\n- [ ] <!--ins k3x9-->\n  New item<!--/k3x9-->', 'New item'],
  ];
  const TO: BlockType[] = ['h1', 'h2', 'ul', 'ol', 'task', 'quote', 'p'];

  /** The blocks with no text that rejecting the insertion leaves. */
  const emptyBlocks = (text: string) =>
    (
      html(rejected(text, 'k3x9')).match(
        /<(h[1-6]|blockquote|li)>(?:<p>)?(?:\[[ xX]\])?(?:<\/p>)?<\/\1>/g,
      ) ?? []
    ).sort();

  for (const [name, written, word] of SHAPES) {
    for (const to of TO) {
      for (const eol of ['\n', '\r\n']) {
        it(`${to} on ${name} that is Bo's, ${eol === '\n' ? 'LF' : 'CRLF'}: no empty block nobody wrote`, () => {
          const text = file(written, { k3x9: 'bo' }).replaceAll('\n', eol);
          let after: string;
          try {
            after = applyChanges(
              text,
              untrackedFormat(text, rangeOf(text, word), block(to), { author: ada }),
            );
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
            // Refused where it would leave one: the editor asks to accept the insertion first.
            return;
          }
          const was = emptyBlocks(text);
          const now = emptyBlocks(after);
          // A block that rejecting left with no text before (an item whose marker is not the
          // insertion's) is the block whose type changed, and may be left of its new type.
          expect(now.length, `${JSON.stringify(after)}`).toBeLessThanOrEqual(was.length);
        });
      }
    }
  }

  it("refuses Bo's whole paragraph as a heading, list or quote, which accepting first lets be", () => {
    const text = file(SHAPES[0]![1], { k3x9: 'bo' });
    for (const to of ['h1', 'ul', 'ol', 'task', 'quote'] as const) {
      expect(
        message(() =>
          untrackedFormat(text, rangeOf(text, 'New para.'), block(to), { author: ada }),
        ),
      ).toBe(NEAR);
      const taken = accepted(text, 'k3x9');
      expect(
        untrackedFormat(taken, rangeOf(taken, 'New para.'), block(to), { author: ada }).length,
      ).toBeGreaterThan(0);
    }
  });

  it('writes the syntax into your own whole paragraph, as typed text of it', () => {
    for (const eol of ['\n', '\r\n']) {
      for (const [to, syntax, tag] of [
        ['h1', '# ', '<h1>New para.</h1>'],
        ['h2', '## ', '<h2>New para.</h2>'],
        ['ul', '- ', '<ul><li>New para.</li></ul>'],
        ['ol', '1. ', '<ol><li>New para.</li></ol>'],
        ['task', '- [ ] ', '<ul><li><input type="checkbox" disabled="" />New para.</li></ul>'],
        ['quote', '> ', '<blockquote><p>New para.</p></blockquote>'],
      ] as const) {
        const text = file(SHAPES[0]![1], { k3x9: 'ada' }).replaceAll('\n', eol);
        const after = applyChanges(
          text,
          untrackedFormat(text, rangeOf(text, 'New para.'), block(to), { author: ada }),
        );
        expect(body(after).replaceAll('\r\n', '\n')).toBe(
          `One.\n\n<!--ins k3x9-->\n\n${syntax}New para.<!--/k3x9-->\n\nTwo.\n`,
        );
        expect(parse(after).marks.map((mark) => mark.id)).toEqual(['k3x9']);
        expect(html(after)).toBe(`<p>One.</p>${tag}<p>Two.</p>`);
        expect(html(accepted(after, 'k3x9'))).toBe(`<p>One.</p>${tag}<p>Two.</p>`);
        expect(html(rejected(after, 'k3x9'))).toBe('<p>One.</p><p>Two.</p>');
        // With Track Changes on it is written alike, in a file of CRLF line breaks too.
        const on = trackedFormat(text, rangeOf(text, 'New para.'), block(to), ctx());
        expect(on.markIds).toEqual([]);
        expect(applyChanges(text, on.changes)).toBe(after);
        // The Quote command's own change, which puts blocks in a quote, writes it alike.
        if (to === 'quote') {
          const quoted = untrackedFormat(
            text,
            rangeOf(text, 'New para.'),
            { kind: 'quote', on: true },
            { author: ada },
          );
          expect(applyChanges(text, quoted)).toBe(after);
        }
      }
    }
  });

  it('gives the opener of your own paragraph in the older form its line first (#2150 review)', () => {
    // `<!--ins k3x9-->New para.` starts its line with the opener, an HTML block to Markdown: the
    // syntax right after it would read as text. The opener gets its line (format §3.3), as an
    // inline format gives it (#2112), with Track Changes off and on, and so does your own
    // substitution's.
    const exactly = (text: string) =>
      readHtmlExactly(text) === readHtmlExactly(newestView(text).text);
    for (const [above, opener] of [
      ['One.\n\n', '<!--ins k3x9-->'],
      ['', '<!--ins k3x9-->'],
      ['One.\n\n', '<!--sub k3x9 Old para.-->'],
    ] as const) {
      for (const eol of ['\n', '\r\n']) {
        for (const [to, syntax] of [
          ['h1', '# '],
          ['ul', '- '],
          ['ol', '1. '],
          ['task', '- [ ] '],
          ['quote', '> '],
        ] as const) {
          const text = file(`${above}${opener}New para.<!--/k3x9-->`, { k3x9: 'ada' }).replaceAll(
            '\n',
            eol,
          );
          const range = rangeOf(text, 'New para.');
          const writes: [string, () => TextChange[]][] = [
            ['on', () => trackedFormat(text, range, block(to), ctx()).changes],
          ];
          // With Track Changes off your own substitution keeps its syntax in front, as before.
          if (opener.startsWith('<!--ins')) {
            writes.push(['off', () => untrackedFormat(text, range, block(to), { author: ada })]);
          }
          for (const [how, write] of writes) {
            const after = applyChanges(text, write());
            const label = `${JSON.stringify(above + opener)} ${to} ${how} ${JSON.stringify(eol)}`;
            expect(body(after).replaceAll('\r\n', '\n'), label).toBe(
              `${above}${opener}\n\n${syntax}New para.<!--/k3x9-->\n`,
            );
            for (const state of [after, accepted(after, 'k3x9'), rejected(after, 'k3x9')]) {
              expect(exactly(state), label).toBe(true);
            }
          }
        }
      }
    }
  });

  it('writes a box on a nested item whose text an insertion holds, as before (#2150 review)', () => {
    // Rejecting the insertion leaves `  - ` under `one`, which a Markdown reader takes for the
    // underline of a heading: the empty block is judged on the lines, not on that reading.
    for (const who of ['ada', 'bo']) {
      for (const eol of ['\n', '\r\n']) {
        const text = file('- one\n  - <!--ins k3x9-->\n    New item<!--/k3x9-->', {
          k3x9: who,
        }).replaceAll('\n', eol);
        const after = applyChanges(
          text,
          untrackedFormat(text, rangeOf(text, 'New item'), block('task'), { author: ada }),
        );
        expect(body(after).replaceAll('\r\n', '\n'), `${who} ${JSON.stringify(eol)}`).toBe(
          '- one\n  - [ ] <!--ins k3x9-->\n    New item<!--/k3x9-->\n',
        );
      }
    }
  });

  it('keeps a type change of a paragraph that Bo inserted only a part of', () => {
    const text = file('One.\n\n<!--ins k3x9-->\n\nNew <!--/k3x9-->para.\n\nTwo.', { k3x9: 'bo' });
    const after = applyChanges(
      text,
      untrackedFormat(text, rangeOf(text, 'para.'), block('h1'), { author: ada }),
    );
    expect(html(rejected(after, 'k3x9'))).toBe('<p>One.</p><h1>para.</h1><p>Two.</p>');
  });

  it('changes the list type of an item whose text Bo inserted whole, which rejecting leaves empty', () => {
    const text = file(SHAPES[2]![1], { k3x9: 'bo' });
    const after = applyChanges(
      text,
      untrackedFormat(text, rangeOf(text, 'New item'), block('ol'), { author: ada }),
    );
    expect(html(rejected(after, 'k3x9'))).toBe('<ul><li>one</li></ul><ol><li></li></ol>');
  });
});
