// @vitest-environment happy-dom
// Pasting list items where the paste used to go in as text and leave a marker in an item,
// `- - Example` (#1876, build 24's Test Drive). One row per shape that gave it, each played
// through the editor's paste handler with Track Changes off and on, and held to the file's text,
// the tracked change and the suite's invariants; and no row leaves a marker that reads as text.
//
// The shapes: what a selection in Redlines copies (a marker with nothing after it, where the
// selection ends at the start of the next item's text), a marker typed with Track Changes on
// (the item is empty, with the closer of its insertion behind it), an empty item with white
// space after the caret, a caret at a line break inside an item's text, items indented with
// tabs, items that hold more than text, and lists from a web page and from Word (their HTML),
// into an empty item and at an item's start, middle and end, in bullet, numbered and task lists.
import { describe, expect, it } from 'vitest';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { accept, applyChanges, newestView, parse, reject } from '@redlines/format';
import {
  checkInvariants,
  invariantProblems,
  notation,
  runScript,
  settle,
  type Script,
  type Step,
} from './script.ts';

interface Row {
  name: string;
  doc: string;
  /** Keys before the paste. */
  keys?: Step[];
  /** The plain text on the clipboard, `⏎` a line break and `→` a tab. */
  paste: string;
  /** The HTML beside it, for a paste from a browser or Word. */
  html?: string;
  /** The file with the caret, Track Changes off. */
  off: string;
  /** The file with the caret, Track Changes on: the tracked change. */
  on: string;
  /** The newest view with Track Changes on, where it is not the file with Track Changes off. */
  newest?: string;
  /** Another person's marks in `doc`, by the handle given (`bo`). */
  others?: string;
  /** The list stays tight: no item of the newest view is read as paragraphs. */
  tight?: boolean;
}

const text = (notated: string) => notated.replaceAll('⏎', '\n').replaceAll('→', '\t');

/**
 * A list marker that reads as text in front of a pasted word (every pasted word here starts with
 * `pq`), or an item that holds nothing but a list: what `- - Example` reads as.
 */
const html = (markdown: string) =>
  micromark(markdown, {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });

/** The checkboxes a reader with GFM's task lists draws. */
const boxes = (markdown: string) => html(markdown).split('type="checkbox"').length - 1;

function markerAsText(markdown: string): string | null {
  const read = html(markdown);
  const marker = /(?:[-+*•]|\d+[.)])\s*(?:\[[ xX]\]\s*)?(?:<[^>]+>)*pq[a-z]/.exec(read);
  if (marker) return `a marker read as text: ${marker[0]}`;
  return /<li>\s*<[uo]l>/.test(read) ? 'an item that holds only a list' : null;
}

function shapes(rows: Row[]): void {
  for (const row of rows) {
    for (const tc of [false, true]) {
      it(`${row.name}, Track Changes ${tc ? 'on' : 'off'}`, () => {
        const result = runScript({
          name: row.name,
          doc: row.doc,
          keys: [
            ...(row.keys ?? []),
            { paste: text(row.paste), ...(row.html === undefined ? {} : { html: row.html }) },
          ],
          tc,
          expect: {},
          ...(row.others ? { others: row.others } : {}),
        });
        const newest = notation(newestView(result.file).text);
        expect(result.caret, 'the file, with the caret').toBe(tc ? row.on : row.off);
        if (tc) {
          expect(newest, 'the newest view').toBe(row.newest ?? row.off.replace('‸', ''));
        }
        expect(markerAsText(newestView(result.file).text), 'no marker as text').toBeNull();
        // The file read whole, its marks as HTML comments, as a reader with GFM's task lists reads
        // it: a box is a checkbox in it as in the newest view (format §3.3).
        const file = result.file.replace(/\n<!-- redlines[^]*$/, '\n');
        expect(boxes(file), 'the checkboxes of the file').toBe(boxes(newestView(result.file).text));
        if (row.tight) {
          expect(html(newestView(result.file).text), 'a tight list').not.toMatch(/<li>\s*<p>/);
        }
        checkInvariants(result);
      });
    }
  }
}

describe('a paste that ends or starts with an empty item, as a selection in Redlines copies', () => {
  shapes([
    {
      name: 'a marker with nothing after it at the end, into an empty item',
      doc: '- one⏎- ‸⏎',
      paste: '- pqa⏎- pqb⏎- ',
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'a bare marker at the end, at the end of an item',
      doc: '- one‸⏎- two⏎',
      paste: '- pqa⏎-',
      off: '- one⏎- pqa‸⏎- two⏎',
      on: '- one<ins><split>⏎- pqa‸</ins>⏎- two',
    },
    {
      name: 'the marker of a nested item at the end',
      doc: '- one⏎- ‸⏎',
      paste: '- pqa⏎  - ',
      off: '- one⏎- pqa‸⏎',
      on: '- one⏎- <ins>⏎  pqa‸</ins>',
    },
    {
      name: 'a marker with nothing after it at the start',
      doc: '- one⏎- ‸two⏎',
      paste: '- ⏎- pqa',
      off: '- one⏎- pqa‸⏎- two⏎',
      on: '- one⏎- <ins>⏎  pqa‸</ins><split>⏎- two',
    },
    {
      name: 'a number with nothing after it at the end, into an empty numbered item',
      doc: '1. one⏎2. ‸⏎',
      paste: '1. pqa⏎2. pqb⏎3. ',
      off: '1. one⏎2. pqa⏎3. pqb‸⏎',
      on: '1. one⏎2. <ins>⏎   pqa<split>⏎3. pqb‸</ins>',
    },
    {
      name: 'a checkbox with nothing after it at the end, into an empty task',
      doc: '- [ ] one⏎- [ ] ‸⏎',
      paste: '- [x] pqa⏎- [ ] pqb⏎- [ ] ',
      off: '- [ ] one⏎- [ ] pqa⏎- [ ] pqb‸⏎',
      on: '- [ ] one⏎- [ ] <ins>⏎  pqa<split>⏎- [ ] pqb‸</ins>',
    },
  ]);
});

describe('a paste into the item of a marker typed just before', () => {
  shapes([
    {
      name: 'a bullet typed in an empty document',
      doc: '‸',
      keys: [{ type: '-' }, { type: ' ' }],
      paste: '- pqa⏎- pqb',
      off: '- pqa⏎- pqb‸',
      on: '<ins>⏎⏎- pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'a bullet typed in a new paragraph, one item',
      doc: 'text‸⏎',
      keys: ['Enter', { type: '-' }, { type: ' ' }],
      paste: '- pqa',
      off: 'text⏎⏎- pqa‸⏎',
      on: 'text<ins><split>⏎⏎- pqa‸</ins>',
    },
    {
      name: 'a number typed in a new paragraph',
      doc: 'text‸⏎',
      keys: ['Enter', { type: '1' }, { type: '.' }, { type: ' ' }],
      paste: '- pqa⏎- pqb',
      off: 'text⏎⏎1. pqa⏎2. pqb‸⏎',
      on: 'text<ins><split>⏎⏎1. pqa<split>⏎2. pqb‸</ins>',
    },
    {
      name: 'the item Return made, after a word typed in it was taken back',
      doc: '- one‸⏎',
      keys: ['Enter', { type: 'x' }, 'Backspace'],
      paste: '- pqa⏎- pqb',
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one<ins><split>⏎- pqa<split>⏎- pqb‸</ins>',
    },
  ]);
});

describe('a paste into an empty item with the caret in front of its white space', () => {
  shapes([
    {
      name: 'a bullet',
      doc: '- one⏎- ‸  ⏎',
      paste: '- pqa⏎- pqb',
      off: '- one⏎-   pqa⏎-   pqb‸⏎',
      on: '- one⏎-   <ins>⏎    pqa<split>⏎-   pqb‸</ins>',
    },
    {
      name: 'a task, the caret right after its checkbox',
      doc: '- [ ] one⏎- [ ]‸ ⏎',
      paste: '- pqa',
      off: '- [ ] one⏎- [ ] pqa‸⏎',
      on: '- [ ] one⏎- [ ] <ins>⏎  pqa‸</ins>',
    },
  ]);
});

describe('a paste at a line break in the text of an item', () => {
  shapes([
    {
      name: 'at the end of a line the text goes on after',
      doc: '- one‸⏎  more of one⏎- two⏎',
      paste: '- pqa⏎- pqb',
      off: '- one⏎- pqa⏎- pqb‸⏎- more of one⏎- two⏎',
      on: '- one<sub ⏎  ><split>⏎- pqa<split>⏎- pqb</sub><split>⏎- ‸more of one⏎- two',
    },
    {
      name: 'at the start of a later line of the text',
      doc: '- one⏎  ‸more of one⏎- two⏎',
      paste: '- pqa',
      off: '- one⏎- pqa‸⏎- more of one⏎- two⏎',
      on: '- one<sub ⏎  ><split>⏎- pqa‸</sub><split>⏎- more of one⏎- two',
    },
    {
      name: 'in front of a hard line break',
      doc: '- one‸\\⏎  more of one⏎- two⏎',
      paste: '- pqa',
      off: '- one⏎- pqa‸⏎- more of one⏎- two⏎',
      on: '- one<sub \\⏎  ><split>⏎- pqa‸</sub><split>⏎- more of one⏎- two',
    },
    {
      name: 'in a numbered list',
      doc: '1. one‸⏎   more of one⏎2. two⏎',
      paste: '- pqa',
      off: '1. one⏎2. pqa‸⏎3. more of one⏎2. two⏎',
      on: '1. one<sub ⏎   ><split>⏎2. pqa‸</sub><split>⏎3. more of one⏎2. two',
    },
    {
      name: 'in a quote',
      doc: '> - one‸⏎>   more of one⏎',
      paste: '- pqa',
      off: '> - one⏎> - pqa‸⏎> - more of one⏎',
      on: '> - one<sub ⏎>   ><split>⏎> - pqa‸</sub><split>⏎> - more of one',
    },
  ]);
});

describe('a paste of items indented with tabs', () => {
  shapes([
    {
      name: 'a tab in front of every item',
      doc: '- one⏎- ‸⏎',
      paste: '→- pqa⏎→- pqb',
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'two tabs, and a nested item a tab deeper',
      doc: '- one‸⏎',
      paste: '→→- pqa⏎→→→- pqb',
      off: '- one⏎- pqa⏎  - pqb‸⏎',
      on: '- one<ins><split>⏎- pqa<split>⏎  - pqb‸</ins>',
    },
  ]);
});

describe('a paste of items that hold more than text', () => {
  shapes([
    {
      name: 'a second paragraph, into an empty item',
      doc: '- one⏎- ‸⏎',
      paste: '- pqa⏎⏎  pqb⏎- pqc',
      off: '- one⏎- pqa⏎⏎  pqb⏎- pqc‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎⏎  pqb<split>⏎- pqc‸</ins>',
    },
    {
      name: 'a second paragraph, at the end of an item',
      doc: '- one‸⏎- two⏎',
      paste: '- pqa⏎⏎  pqb',
      off: '- one⏎- pqa⏎⏎  pqb‸⏎- two⏎',
      on: '- one<ins><split>⏎- pqa<split>⏎⏎  pqb‸</ins>⏎- two',
    },
    {
      name: 'a second paragraph, at the start of an item',
      doc: '- one⏎- ‸two⏎',
      paste: '- pqa⏎⏎  pqb',
      off: '- one⏎- pqa⏎⏎  pqb‸⏎- two⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎⏎  pqb</ins><split>⏎- ‸two',
    },
    {
      name: 'a second paragraph, in the middle of an item',
      doc: '- one⏎- t‸wo⏎',
      paste: '- pqa⏎⏎  pqb',
      off: '- one⏎- t⏎- pqa⏎⏎  pqb‸⏎- wo⏎',
      on: '- one⏎- t<ins><split>⏎- pqa<split>⏎⏎  pqb</ins><split>⏎- ‸wo',
    },
    {
      name: 'a second paragraph under a number, into a bullet list in a quote',
      doc: '> - one‸⏎',
      paste: '1. pqa⏎⏎   pqb',
      off: '> - one⏎> - pqa⏎>⏎>   pqb‸⏎',
      on: '> - one<ins><split>⏎> - pqa<split>⏎>⏎>   pqb‸</ins>',
    },
    {
      name: 'a quote and a nested list',
      doc: '- one‸⏎',
      paste: '- pqa⏎  > pqb⏎  - pqc',
      off: '- one⏎- pqa⏎  > pqb⏎  - pqc‸⏎',
      on: '- one<ins><split>⏎- pqa<split>⏎  > pqb<split>⏎  - pqc‸</ins>',
    },
    {
      name: 'a task with a second paragraph',
      doc: '- [ ] one‸⏎',
      paste: '- [x] pqa⏎⏎  pqb',
      off: '- [ ] one⏎- [x] pqa⏎⏎  pqb‸⏎',
      on: '- [ ] one<ins><split>⏎- [x] pqa<split>⏎⏎  pqb‸</ins>',
    },
  ]);
});

describe('items pasted without a checkbox into a list of tasks are tasks not done', () => {
  shapes([
    {
      name: 'at the end of a task',
      doc: '- [x] one‸⏎- [ ] two⏎',
      paste: '- pqa⏎- pqb',
      off: '- [x] one⏎- [ ] pqa⏎- [ ] pqb‸⏎- [ ] two⏎',
      on: '- [x] one<ins><split>⏎- [ ] pqa<split>⏎- [ ] pqb‸</ins>⏎- [ ] two',
    },
    {
      name: 'at the start of a task',
      doc: '- [ ] one⏎- [x] ‸two⏎',
      paste: '- pqa⏎- pqb',
      off: '- [ ] one⏎- [x] pqa⏎- [ ] pqb‸⏎- [x] two⏎',
      on: '- [ ] one⏎- [x] <ins>⏎  pqa<split>⏎- [ ] pqb</ins><split>⏎- [x] ‸two',
    },
    {
      name: 'in the middle of a task',
      doc: '- [x] o‸ne⏎',
      paste: '1. pqa',
      off: '- [x] o⏎- [ ] pqa‸⏎- [ ] ne⏎',
      on: '- [x] o<ins><split>⏎- [ ] pqa‸</ins><split>⏎- [ ] ne',
    },
    {
      name: 'into an empty task, with a task that is done among them',
      doc: '- [ ] one⏎- [ ] ‸⏎',
      paste: '- pqa⏎- [x] pqb⏎- pqc',
      off: '- [ ] one⏎- [ ] pqa⏎- [x] pqb⏎- [ ] pqc‸⏎',
      on: '- [ ] one⏎- [ ] <ins>⏎  pqa<split>⏎- [x] pqb<split>⏎- [ ] pqc‸</ins>',
    },
  ]);
});

describe('a paste of an item at the end of a heading in an item', () => {
  shapes([
    {
      name: 'after the heading',
      doc: '- # head‸⏎- two⏎',
      paste: '- pqa',
      off: '- # head⏎- pqa‸⏎- two⏎',
      on: '- # head<ins><split>⏎- pqa‸</ins>⏎- two',
    },
  ]);
});

// What a browser puts on the clipboard for a selection of a page's list: the list as HTML, and
// its text without the bullets. The paste is read from the HTML.
const page = (body: string) => `<meta charset='utf-8'>${body}`;

// Word's HTML for a list: paragraphs with `mso-list`, each with its marker in a span to ignore
// (written by hand in the form Word for Mac gives it, as in clipboard/paste-html.test.ts).
const wordPage = (body: string) =>
  [
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`,
    `<head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Word.Document><meta name=Generator content="Microsoft Word 15"></head>`,
    `<body lang=EN-US style='tab-interval:.5in;word-wrap:break-word'><!--StartFragment-->${body}<!--EndFragment--></body></html>`,
  ].join('\n');
const wordBullet = `<![if !supportLists]><span style='font-family:Symbol;mso-fareast-font-family:Symbol;mso-bidi-font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>`;
const wordNumber = (label: string) =>
  `<!--[if !supportLists]--><span style='mso-fareast-font-family:Calibri'><span style='mso-list:Ignore'>${label}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><!--[endif]-->`;
const wordItem = (cls: string, list: string, marker: string, words: string) =>
  `<p class=${cls} style='margin-left:.5in;text-indent:-.25in;mso-list:${list} level1 lfo1'>${marker}${words}<o:p></o:p></p>`;
const wordBullets = wordPage(
  wordItem('MsoListParagraphCxSpFirst', 'l0', wordBullet, 'pqa') +
    wordItem('MsoListParagraphCxSpLast', 'l0', wordBullet, 'pqb'),
);
const wordNumbers = wordPage(
  wordItem('MsoListParagraphCxSpFirst', 'l1', wordNumber('1.'), 'pqa') +
    wordItem('MsoListParagraphCxSpLast', 'l1', wordNumber('2.'), 'pqb'),
);

describe('a list from a web page', () => {
  shapes([
    {
      name: 'into an empty item',
      doc: '- one⏎- ‸⏎',
      paste: 'pqa⏎pqb',
      html: page('<ul><li>pqa</li><li>pqb</li></ul>'),
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'with an empty item at its end, where the selection stopped',
      doc: '- one⏎- ‸⏎',
      paste: 'pqa⏎pqb⏎',
      html: page('<ul><li>pqa</li><li>pqb</li><li><br></li></ul>'),
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'one item, at the start of an item',
      doc: '- one⏎- ‸two⏎',
      paste: 'pqa',
      html: page('<ul><li>pqa</li></ul>'),
      off: '- one⏎- pqa‸⏎- two⏎',
      on: '- one⏎- <ins>⏎  pqa‸</ins><split>⏎- two',
    },
    {
      name: 'in the middle of an item',
      doc: '- one⏎- t‸wo⏎',
      paste: 'pqa⏎pqb',
      html: page('<ul><li>pqa</li><li>pqb</li></ul>'),
      off: '- one⏎- t⏎- pqa⏎- pqb‸⏎- wo⏎',
      on: '- one⏎- t<ins><split>⏎- pqa<split>⏎- pqb</ins><split>⏎- ‸wo',
    },
    {
      name: 'at the end of an item, its items in paragraphs',
      doc: '- one‸⏎- two⏎',
      paste: 'pqa⏎⏎pqb',
      html: page('<ul><li><p>pqa</p></li><li><p>pqb</p></li></ul>'),
      off: '- one⏎- pqa⏎- pqb‸⏎- two⏎',
      on: '- one<ins><split>⏎- pqa<split>⏎- pqb‸</ins>⏎- two',
    },
    {
      name: 'a numbered list into an empty numbered item',
      doc: '1. one⏎2. ‸⏎',
      paste: 'pqa⏎pqb',
      html: page('<ol><li>pqa</li><li>pqb</li></ol>'),
      off: '1. one⏎2. pqa⏎3. pqb‸⏎',
      on: '1. one⏎2. <ins>⏎   pqa<split>⏎3. pqb‸</ins>',
    },
    {
      name: 'a numbered list into an empty task',
      doc: '- [ ] one⏎- [ ] ‸⏎',
      paste: 'pqa⏎pqb',
      html: page('<ol><li>pqa</li><li>pqb</li></ol>'),
      off: '- [ ] one⏎- [ ] pqa⏎- [ ] pqb‸⏎',
      on: '- [ ] one⏎- [ ] <ins>⏎  pqa<split>⏎- [ ] pqb‸</ins>',
    },
    {
      name: 'into the item of a bullet typed just before',
      doc: 'text‸⏎',
      keys: ['Enter', { type: '-' }, { type: ' ' }],
      paste: 'pqa⏎pqb',
      html: page('<ul><li>pqa</li><li>pqb</li></ul>'),
      off: 'text⏎⏎- pqa⏎- pqb‸⏎',
      on: 'text<ins><split>⏎⏎- pqa<split>⏎- pqb‸</ins>',
    },
  ]);
});

describe('a list from Word', () => {
  shapes([
    {
      name: 'bullets into an empty item',
      doc: '- one⏎- ‸⏎',
      paste: '•→pqa⏎•→pqb',
      html: wordBullets,
      off: '- one⏎- pqa⏎- pqb‸⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>',
    },
    {
      name: 'bullets at the start of an item',
      doc: '- one⏎- ‸two⏎',
      paste: '•→pqa⏎•→pqb',
      html: wordBullets,
      off: '- one⏎- pqa⏎- pqb‸⏎- two⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb</ins><split>⏎- ‸two',
    },
    {
      name: 'bullets in the middle of a numbered item',
      doc: '1. one⏎2. t‸wo⏎',
      paste: '•→pqa⏎•→pqb',
      html: wordBullets,
      off: '1. one⏎2. t⏎3. pqa⏎4. pqb‸⏎5. wo⏎',
      on: '1. one⏎2. t<ins><split>⏎3. pqa<split>⏎4. pqb</ins><split>⏎5. ‸wo',
    },
    {
      name: 'numbers at the end of a task',
      doc: '- [ ] one‸⏎- [x] two⏎',
      paste: '1.→pqa⏎2.→pqb',
      html: wordNumbers,
      off: '- [ ] one⏎- [ ] pqa⏎- [ ] pqb‸⏎- [x] two⏎',
      on: '- [ ] one<ins><split>⏎- [ ] pqa<split>⏎- [ ] pqb‸</ins>⏎- [x] two',
    },
    {
      name: 'numbers into the item of a number typed just before',
      doc: 'text‸⏎',
      keys: ['Enter', { type: '1' }, { type: '.' }, { type: ' ' }],
      paste: '1.→pqa⏎2.→pqb',
      html: wordNumbers,
      off: 'text⏎⏎1. pqa⏎2. pqb‸⏎',
      on: 'text<ins><split>⏎⏎1. pqa<split>⏎2. pqb‸</ins>',
    },
  ]);
});

// The caret at every place of lists with line breaks, later paragraphs and quotes, with the pastes
// above that are read as items now: whatever the paste writes reads as its newest view and agrees
// in every order of decisions (the suite's invariants), with Track Changes on and off.
describe('a list and what follows it in the paste: the items are items, and what follows goes after the list, which stays tight', () => {
  shapes([
    {
      name: 'into an empty item between two others',
      doc: '- one⏎- ‸⏎- three⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎- pqa⏎- pqb‸⏎- three⏎⏎pqc⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>⏎- three<ins><split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: 'at the end of an item',
      doc: '- one⏎- two‸⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎- two⏎- pqa⏎- pqb‸⏎⏎pqc⏎',
      on: '- one⏎- two<ins><split>⏎- pqa<split>⏎- pqb‸<split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: 'at the start of an item',
      doc: '- one⏎- ‸two⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎- pqa⏎- pqb‸⏎- two⏎⏎pqc⏎',
      on: '- one⏎- <ins>⏎  pqa<split>⏎- pqb</ins><split>⏎- ‸two<ins><split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: "in the middle of an item's text",
      doc: '- one⏎- t‸wo⏎- three⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎- t⏎- pqa⏎- pqb‸⏎- wo⏎- three⏎⏎pqc⏎',
      on: '- one⏎- t<ins><split>⏎- pqa<split>⏎- pqb</ins><split>⏎- ‸wo⏎- three<ins><split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: 'into a numbered list',
      doc: '1. one⏎2. ‸⏎3. three⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '1. one⏎2. pqa⏎3. pqb‸⏎3. three⏎⏎pqc⏎',
      on: '1. one⏎2. <ins>⏎   pqa<split>⏎3. pqb‸</ins>⏎3. three<ins><split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: 'into an empty task',
      doc: '- [ ] one⏎- [ ] ‸⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- [ ] one⏎- [ ] pqa⏎- [ ] pqb‸⏎⏎pqc⏎',
      on: '- [ ] one⏎- [ ] <ins>⏎  pqa<split>⏎- [ ] pqb‸<split>⏎⏎pqc</ins>',
      tight: true,
    },
    {
      name: 'into an item in a quote',
      doc: '> - one⏎> - ‸⏎> - three⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '> - one⏎> - pqa⏎> - pqb‸⏎> - three⏎>⏎> pqc⏎',
      on: '> - one⏎> - <ins>⏎>   pqa<split>⏎> - pqb‸</ins>⏎> - three<ins><split>⏎>⏎> pqc</ins>',
      tight: true,
    },
    {
      name: 'into a nested item',
      doc: '- one⏎  - ‸⏎- three⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎  - pqa⏎  - pqb‸⏎- three⏎⏎pqc⏎',
      on: '- one<sub ⏎  - ><split>⏎  - pqa<split>⏎  - pqb‸</sub>⏎- three<ins><split>⏎⏎pqc</ins>',
      tight: true,
    },
  ]);
});

describe('a list, a heading and more bullets after it', () => {
  shapes([
    {
      name: 'into an empty item between two others',
      doc: '- one⏎- ‸⏎- three⏎',
      paste: '- pqa⏎⏎## pqb⏎⏎- pqc',
      off: '- one⏎- pqa‸⏎- three⏎⏎## pqb⏎⏎- pqc⏎',
      on: '- one⏎- <ins>⏎  pqa‸</ins>⏎- three<ins><split>⏎⏎## pqb<split>⏎⏎- pqc</ins>',
    },
    {
      name: 'at the end of an item',
      doc: '- one⏎- two‸⏎',
      paste: '- pqa⏎⏎## pqb⏎⏎- pqc',
      off: '- one⏎- two⏎- pqa‸⏎⏎## pqb⏎⏎- pqc⏎',
      on: '- one⏎- two<ins><split>⏎- pqa‸<split>⏎⏎## pqb<split>⏎⏎- pqc</ins>',
    },
  ]);
});

describe('an item that holds code where it has no fine form: the list is replaced, with the items as items', () => {
  shapes([
    {
      name: 'into an empty item between two others',
      doc: '- one⏎- ‸⏎- three⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- one⏎- pqa⏎  ```⏎  pqb⏎  ```‸⏎- three⏎',
      on: '<sub - one⏎- ⏎- three>⏎- one⏎- pqa⏎  ```⏎  pqb⏎  ```‸⏎- three</sub>',
    },
    {
      name: 'at the start of an item',
      doc: '- one⏎- ‸two⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- one⏎- pqa⏎  ```⏎  pqb⏎  ```‸⏎- two⏎',
      on: '- one⏎- <sub two>⏎  pqa⏎  ```⏎  pqb⏎  ```‸⏎- two</sub>',
    },
    {
      name: "in the middle of an item's text",
      doc: '- one⏎- t‸wo⏎- three⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- one⏎- t⏎- pqa⏎  ```⏎  pqb⏎  ```‸⏎- wo⏎- three⏎',
      on: '- one⏎- <sub two>⏎  t⏎- pqa⏎  ```⏎  pqb⏎  ```‸⏎- wo</sub>⏎- three',
    },
  ]);
});

// In a list of tasks the items are items too. Where they have no fine form (an item that holds
// code), the list is replaced: a replacement of the task's text would stand between its bullet
// and its box, which a reader then takes for text (#2043).
describe('a list of tasks: the items are items', () => {
  shapes([
    {
      name: 'an item with code at the end of a task',
      doc: '- [ ] one⏎- [x] two‸⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- [ ] one⏎- [x] two⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎',
      on: '<sub - [ ] one⏎- [x] two>⏎- [ ] one⏎- [x] two⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎</sub>',
      // The closer's line after the fence, after the list, is blank in the newest view.
      newest: '- [ ] one⏎- [x] two⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```⏎⏎',
    },
    {
      name: 'an item with code into an empty task',
      doc: '- [ ] one⏎- [ ] ‸⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- [ ] one⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎',
      on: '<sub - [ ] one⏎- [ ] >⏎- [ ] one⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎</sub>',
      newest: '- [ ] one⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```⏎⏎',
    },
    {
      name: 'an item with code into an empty task between two others',
      doc: '- [ ] one⏎- [ ] ‸⏎- [ ] three⏎',
      paste: '- pqa⏎⏎  ```⏎  pqb⏎  ```',
      off: '- [ ] one⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎- [ ] three⏎',
      on: '<sub - [ ] one⏎- [ ] ⏎- [ ] three>⏎- [ ] one⏎- [ ] pqa⏎  ```⏎  pqb⏎  ```‸⏎- [ ] three</sub>',
    },
    {
      name: 'a list and then code at the end of a task',
      doc: '- [ ] one⏎- [x] two‸⏎',
      paste: '- pqa⏎⏎```⏎pqb⏎```',
      off: '- [ ] one⏎- [x] two⏎- [ ] pqa‸⏎⏎```⏎pqb⏎```⏎',
      on: '- [ ] one⏎- [x] two<ins><split>⏎- [ ] pqa‸<split>⏎⏎```⏎pqb⏎```⏎</ins>',
      newest: '- [ ] one⏎- [x] two⏎- [ ] pqa⏎⏎```⏎pqb⏎```⏎⏎',
    },
    {
      name: 'nested items and a sentence at the end of a task',
      doc: '- [ ] one⏎- [x] two‸⏎',
      paste: '- pqa⏎  - pqb⏎⏎pqc',
      off: '- [ ] one⏎- [x] two⏎- [ ] pqa⏎  - pqb‸⏎⏎pqc⏎',
      on: '- [ ] one⏎- [x] two<ins><split>⏎- [ ] pqa<split>⏎  - pqb‸<split>⏎⏎pqc</ins>',
      tight: true,
    },
  ]);
});

// Tasks pasted into an item that has no box: the box is new, and a box inside an insertion, behind
// its opener, is read as text (format §3.3). The list is replaced, with the boxes in it (#2043).
describe('tasks pasted into a bullet: the boxes are checkboxes in the file too', () => {
  shapes([
    {
      name: 'into an empty item between two others',
      doc: '- one⏎- ‸⏎- three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎- [ ] pqa⏎- [x] pqb‸⏎- three⏎',
      on: '<sub - one⏎- ⏎- three>⏎- one⏎- [ ] pqa⏎- [x] pqb‸⏎- three</sub>',
    },
    // At an item's start, the paste is written as at the end of the item before: an insertion
    // there, which leaves the item and the rest of the list as they are.
    {
      name: 'at the start of an item',
      doc: '- one⏎- ‸two⏎- three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎- [ ] pqa⏎- [x] pqb‸⏎- two⏎- three⏎',
      on: '- one<ins><split>⏎- [ ] pqa<split>⏎- [x] pqb‸</ins>⏎- two⏎- three',
    },
    {
      name: 'at the start of the last item',
      doc: '- one⏎- two⏎- ‸three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎- two⏎- [ ] pqa⏎- [x] pqb‸⏎- three⏎',
      on: '- one⏎- two<ins><split>⏎- [ ] pqa<split>⏎- [x] pqb‸</ins>⏎- three',
    },
    {
      name: 'at the start of a nested item',
      doc: '- one⏎  - pqd⏎  - ‸pqf⏎- three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎  - pqd⏎  - [ ] pqa⏎  - [x] pqb‸⏎  - pqf⏎- three⏎',
      on: '- one⏎  - pqd<ins><split>⏎  - [ ] pqa<split>⏎  - [x] pqb‸</ins>⏎  - pqf⏎- three',
    },
    {
      name: 'at the start of an item after one with items nested in it',
      doc: '- one⏎  - pqd⏎- ‸two⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎  - pqd⏎- [ ] pqa⏎- [x] pqb‸⏎- two⏎',
      on: '- one⏎  - pqd<ins><split>⏎- [ ] pqa<split>⏎- [x] pqb‸</ins>⏎- two',
    },
    {
      name: 'at the start of a numbered item',
      doc: '1. one⏎2. ‸two⏎3. three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '1. one⏎2. [ ] pqa⏎3. [x] pqb‸⏎2. two⏎3. three⏎',
      on: '1. one<ins><split>⏎2. [ ] pqa<split>⏎3. [x] pqb‸</ins>⏎2. two⏎3. three',
    },
    {
      name: 'at the start of an item in a quote',
      doc: '> - one⏎> - ‸two⏎> - three⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '> - one⏎> - [ ] pqa⏎> - [x] pqb‸⏎> - two⏎> - three⏎',
      on: '> - one<ins><split>⏎> - [ ] pqa<split>⏎> - [x] pqb‸</ins>⏎> - two⏎> - three',
    },
    // The first item has no item before it: the list is replaced, as on an empty item.
    {
      name: 'at the start of the first item',
      doc: '- ‸one⏎- two⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- [ ] pqa⏎- [x] pqb‸⏎- one⏎- two⏎',
      on: '<sub - one⏎- two>⏎- [ ] pqa⏎- [x] pqb‸⏎- one⏎- two</sub>',
    },
    {
      name: 'into the empty last item',
      doc: '- one⏎- ‸⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '- one⏎- [ ] pqa⏎- [x] pqb‸⏎',
      on: '<sub - one⏎- >⏎- one⏎- [ ] pqa⏎- [x] pqb‸</sub>',
    },
    {
      name: 'into an empty item in a quote',
      doc: '> - one⏎> - ‸⏎',
      paste: '- [ ] pqa⏎- [x] pqb',
      off: '> - one⏎> - [ ] pqa⏎> - [x] pqb‸⏎',
      on: '> <sub - one⏎> - >⏎>⏎> - one⏎> - [ ] pqa⏎> - [x] pqb‸</sub>',
    },
  ]);
});

describe("nested items and a sentence beside another person's mark: items, never text", () => {
  shapes([
    {
      name: 'after his insertion at the end of an item',
      doc: '- one⏎- two<ins>bob</ins>‸⏎',
      others: 'bo',
      paste: '- pqa⏎  - pqb⏎⏎pqc',
      off: '- one⏎- two<ins>bob</ins>⏎- pqa⏎  - pqb‸⏎⏎pqc',
      on: '- one⏎- two<ins>bob</ins><ins><split>⏎- pqa<split>⏎  - pqb‸<split>⏎⏎pqc</ins>',
      newest: '- one⏎- twobob⏎- pqa⏎  - pqb⏎⏎pqc⏎',
      tight: true,
    },
    {
      name: 'into an empty item after his deleted item',
      doc: '- one<del ⏎- zz>⏎- ‸⏎',
      others: 'bo',
      paste: '- pqa⏎  - pqb⏎⏎pqc',
      off: '- one<del ⏎- zz>⏎- pqa⏎  - pqb‸⏎⏎pqc',
      on: '- one<del ⏎- zz>⏎- <ins>⏎  pqa<split>⏎  - pqb‸<split>⏎⏎pqc</ins>',
      newest: '- one⏎- pqa⏎  - pqb⏎⏎pqc⏎',
      tight: true,
    },
    {
      name: 'at the end of an item he inserted',
      doc: '- one<ins><split>⏎- bob‸</ins>⏎- three⏎',
      others: 'bo',
      paste: '- pqa⏎  - pqb⏎⏎pqc',
      off: '- one<ins><split>⏎- bob</ins>⏎- pqa⏎  - pqb‸⏎- three⏎⏎pqc',
      on: '- one<ins><split>⏎- bob</ins><ins><split>⏎- pqa<split>⏎  - pqb‸</ins>⏎- three<ins><split>⏎⏎pqc</ins>',
      newest: '- one⏎- bob⏎- pqa⏎  - pqb⏎- three⏎⏎pqc⏎',
      tight: true,
    },
    {
      name: 'into an empty item, his insertion starting the item above',
      doc: '- <ins>bob</ins>one⏎- ‸⏎- three⏎',
      others: 'bo',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      // (His opener, in the older form, gets its line: format §3.3, #1974.)
      off: '- <ins>⏎  bob</ins>one⏎- pqa⏎- pqb‸⏎- three⏎⏎pqc',
      on: '- <ins>⏎  bob</ins>one⏎- <ins>⏎  pqa<split>⏎- pqb‸</ins>⏎- three<ins><split>⏎⏎pqc</ins>',
      newest: '- bobone⏎- pqa⏎- pqb⏎- three⏎⏎pqc⏎',
      tight: true,
    },
    {
      name: 'a list and then code in front of his insertion',
      doc: '- one⏎- ‸<ins>bob</ins>⏎',
      others: 'bo',
      paste: '- pqa⏎⏎```⏎pqb⏎```',
      off: '- one⏎- pqa⏎- ‸<ins>bob</ins>⏎⏎```⏎pqb⏎```',
      on: '- one⏎- <ins>⏎  pqa</ins><split>⏎- ‸<ins>bob</ins><ins><split>⏎⏎```⏎pqb⏎```⏎</ins>',
      newest: '- one⏎- pqa⏎- bob⏎⏎```⏎pqb⏎```⏎⏎',
      tight: true,
    },
  ]);
});

describe('what follows the list in a quote: after the list, in the quote', () => {
  shapes([
    {
      name: 'a sentence, with a paragraph after the quote',
      doc: '> - one⏎> - ‸⏎> - three⏎⏎after⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '> - one⏎> - pqa⏎> - pqb‸⏎> - three⏎>⏎> pqc⏎⏎after⏎',
      on: '> - one⏎> - <ins>⏎>   pqa<split>⏎> - pqb‸</ins>⏎> - three<ins><split>⏎>⏎> pqc</ins>⏎⏎after',
      tight: true,
    },
  ]);
});

describe('a paste right behind a code span in an item: text again, not code', () => {
  shapes([
    {
      name: 'in the middle of the item',
      doc: '- one⏎- `co`‸ *em*⏎',
      paste: '- pqa⏎- pqb',
      off: '- one⏎- `co`⏎- pqa⏎- pqb‸⏎-  *em*⏎',
      on: '- one⏎- `co`<ins><split>⏎- pqa<split>⏎- pqb</ins><split>⏎- ‸ *em*',
    },
    {
      name: 'at the end of the item',
      doc: '- one⏎- `co`‸⏎',
      paste: '- pqa⏎- pqb⏎⏎pqc',
      off: '- one⏎- `co`⏎- pqa⏎- pqb‸⏎⏎pqc⏎',
      on: '- one⏎- `co`<ins><split>⏎- pqa<split>⏎- pqb‸<split>⏎⏎pqc</ins>',
    },
  ]);
});

describe('the new shapes at every caret of a list', () => {
  const docs = [
    '- one⏎- ⏎- three⏎',
    '- one⏎  more⏎- two⏎',
    '1. on\\⏎   mo⏎⏎   tw⏎2. th⏎',
    '> - [ ] on⏎>   mo⏎',
  ];
  const pastes = [
    '- pqa⏎⏎  pqb',
    '- pqa⏎- ',
    '→- pqa⏎→- pqb',
    '- pqa⏎  > pqb⏎- pqc',
    // A list and the sentence after it, and an item that holds code (the review of #1876's change).
    '- pqa⏎- pqb⏎⏎pqc',
    '- pqa⏎⏎  ```⏎  pqb⏎  ```',
  ];
  for (const doc of docs) {
    for (const tc of [false, true]) {
      it(`${doc}, Track Changes ${tc ? 'on' : 'off'}`, async () => {
        const failures: string[] = [];
        for (let at = 0; at <= doc.length; at++) {
          if (doc[at - 1] === '⏎' && doc[at] === '⏎') continue;
          if (doc[at - 1] === '\\' && doc[at] === '\\') continue;
          // See `settle`: the editors of the scripts before are released only as the loop turns.
          await settle();
          for (const paste of pastes) {
            const name = `${doc.slice(0, at)}‸${doc.slice(at)} <- ${paste} ${tc ? 'on' : 'off'}`;
            const script: Script = {
              name,
              doc: `${doc.slice(0, at)}‸${doc.slice(at)}`,
              keys: [{ paste: text(paste) }],
              tc,
              expect: {},
            };
            const result = runScript(script);
            try {
              checkInvariants(result);
            } catch (error) {
              // A place where the paste goes in as text, as before (inside the syntax of an item,
              // in a block that is no text), and plain text pasted there is refused or breaks
              // an invariant too: that is the text's, not the list paste's.
              const as = runScript({ ...script, keys: [{ paste: text(paste), plain: true }] });
              const asText = as.file === result.file;
              if (asText && as.refusals.length > 0) continue;
              if (asText && Object.values(invariantProblems(as)).some((f) => f.length > 0)) {
                continue;
              }
              failures.push(`${name}: ${(error as Error).message.split('\n')[0]}`);
            }
          }
        }
        expect(failures).toEqual([]);
      }, 60_000);
    }
  }
});

// #2132's review: tasks pasted at the start of an item in a long list were written as one
// replacement of the whole list, which doubled the file and took in another person's insertion
// far from the caret. Written after the item before, the change is a few bytes, and his insertion
// stays a change of its own, decided alone.
describe('tasks at the start of an item in a long list: a narrow insertion', () => {
  const lists: [string, (i: number) => string][] = [
    ['bullets', () => '- '],
    ['numbers', (i) => `${i + 1}. `],
    ['bullets in a quote', () => '> - '],
  ];
  it.each(lists)(
    '300 %s, his insertion 149 items away',
    (_, marker) => {
      const lines = Array.from({ length: 300 }, (_, i) => `${marker(i)}pq${i + 2}`);
      lines[0] = `${marker(0)}pq2<ins>bob</ins>`;
      lines[149] = `${marker(149)}‸pq151`;
      const result = runScript({
        name: '300 items',
        doc: `${lines.join('⏎')}⏎`,
        keys: [{ paste: text('- [ ] pqa⏎- [x] pqb') }],
        tc: true,
        expect: {},
        others: 'bo',
      });
      const off = runScript({
        name: '300 items, Track Changes off',
        doc: `${lines.join('⏎')}⏎`,
        keys: [{ paste: text('- [ ] pqa⏎- [x] pqb') }],
        tc: false,
        expect: {},
        others: 'bo',
      });
      const body = (file: string) => file.replace(/\n<!-- redlines[^]*$/, '\n');
      const his = parse(result.start).marks.map((mark) => mark.id);
      expect(his).toHaveLength(1);
      const marks = parse(result.file).marks;
      // His insertion is still a mark of its own, with its id.
      expect(marks.filter((mark) => mark.id === his[0]).map((mark) => mark.kind)).toEqual(['ins']);
      // The paste's change is small: the two items and its marks, nowhere near the list's size.
      expect(body(result.file).length - body(result.start).length).toBeLessThan(200);
      const ours = [...new Set(marks.map((mark) => mark.id))].filter((id) => id !== his[0]);
      expect(ours.length).toBeGreaterThan(0);
      const decide = (how: typeof accept) =>
        ours.reduce(
          (file, id) =>
            parse(file).marks.some((mark) => mark.id === id)
              ? applyChanges(file, how(file, id))
              : file,
          result.file,
        );
      // Rejected: the text as it was, byte for byte (the ledger keeps Ada among its people).
      expect(body(decide(reject))).toBe(body(result.start));
      // Accepted: the file Track Changes off makes, his insertion still pending in it.
      const accepted = decide(accept);
      expect(body(accepted)).toBe(body(off.file));
      expect(parse(accepted).marks.map((mark) => mark.id)).toEqual(his);
    },
    60_000,
  );
});
