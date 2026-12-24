// @vitest-environment happy-dom
// Lines pasted into another person's pending item, with Track Changes on (#2024): Bo typed a bullet
// below a paragraph, and Ada pastes two lines into it, the second indented as the item's text is.
// Written as a split between them, the second line's indentation is the item's only while Bo's
// item stands: rejecting his change makes it text. The breaks between the pasted lines are text
// of Ada's insertion instead, as where both splits are her own (#1964), and every order of
// decisions reads alike.
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript } from './script.ts';

const LEDGER =
  '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  m2bd: {by: bo, at: 2026-11-01T10:00Z}⏎  n8fx: {by: bo, at: 2026-11-01T10:00Z}⏎-->';

describe('lines pasted into Bo’s pending item (#2024)', () => {
  for (const [where, doc] of [
    ['empty', 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ‸<!--/m2bd-->'],
    ['in its text', 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- a‸b<!--/m2bd-->'],
    ['at its end', 'text<!--ins m2bd--><!--split n8fx-->⏎⏎- ab‸<!--/m2bd-->'],
    ['numbered', 'text<!--ins m2bd--><!--split n8fx-->⏎⏎1. ‸<!--/m2bd-->'],
  ] as const) {
    for (const paste of ['pqa⏎⏎  pqb', 'pqa⏎  pqb', 'pqa⏎⏎   pqb', 'pqa⏎⏎pqb', 'pqa⏎pqb']) {
      it(`${where}: ${paste}`, () => {
        const result = runScript({
          name: `${where} ${paste}`,
          doc: doc + LEDGER,
          keys: [{ paste: paste.replaceAll('⏎', '\n') }],
          tc: true,
          expect: {},
        });
        expect(result.refusals).toEqual([]);
        expect(result.file).toContain('pqb');
        checkInvariants(result);
      });
    }
  }
});
