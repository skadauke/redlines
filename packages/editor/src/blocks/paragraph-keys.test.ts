// @vitest-environment happy-dom
// Return in paragraphs, headings and quotes (design: block editing, the matrix's Paragraphs,
// Headings and Quotes), with Track Changes off and on. `file` is what the file gets (the empty
// paragraph never), `caret` the text as it is, with the caret.
import { runScopeHandlers } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditor, type Editor } from '../index.ts';
import { runScript, type Script, scriptRows, type Step } from './script.ts';
import { parsed } from '../test-editors.ts';

interface Row {
  name: string;
  doc: string;
  keys?: Step[];
  others?: string;
  off: Script['expect'];
  on: Script['expect'];
  skipOn?: Script['skip'];
}

/** Each row with Track Changes off and on. */
const both = (rows: Row[]): Script[] =>
  rows.flatMap((row) => [
    {
      name: `${row.name}, Track Changes off`,
      doc: row.doc,
      keys: row.keys ?? ['Enter'],
      tc: false,
      expect: row.off,
      ...(row.others ? { others: row.others } : {}),
    },
    {
      name: `${row.name}, Track Changes on`,
      doc: row.doc,
      keys: row.keys ?? ['Enter'],
      tc: true,
      expect: row.on,
      ...(row.others ? { others: row.others } : {}),
      ...(row.skipOn ? { skip: row.skipOn } : {}),
    },
  ]);

/** The same file and caret with Track Changes off and on: a Return the format writes plain. */
const plain = (file: string, caret: string) => ({ off: { file, caret }, on: { file, caret } });

/**
 * The format refuses a single line break at a soft break with Track Changes on (rejecting its split
 * would take the soft line break with it), so the two it writes there read as one; accepted, they
 * leave a blank line more (design: block editing, the Call on Return at a soft line break).
 */
const TWO_BREAKS =
  'The paragraph break goes in front of the soft line break as two line breaks, which read as ' +
  "one: the design's probed form";

/** A ledger for a document whose marker `q2hw` is Bo's. */
const BO = '⏎⏎<!-- redlines⏎version: 1⏎marks:⏎  q2hw: {by: bo, at: 2026-11-01T10:00Z}⏎-->⏎';

describe('Return in a paragraph', () => {
  scriptRows(
    both([
      {
        name: 'at the end of the text',
        doc: 'One two.‸⏎⏎Next.',
        ...plain('One two.⏎⏎Next.', 'One two.⏎⏎‸⏎⏎Next.'),
      },
      {
        name: 'at the end, then text typed',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Enter', { type: 'X' }],
        off: { file: 'One two.⏎⏎X⏎⏎Next.' },
        on: {
          file: 'One two.<ins><split>⏎⏎X</ins>⏎⏎Next.',
          newest: 'One two.⏎⏎X⏎⏎Next.',
          // The Return's break is in the insertion, as the author's split: rejecting the paragraph
          // gives the one blank line that was there, not two (#1826).
          original: 'One two.⏎⏎Next.',
        },
      },
      {
        name: "at the end, right before another person's split (review B+C I3)",
        doc: `One two.‸<!--split q2hw-->⏎⏎Next.${BO}`,
        ...plain('One two.<split>⏎⏎Next.', 'One two.<split>⏎⏎‸⏎⏎Next.'),
      },
      {
        name: "at the end, right before another person's split, then text typed",
        doc: `One two.‸<!--split q2hw-->⏎⏎Next.${BO}`,
        keys: ['Enter', { type: 'X' }],
        off: { file: 'One two.<split>⏎⏎X⏎⏎Next.' },
        on: { file: 'One two.<ins><split>⏎⏎X</ins><split>⏎⏎Next.', newest: 'One two.⏎⏎X⏎⏎Next.⏎' },
      },
      {
        name: 'at the end, the next block right under it',
        doc: 'Intro:‸⏎- a',
        ...plain('Intro:⏎- a', 'Intro:⏎⏎‸⏎⏎- a'),
      },
      {
        name: 'at the end of the last block',
        doc: 'One two.‸⏎',
        ...plain('One two.⏎', 'One two.⏎⏎‸⏎'),
      },
      {
        name: 'at the end of the text, with no line break after it',
        doc: 'One two.‸',
        ...plain('One two.', 'One two.⏎⏎‸'),
      },
      {
        name: 'in the middle of the text',
        doc: 'One ‸two.',
        off: { file: 'One ⏎⏎two.', caret: 'One ⏎⏎‸two.' },
        on: { file: 'One <split>⏎⏎two.', caret: 'One <split>⏎⏎‸two.' },
      },
      {
        name: 'at a soft line break',
        doc: 'One two‸⏎three.',
        off: { file: 'One two⏎⏎three.', caret: 'One two⏎⏎‸three.' },
        on: { file: 'One two<split>⏎⏎⏎three.', caret: 'One two<split>⏎⏎⏎‸three.' },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: 'at a soft line break in a quote: the same form, with the quote’s markers (walk seed 157)',
        doc: '> One two‸⏎> three.',
        off: { file: '> One two⏎>⏎> three.', caret: '> One two⏎>⏎> ‸three.' },
        on: {
          file: '> One two<split>⏎>⏎> ⏎> three.',
          caret: '> One two<split>⏎>⏎> ⏎> ‸three.',
        },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: 'at a soft line break, after a deletion at the end of the line (walk seed 146)',
        doc: 'One tw‸o⏎three.',
        keys: ['ArrowRight', 'Backspace', 'Enter'],
        off: { file: 'One tw⏎⏎three.', caret: 'One tw⏎⏎‸three.' },
        on: { caret: 'One tw<del o><split>⏎⏎⏎‸three.' },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: 'at the start of a later line’s indented text',
        doc: 'One two⏎  ‸three.',
        off: { file: 'One two⏎⏎  three.', caret: 'One two⏎⏎  ‸three.' },
        on: { caret: 'One two<split>⏎⏎⏎  ‸three.' },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: 'in a later line’s indentation: as at the start of its text (review D I12)',
        doc: 'One two⏎ ‸ three.',
        off: { file: 'One two⏎⏎  three.', caret: 'One two⏎⏎  ‸three.' },
        on: { caret: 'One two<split>⏎⏎⏎  ‸three.' },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: 'at the start of the text',
        doc: 'One.⏎⏎‸Two.',
        ...plain('One.⏎⏎Two.', 'One.⏎⏎⏎⏎‸Two.'),
      },
      {
        name: 'at the start of the text, then ↑ into the empty paragraph',
        doc: 'One.⏎⏎‸Two.',
        keys: ['Enter', 'ArrowUp'],
        ...plain('One.⏎⏎Two.', 'One.⏎⏎‸⏎⏎Two.'),
      },
      {
        name: 'at the start of the text, taken back, then ⌘Z: the empty paragraph is open again',
        doc: 'One.⏎⏎‸Two.',
        keys: ['Enter', 'Backspace', 'Mod-z'],
        ...plain('One.⏎⏎Two.', 'One.⏎⏎⏎⏎‸Two.'),
      },
      {
        name: 'at the start of the first block',
        doc: '‸One two.',
        ...plain('One two.', '⏎⏎‸One two.'),
      },
      {
        // A line of room, `&nbsp;` alone, and the next empty paragraph (#515, `room.test.ts`).
        name: 'in the empty paragraph: a line of room',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Enter', 'Enter'],
        off: { file: 'One two.⏎⏎&nbsp;⏎⏎Next.', caret: 'One two.⏎⏎&nbsp;⏎⏎‸⏎⏎Next.' },
        on: {},
      },
      {
        name: 'again at the start of a block whose empty paragraph is open above it: nothing',
        doc: 'One.⏎⏎‸Two.',
        keys: ['Enter', 'Enter'],
        ...plain('One.⏎⏎Two.', 'One.⏎⏎⏎⏎‸Two.'),
      },
      {
        name: 'at the end of a block whose empty paragraph is open below it: into it',
        doc: 'One two.‸⏎⏎Next.',
        keys: ['Enter', 'ArrowLeft', 'Enter'],
        ...plain('One two.⏎⏎Next.', 'One two.⏎⏎‸⏎⏎Next.'),
      },
      {
        name: 'at the end of the last block before the ledger',
        doc: 'One <ins>two</ins>.‸',
        // The body ends at the ledger: the empty paragraph opens above it.
        ...plain('One <ins>two</ins>.', 'One <ins>two</ins>.⏎⏎‸'),
      },
    ]),
  );
});

describe('Backspace right after Return', () => {
  scriptRows(
    both([
      {
        name: 'takes back the Return at the end of a block, right under which the next one is',
        doc: '## Head‸⏎Para.',
        keys: ['Enter', 'Backspace'],
        ...plain('## Head⏎Para.', '## Head‸⏎Para.'),
      },
      {
        name: 'takes back two Returns one at a time',
        doc: 'One ‸two.',
        keys: ['Enter', 'Enter', 'Backspace', 'Backspace'],
        ...plain('One two.', 'One ‸two.'),
      },
      {
        name: 'takes back the Returns that left a quote, one at a time',
        doc: '> One two.‸⏎⏎After.',
        keys: ['Enter', 'Enter', 'Backspace', 'Backspace'],
        ...plain('> One two.⏎⏎After.', '> One two.‸⏎⏎After.'),
      },
      {
        name: 'takes back the Return at the start of a block',
        doc: 'One.⏎⏎‸Two.',
        keys: ['Enter', 'Backspace'],
        ...plain('One.⏎⏎Two.', 'One.⏎⏎‸Two.'),
      },
    ]),
  );
});

describe('Return in a heading', () => {
  const ledger = '⏎⏎<!-- redlines⏎version: 1⏎marks:⏎  q2hw: {by: bo, at: 2026-11-01T10:00Z}⏎-->⏎';
  scriptRows(
    both([
      {
        name: 'at the end of the text',
        doc: 'Para.⏎⏎## Head line‸⏎⏎Next.',
        ...plain('Para.⏎⏎## Head line⏎⏎Next.', 'Para.⏎⏎## Head line⏎⏎‸⏎⏎Next.'),
      },
      {
        name: 'at the end, a paragraph right under it',
        doc: '## Head‸⏎Para.',
        ...plain('## Head⏎Para.', '## Head⏎⏎‸⏎⏎Para.'),
      },
      {
        name: 'at the end, a paragraph right under it, then text typed',
        doc: '## Head‸⏎Para.',
        keys: ['Enter', { type: 'X' }],
        off: { file: '## Head⏎⏎X⏎⏎Para.' },
        // No fine form puts the Return's break in the insertion at the heading's end (a line break
        // at the end of the text there can't be tracked): the text goes on a line of its own.
        on: { file: '## Head⏎⏎<ins>⏎⏎X</ins>⏎⏎Para.' },
      },
      {
        name: 'in the middle',
        doc: 'Para.⏎⏎## Head ‸line⏎⏎Next.',
        off: { file: 'Para.⏎⏎## Head ⏎⏎## line⏎⏎Next.', caret: 'Para.⏎⏎## Head ⏎⏎## ‸line⏎⏎Next.' },
        on: {
          file: 'Para.⏎⏎## Head <split>⏎⏎## line⏎⏎Next.',
          caret: 'Para.⏎⏎## Head <split>⏎⏎## ‸line⏎⏎Next.',
        },
      },
      {
        name: 'at the start of the text: an empty body paragraph above',
        doc: 'Para.⏎⏎## ‸Head line⏎⏎Next.',
        ...plain('Para.⏎⏎## Head line⏎⏎Next.', 'Para.⏎⏎⏎⏎## ‸Head line⏎⏎Next.'),
      },
      {
        name: "at the start, with another person's pending change to the heading",
        doc: `Para.⏎⏎<!--fmt q2hw was=p-->⏎⏎## ‸Head line<!--/q2hw-->⏎⏎Next.${ledger}`,
        ...plain(
          'Para.⏎⏎<fmt was=p>⏎⏎## Head line</fmt>⏎⏎Next.',
          'Para.⏎⏎⏎⏎<fmt was=p>⏎⏎## ‸Head line</fmt>⏎⏎Next.',
        ),
      },
      {
        name: "at the end, with another person's pending change to the heading (review B+C I2)",
        doc: `Para.⏎⏎<!--fmt q2hw was=p-->⏎⏎## Head line‸<!--/q2hw-->⏎⏎Next.${ledger}`,
        ...plain(
          'Para.⏎⏎<fmt was=p>⏎⏎## Head line</fmt>⏎⏎Next.',
          'Para.⏎⏎<fmt was=p>⏎⏎## Head line</fmt>⏎⏎‸⏎⏎Next.',
        ),
      },
      {
        name: "at the end, with another person's pending change to the heading, then text typed",
        doc: `Para.⏎⏎<!--fmt q2hw was=p-->⏎⏎## Head line‸<!--/q2hw-->⏎⏎Next.${ledger}`,
        keys: ['Enter', { type: 'X' }],
        off: { file: 'Para.⏎⏎<fmt was=p>⏎⏎## Head line</fmt>⏎⏎X⏎⏎Next.' },
        on: { file: 'Para.⏎⏎<fmt was=p>⏎⏎## Head line</fmt>⏎⏎<ins>⏎⏎X</ins>⏎⏎Next.' },
      },
      {
        name: "in the middle, with another person's pending change to the heading",
        doc: `Para.⏎⏎<!--fmt q2hw was=p-->⏎⏎## Head ‸line<!--/q2hw-->⏎⏎Next.${ledger}`,
        off: { file: 'Para.⏎⏎<fmt was=p>⏎⏎## Head ⏎⏎## line</fmt>⏎⏎Next.' },
        // The heading is a replacement that holds bo's change in its old text (#808).
        on: {
          file: 'Para.⏎⏎<sub <!--fmt q2hw was=p-->⏎⏎## Head line<!--/q2hw-->>⏎⏎## Head ⏎⏎## line</sub>⏎⏎Next.',
        },
      },
      {
        name: 'at the end of a setext heading',
        doc: 'Head‸⏎===⏎⏎Next.',
        ...plain('Head⏎===⏎⏎Next.', 'Head⏎===⏎⏎‸⏎⏎Next.'),
      },
      {
        name: 'in the middle of a setext heading',
        doc: 'He‸ad⏎===',
        off: { file: 'He⏎===⏎⏎ad⏎===', caret: 'He⏎===⏎⏎‸ad⏎===' },
        on: {},
      },
    ]),
  );
});

describe('Return in a quote', () => {
  scriptRows(
    both([
      {
        name: "at the end of the quote's last paragraph",
        doc: '> One two.‸⏎⏎After.',
        ...plain('> One two.⏎⏎After.', '> One two.⏎>⏎> ‸⏎⏎After.'),
      },
      {
        name: 'at the end, then text typed',
        doc: '> One two.‸⏎⏎After.',
        keys: ['Enter', { type: 'X' }],
        off: { file: '> One two.⏎>⏎> X⏎⏎After.' },
        on: { file: '> One two.<ins><split>⏎>⏎> X</ins>⏎⏎After.' },
      },
      {
        name: 'at the end of a paragraph with another after it',
        doc: '> One.‸⏎>⏎> Two.',
        ...plain('> One.⏎>⏎> Two.', '> One.⏎>⏎> ‸⏎>⏎> Two.'),
      },
      {
        name: 'in the middle',
        doc: '> One ‸two.',
        off: { file: '> One ⏎>⏎> two.', caret: '> One ⏎>⏎> ‸two.' },
        on: { file: '> One <split>⏎>⏎> two.', caret: '> One <split>⏎>⏎> ‸two.' },
      },
      {
        name: 'at the end of a lazy line that the paragraph goes on after',
        doc: '> A long quote that⏎wraps lazily.‸⏎> q',
        off: {
          file: '> A long quote that⏎wraps lazily.⏎>⏎> q',
          caret: '> A long quote that⏎wraps lazily.⏎>⏎> ‸q',
        },
        on: {
          file: '> A long quote that⏎wraps lazily.<split>⏎>⏎> ⏎> q',
          caret: '> A long quote that⏎wraps lazily.<split>⏎>⏎> ⏎> ‸q',
        },
        skipOn: { 'stray-blank-line': TWO_BREAKS },
      },
      {
        name: "at the start of the quote's first paragraph",
        doc: '> ‸One two.',
        // The lines that open the paragraph go in as they are with Track Changes on (#2003).
        ...plain('> One two.', '> ⏎>⏎> ‸One two.'),
      },
      {
        name: 'in the empty paragraph at the end of the quote: out of it',
        doc: '> One two.‸⏎⏎After.',
        keys: ['Enter', 'Enter'],
        ...plain('> One two.⏎⏎After.', '> One two.⏎⏎‸⏎⏎After.'),
      },
      {
        name: 'in the empty paragraph at the end of the quote, then text typed',
        doc: '> One two.‸⏎⏎After.',
        keys: ['Enter', 'Enter', { type: 'X' }],
        off: { file: '> One two.⏎⏎X⏎⏎After.' },
        on: { file: '> One two.<ins><split>⏎⏎X</ins>⏎⏎After.' },
      },
      {
        name: 'in an empty paragraph in the middle of a quote: it parts the quote',
        doc: '> One.‸⏎>⏎> Two.',
        keys: ['Enter', 'Enter'],
        off: { file: '> One.⏎>⏎> Two.', caret: '> One.⏎⏎‸⏎>⏎> Two.' },
        on: { file: '> One.⏎>⏎> Two.' },
      },
      {
        name: 'in an empty paragraph in a quote in a quote: out one level',
        doc: '> > x‸',
        keys: ['Enter', 'Enter'],
        ...plain('> > x', '> > x⏎> >⏎> ‸'),
      },
      {
        name: "at the end of a GitHub alert's first line: into its body",
        doc: '> [!NOTE]‸',
        ...plain('> [!NOTE]', '> [!NOTE]⏎> ‸'),
      },
      {
        name: 'at the end of a heading in a quote',
        doc: '> ## H‸',
        ...plain('> ## H', '> ## H⏎>⏎> ‸'),
      },
    ]),
  );
});

describe('the file around Return', () => {
  const mounted: Editor[] = [];
  afterEach(() => {
    for (const editor of mounted.splice(0)) editor.destroy();
    document.body.replaceChildren();
  });

  function press(editor: Editor, key: string): void {
    runScopeHandlers(
      editor.view,
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      'editor',
    );
  }

  it.each([false, true])(
    'keeps a CRLF file byte for byte through Return and Backspace, Track Changes %s',
    (tracking) => {
      const file = 'One two.\r\n\r\nNext.\r\n';
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = parsed(
        createEditor(parent, {
          doc: file,
          author: { handle: 'ada', name: 'Ada Lovelace' },
          tracking,
        }),
      );
      mounted.push(editor);
      // At the end: the file never gets the empty paragraph; leaving takes it back.
      editor.view.dispatch({ selection: { anchor: 'One two.'.length } });
      press(editor, 'Enter');
      expect(editor.getDoc()).toBe(file);
      press(editor, 'Backspace');
      expect(editor.getDoc()).toBe(file);
      press(editor, 'Enter');
      editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length - 2 } });
      expect(editor.getDoc()).toBe(file);
      // In the middle: the new line breaks take the file's own, and Backspace takes them back.
      editor.view.dispatch({ selection: { anchor: 'One '.length } });
      press(editor, 'Enter');
      if (!tracking) expect(editor.getDoc()).toBe('One \r\n\r\ntwo.\r\n\r\nNext.\r\n');
      press(editor, 'Backspace');
      expect(editor.getDoc()).toBe(file);
    },
  );
});

// Typed in the empty paragraph with Track Changes on, the Return's break goes in the insertion, as
// the author's split, so that rejecting the paragraph gives back the one blank line the file had,
// in every order (#1826). Rejecting it once the caret had left it gave `One two.⏎⏎⏎⏎Next.`.
describe('Text typed in the empty paragraph, Track Changes on, rejected (#1826)', () => {
  const reject: Step = { decide: 'reject' };
  scriptRows([
    {
      name: 'a paragraph, the caret gone on',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'ArrowRight', reject],
      tc: true,
      expect: { file: 'One two.⏎⏎Next.' },
    },
    {
      name: 'a paragraph that ends the file',
      doc: 'One two.‸',
      keys: ['Enter', { type: 'X' }, 'ArrowUp', reject],
      tc: true,
      expect: { file: 'One two.' },
    },
    {
      name: 'a heading',
      doc: '# Head‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'ArrowDown', reject],
      tc: true,
      expect: { file: '# Head⏎⏎Next.' },
    },
    {
      name: 'a quote',
      doc: '> One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'ArrowDown', reject],
      tc: true,
      expect: { file: '> One two.⏎⏎Next.' },
    },
    {
      name: 'two paragraphs typed',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Enter', { type: 'Y' }, 'ArrowDown', reject],
      tc: true,
      expect: { file: 'One two.⏎⏎Next.' },
    },
    {
      name: 'a line of room and a paragraph',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', 'Enter', { type: 'X' }, 'ArrowDown', reject],
      tc: true,
      expect: { file: 'One two.⏎⏎Next.' },
    },
  ]);
});

// Deleting all that was typed there leaves the empty paragraph open, as Return left it, and the
// file as it was: no split of the Return's break is left behind (#1826).
describe('Text typed in the empty paragraph, Track Changes on, deleted (#1826)', () => {
  scriptRows([
    {
      name: 'a letter, Backspace',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: { file: 'One two.⏎⏎Next.', caret: 'One two.⏎⏎‸⏎⏎Next.' },
    },
    {
      name: 'a word, selected and deleted',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'XY' }, 'Shift-ArrowLeft', 'Shift-ArrowLeft', 'Backspace'],
      tc: true,
      expect: { file: 'One two.⏎⏎Next.', caret: 'One two.⏎⏎‸⏎⏎Next.' },
    },
    {
      name: 'in a quote',
      doc: '> One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: { file: '> One two.⏎⏎Next.', caret: '> One two.⏎>⏎> ‸⏎⏎Next.' },
    },
    {
      name: 'after a line of room',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', 'Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: {
        file: 'One two.<ins><split>⏎⏎&nbsp;</ins>⏎⏎Next.',
        caret: 'One two.<ins><split>⏎⏎&nbsp;</ins>⏎⏎‸⏎⏎Next.',
      },
    },
    {
      // The author's own split ends the text above: the breaks go in after it, as Return put them.
      name: 'after a split of the author’s own',
      doc: 'One<split>‸⏎⏎two.⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: { file: 'One<split>⏎⏎two.⏎⏎Next.', caret: 'One<split>⏎⏎‸⏎⏎two.⏎⏎Next.' },
    },
    {
      name: 'after a split of the author’s own and a line of room',
      doc: 'One<split>‸⏎⏎two.⏎⏎Next.',
      keys: ['Enter', 'Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: { file: 'One<ins><split>⏎⏎&nbsp;</ins><split>⏎⏎two.⏎⏎Next.' },
    },
    {
      // Typed into the new text of the author's own replacement: its last paragraph goes.
      name: 'in a replacement of the author’s own',
      doc: 'One <sub old>new</sub>‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Backspace'],
      tc: true,
      expect: { file: 'One <sub old>new</sub>⏎⏎Next.', caret: 'One <sub old>new</sub>⏎⏎‸⏎⏎Next.' },
    },
    // A block right under a heading: the first paragraph is written on a line of its own, and the
    // second goes into it; Backspace takes one character at a time, and stops at the insertion's
    // start (review of #1834). (A quote right under the heading takes the text into the heading,
    // and refuses the second Return, as before.)
    ...(
      [
        ['a paragraph', 'Para.'],
        ['a list item', '- item'],
      ] as const
    ).flatMap(([what, block]): Script[] => [
      {
        name: `two paragraphs under a heading with ${what} right under it, Backspace twice`,
        doc: `# Head‸⏎${block}`,
        keys: ['Enter', { type: 'X' }, 'Enter', { type: 'Y' }, 'Backspace', 'Backspace'],
        tc: true,
        expect: { file: `# Head⏎⏎<ins>⏎⏎X</ins>⏎⏎${block}` },
      },
      {
        name: `two paragraphs under a heading with ${what} right under it, Backspace three times`,
        doc: `# Head‸⏎${block}`,
        keys: [
          'Enter',
          { type: 'X' },
          'Enter',
          { type: 'Y' },
          'Backspace',
          'Backspace',
          'Backspace',
        ],
        tc: true,
        expect: { file: `# Head⏎⏎${block}` },
      },
    ]),
    {
      name: 'a letter, Backspace, another letter',
      doc: 'One two.‸⏎⏎Next.',
      keys: ['Enter', { type: 'X' }, 'Backspace', { type: 'Y' }],
      tc: true,
      expect: { file: 'One two.<ins><split>⏎⏎Y</ins>⏎⏎Next.' },
    },
  ]);
});

// Return at the start of a block that a block of its container stands above (#2003): the empty
// paragraph's lines go in at the end of that block, as blank lines of the container, which the file
// never gets, and a letter typed then is written as one typed there with nothing open, its newest
// view the file Track Changes off gives. They went in after the line's syntax, a split of the
// block's line, which the letter's insertion took into the file (`  <ins><split>⏎⏎  x</ins>b`).
/**
 * With Track Changes on, rejecting every mark gives the file before, byte for byte: held for each row
 * (#2088's second look), not only the rows that name an original view.
 */
const rejectedIsBefore = (rows: Row[]): Row[] =>
  rows.map((row) => {
    const before = row.doc.replace('‸', '');
    if (row.on.original !== undefined && row.on.original !== before) {
      throw new Error(`${row.name}: its original view isn't the file before`);
    }
    return { ...row, on: { ...row.on, original: before } };
  });

/** A row whose newest view with Track Changes on is the file Track Changes off gives. */
const accepted = (
  name: string,
  doc: string,
  keys: Step[],
  file: string,
  skipOn?: Row['skipOn'],
): Row => ({ name, doc, keys, off: { file }, on: { newest: file }, ...(skipOn ? { skipOn } : {}) });

/** The base's split on a marker's line: its split decided without the insertion it's in. */
const SPLIT_IN_INSERTION = {
  decisions: 'the split in the insertion decided alone reads apart, as before #2088 (a follow-up)',
};

describe('Return at the start of a block in a container, then a letter (#2003)', () => {
  scriptRows(
    both(
      rejectedIsBefore([
        {
          name: "in an item's second paragraph",
          doc: '- a⏎⏎  ‸b',
          keys: ['Enter', { type: 'x' }],
          off: { file: '- a⏎⏎  xb' },
          on: { file: '- a⏎⏎  <ins>⏎⏎  x</ins>b', newest: '- a⏎⏎  xb' },
        },
        {
          name: "in a quote's second paragraph",
          doc: '> a⏎>⏎> ‸b',
          keys: ['Enter', { type: 'x' }],
          off: { file: '> a⏎>⏎> xb' },
          on: { file: '> a⏎>⏎> <ins>⏎>⏎> x</ins>b', newest: '> a⏎>⏎> xb' },
        },
        {
          name: 'in a heading under an item’s paragraph',
          doc: '- a⏎⏎  ## ‸H',
          keys: ['Enter', { type: 'x' }],
          off: { file: '- a⏎⏎  ## xH' },
          on: { file: '- a⏎⏎  ## <ins>x</ins>H', newest: '- a⏎⏎  ## xH' },
        },
        {
          name: 'in a quote in an item',
          doc: '- > a⏎  >⏎  > ‸b',
          keys: ['Enter', { type: 'x' }],
          off: { file: '- > a⏎  >⏎  > xb' },
          on: { file: '- > a⏎  >⏎  > <ins>⏎  >⏎  > x</ins>b', newest: '- > a⏎  >⏎  > xb' },
        },
        // Where no block of the container stands above, the lines go in after the syntax, as they
        // are, and the letter is written in the file's text, without them, and they are put back
        // above it: the take-back then leaves the letter's insertion, accepted the file Track Changes
        // off gives (#2003).
        {
          name: 'in a quote of one line',
          doc: '> ‸apples pears',
          keys: ['Enter', { type: 'x' }],
          off: { file: '> xapples pears', caret: '> ⏎>⏎> x‸apples pears' },
          on: {
            file: '> <ins>⏎>⏎> x</ins>apples pears',
            caret: '> ⏎>⏎> <ins>⏎>⏎> x‸</ins>apples pears',
            newest: '> xapples pears',
            original: '> apples pears',
          },
        },
        {
          name: "in a quote's first line in an item",
          doc: '- outer⏎  First.⏎⏎  > ‸apples pears⏎- after',
          keys: ['Enter', { type: 'x' }],
          off: { file: '- outer⏎  First.⏎⏎  > xapples pears⏎- after' },
          on: {
            file: '- outer⏎  First.⏎⏎  > <ins>⏎  >⏎  > x</ins>apples pears⏎- after',
            newest: '- outer⏎  First.⏎⏎  > xapples pears⏎- after',
            original: '- outer⏎  First.⏎⏎  > apples pears⏎- after',
          },
        },
        // In a list in a quote the Return is as it was: its lines in the open paragraph went into the
        // file untracked at a second Return (#2288's first look). The letter's write is the base's,
        // which rejects to the start (a follow-up of #2189).
        {
          name: 'in a paragraph in a list in a quote',
          doc: '> - outer⏎>   First.⏎>⏎>   ‸apples pears',
          keys: ['Enter', { type: 'x' }],
          off: { file: '> - outer⏎>   First.⏎>⏎>   xapples pears' },
          on: {
            file: '> - outer⏎>   First.⏎>⏎>   <sub apples>⏎>⏎>   x<split>⏎>⏎>   apples</sub> pears',
            original: '> - outer⏎>   First.⏎>⏎>   apples pears',
          },
        },

        // The empty paragraph's take-back takes the quote's own blank line with it, not the item's
        // (or the outer quote's) above it, which it left as `  >`, a change no mark holds (#2088's
        // review).
        {
          name: 'in a quote first in a task',
          doc: '- [ ] outer⏎⏎  > ‸apples⏎- [ ] after',
          keys: ['Enter', { type: 'x' }],
          off: { file: '- [ ] outer⏎⏎  > xapples⏎- [ ] after' },
          on: {
            file: '- [ ] outer⏎⏎  > <ins>⏎  >⏎  > x</ins>apples⏎- [ ] after',
            newest: '- [ ] outer⏎⏎  > xapples⏎- [ ] after',
            original: '- [ ] outer⏎⏎  > apples⏎- [ ] after',
          },
        },
        {
          name: 'in a quote in a quote, its first line',
          doc: '> outer⏎>⏎> > ‸apples',
          keys: ['Enter', { type: 'x' }],
          off: { file: '> outer⏎>⏎> > xapples' },
          on: {
            file: '> outer⏎>⏎> > <ins>⏎> >⏎> > x</ins>apples',
            newest: '> outer⏎>⏎> > xapples',
            original: '> outer⏎>⏎> > apples',
          },
        },
        {
          name: 'in a quote in an item in a quote, its first line',
          doc: '> - outer⏎>⏎>   > ‸apples',
          keys: ['Enter', { type: 'x' }],
          off: { file: '> - outer⏎>⏎>   > xapples' },
          on: {
            file: '> - outer⏎>⏎>   > <ins>⏎>   >⏎>   > x</ins>apples',
            newest: '> - outer⏎>⏎>   > xapples',
            original: '> - outer⏎>⏎>   > apples',
          },
        },
        {
          name: 'in a quote first in an item, Return alone: the file as it was',
          doc: '- outer⏎  First.⏎⏎  > ‸apples pears⏎- after',
          off: {
            file: '- outer⏎  First.⏎⏎  > apples pears⏎- after',
            caret: '- outer⏎  First.⏎⏎  > ⏎  >⏎  > ‸apples pears⏎- after',
          },
          on: {
            file: '- outer⏎  First.⏎⏎  > apples pears⏎- after',
            caret: '- outer⏎  First.⏎⏎  > ⏎  >⏎  > ‸apples pears⏎- after',
          },
        },
        {
          name: 'in a quote of one line, ⇧↩, then two letters',
          doc: '> ‸apples pears',
          keys: ['Shift-Enter', { type: 'x' }, { type: 'y' }],
          off: { file: '> xyapples pears' },
          on: { file: '> <ins>⏎>⏎> xy</ins>apples pears', newest: '> xyapples pears' },
        },
        {
          name: 'in a quote: the empty paragraph is open, out of the file, before the letter',
          doc: '> a⏎>⏎> ‸b',
          off: { file: '> a⏎>⏎> b', caret: '> a⏎>⏎> ⏎>⏎> ‸b' },
          on: { file: '> a⏎>⏎> b', caret: '> a⏎>⏎> ⏎>⏎> ‸b' },
        },
        // Mixed nesting and tabs (#2088's second look). Return in the text writes a split; a second
        // Return at the new block's start opens its paragraph after the syntax, and the letter is
        // written below it, never into the split above, which took the open lines into the file.
        accepted(
          'in a quote in an item in a quote: Return in the text, Return, then a letter',
          '> - outer⏎>   First.⏎>⏎>   > apples ‸pears⏎> - after',
          ['Enter', 'Enter', { type: 'x' }],
          '> - outer⏎>   First.⏎>⏎>   > apples ⏎>   >⏎>   > xpears⏎> - after',
        ),
        accepted(
          'in a quote in a quote in an item in a quote: Return, Return, then a letter',
          '> - > a⏎>   >⏎>   > apples ‸pears',
          ['Enter', 'Enter', { type: 'x' }],
          '> - > a⏎>   >⏎>   > apples ⏎>   >⏎>   > xpears',
        ),
        accepted(
          'in a quote after a tab: Return in the text, Return, then a letter',
          '>\tFirst.⏎>⏎>\tapples ‸pears',
          ['Enter', 'Enter', { type: 'x' }],
          '>\tFirst.⏎>⏎>\tapples ⏎>⏎>\txpears',
        ),
        accepted(
          'in a quote after a tab, first in an item: Return, Return, then a letter',
          '- outer⏎  First.⏎⏎  >\tapples ‸pears',
          ['Enter', 'Enter', { type: 'x' }],
          '- outer⏎  First.⏎⏎  >\tapples ⏎  >⏎  >\txpears',
        ),
        // On a marker's line, nothing takes the lines back: the Return writes a split, as it did.
        accepted(
          "in a quote on an item's marker line in a quote, then a letter",
          '> - > ‸apples pears',
          ['Enter', { type: 'x' }],
          '> - > ⏎>   >⏎>   > xapples pears',
          SPLIT_IN_INSERTION,
        ),
        accepted(
          "in a quote on an item's marker line in a quote, then Delete",
          '> - > ‸apples pears',
          ['Enter', 'Delete'],
          '> - > ⏎>   >⏎>   > pples pears',
        ),
        accepted(
          "in a quote on an item's marker line, then a letter",
          '- > ‸apples pears',
          ['Enter', { type: 'x' }],
          '- > ⏎  >⏎  > xapples pears',
          SPLIT_IN_INSERTION,
        ),
        // The letter taken back brings the open lines back: the next Backspace is written in the
        // file's text, without them (#2088's second look: they went into its old text).
        accepted(
          'in a quote of one line, a letter, then Backspace twice',
          '> ‸apples pears',
          ['Enter', { type: 'x' }, 'Backspace', 'Backspace'],
          'apples pears',
        ),
        accepted(
          'in a quote after a tab, a letter, then Backspace twice',
          '>\tFirst.⏎>⏎>\t‸apples pears',
          ['Enter', { type: 'x' }, 'Backspace', 'Backspace'],
          '>\tFirst.apples pears',
        ),
        accepted(
          "in a quote's first line in an item, a letter, then Backspace",
          '- outer⏎  First.⏎⏎  > ‸apples pears⏎- after',
          ['Enter', { type: 'x' }, 'Backspace'],
          '- outer⏎  First.⏎⏎  > apples pears⏎- after',
        ),
      ]),
    ),
  );
});

// Return (or ⇧↩), Return, then a letter in a paragraph in a list in a quote, Track Changes on: no
// line of the Returns stays in the file untracked, so rejecting every mark gives the file before
// (#2288's first look). Track Changes off writes an empty line there, as in an item (older).
describe('Return twice in a paragraph in a list in a quote, then a letter', () => {
  scriptRows(
    (
      [
        ['Enter', 'Enter', { type: 'x' }],
        ['Shift-Enter', 'Enter', { type: 'x' }],
      ] as Step[][]
    ).map((keys) => ({
      name: `> - a⏎>⏎>   ‸b, ${keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' ')}`,
      doc: '> - a⏎>⏎>   ‸b',
      keys,
      tc: true,
      expect: { original: '> - a⏎>⏎>   b' },
    })),
  );
});

// The same with Bo's comment at the paragraph's start, Track Changes off: refused, as before #2288,
// never an empty line written in the file (#2288's first look).
describe("Return twice in a paragraph in a list in a quote, Bo's comment at its start", () => {
  const doc =
    '> - Intro.⏎>⏎>   ‸<!--cmt bkp2-->app<!--/bkp2-->les pears⏎⏎<!-- redlines⏎version: 1⏎comments:⏎  bkp2:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎-->';
  for (const keys of [
    ['Enter', 'Enter', { type: 'x' }],
    ['Shift-Enter', 'Enter', { type: 'x' }],
  ] as Step[][])
    it(keys.map((key) => (typeof key === 'string' ? key : 'x')).join(' '), () => {
      const off = runScript({ name: doc, doc, keys, tc: false, expect: {} });
      expect(off.refusals.length).toBeGreaterThan(0);
      expect(off.file.split('\n\n<!-- redlines')[0]).toBe(
        '> - Intro.\n>\n>   x<!--cmt bkp2-->app<!--/bkp2-->les pears',
      );
    });
});
