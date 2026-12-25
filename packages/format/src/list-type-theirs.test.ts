// #2452 (and #2370): Bulleted, Numbered or Task List on one item that holds another person's
// pending insertion. Never their mark in the old text of the author's replacement: written apart
// from it, their insertion live and theirs, or asked (Make Edit without tracking), never refused.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { trackedFormat, untrackedWhat } from './formatting.ts';
import type { FormatOp } from './formatting.ts';
import { expectEveryOrderRead } from './oracle.ts';
import { parse } from './parse.ts';
import { payloadMarksOf } from './payload-marks.ts';
import { ada, context, expectEachLineOldOrNew, file } from './test-helpers.ts';

const IDS = ['m2bd', 'n8fx', 'p7qd', 'r5vc', 'k3x9', 'm2b4', 'p5q6', 'r7s8', 'v2pc', 'q4wn'];
const BO = (text: string) => `<!--ins bq29-->${text}<!--/bq29-->`;

// [name, body, caret, op]
const ROWS: [string, string, string, FormatOp][] = [
  ['a nested item, Numbered', `- pw\n  - cw ${BO('bo')}\n`, 'cw', { kind: 'block', to: 'ol' }],
  ['a nested item, Task', `- pw\n  - cw ${BO('bo')}\n`, 'cw', { kind: 'block', to: 'task' }],
  ['a top-level item, Numbered', `- cw ${BO('bo')}\n`, 'cw', { kind: 'block', to: 'ol' }],
  [
    'their insertion inside the item’s text',
    `- cw bo ${BO('x')} after\n`,
    'cw',
    { kind: 'block', to: 'ol' },
  ],
  [
    'an item parted from its list by fenced code',
    `- pw\n\n\`\`\`\ncode\n\`\`\`\n\n- cw ${BO('bo')}\n`,
    'cw',
    { kind: 'block', to: 'ol' },
  ],
  [
    'a bulleted list after a numbered one, Bulleted',
    `1. x\n2. y\n- cw\n- sw ${BO('bo')}\n`,
    'cw',
    { kind: 'block', to: 'ul' },
  ],
  [
    'a numbered list after a bulleted one, Numbered',
    `- x\n- y\n1. cw\n2. sw ${BO('bo')}\n`,
    'cw',
    { kind: 'block', to: 'ol' },
  ],
];

describe('a list type on one item beside another person’s insertion (#2452)', () => {
  for (const [name, body, caret, op] of ROWS) {
    for (const eol of ['\n', '\r\n']) {
      const label = `${name}${eol === '\n' ? '' : ', CRLF'}`;
      it(label, () => {
        const doc = file(body, { bq29: 'bo' }).replaceAll('\n', eol);
        const at = doc.indexOf(caret);
        let changes;
        try {
          changes = trackedFormat(doc, { from: at, to: at }, op, context(ada, IDS)).changes;
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          // Asked, never refused.
          expect(untrackedWhat(error.message), `${label}: ${error.message}`).toBeDefined();
          return;
        }
        const after = applyChanges(doc, changes);
        const read = parse(after);
        expect(read.warnings, label).toEqual([]);
        // Bo's insertion stands, live, outside every payload.
        expect(
          read.marks.some((mark) => mark.id === 'bq29'),
          label,
        ).toBe(true);
        expect(
          payloadMarksOf(read).map((found) => found.mark.id),
          label,
        ).not.toContain('bq29');
        expectEveryOrderRead(label, after);
        expectEachLineOldOrNew(label, doc, after);
      });
    }
  }
});
