// @vitest-environment happy-dom
// Formatting text that another person's pending insertion holds, with Track Changes off (#2080,
// design §3.4): the change is in the way, so the person is asked to accept it and make the format,
// in the keys' words with the format's name, as a key asks (#1601); Make Edit accepts it and
// formats, Cancel leaves the text as it was. No refusal where the offer can be made.
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, undo, type UntrackedAnswer } from '@redlines/editor';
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

  it('bolds a whole paragraph that Bo inserted around his change, with no question', async () => {
    const doc = OWN("First.\n\n<!--ins k3x9-->Bo's paragraph.<!--/k3x9-->");
    const { editor, asked, refused } = mount(doc, around(doc, "Bo's paragraph."), []);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(body(editor)).toBe("First.\n\n**<!--ins k3x9-->Bo's paragraph.<!--/k3x9-->**");
  });
});
