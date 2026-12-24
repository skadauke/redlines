// An agent's edit that changes what kind of block something is, or joins or splits blocks, is one
// replacement of the whole blocks, old to new, which the editor draws as the old blocks struck
// above the new (#2187). An edit inside a block is written word by word, as before.
import { describe, expect, it } from 'vitest';
import { blockPieces, changedBlocks, suggestReplaceAsOne, wordsInALine } from './agent.ts';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { fuzzCount, randomDocument, seeded } from './random-docs.ts';
import {
  TIME,
  bodyOf,
  claudeAda,
  context,
  editedDocument,
  file,
  viewBlocks,
} from './test-helpers.ts';
import { newestView, originalView } from './views.ts';

/** The text before the ledger, whatever is left of the ledger. */
const before = (text: string) =>
  text.replace(/(?:\r?\n)*<!-- redlines[^]*$/, '').replace(/(?:\r?\n)+$/, '');

const IDS = [
  'k3x9',
  'm2b4',
  'p7q8',
  'r5s6',
  't2v3',
  'w4x5',
  'b6c7',
  'd8f9',
  'g2h3',
  'j4k5',
  'm6n7',
  'p8q9',
];

/** The agent's edit of `body`, written: the file, the body and the new marks. */
function edit(body: string, old: string, added: string, marks: Record<string, string> = {}) {
  const text = file(body, marks);
  const done = suggestReplaceAsOne(text, old, added, context(claudeAda, IDS));
  const out = applyChanges(text, done.changes);
  return { text, out, body: bodyOf(out), ids: done.markIds };
}

/** What every one-replacement row holds to: one mark, which accepted gives the agent's text,
 * rejected the bytes of the file's body before it, and reads alike in every order. */
function expectWhole(label: string, body: string, old: string, added: string, eol = '\n') {
  const crlf = (s: string) => s.replace(/\n/g, eol);
  const got = edit(crlf(body), crlf(old), crlf(added));
  expect(got.ids, label).toHaveLength(1);
  const [id] = got.ids as [string];
  const mark = parse(got.out).marks.find((m) => m.id === id)!;
  expect(mark.kind, label).toBe('sub');
  const asked = newestView(got.text).text.replace(crlf(old), crlf(added));
  expect(newestView(got.out).text, label).toBe(asked);
  expect(originalView(got.out).text, label).toBe(originalView(got.text).text);
  expect(before(applyChanges(got.out, reject(got.out, id))), label).toBe(before(got.text));
  expect(newestView(applyChanges(got.out, accept(got.out, id))).text, label).toBe(asked);
  expectSound(label, got.out);
  return got.body;
}

describe('an agent’s change of a block’s kind is one replacement of the whole blocks (#2187)', () => {
  it('writes an item made a heading as the list struck above the heading and the list after', () => {
    expect(
      expectWhole(
        'item to heading',
        'Intro.\n\n- Mooring list\n- Tide table\n\nAfter.',
        '- Mooring list',
        '## Mooring list',
      ),
    ).toBe(
      'Intro.\n\n<!--sub k3x9 - Mooring list\\n- Tide table-->\n## Mooring list\n- Tide table<!--/k3x9-->\n\nAfter.',
    );
  });

  it('writes a two-item list made one paragraph as the list struck above the paragraph', () => {
    expect(
      expectWhole(
        'list to paragraph',
        'Intro.\n\n- Mooring list\n- Tide table\n\nAfter.',
        '- Mooring list\n- Tide table',
        'The mooring list and the tide table.',
      ),
    ).toBe(
      'Intro.\n\n<!--sub k3x9 - Mooring list\\n- Tide table-->\nThe mooring list and the tide table.<!--/k3x9-->\n\nAfter.',
    );
  });

  it('writes two paragraphs joined, and one split, as one replacement', () => {
    expect(
      expectWhole(
        'join',
        'Intro.\n\nOne para.\n\nTwo para.\n\nAfter.',
        'One para.\n\nTwo para.',
        'One para. Two para.',
      ),
    ).toBe(
      'Intro.\n\n<!--sub k3x9 One para.\\n\\nTwo para.-->\n\nOne para. Two para.<!--/k3x9-->\n\nAfter.',
    );
    expect(
      expectWhole('split', 'Intro.\n\nOne para. Two para.\n\nAfter.', 'para. Two', 'para.\n\nTwo'),
    ).toMatch(/^Intro\.\n\n<!--sub k3x9 One para\. Two para\.-->\n/);
  });

  it('writes two items joined in one as the list struck above the new one', () => {
    expect(
      expectWhole(
        'items joined',
        'Intro.\n\n- Mooring list\n- Tide table\n\nAfter.',
        'Mooring list\n- Tide',
        'Mooring list and the tide',
      ),
    ).toBe(
      'Intro.\n\n<!--sub k3x9 - Mooring list\\n- Tide table-->\n- Mooring list and the tide table<!--/k3x9-->\n\nAfter.',
    );
  });

  it('writes a block inside a quote, and inside an item, as one replacement in it', () => {
    expect(
      expectWhole('in a quote', 'Intro.\n\n> - a\n> - b\n\nAfter.', '- a\n> - b', 'New text.'),
    ).toBe('Intro.\n\n> <!--sub k3x9 - a\\n> - b-->\n>\n> New text.<!--/k3x9-->\n\nAfter.');
    expectWhole(
      'in an item',
      '- Top\n\n  Its paragraph.\n\n- Next\n\nAfter.',
      'Its paragraph.',
      '### Its heading',
    );
  });

  it('writes the same in a file with CRLF line ends', () => {
    expect(
      expectWhole(
        'crlf',
        'Intro.\n\n- Mooring list\n- Tide table\n\nAfter.',
        '- Mooring list\n- Tide table',
        'The mooring list and the tide table.',
        '\r\n',
      ),
    ).toBe(
      'Intro.\r\n\r\n<!--sub k3x9 - Mooring list\\n- Tide table-->\r\nThe mooring list and the tide table.<!--/k3x9-->\r\n\r\nAfter.',
    );
  });
});

describe('what stays word by word', () => {
  it('writes an edit inside a block, with no change of kind, word by word', () => {
    const got = edit(
      'Intro.\n\nThe mooring list hangs by the door.\n\nAfter.',
      'hangs by',
      'is on',
    );
    expect(got.body).toBe(
      'Intro.\n\nThe mooring list <!--sub k3x9 hangs by-->is on<!--/k3x9--> the door.\n\nAfter.',
    );
  });

  it('writes a list rewritten item by item as its items, not as one replacement', () => {
    const got = edit(
      'Intro.\n\n- Mooring list\n- Tide table\n\nAfter.',
      '- Mooring list\n- Tide table',
      '- Mooring book\n- Tide chart',
    );
    expect(got.ids.length).toBeGreaterThan(1);
    expect(got.body).not.toMatch(/<!--sub [a-z0-9]{4} - Mooring list\\n/);
  });

  it('never folds another person’s pending mark: the edit is written word by word around it', () => {
    const body = 'Intro.\n\n- Mooring <!--ins b2c3-->long <!--/b2c3-->list\n- Tide table\n\nAfter.';
    const got = edit(
      body,
      '- Mooring long list\n- Tide table',
      'The mooring list and the tide table.',
      { b2c3: 'bo' },
    );
    // Today's write, word by word, the same as before this rule: Bo's insertion stays his mark,
    // with the agent's change of his word inside it, and is in no payload of the agent's.
    expect(got.body).toBe(
      'Intro.\n\n- <!--sub b6c7 Mooring-->\n  The<!--/b6c7--> <!--ins b2c3--><!--sub d8f9 long-->mooring<!--/d8f9--> <!--/b2c3-->list<!--sub g2h3 \\n- --> <!--/g2h3--><!--sub j4k5 Tide-->and<!--/j4k5--> <!--ins m6n7-->the tide <!--/m6n7-->table<!--ins p8q9-->.<!--/p8q9-->\n\nAfter.',
    );
    for (const mark of parse(got.out).marks) {
      if (mark.id !== 'b2c3') expect(mark.payload ?? '').not.toContain('b2c3');
    }
    expect(bodyOf(applyChanges(got.out, reject(got.out, 'b2c3')))).not.toContain('b2c3');
  });
});

describe('a change of a line break beside the blocks keeps the edit as before (#2305)', () => {
  // The agent's own split ends at the text after its break: a replacement of the blocks there is
  // decided with it, and rejecting the split joins its line to the replacement's new text or to
  // its old, by the order of decisions. Such an edit is written as before, as a new split.
  const rows: [string, string, string, string][] = [
    [
      'a paragraph made a heading',
      'One alpha<!--split p3dm-->\n\nNext para.',
      'Next para.',
      '## Next para.',
    ],
    [
      'a paragraph made an item',
      'One alpha<!--split p3dm-->\n\nNext para.\n\nAfter.',
      'Next para.',
      '- Next para.',
    ],
    ['in a quote', '> One alpha<!--split p3dm-->\n>\n> Next para.', 'Next para.', '## Next para.'],
    // The split in the item above the blocks, not at their breaks (round 2 of #2305's review):
    // rejecting it joins its lines, and micromark then reads the item below otherwise.
    [
      'a split in the item above, in a quote',
      'Top words here.\n\n> quoted para one two\n>\n> - quoted<!--split p3dm-->\n\n item a b\n> - quoted item c d\n\nTail words here.',
      '> - quoted item c d',
      '> - quoted item\n\nc d',
    ],
    [
      'a split in the item above, in an item',
      'Top words here.\n\n- para one two\n\n  - quoted<!--split p3dm-->\n\n item a b\n  - quoted item c d\n\nTail words here.',
      '  - quoted item c d',
      '  - quoted item\n\nc d',
    ],
  ];
  it('leaves a CR alone in the new text to the comparison, which refuses it', () => {
    const text = file('Intro.<!--split p3dm-->\n\n***\n\nAfter one.\nAfter two.', {
      p3dm: 'bo',
    }).replace(/\n/g, '\r\n');
    expect(() =>
      suggestReplaceAsOne(
        text,
        'After one.\r\nAfter two.\r',
        '- After one.\r After two.\r',
        context(claudeAda, IDS),
      ),
    ).toThrow(EditError);
  });

  for (const eol of ['\n', '\r\n']) {
    it.each(rows)(`%s${eol === '\n' ? '' : ', with CRLF'}`, (label, body, old, added) => {
      const crlf = (s: string) => s.replace(/\n/g, eol);
      const text = file(crlf(body), { p3dm: 'claude-ada' }).replace(/\r?\n/g, eol);
      const done = suggestReplaceAsOne(text, crlf(old), crlf(added), context(claudeAda, IDS));
      const out = applyChanges(text, done.changes);
      expect(
        parse(out).marks.some((m) => m.kind === 'sub'),
        label,
      ).toBe(false);
      expect(newestView(out).text, label).toBe(
        newestView(text).text.replace(crlf(old), crlf(added)),
      );
      expectSound(label, out);
    });
  }
});

describe('in a long file, the blocks are written in a piece of it (#2305)', () => {
  // A long file with pending marks of Ada's and Bo's, a quote, a fence with blank lines in it and
  // a list: each edit is written in a piece of the file, and must be the bytes the file's write is.
  const section = (i: number, id?: string) =>
    [
      `## Part ${i}`,
      '',
      id ? `Para ${i} alpha <!--ins ${id}-->beta <!--/${id}-->gamma.` : `Para ${i} alpha beta.`,
      '',
      `- item ${i} one`,
      `- item ${i} two`,
      '',
      `> Quote ${i} here.`,
      '',
      '```',
      `code ${i}`,
      '',
      'More code.',
      '```',
      '',
      `Last ${i} words.`,
      '',
    ].join('\n');
  const ids = ['b2c3', 'd4f5', 'g6h7', 'j8k9', 'm2n3', 'p4q5', 'r6s7', 't8v9'];
  const marks: Record<string, string> = {};
  const parts: string[] = [];
  for (let i = 0; i < 700; i++) {
    const id = i % 90 === 3 ? ids[(i - 3) / 90] : undefined;
    if (id) marks[id] = i % 2 ? 'ada' : 'bo';
    parts.push(section(i, id));
  }
  const body = parts.join('\n');
  const rows: [string, string, string][] = [
    ['an item made a heading', '- item 350 one', '## item 350 one'],
    ['a list made a paragraph', '- item 350 one\n- item 350 two', 'item 350 one, item 350 two'],
    [
      'two paragraphs joined',
      'Para 350 alpha beta.\n\n- item 350 one',
      'Para 350 alpha beta. item 350 one',
    ],
    ['a block in a quote', '> Quote 350 here.', '> ## Quote 350 here.'],
    ['beside another person’s mark', 'Para 273 alpha', '# Para 273 alpha'],
    ['near the start', '- item 0 one', '## item 0 one'],
    ['near the end', 'Last 699 words.', '- Last 699 words.'],
    ['a fence opened, which is refused', 'Last 350 words.', '```\nLast 350 words.'],
    ['a setext heading', 'Last 350 words.', 'Last 350 words.\n==='],
    ['a word', 'Para 350 alpha', 'Para 350 omega'],
  ];
  it.each(rows)('%s', (label, old, added) => {
    const text = file(body, marks);
    expect(text.length).toBeGreaterThan(blockPieces.from);
    const write = () => {
      try {
        const done = suggestReplaceAsOne(text, old, added, context(claudeAda, IDS));
        return applyChanges(text, done.changes).replace(/group: [a-z0-9]{4}/g, 'group: G');
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
        return `refused: ${error.message}`;
      }
    };
    const inPiece = write();
    const was = blockPieces.from;
    blockPieces.from = Infinity;
    try {
      const whole = write();
      let at = 0;
      while (at < inPiece.length && inPiece[at] === whole[at]) at++;
      expect(inPiece.slice(at - 120, at + 200), label).toBe(whole.slice(at - 120, at + 200));
    } finally {
      blockPieces.from = was;
    }
    if (!inPiece.startsWith('refused')) {
      expect(newestView(inPiece).text, label).toBe(newestView(text).text.replace(old, added));
    }
  });
});

describe('a piece never starts inside an HTML block a blank line doesn’t end (#2305)', () => {
  // A `<pre>` (and its kin) holds blank lines: a piece that started in one would read its
  // paragraphs as Markdown, and write otherwise than the file's write.
  const filler = Array.from({ length: 2600 }, (_, i) => `Filler ${i} words here.`).join('\n\n');
  const kinds: [string, string, string][] = [
    ['pre', '<pre>', '</pre>'],
    ['script', '<script>', '</script>'],
    ['style', '<style>', '</style>'],
    ['textarea', '<textarea>', '</textarea>'],
    ['a processing instruction', '<?php', '?>'],
    ['a declaration', '<!DOCTYPE x', '>'],
    ['CDATA', '<![CDATA[', ']]>'],
  ];
  const write = (text: string, old: string, added: string) => {
    try {
      const done = suggestReplaceAsOne(text, old, added, context(claudeAda, IDS));
      return applyChanges(text, done.changes).replace(/group: [a-z0-9]{4}/g, 'group: G');
    } catch (error) {
      if (!(error instanceof EditError)) throw error;
      return `refused: ${error.message}`;
    }
  };
  for (const [label, open, close] of kinds) {
    for (const [where, old, added] of [
      ['after it', 'After para.', '## After para.'],
      ['inside it', 'Inner 6 b.', '- Inner 6 b.'],
    ]) {
      it(`${label}, the edit ${where}`, () => {
        const inner = Array.from({ length: 7 }, (_, i) => `Inner ${i} a.\nInner ${i} b.`);
        const body = [filler, open, ...inner, close, 'After para.', 'Last words.'].join('\n\n');
        const text = file(body.replace(`${open}\n\n`, `${open}\n`), {});
        expect(text.length).toBeGreaterThan(blockPieces.from);
        const inPiece = write(text, old!, added!);
        const was = blockPieces.from;
        blockPieces.from = Infinity;
        try {
          expect(inPiece).toBe(write(text, old!, added!));
        } finally {
          blockPieces.from = was;
        }
      });
    }
  }
});

describe('random documents with other people’s marks', () => {
  const strip = (line: string) => line.replace(/^(?:[ \t]*(?:>|[-*+]|\d+[.)]|#{1,6})[ \t]+)+/, '');
  it('writes every change of blocks as one sound replacement, or as before, never folding a mark', () => {
    let whole = 0;
    let kinds = 0;
    for (let seed = 1; seed <= fuzzCount(16); seed++) {
      const text =
        seed % 2
          ? editedDocument(seed, 1)
          : file(bodyOf(randomDocument(seeded(seed))).replace(/<!--[^]*?-->/g, ''));
      const view = newestView(text).text;
      const blocks = viewBlocks(view);
      const others = parse(text).marks;
      blocks.forEach((block, i) => {
        const old = view.slice(block.line, block.end);
        const next = blocks[i + 1];
        const asks: string[] = [`## ${old.split('\n').map(strip).join(' ')}`];
        if (next) {
          const both = view.slice(block.line, next.end);
          const joined = `${old} ${view.slice(next.line, next.end).split('\n').map(strip).join(' ')}`;
          asks.push(`\u0000${both}\u0000${joined}`);
        }
        for (const ask of asks) {
          const [from, to] = ask.startsWith('\u0000') ? ask.slice(1).split('\u0000') : [old, ask];
          if (!from!.trim() || view.indexOf(from!) !== view.lastIndexOf(from!)) continue;
          const asked = view.replace(from!, () => to!);
          if (!changedBlocks(view, asked)) continue;
          kinds++;
          let done;
          try {
            done = suggestReplaceAsOne(text, from!, to!, { author: claudeAda, time: TIME });
          } catch (error) {
            if (error instanceof EditError) continue;
            throw error;
          }
          const out = applyChanges(text, done.changes);
          const label = `seed ${seed}: ${JSON.stringify(from)} → ${JSON.stringify(to)}`;
          // Where another person's mark is in the blocks, the edit is written as before: word by
          // word, or, where that is refused, widened by the ladder, which may take their marks
          // into its old text (format §3.12). That write is not this rule's, and is left out.
          const after = new Set(parse(out).marks.map((mark) => mark.id));
          if (others.some((mark) => !after.has(mark.id))) continue;
          if (done.markIds.length !== 1 || parse(out).marks.length > 7) continue;
          const [id] = done.markIds as [string];
          if (
            !/^<!--sub /.test(
              out.slice(parse(out).marks.find((m) => m.id === id)!.segments[0]!.open.from),
            )
          )
            continue;
          whole++;
          expect(newestView(out).text, label).toBe(asked);
          // The agent's own pending marks are edited in place (format.md, "Your own pending
          // changes"): rejecting the new mark gives the file's bytes back only where there were none.
          if (others.every((mark) => parse(text).ledger.marks[mark.id]?.by !== 'claude-ada')) {
            expect(before(applyChanges(out, reject(out, id))), label).toBe(before(text));
          }
          expectSound(label, out);
        }
      });
    }
    // The documents hold changes of blocks, and most are written whole.
    expect(kinds).toBeGreaterThan(20);
    expect(whole).toBeGreaterThan(kinds / 3);
  }, 300_000);
});

describe('changedBlocks reads no blocks for words changed inside a line (#2187)', () => {
  const rows: [string, string, string, boolean][] = [
    ['a word', 'One two three.\n\nFour.', 'One two four.\n\nFour.', true],
    ['in an item', '- One two.\n- Three.', '- One five.\n- Three.', true],
    ['digits after a letter', 'Page 12 here.', 'Page 13 here.', true],
    ['an item made from digits', '12\n', '12. x\n', false],
    ['an item inside an item', '1. 2\n', '1. 2. x\n', false],
    ['a list marker', 'One.\n\nTwo.', 'One.\n\n- Two.', false],
    ['a heading', 'One.\n\nTwo.', 'One.\n\n# Two.', false],
    ['a line', 'One two.', 'One\n\ntwo.', false],
    ['a definition made a paragraph', '[a]: /b\n', '[a]: /b c\n', false],
    ['an HTML block’s end', '<pre>\nx\n</pre>\n\nAfter.', '<pre>\nx\n</prex>\n\nAfter.', false],
    ['a number after a marker', '- one\n- two', '- 1. one\n- two', false],
    ['a number typed under a list', '- one\n\nPara here.', '- one\n\n1. Para here.', false],
    ['a setext underline of =', 'Title\nunder', 'Title\n=====', false],
    ['a setext underline of -', 'Title\nunder', 'Title\n---', false],
    ['a table’s delimiter row', 'a | b\nc d', 'a | b\n--|--', false],
    ['a definition’s label', '[ab]: /x\n\nSee [ab].', '[abc]: /x\n\nSee [ab].', false],
    ['a comment opened', 'One two.\n\nThree.', 'One <!-- two.\n\nThree.', false],
    ['an autolink opened', 'One two.', 'One <https://x two.', false],
    ['a fence’s info', '```js\nx\n```', '```jsx\nx\n```', false],
    ['trailing spaces', 'One two\nthree', 'One two  \nthree', true],
  ];
  it.each(rows)('%s', (_name, before, after, quick) => {
    expect(wordsInALine(before, after)).toBe(quick);
    expect(changedBlocks(before, after)).toEqual(changedBlocks(before, after, false));
  });

  it('agrees with reading every block, over random documents and words', () => {
    const words = ['a', 'Bo', 'x2', ' ', '. ', 'ü', '(c)', ''];
    let quick = 0;
    for (let seed = 1; seed <= fuzzCount(200); seed++) {
      const rand = seeded(seed);
      const text = randomDocument(seeded(seed + 1000));
      for (let k = 0; k < 20; k++) {
        const at = Math.floor(rand() * text.length);
        const cut = Math.floor(rand() * 4);
        const word = words[Math.floor(rand() * words.length)]!;
        const after = text.slice(0, at) + word + text.slice(at + cut);
        if (wordsInALine(text, after)) quick++;
        expect(changedBlocks(text, after), `seed ${seed} at ${at}`).toEqual(
          changedBlocks(text, after, false),
        );
      }
    }
    expect(quick).toBeGreaterThan(0);
  });
});
