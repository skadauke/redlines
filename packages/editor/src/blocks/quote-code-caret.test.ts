// @vitest-environment happy-dom
// Code in a quote (#1904): the `> ` that starts each of the code's lines is drawn hidden, as on the
// quote's other lines. The caret's keys land where they do on a line of the quote's paragraph:
// ← at the start of the text reaches the marker, which then shows, and Home the line's start.
// (Up and down need layout, which the journey `quote-blocks.spec.ts` has.)
import { describe } from 'vitest';
import { type Script, scriptRows } from './script.ts';

/** The same caret in a line of code in a quote and in a line of a quote's paragraph. */
const SHAPES = [
  {
    kind: 'code',
    doc: (line: string) => `> Intro.⏎>⏎> \`\`\`js⏎> let a = 1;⏎${line}⏎> \`\`\`⏎>⏎> After.`,
    text: 'let b = 2;',
  },
  {
    kind: 'a paragraph',
    doc: (line: string) => `> Intro.⏎>⏎> one⏎${line}⏎>⏎> After.`,
    text: 'two',
  },
];

/** Each key, from the start of the line's text, and where it puts the caret in that line. */
const KEYS: { keys: Script['keys']; line: (text: string) => string }[] = [
  { keys: ['ArrowLeft'], line: (text) => `>‸ ${text}` },
  { keys: ['ArrowRight'], line: (text) => `> ${text.charAt(0)}‸${text.slice(1)}` },
  { keys: ['Home'], line: (text) => `‸> ${text}` },
  { keys: ['End'], line: (text) => `> ${text}‸` },
  { keys: ['ArrowLeft', 'ArrowRight'], line: (text) => `> ‸${text}` },
  { keys: ['Home', 'ArrowRight'], line: (text) => `>‸ ${text}` },
];

describe('the caret in code in a quote lands as in a quote’s paragraph (#1904)', () => {
  scriptRows(
    SHAPES.flatMap(({ kind, doc, text }) =>
      KEYS.flatMap(({ keys, line }) =>
        [false, true].map((tc) => ({
          name: `${kind}: ${keys.map(String).join(' ')}, Track Changes ${tc ? 'on' : 'off'}`,
          doc: doc(`> ‸${text}`),
          keys,
          tc,
          expect: { caret: doc(line(text)) },
        })),
      ),
    ),
  );
});
