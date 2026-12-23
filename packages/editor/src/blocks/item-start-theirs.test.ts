// @vitest-environment happy-dom
// `1. ` typed at the start of an existing sub-item's text makes a list in the item. With Track
// Changes on and another person's pending insertion in the parent item, the replacement around it
// would take their insertion into its old text: it is asked about, never folded in (#2410).
import { describe } from 'vitest';
import { scriptRows } from './script.ts';

describe('a list marker typed at a sub-item’s text start, Bo’s insertion in the parent (#2410)', () => {
  scriptRows([
    {
      name: 'Bo’s insertion in the parent',
      doc: '- pw <ins>bo</ins>⏎  - ‸sw',
      others: 'bo',
      keys: [...'1. x'].map((c) => ({ type: c })),
      tc: true,
      expect: {
        caret: '- pw <ins>bo</ins>⏎  - <ins>⏎    1.x‸</ins>sw',
        refusal: "A change at the start of this line can't be tracked.",
      },
    },
    {
      name: 'Bo’s insertion in the parent, a sibling after',
      doc: '- pw <ins>bo</ins>⏎  - ‸sw⏎- d',
      others: 'bo',
      keys: [...'1. x'].map((c) => ({ type: c })),
      tc: true,
      expect: {
        caret: '- pw <ins>bo</ins>⏎  - <ins>⏎    1.x‸</ins>sw⏎- d',
        refusal: "A change at the start of this line can't be tracked.",
      },
    },
    {
      name: 'no mark of another person: as before',
      doc: '- pw⏎  - ‸sw',
      keys: [...'1. x'].map((c) => ({ type: c })),
      tc: true,
      expect: { caret: '- pw⏎  - <sub sw>⏎    1. x‸sw</sub>' },
    },
  ]);
});
