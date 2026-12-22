// @vitest-environment happy-dom
// #2043: with Track Changes on, a command whose fine form is refused, and which the format would
// write as the replacement of a unit, never takes another person's pending change into that
// replacement. Their text would be plain in its new text: accepting the author's change would decide
// theirs, and an insertion their reviewer rejected would come back once the author's is accepted.
// Which question a person is asked there waits for #2043's decision, and the replacement is written as
// before it until then (`as-today`); each outcome that may be chosen is held here: `untracked-ask`
// (Make Edit writes the edit with no mark of the author's and their change still a mark of their own,
// read alike in every order of deciding it), `accept-pending-ask` (Make Edit accepts their change and
// tracks the author's after), `refuse`; Cancel leaves the bytes as they were.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '@redlines/editor';
import {
  accept,
  applyChanges,
  newestView,
  originalView,
  parse,
  payloadMarksOf,
  reject,
  type OthersHeldOutcome,
} from '@redlines/format';
import { othersKeptProblems } from '../../../packages/editor/src/blocks/script.ts';
import { setOthersHeldOutcome } from '../../../packages/format/src/widen.ts';
import { readsAsNewest } from '../../../packages/format/src/oracle.ts';
import { createFormatting } from './index.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];

afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** The file with Bo's marks and their ledger, in `eol`'s line breaks. */
function withBo(body: string, eol: string, comment = false): string {
  const people = 'people:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n';
  const marks = comment
    ? 'comments:\n  k3x9:\n    by: bo\n    at: 2026-12-21T10:00Z\n    text: Why?\n'
    : 'marks:\n  k3x9: {by: bo, at: 2026-12-21T10:00Z}\n';
  return `${body}\n\n<!-- redlines\nversion: 1\n${people}${marks}-->\n`.replaceAll('\n', eol);
}

async function run(doc: string, command: string, answer: 'make' | 'cancel') {
  const parent = document.createElement('div');
  document.body.append(parent);
  const asked: string[] = [];
  const notices: string[] = [];
  const editor = createEditor(parent, {
    doc,
    author,
    tracking: true,
    askUntracked: {
      ask: (reason, words) => {
        asked.push(`${reason}: ${words.title}`);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const remove = createFormatting(editor, { author, notice: (m) => notices.push(m) });
  open.push({ editor, remove });
  editor.view.dispatch({ selection: { anchor: doc.indexOf('a1') + 1 } });
  editor.commands.run(command);
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  return { after: editor.getDoc(), asked, notices };
}

// The format's oracle (micromark against the newest view), as its random suites read: a task's box
// on the line above a change of kind's opener reads as the view's box there (format §3.3).
const reads = readsAsNewest;

/** Every state reached by deciding marks, up to three deep, reads as its newest view. */
function everyOrderReads(text: string, depth = 3): boolean {
  if (!reads(text)) return false;
  if (depth === 0) return true;
  for (const mark of parse(text).marks) {
    for (const decide of [accept, reject]) {
      let next: string;
      try {
        next = applyChanges(text, decide(text, mark.id));
      } catch {
        continue;
      }
      if (!everyOrderReads(next, depth - 1)) return false;
    }
  }
  return true;
}

const BO = {
  insertion: '<!--ins k3x9-->Z<!--/k3x9-->',
  deletion: '<!--del k3x9 Q-->',
  substitution: '<!--sub k3x9 old-->Y<!--/k3x9-->',
};

// `@` is where Bo's change stands; the command runs in `a1`.
const DOCS: [string, string, string[]][] = [
  ['an item', '- a1 one @two\n- b1 three', ['block.task', 'block.ol', 'block.quote']],
  ['the item after', 'Above.\n\n- a1 one two\n- b1 @three', ['block.body', 'block.h2', 'block.ul']],
  ['a paragraph', 'Above.\n\na1 one @two.\n\nb1 three.', ['block.ul', 'block.h2', 'block.quote']],
  ['a heading', 'Above.\n\n## a1 one @two\n\nb1 three.', ['block.ul', 'block.h2', 'block.quote']],
  ['a nested item', '- a1 one two\n  - n1 @nested\n- b1 three', ['block.ol', 'block.quote']],
  ['a quote', 'Above.\n\n> a1 one @two\n> b1 three', ['block.ul', 'block.quote']],
];

/** The rows under one outcome: `setOthersHeldOutcome` for the describe's tests, then as it was. */
function under(outcome: OthersHeldOutcome, body: () => void): void {
  describe(`outcome ${outcome}`, () => {
    let was: OthersHeldOutcome;
    beforeAll(() => {
      was = setOthersHeldOutcome(outcome);
    });
    afterAll(() => {
      setOthersHeldOutcome(was);
    });
    body();
  });
}

/** Every row: the document, its name and the command. */
function* rows(): Generator<[string, string, string]> {
  for (const [where, shape, commands] of DOCS) {
    for (const [kind, mark] of Object.entries(BO)) {
      for (const eol of ['\n', '\r\n']) {
        for (const command of commands) {
          const doc = withBo(shape.replace('@', mark), eol);
          yield [
            doc,
            `${command}, Bo's ${kind} in ${where}${eol === '\n' ? '' : ', CRLF'}`,
            command,
          ];
        }
      }
    }
  }
}

const ISSUE = withBo('- a1<!--ins k3x9-->Z<!--/k3x9-->\n- d', '\n');
/** Bo's insertion at the start of the item's text, where no change of kind reads in every order. */
const AT_START = withBo('- <!--ins k3x9-->Z<!--/k3x9-->a1\n- d', '\n');

/** The issue's case, under every outcome: a change of kind, with Bo's insertion live in it. */
async function issueKeepsBo(): Promise<void> {
  const { after, asked } = await run(ISSUE, 'block.task', 'make');
  expect(asked).toEqual([]);
  expect(after).toMatch(
    /^- \[ \] <!--fmt [a-z0-9]{4} was=ul-->\n {2}a1<!--ins k3x9-->Z<!--\/k3x9-->/,
  );
  expect(othersKeptProblems(ISSUE, after)).toEqual([]);
  expect(everyOrderReads(after)).toBe(true);
  // Bo's reviewer rejects his insertion: no Z comes back, whatever is done with Ada's change.
  const rejected = applyChanges(after, reject(after, 'k3x9'));
  expect(newestView(rejected).text).not.toContain('Z');
  expect(originalView(rejected).text).not.toContain('Z');
}

describe('a command whose replacement would take in another person’s change (#2043)', () => {
  under('as-today', () => {
    it("the issue's case is a change of kind that keeps Bo's insertion his", issueKeepsBo);
    it("the default writes the replacement as before #2043 where no change of kind reads: Bo's insertion at the item's start", async () => {
      const { after, asked } = await run(AT_START, 'block.task', 'make');
      expect(asked).toEqual([]);
      expect(othersKeptProblems(AT_START, after)).not.toEqual([]);
    });
  });

  under('untracked-ask', () => {
    for (const [doc, name, command] of rows()) {
      it(`${name}: Make Edit keeps Bo's change his`, async () => {
        const { after, asked } = await run(doc, command, 'make');
        expect(othersKeptProblems(doc, after)).toEqual([]);
        expect(parse(after).marks.map((m) => m.id)).toContain('k3x9');
        if (asked.length > 0) {
          // Made without tracking: no mark of Ada's, and every order of deciding Bo's reads.
          expect(parse(after).marks.filter((m) => m.entry.by === 'ada')).toEqual([]);
          expect(asked[0]).toMatch(/^untrackable: .*Make the edit without tracking\?$/);
        }
        expect(everyOrderReads(after)).toBe(true);
      });
      it(`${name}: Cancel leaves the bytes`, async () => {
        const { after, asked } = await run(doc, command, 'cancel');
        if (asked.length > 0) expect(after).toBe(doc);
        else expect(othersKeptProblems(doc, after)).toEqual([]);
      });
    }

    it("the issue's case is a change of kind that keeps Bo's insertion his", issueKeepsBo);
    it("Bo's insertion at the item's start: Checkboxes asks, and Bo's rejected text stays out", async () => {
      const { after, asked } = await run(AT_START, 'block.task', 'make');
      expect(asked).toHaveLength(1);
      expect(after).toContain('- [ ] <!--ins k3x9-->Z<!--/k3x9-->a1\n');
      expect(parse(after).marks.map((m) => `${m.id} ${m.entry.by}`)).toEqual(['k3x9 bo']);
      expect(newestView(applyChanges(after, reject(after, 'k3x9'))).text).not.toContain('Z');
    });
  });

  under('accept-pending-ask', () => {
    for (const [doc, name, command] of rows()) {
      it(`${name}: Make Edit accepts Bo's change, then tracks Ada's`, async () => {
        const { after, asked } = await run(doc, command, 'make');
        expect(othersKeptProblems(doc, after)).toEqual([]);
        if (asked.some((words) => words.startsWith('accept-pending: '))) {
          // Accepted, not taken in: his id is in no mark and no old text, and his text is the view's.
          expect(parse(after).marks.map((m) => m.id)).not.toContain('k3x9');
          expect(payloadMarksOf(parse(after)).map((found) => found.mark.id)).not.toContain('k3x9');
          expect(asked[0]).toMatch(/^accept-pending: Making this edit accepts Bo Chen/);
          // What the command writes once Bo's change is accepted, as the views read it.
          const first = applyChanges(doc, accept(doc, 'k3x9'));
          const then = (await run(first, command, 'make')).after;
          expect(newestView(after).text).toBe(newestView(then).text);
          expect(originalView(after).text).toBe(originalView(then).text);
        } else {
          expect(everyOrderReads(after)).toBe(true);
        }
      });
      it(`${name}: Cancel leaves the bytes`, async () => {
        const { after, asked } = await run(doc, command, 'cancel');
        if (asked.length > 0) expect(after).toBe(doc);
        else expect(othersKeptProblems(doc, after)).toEqual([]);
      });
    }
  });

  under('accept-pending-ask', () => {
    it("Bold with the caret in a word Bo's insertion ends: the word once his is accepted", async () => {
      const doc = withBo('Above.\n\na1<!--ins k3x9-->Z<!--/k3x9--> one two.\n\nb1 three.', '\n');
      const { after, asked } = await run(doc, 'format.bold', 'make');
      const first = applyChanges(doc, accept(doc, 'k3x9'));
      const then = (await run(first, 'format.bold', 'make')).after;
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/^accept-pending: /);
      expect(newestView(after).text).toBe(newestView(then).text);
      expect(newestView(after).text).toContain('**a1Z**');
    });

    it("Body on your new item, in a list with Bo's insertion: Make Edit accepts his and yours, then tracks it", async () => {
      // A replacement of the list takes in Bo's insertion and Ada's own new item: the question
      // names both, and the command is tracked after (never made untracked on what Ada's own
      // acceptance alone leaves, with Bo's change still in the way).
      const doc =
        '1. o<!--ins bkmp-->X<!--/bkmp-->ne<!--ins m689--><!--split tdgh-->\n2. fresh<!--/m689-->\n2. two<!--ins fz24--> more<!--/fz24-->\n\nAfter.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n  bkmp: {by: bo, at: 2026-10-31T09:00Z}\n  m689: {by: ada, at: 2026-10-31T09:00Z}\n  tdgh: {by: ada, at: 2026-10-31T09:00Z}\n  fz24: {by: ada, at: 2026-10-31T09:00Z}\n-->\n';
      const parent = document.createElement('div');
      document.body.append(parent);
      const asked: string[] = [];
      const editor = createEditor(parent, {
        doc,
        author,
        tracking: true,
        askUntracked: {
          ask: (reason, words) => {
            asked.push(`${reason}: ${words.title}`);
            return Promise.resolve('make');
          },
          skip: () => false,
        },
      });
      const remove = createFormatting(editor, { author, notice: () => {} });
      open.push({ editor, remove });
      editor.view.dispatch({ selection: { anchor: doc.indexOf('fresh') + 1 } });
      editor.commands.run('block.body');
      for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
      const after = editor.getDoc();
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/^accept-pending: .*Bo Chen's and your/);
      expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
      expect(newestView(after).text).toContain('1. oXne\n\nfresh\n\n2. two more');
      expect(everyOrderReads(after)).toBe(true);
    });

    it("Body on an item with Bo's insertion, which nothing tracked holds: Make Edit accepts his first", async () => {
      const doc = withBo('Above.\n\n- a1 one <!--ins k3x9-->Z<!--/k3x9-->two\n- b1 three', '\n');
      const { after, asked } = await run(doc, 'block.body', 'make');
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/^accept-pending: /);
      expect(parse(after).marks.some((mark) => mark.id === 'k3x9')).toBe(false);
      expect(newestView(after).text).toContain('a1 one Ztwo');
      expect(everyOrderReads(after)).toBe(true);
    });
  });

  under('refuse', () => {
    for (const [doc, name, command] of rows()) {
      it(`${name}: refused or written with Bo's change kept his`, async () => {
        const { after, asked } = await run(doc, command, 'make');
        expect(asked.filter((words) => words.includes('Bo'))).toEqual([]);
        expect(othersKeptProblems(doc, after)).toEqual([]);
        if (after !== doc) expect(parse(after).marks.map((m) => m.id)).toContain('k3x9');
      });
    }
    it("the issue's case is a change of kind that keeps Bo's insertion his", issueKeepsBo);
    it("Bo's insertion at the item's start is refused in words that say to decide it first", async () => {
      const { after, notices } = await run(AT_START, 'block.task', 'make');
      expect(after).toBe(AT_START);
      expect(notices).toEqual([
        "Another person's pending change is in the text this change would replace. Decide it first.",
      ]);
    });
  });

  it("another person's comment may stay in the old text: accepting the change puts it back", async () => {
    const doc = withBo('Above.\n\na1 one <!--cmt k3x9-->two<!--/k3x9-->.\n\nb1 three.', '\n', true);
    const { after } = await run(doc, 'block.quote', 'make');
    expect(othersKeptProblems(doc, after)).toEqual([]);
    let accepted = after;
    for (const mark of parse(after).marks.filter((m) => m.entry.by === 'ada')) {
      accepted = applyChanges(accepted, accept(accepted, mark.id));
    }
    expect(parse(accepted).marks.filter((m) => m.entry.by === 'ada')).toEqual([]);
    expect(accepted).toContain('<!--cmt k3x9-->two<!--/k3x9-->');
  });
});
