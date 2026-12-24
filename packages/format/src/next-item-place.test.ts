// A letter typed in fenced code that starts an item of a tight list, with another person's pending
// change in the next item (#2311). The code's replacement has no line of its own for its closer
// there (a line would loosen the list), so it widens to the whole list, with Bo's change in its old
// text. A closer placed after the next item's first word instead (#2440) was sound for the first
// key, but made the next item straddle the replacement: deleting that item's first word, or moving,
// indenting or numbering it, then folded the replacement into the later change's old text (#2311's
// comment, the later edits in `next-item-later-edits.test.ts`). The whole-list write stays: these
// rows hold it, sound in every order, for every shape that place would have taken.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { EditError } from './errors.ts';
import { readAs } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, everyOrder, exactly, file, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const BO = '<!--ins k3x9-->q<!--/k3x9-->';
const CODE = (marker: string, indent: string) =>
  `${marker}\`\`\`\n${indent}let a = 1;\n${indent}\`\`\``;

/** [name, body, the next item's line start that the closer would have followed] */
const PLACED: [string, string, string][] = [
  ['the issue: a closed fence', `${CODE('- ', '  ')}\n- b${BO}\n`, '- b'],
  ['an open fence', `- \`\`\`\n  let a = 1;\n- b${BO}\n`, '- b'],
  ['numbered', `${CODE('1. ', '   ')}\n2. b${BO}\n`, '2. b'],
  ['a task next', `${CODE('- ', '  ')}\n- [ ] b${BO}\n`, '- [ ] b'],
  ['a star bullet', `${CODE('* ', '  ')}\n* word ${BO}\n`, '* word'],
  ['a third item after', `${CODE('- ', '  ')}\n- b${BO}\n- c\n`, '- b'],
  ['in a quote', `> ${CODE('- ', '>   ')}\n> - b${BO}\n`, '> - b'],
  ['nested', `- top\n${CODE('  - ', '    ')}\n  - b${BO}\n`, '  - b'],
  ['the next item holds a list', `${CODE('- ', '  ')}\n- b${BO}\n  - inner\n`, '- b'],
  ['a one-letter word, then a space', `${CODE('- ', '  ')}\n- b ${BO}\n`, '- b'],
  ['a CJK word', `${CODE('- ', '  ')}\n- 日本語 ${BO}\n`, '- 日本語'],
  ['a combining mark', `${CODE('- ', '  ')}\n- cafe\u0301 ${BO}\n`, '- cafe\u0301'],
  ['a word that ends the line, Bo on the next', `${CODE('- ', '  ')}\n- b\n  c${BO}\n`, '- b'],
  ['a hard break after the word', `${CODE('- ', '  ')}\n- b  \n  c${BO}\n`, '- b'],
];

const BEFORE: [string, string][] = [
  ['the last item', `- a\n${CODE('- ', '  ')}\n`],
  ['an empty next item', `${CODE('- ', '  ')}\n-\n- ${BO}\n`],
  ['the next item starts with Bo’s mark', `${CODE('- ', '  ')}\n- ${BO} b\n`],
  ['emphasis first', `${CODE('- ', '  ')}\n- *b* ${BO}\n`],
  ['a code span first', `${CODE('- ', '  ')}\n- \`b\` ${BO}\n`],
  ['a link first', `${CODE('- ', '  ')}\n- [b](u) ${BO}\n`],
  ['an entity', `${CODE('- ', '  ')}\n- amp; ${BO}\n`],
  ['an autolink', `${CODE('- ', '  ')}\n- http://example.com ${BO}\n`],
  ['a word then a star', `${CODE('- ', '  ')}\n- b*c* ${BO}\n`],
  ['a word then an underscore', `${CODE('- ', '  ')}\n- b_c ${BO}\n`],
  ['a word then a bracket', `${CODE('- ', '  ')}\n- b[c] ${BO}\n`],
  ['a word then a backslash break', `${CODE('- ', '  ')}\n- b\\\n  c${BO}\n`],
];

const crlf = (s: string) => s.replaceAll('\n', '\r\n');

function write(doc: string): string {
  const at = doc.indexOf('let') + 1;
  try {
    const { changes } = trackedEdits(
      doc,
      [{ from: at, to: at, insert: 'x' }],
      context(ada, ['n8fx']),
    );
    return applyChanges(doc, changes);
  } catch (error) {
    if (error instanceof EditError) return `refused: ${error.message}`;
    throw error;
  }
}

function sound(text: string): string[] {
  const out = problemsOf(parse(text));
  if (readAs(bodyOf(text)) !== readAs(newestView(text).text)) out.push('reads otherwise');
  const { outcomes, stuck } = everyOrder(text, exactly);
  for (const [decided, results] of outcomes) if (results.size > 1) out.push(`orders: ${decided}`);
  return [...out, ...stuck.map((s) => `stuck ${s}`)];
}

describe('a code item’s replacement with a sibling item after it (#2311): the whole list', () => {
  for (const eol of ['LF', 'CRLF'] as const) {
    for (const [name, body, word] of PLACED) {
      it(`${name}, ${eol}`, () => {
        const conv = eol === 'LF' ? (s: string) => s : crlf;
        const doc = conv(file(body, { k3x9: 'bo' }));
        const written = write(doc);
        // No closer inside the next item's text.
        expect(written).not.toContain(`${word}<!--/n8fx-->`);
        expect(sound(written)).toEqual([]);
        expect(bodyOf(applyChanges(written, reject(written, 'n8fx')))).toBe(bodyOf(doc));
      });
    }
  }
  for (const [name, body] of BEFORE) {
    it(`${name}: sound`, () => {
      const written = write(file(body, { k3x9: 'bo' }));
      if (!written.startsWith('refused')) expect(sound(written)).toEqual([]);
    });
  }
  // A next item whose marker is followed by five columns starts with indented code: a closer after
  // its first word would be code text to every reader (#2440's review).
  it('a next item that starts with indented code, in a quote, CRLF', () => {
    const doc = crlf(file(`> * \`\`\`\n>   let a = 1;\n>   \`\`\`\n> *     b rest\n`, {}));
    const written = write(doc);
    expect(written).not.toMatch(/b<!--\/n8fx-->/);
    if (!written.startsWith('refused')) expect(sound(written)).toEqual([]);
  });
});
