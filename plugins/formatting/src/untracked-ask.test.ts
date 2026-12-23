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
  return { editor, asked, refused };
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

/** The list type with Bo's pending insertion in an item of the level (#2339's differential): the
 * tracked write would take it into a replacement's old text, so it is asked about, and Make Edit
 * makes it without tracking, which leaves Bo's insertion his. */
const LEVEL_ROWS: [name: string, body: string, word: string, command: string, made: string][] = [
  [
    'in another item of the level',
    '- wick oil\n- glass <!--ins k3x9-->brass<!--/k3x9-->\n- flame soot',
    'oil',
    'block.ol',
    '1. wick oil\n1. glass <!--ins k3x9-->brass<!--/k3x9-->\n1. flame soot',
  ],
  [
    'in the item the caret is in',
    '- wick <!--ins k3x9-->oil<!--/k3x9-->\n- glass brass\n- flame soot',
    'brass',
    'block.ol',
    '1. wick <!--ins k3x9-->oil<!--/k3x9-->\n1. glass brass\n1. flame soot',
  ],
  [
    'a numbered level made tasks',
    '1. wick oil\n2. glass <!--ins k3x9-->brass<!--/k3x9-->\n3. flame soot',
    'soot',
    'block.task',
    '- [ ] wick oil\n- [ ] glass <!--ins k3x9-->brass<!--/k3x9-->\n- [ ] flame soot',
  ],
];

describe('a list type where Bo’s insertion is in the level (#2339)', () => {
  for (const [name, body, word, command, made] of LEVEL_ROWS) {
    it(`${name}: asked, and made without tracking on Make Edit`, async () => {
      const { editor, asked } = mount(`${body}${LEDGER}`, true, ['make'], true, word);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(`${made}${LEDGER}`);
    });

    it(`${name}: left as it was on Cancel`, async () => {
      const { editor, asked } = mount(`${body}${LEDGER}`, true, ['cancel'], true, word);
      expect(editor.commands.run(command)).toBe(true);
      await settle();
      expect(asked).toHaveLength(1);
      expect(editor.getDoc()).toBe(`${body}${LEDGER}`);
    });
  }
});
