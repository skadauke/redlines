// @vitest-environment happy-dom
// Formatting text that another person's pending insertion holds, with Track Changes off (#2080,
// design §3.4): the change is in the way, so the person is asked to accept it and make the format,
// in the keys' words with the format's name, as a key asks (#1601); Make Edit accepts it and
// formats, Cancel leaves the text as it was. No refusal where the offer can be made.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, undo, type UntrackedAnswer } from '@redlines/editor';
import { acceptMarks, applyChanges, encodePayload, parse, rejectMarks } from '@redlines/format';
import { readHtml } from '../../../packages/format/src/micromark-read.ts';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const LEDGER = (marks: string) =>
  `\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\n  cy: {name: Cy Diaz}\nmarks:\n${marks}-->\n`;
const BO = '  k3x9: {by: bo, at: 2026-11-30T09:00Z}\n';
const CY = '  m7w2: {by: cy, at: 2026-11-30T09:05Z}\n';
/** The issue's document: Bo's pending sentence after Ada's. */
const DOC = `The ferry leaves at noon.<!--ins k3x9--> Bo adds that it waits for the mail.<!--/k3x9-->\n\nNext.${LEDGER(BO)}`;
const SENTENCE = ' Bo adds that it waits for the mail.';
const ONE = "Making this edit accepts Bo Chen's 1 pending change in this paragraph.";

const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(doc: string, select: { anchor: number; head: number }, answers: UntrackedAnswer[]) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: { reason: string; title: string }[] = [];
  const refused: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: false,
    askUntracked: {
      ask: (reason, words) => {
        asked.push({ reason, title: words.title });
        return Promise.resolve(answers.shift() ?? 'cancel');
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => refused.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: select });
  return { editor, asked, refused };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The document's text before its ledger. */
const body = (editor: Editor) => editor.getDoc().split('\n\n<!-- redlines')[0]!.trimEnd();

/** The selection of `text` in `doc`, forwards or backwards. */
function around(doc: string, text: string, backward = false) {
  const from = doc.indexOf(text);
  const to = from + text.length;
  return backward ? { anchor: to, head: from } : { anchor: from, head: to };
}

describe("a format on another person's pending insertion, with Track Changes off (#2080)", () => {
  const COMMANDS: [string, string, string][] = [
    ['format.bold', 'Make the text bold?', `**${SENTENCE.trim()}**`],
    ['format.italic', 'Make the text italic?', `*${SENTENCE.trim()}*`],
    ['format.strike', 'Make the text struck through?', `~~${SENTENCE.trim()}~~`],
    ['format.code', 'Make the text code?', `\`${SENTENCE.trim()}\``],
    ['format.sub', 'Make the text subscript?', `<sub>${SENTENCE.trim()}</sub>`],
    ['format.sup', 'Make the text superscript?', `<sup>${SENTENCE.trim()}</sup>`],
  ];

  for (const [command, ask, made] of COMMANDS) {
    it(`${command}: asks to accept the insertion and make the format, and does on Make Edit`, async () => {
      const { editor, asked, refused } = mount(DOC, around(DOC, SENTENCE.trim()), ['make']);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toEqual([{ reason: 'accept-pending', title: `${ONE} ${ask}` }]);
      expect(refused).toEqual([]);
      expect(body(editor)).toBe(`The ferry leaves at noon. ${made}\n\nNext.`);
      expect(editor.getDoc()).not.toContain('k3x9');
      // The acceptance and the format are one step to undo.
      expect(undo(editor.view)).toBe(true);
      expect(editor.getDoc()).toBe(DOC);
    });
  }

  it('leaves the text as it was on Cancel', async () => {
    const { editor, asked, refused } = mount(DOC, around(DOC, SENTENCE.trim()), ['cancel']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toHaveLength(1);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('asks for the whole insertion, a part of it and a backwards selection alike', async () => {
    for (const [what, select, made] of [
      ['the whole insertion', around(DOC, SENTENCE), `**${SENTENCE.trim()}**`],
      ['a part', around(DOC, 'waits'), ' Bo adds that it **waits** for the mail.'],
      ['backwards', around(DOC, 'waits for', true), ' Bo adds that it **waits for** the mail.'],
    ] as const) {
      const { editor, asked, refused } = mount(DOC, select, ['make']);
      expect(editor.commands.run('format.bold'), what).toBe(true);
      await settle();
      expect(
        asked.map((one) => one.title),
        what,
      ).toEqual([`${ONE} Make the text bold?`]);
      expect(refused, what).toEqual([]);
      expect(body(editor), what).toContain(made.trim());
      expect(editor.getDoc(), what).not.toContain('<!--ins');
    }
  });

  it('asks where the selection takes in text beside the insertion too', async () => {
    const { editor, asked, refused } = mount(DOC, around(DOC, 'noon.<!--ins k3x9--> Bo'), ['make']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked.map((one) => one.title)).toEqual([`${ONE} Make the text bold?`]);
    expect(refused).toEqual([]);
    expect(body(editor)).toBe(
      'The ferry leaves at **noon. Bo** adds that it waits for the mail.\n\nNext.',
    );
  });

  it("asks once for a deletion beside the insertion, and two people's changes", async () => {
    const doc = `The ferry leaves<!--del m7w2 at noon--> soon.<!--ins k3x9--> Bo adds that it waits.<!--/k3x9-->\n\nNext.${LEDGER(BO + CY)}`;
    const { editor, asked, refused } = mount(doc, around(doc, 'soon.<!--ins k3x9--> Bo'), ['make']);
    expect(editor.commands.run('format.italic')).toBe(true);
    await settle();
    expect(refused).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.title).toMatch(
      /^Making this edit accepts .*pending change.*Make the text italic\?$/,
    );
    expect(editor.getDoc()).toContain('*soon. Bo*');
  });

  it('asks nothing where the format is written without accepting: a format taken away', async () => {
    const bold = `Ada's.<!--ins k3x9--> Bo's **strong** word.<!--/k3x9-->\n\nNext.${LEDGER(BO)}`;
    for (const command of ['format.bold', 'format.clear']) {
      const { editor, asked, refused } = mount(bold, around(bold, 'strong'), ['make']);
      expect(editor.commands.run(command), command).toBe(true);
      await settle();
      expect(asked, command).toEqual([]);
      expect(refused, command).toEqual([]);
      expect(body(editor), command).toBe(
        "Ada's.<!--ins k3x9--> Bo's strong word.<!--/k3x9-->\n\nNext.",
      );
    }
  });
});

describe("your own insertion, and a whole block of another person's, with Track Changes off (#2080)", () => {
  const OWN = (body: string) =>
    `${body}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  p9q8: {by: ada, at: 2026-11-30T09:00Z}\n  k3x9: {by: bo, at: 2026-11-30T09:00Z}\n-->\n`;
  const MINE = OWN('Ada.<!--ins p9q8--> My own words.<!--/p9q8-->');

  it('writes the format inside your own insertion, with no question: a part, all of it, backwards', async () => {
    for (const [what, select, command, made] of [
      ['a part', around(MINE, 'My own'), 'format.bold', '**My own** words.'],
      ['all of it', around(MINE, 'My own words.'), 'format.italic', '*My own words.*'],
      ['with its space', around(MINE, ' My own words.'), 'format.code', '`My own words.`'],
      ['backwards', around(MINE, 'own words', true), 'format.strike', 'My ~~own words~~.'],
    ] as const) {
      const { editor, asked, refused } = mount(MINE, select, ['make']);
      expect(editor.commands.run(command), what).toBe(true);
      await settle();
      expect(asked, what).toEqual([]);
      expect(refused, what).toEqual([]);
      // The syntax is text of the insertion: it is still pending, and holds it.
      expect(body(editor), what).toBe(`Ada.<!--ins p9q8--> ${made}<!--/p9q8-->`);
      expect(undo(editor.view), what).toBe(true);
      expect(editor.getDoc(), what).toBe(MINE);
    }
  });

  it("asks for a whole paragraph or item of your own, where the syntax can't go inside", async () => {
    for (const [what, doc, word] of [
      ['a paragraph', OWN('First.\n\n<!--ins p9q8-->My paragraph.<!--/p9q8-->'), 'My paragraph.'],
      ['an item', OWN('- one\n- <!--ins p9q8-->My item<!--/p9q8-->'), 'My item'],
    ] as const) {
      const { editor, asked, refused } = mount(doc, around(doc, word), ['make']);
      expect(editor.commands.run('format.italic'), what).toBe(true);
      await settle();
      expect(
        asked.map((one) => one.title),
        what,
      ).toEqual([
        `Making this edit accepts your 1 pending change in this ${what === 'an item' ? 'list item' : 'paragraph'}. Make the text italic?`,
      ]);
      expect(refused, what).toEqual([]);
      expect(body(editor), what).toContain(`*${word}*`);
    }
  });

  it('asks for a whole paragraph or item that Bo inserted, forwards and backwards: it is text, not a marker', async () => {
    for (const [what, doc, word, where] of [
      [
        'a paragraph',
        OWN("First.\n\n<!--ins k3x9-->Bo's paragraph.<!--/k3x9-->"),
        "Bo's paragraph.",
        'paragraph',
      ],
      ['an item', OWN("- one\n- <!--ins k3x9-->Bo's item<!--/k3x9-->"), "Bo's item", 'list item'],
    ] as const) {
      for (const backward of [false, true]) {
        const label = `${what}${backward ? ', backwards' : ''}`;
        const { editor, asked, refused } = mount(doc, around(doc, word, backward), ['make']);
        expect(editor.commands.run('format.italic'), label).toBe(true);
        await settle();
        expect(refused, label).toEqual([]);
        expect(
          asked.map((one) => one.title),
          label,
        ).toEqual([
          `Making this edit accepts Bo Chen's 1 pending change in this ${where}. Make the text italic?`,
        ]);
        expect(body(editor), label).toContain(`*${word}*`);
        expect(editor.getDoc(), label).not.toContain('k3x9');
      }
    }
  });

  it("asks before Bold around a whole paragraph, Bo's or your own: rejecting it would leave a rule", async () => {
    for (const [what, doc, word, who] of [
      [
        "Bo's",
        OWN("First.\n\n<!--ins k3x9-->Bo's paragraph.<!--/k3x9-->"),
        "Bo's paragraph.",
        "Bo Chen's",
      ],
      [
        'your own',
        OWN('First.\n\n<!--ins p9q8-->My paragraph.<!--/p9q8-->'),
        'My paragraph.',
        'your',
      ],
    ] as const) {
      const { editor, asked, refused } = mount(doc, around(doc, word), ['make']);
      expect(editor.commands.run('format.bold'), what).toBe(true);
      await settle();
      expect(refused, what).toEqual([]);
      expect(
        asked.map((one) => one.title),
        what,
      ).toEqual([
        `Making this edit accepts ${who} 1 pending change in this paragraph. Make the text bold?`,
      ]);
      expect(body(editor), what).toBe(`First.\n\n**${word}**`);
    }
  });
});

/**
 * Every format command over every shape, with Track Changes off, answered both ways: what is
 * written leaves each pending change, accepted or rejected (each alone and all together), reading
 * as the same blocks as that decision did before it (#2080). Syntax around the whole of an
 * insertion would stay when it is rejected: `****` reads as a rule nobody wrote.
 */
describe('no format leaves blocks of its own when a pending change is decided (#2080)', () => {
  const OWN = (body: string) =>
    `${body}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  cy: {name: Cy Diaz}\nmarks:\n  p9q8: {by: ada, at: 2026-11-30T09:00Z}\n  k3x9: {by: bo, at: 2026-11-30T09:00Z}\n  m7w2: {by: cy, at: 2026-11-30T09:05Z}\n-->\n`;
  const SHAPES: [string, string, string][] = [
    ["Bo's sentence", 'The ferry.<!--ins k3x9--> Bo adds this.<!--/k3x9-->', 'Bo adds this.'],
    ["a part of Bo's", 'The ferry.<!--ins k3x9--> Bo adds this.<!--/k3x9-->', 'adds'],
    [
      "Bo's with its space",
      'The ferry.<!--ins k3x9--> Bo adds this.<!--/k3x9-->',
      ' Bo adds this.',
    ],
    ["Bo's paragraph", "First.\n\n<!--ins k3x9-->Bo's paragraph.<!--/k3x9-->", "Bo's paragraph."],
    ["Bo's item", "- one\n- <!--ins k3x9-->Bo's item<!--/k3x9-->", "Bo's item"],
    ["Bo's task", "- [ ] one\n- [ ] <!--ins k3x9-->Bo's task<!--/k3x9-->", "Bo's task"],
    ['your sentence', 'Ada.<!--ins p9q8--> My own words.<!--/p9q8-->', 'My own words.'],
    ['a part of yours', 'Ada.<!--ins p9q8--> My own words.<!--/p9q8-->', 'own'],
    ['your paragraph', 'First.\n\n<!--ins p9q8-->My paragraph.<!--/p9q8-->', 'My paragraph.'],
    ['your item', '- one\n- <!--ins p9q8-->My item<!--/p9q8-->', 'My item'],
    [
      "yours and Bo's",
      'Ada.<!--ins p9q8--> Mine.<!--/p9q8--><!--ins k3x9--> His.<!--/k3x9-->',
      'Mine.<!--/p9q8--><!--ins k3x9--> His',
    ],
    [
      "Cy's deletion and Bo's",
      'The ferry<!--del m7w2  old--> leaves.<!--ins k3x9--> Bo adds.<!--/k3x9-->',
      'leaves.<!--ins k3x9--> Bo',
    ],
  ];
  const COMMANDS = [
    'format.bold',
    'format.italic',
    'format.code',
    'format.strike',
    'format.sub',
    'format.sup',
    'format.clear',
  ];
  const blocks = (text: string) =>
    (
      readHtml(text).match(/<\/?(?:p|h[1-6]|hr|pre|ul|ol|li|blockquote|table|tr|th|td)\b/g) ?? []
    ).join('');
  const decided = (text: string, ids: string[], action: 'accept' | 'reject') =>
    applyChanges(text, (action === 'accept' ? acceptMarks : rejectMarks)(text, ids));

  it('holds for every shape, command and answer', async () => {
    let written = 0;
    for (const [shape, text, word] of SHAPES) {
      const doc = OWN(text);
      for (const command of COMMANDS) {
        for (const answer of ['make', 'cancel'] as const) {
          for (const backward of [false, true]) {
            const label = `${shape}, ${command}, ${answer}${backward ? ', backwards' : ''}`;
            const { editor } = mount(doc, around(doc, word, backward), [answer]);
            editor.commands.run(command);
            await settle();
            const after = editor.getDoc();
            if (after === doc) continue;
            written++;
            const pending = parse(after)
              .marks.filter((mark) => mark.kind !== 'cmt')
              .map((mark) => mark.id);
            for (const set of [...pending.map((id) => [id]), pending]) {
              if (set.length === 0) continue;
              for (const action of ['accept', 'reject'] as const) {
                expect(
                  blocks(decided(after, set, action)),
                  `${label}: ${action} ${set.join(' ')}`,
                ).toBe(blocks(decided(doc, set, action)));
              }
            }
          }
        }
      }
    }
    expect(written).toBeGreaterThan(150);
  }, 60_000);
});

describe('a block type on a block whose whole text a pending insertion holds, with Track Changes off (#2101)', () => {
  const PARAGRAPH = (by: string) =>
    `One.\n\n<!--ins k3x9-->\n\nNew para.<!--/k3x9-->\n\nTwo.${LEDGER(`  k3x9: {by: ${by}, at: 2026-11-30T09:00Z}\n`)}`;
  const COMMANDS: [string, string][] = [
    ['block.h1', '# New para.'],
    ['block.h2', '## New para.'],
    ['block.ul', '- New para.'],
    ['block.ol', '1. New para.'],
    ['block.task', '- [ ] New para.'],
    ['block.quote', '> New para.'],
  ];
  for (const [command, made] of COMMANDS) {
    it(`${command} on Bo's paragraph asks to accept it, and leaves no empty block`, async () => {
      const doc = PARAGRAPH('bo');
      const { editor, asked, refused } = mount(doc, around(doc, 'New para.'), ['make']);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(refused).toEqual([]);
      expect(asked.map((one) => one.reason)).toEqual(['accept-pending']);
      expect(body(editor)).toBe(`One.\n\n${made}\n\nTwo.`);
    });

    it(`${command} on your own paragraph writes the syntax into your insertion`, async () => {
      const doc = PARAGRAPH('ada');
      const { editor, asked, refused } = mount(doc, around(doc, 'New para.'), []);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(refused).toEqual([]);
      expect(asked).toEqual([]);
      const after = editor.getDoc();
      expect(body(editor)).toBe(`One.\n\n<!--ins k3x9-->\n\n${made}<!--/k3x9-->\n\nTwo.`);
      const left = applyChanges(after, rejectMarks(after, ['k3x9']));
      expect(readHtml(left).replace(/\n/g, '')).toBe('<p>One.</p><p>Two.</p>');
      expect(parse(after).marks.map((mark) => mark.id)).toEqual(['k3x9']);
      void acceptMarks;
    });
  }
});

describe("a format that accepts a replacement holding another person's pending changes (#2325)", () => {
  // Claude made Bo's new paragraph a heading: its replacement holds Bo's insertion and break,
  // which accepting it settles. The question names them, as the card does.
  const OLD =
    'The keeper trims the wicks<!--ins t2nq--> before the ships.<!--split pgxz-->\n\nCotton wicks<!--/t2nq--> burn cleaner.';
  const HELD = `# Harbor office\n\n<!--sub k3x9 ${encodePayload(OLD)}-->\n\nThe keeper trims the wicks before the ships.\n\n## Cotton wicks burn cleaner.<!--/k3x9-->\n\nThe log is kept in the drawer.\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\nmarks:\n  k3x9: {by: claude-ada, at: 2026-11-30T09:00Z}\n  t2nq: {by: bo, at: 2026-11-30T09:00Z}\n  pgxz: {by: bo, at: 2026-11-30T09:00Z}\n-->\n`;

  it('names the held changes in the question', async () => {
    const { editor, asked } = mount(HELD, around(HELD, 'Cotton wicks'), ['cancel']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked.map((one) => one.title)).toEqual([
      "Making this edit accepts Claude's 1 pending change in this selection, which also holds 2 pending changes by Bo Chen. Make the text bold?",
    ]);
    expect(editor.getDoc()).toBe(HELD);
  });
});
