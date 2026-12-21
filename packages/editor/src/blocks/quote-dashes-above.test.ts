// @vitest-environment happy-dom
// The matrix of #1979 (quote-dashes-cases.ts) under every other block that can be above a quote: a
// heading, a list item and a table (the review of #2085).
import { backspaceAboveDashes } from './quote-dashes-cases.ts';

backspaceAboveDashes(
  ['# Above.⏎⏎', '- Above.⏎⏎', '| a |⏎| - |⏎| b |⏎⏎'],
  'under a heading, an item or a table',
);
