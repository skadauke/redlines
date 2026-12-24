// @vitest-environment happy-dom
// Formatting beside another person's pending change, which Track Changes can't hold: asked about,
// and made without tracking on Make Edit (#1601, format §2.6 "Track Changes off").
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor, type UntrackedAnswer } from '@redlines/editor';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const LEDGER =
  '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\nmarks:\n  k3x9: {by: bo, at: 2026-11-30T09:00Z}\n-->\n';
/** A quote holding Bo's pending insertion, beside which no unit holds Ada's tracked bold. */
const DOC = `> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* _charm_${LEDGER}`;
const TITLE = "Formatting beside pending changes can't be tracked. Make the edit without tracking?";
const OWN_TITLE =
  "Your new text starts this block, so its type can't be changed with tracking. Make the edit without tracking?";

const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

function mount(
  doc: string,
  tracking: boolean,
  answers: UntrackedAnswer[],
  ask = true,
  word = 'charm',
) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const details: (string | undefined)[] = [];
  const refused: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking,
    ...(ask
      ? {
          askUntracked: {
            ask: (_reason, words) => {
              asked.push(words.title);
              details.push(words.detail);
              return Promise.resolve(answers.shift() ?? 'cancel');
            },
            skip: () => false,
          },
        }
      : {}),
  });
  const remove = createFormatting(editor, { author, notice: (m) => refused.push(m) });
  open.push({ editor, remove });
  const at = doc.indexOf(word);
  editor.view.dispatch({ selection: { anchor: at, head: at + word.length } });
  return { editor, asked, details, refused };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("formatting beside another person's change", () => {
  it('bolds with Track Changes off, and leaves the change pending', () => {
    const { editor, asked, refused } = mount(DOC, false, []);
    expect(editor.commands.run('format.bold')).toBe(true);
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain(
      '> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* **_charm_**',
    );
  });

  it('asks with Track Changes on, and makes it without tracking on Make Edit', async () => {
    const { editor, asked, refused } = mount(DOC, true, ['make']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain(
      '> ~~lemon~~ *delt<!--ins k3x9-->qq<!--/k3x9-->a* **_charm_**',
    );
    expect(editor.getDoc()).not.toContain('<!--fmt');
  });

  it('leaves the text as it was on Cancel', async () => {
    const { editor, asked } = mount(DOC, true, ['cancel']);
    expect(editor.commands.run('format.bold')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(editor.getDoc()).toBe(DOC);
  });

  it('says the refusal where there is no host to ask', () => {
    const { editor, refused } = mount(DOC, true, [], false);
    expect(editor.commands.run('format.bold')).toBe(false);
    expect(refused).toEqual(['Accept or reject the changes in this paragraph first.']);
    expect(editor.getDoc()).toBe(DOC);
  });
});

/** A quote and a list item whose text Bo's pending insertion starts (format §3.3). */
const QUOTE = `> <!--ins k3x9-->\n>\n> New <!--/k3x9-->Text here.\n\nAfter.${LEDGER}`;
const ITEM = `- one\n- <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n- three${LEDGER}`;

describe("a block's type where a pending change starts its text (#1601)", () => {
  it('changes with Track Changes off, around the change, which stays pending', () => {
    const quote = mount(QUOTE, false, [], true, 'here');
    expect(quote.editor.commands.run('block.h2')).toBe(true);
    expect(quote.asked).toEqual([]);
    expect(quote.refused).toEqual([]);
    expect(quote.editor.getDoc()).toBe(
      `## <!--ins k3x9-->New <!--/k3x9-->Text here.\n\nAfter.${LEDGER}`,
    );
    // The text of the item goes to the column of its new marker. The list's type changes for every
    // item of the level (#2339).
    const item = mount(ITEM, false, [], true, 'here');
    expect(item.editor.commands.run('block.ol')).toBe(true);
    expect(item.refused).toEqual([]);
    expect(item.editor.getDoc()).toBe(
      `1. one\n1. <!--ins k3x9-->\n   New <!--/k3x9-->Text here.\n1. three${LEDGER}`,
    );
  });

  it('asks with Track Changes on, and makes it without tracking on Make Edit', async () => {
    const { editor, asked, refused } = mount(QUOTE, true, ['make'], true, 'here');
    expect(editor.commands.run('block.h2')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toBe(`## <!--ins k3x9-->New <!--/k3x9-->Text here.\n\nAfter.${LEDGER}`);
  });

  it('asks the same where the change is your own new text', async () => {
    const own = QUOTE.replace('bo: {name: Bo Chen}', 'ada: {name: Ada Lovelace}').replace(
      '{by: bo,',
      '{by: ada,',
    );
    const { editor, asked, refused } = mount(own, true, ['make'], true, 'here');
    expect(editor.commands.run('block.ul')).toBe(true);
    await settle();
    expect(asked).toEqual([OWN_TITLE]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toContain('- <!--ins k3x9-->\n  New <!--/k3x9-->Text here.\n\nAfter.');
  });

  it('leaves the block as it was on Cancel', async () => {
    const { editor, asked } = mount(QUOTE, true, ['cancel'], true, 'here');
    expect(editor.commands.run('block.h2')).toBe(true);
    await settle();
    expect(asked).toEqual([TITLE]);
    expect(editor.getDoc()).toBe(QUOTE);
  });
});

describe('a list with an item with no text, selected whole (#1601)', () => {
  it('numbers it tracked, as a replacement of the list, with nothing to ask (#2026 review)', async () => {
    const doc = '- a\n- \n- c\n';
    const { editor, asked, refused } = mount(doc, true, ['make'], true, '- a\n- \n- c');
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toMatch(
      /^<!--sub [a-z0-9]{4} - a\\n- \\n- c-->\n1\. a\n1\. \n1\. c<!--\/[a-z0-9]{4}-->/,
    );
  });
});

/** The list type with Bo's pending insertion in an item of the level (#2339's differential, and
 * #2378's review): the format can't change that item's marker without taking his insertion into a
 * replacement's old text. Every other item of the level changes, tracked, as one group; with the
 * caret in a clean item, his item keeps its type and the person is told; with the caret in his item,
 * that item alone is asked about, and Make Edit makes it without tracking. */
// The count of the items that change: in a numbered list, the first item turned to a task would
// leave the next one starting a list at its own number, which reads otherwise: that one keeps it too.
const CLEAN_ROWS: [body: string, word: string, command: string, changed: number][] = [
  ['- wick oil\n- glass <!--ins k3x9-->brass<!--/k3x9-->\n- flame soot', 'oil', 'block.ol', 2],
  [
    '1. wick oil\n2. glass <!--ins k3x9-->brass<!--/k3x9-->\n3. flame soot',
    'soot',
    'block.task',
    1,
  ],
];
const BO_ROWS: [body: string, word: string, command: string, made: string][] = [
  [
    '- wick <!--ins k3x9-->oil<!--/k3x9-->\n- glass brass\n- flame soot',
    'wick',
    'block.ol',
    '1. wick <!--ins k3x9-->oil<!--/k3x9-->\n- glass brass\n- flame soot',
  ],
];

const LEFT =
  "Some items of this list keep their type beside Bo Chen's pending change: accept or reject it, then change them.";
// The question's detail names whose mark it is (#2378's third review, R3-B).
const ONLY_THIS = (what: string) =>
  `The change is beside Bo Chen's ${what}. Only this item changes: the other items of this list keep their type. Without tracking, the edit leaves no change to accept or reject.`;

describe('a list type where Bo’s insertion is in the level (#2339, #2378)', () => {
  for (const [body, word, command, changed] of CLEAN_ROWS) {
    it(`${JSON.stringify(body)}, caret in a clean item: the clean items, his kept and said`, async () => {
      const { editor, asked, refused } = mount(`${body}${LEDGER}`, true, [], true, word);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toEqual([]);
      expect(refused).toEqual([LEFT]);
      const doc = editor.getDoc();
      expect(doc).toContain('<!--ins k3x9-->brass<!--/k3x9-->');
      expect(doc).not.toContain('<!-\\-ins');
      expect(doc.match(/<!--fmt /g)).toHaveLength(changed);
    });
  }

  // Asked first, and nothing written before the answer: the question says that the other items
  // keep their type, Make Edit changes his item alone, and Cancel leaves the level as it was
  // (#2378's second review).
  for (const [body, word, command, made] of BO_ROWS) {
    it(`${JSON.stringify(body)}, caret in Bo’s item: asked first, made untracked alone on Make Edit`, async () => {
      const { editor, asked, details } = mount(`${body}${LEDGER}`, true, ['make'], true, word);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toHaveLength(1);
      expect(details).toEqual([ONLY_THIS('pending change')]);
      const doc = editor.getDoc();
      expect(doc.startsWith(made)).toBe(true);
      expect(doc).not.toContain('<!-\\-ins');
      expect(doc).not.toContain('<!--fmt ');
    });

    it(`${JSON.stringify(body)}, caret in Bo’s item: the level as it was on Cancel`, async () => {
      const { editor, asked } = mount(`${body}${LEDGER}`, true, ['cancel'], true, word);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(`${body}${LEDGER}`);
    });
  }
});

// The caret in Bo's item, which holds a sublist (#2378's review, F10): asked about first, nothing
// written before the answer (#2378's second review); made without tracking on Make Edit, his
// insertion live, its sublist moved with its marker, the other item as it was.
describe('a list type in Bo’s item that holds a sublist (#2378)', () => {
  const body = '- cw <!--ins k3x9-->bo<!--/k3x9-->\n  - kw\n- sw';
  it('asked first; Make Edit changes his item alone, his insertion kept', async () => {
    const { editor, asked, details, refused } = mount(
      `${body}${LEDGER}`,
      true,
      ['make'],
      true,
      'cw',
    );
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toHaveLength(1);
    expect(details).toEqual([ONLY_THIS('pending change')]);
    expect(refused).toEqual([]);
    expect(editor.getDoc().startsWith('1. cw <!--ins k3x9-->bo<!--/k3x9-->\n   - kw\n- sw\n')).toBe(
      true,
    );
  });
});

// Bo's comment opening a sibling's text (#2378's second review, R2-B): no set of the level's items
// can be written tracked with his comment live, so the caret's item is asked about first, the
// question saying that the other items keep their type; Make Edit changes it alone, his comment
// live (the format writes his item with its text on the line below his opener), and Cancel leaves the level as it was.
describe('a list type beside Bo’s comment opening a sibling’s text (#2378)', () => {
  const COMMENTED =
    '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  cq29:\n    by: bo\n    at: 2026-11-30T09:00Z\n    text: |-\n      Why?\n-->\n';
  const body = '- pw\n  - cw\n  - <!--cmt cq29-->sw<!--/cq29-->\n  - tw\n- d';
  it('asked first, saying the other items keep their type; Make Edit changes the caret’s item alone', async () => {
    const { editor, asked, details, refused } = mount(
      `${body}${COMMENTED}`,
      true,
      ['make'],
      true,
      'cw',
    );
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toHaveLength(1);
    expect(details).toEqual([ONLY_THIS('comment')]);
    expect(refused).toEqual([]);
    expect(
      editor
        .getDoc()
        .startsWith('- pw\n  1. cw\n  - <!--cmt cq29-->\n    sw<!--/cq29-->\n  - tw\n- d'),
    ).toBe(true);
  });
  it('Cancel leaves the level as it was', async () => {
    const { editor, asked } = mount(`${body}${COMMENTED}`, true, ['cancel'], true, 'cw');
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toHaveLength(1);
    expect(editor.getDoc()).toBe(`${body}${COMMENTED}`);
  });
});

// Past six items, with Track Changes on (#2378's third review). A level whose first item holds a
// sublist, nobody's marks in the file: the level's items and the run of one-line items after the
// sublist can't be written together, which the format would say only after a whole check of the
// file; the caret's item changes alone, as at the Epic, and nothing is asked or said (R3-A).
// Bo's comment in one item's text: the caret's item changes alone, and the notice says it is
// the number of items, not his comment, that keeps the rest (R3-C).
describe('a list type on a level of more than six items (#2378)', () => {
  const items = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((x) => `- l${x}\n`).join('');
  it('nobody’s marks, the first item with a sublist: the caret’s item alone, nothing asked', async () => {
    const body = `- la\n  - sa\n${items}`;
    const { editor, asked, refused } = mount(body, true, [], true, 'ld');
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    expect(refused).toEqual([]);
    expect(editor.getDoc()).toMatch(
      /^- la\n {2}- sa\n- lb\n- lc\n1\. <!--fmt [a-z0-9]{4} was=ul-->\n {3}ld<!--\/[a-z0-9]{4}-->\n- le\n/,
    );
  });

  const COMMENTED =
    '\n\n<!-- redlines\nversion: 1\npeople:\n  bo: {name: Bo Chen}\ncomments:\n  cq29:\n    by: bo\n    at: 2026-11-30T09:00Z\n    text: |-\n      Why?\n-->\n';
  it('Bo’s comment in an item’s text: the caret’s item alone, the notice says the number', async () => {
    const body = `- la\n- l<!--cmt cq29-->z<!--/cq29-->w\n${items}`;
    const { editor, asked, refused } = mount(`${body}${COMMENTED}`, true, [], true, 'ld');
    expect(editor.commands.run('block.ol')).toBe(true);
    await settle();
    expect(asked).toEqual([]);
    expect(refused).toEqual([
      "Only this item changed: with Track Changes on, a list of more than six items beside Bo Chen's comment changes one item at a time.",
    ]);
    const doc = editor.getDoc();
    expect(doc).toContain('- l<!--cmt cq29-->z<!--/cq29-->w\n');
    expect(doc.match(/<!--fmt /g)).toHaveLength(1);
  });
});
