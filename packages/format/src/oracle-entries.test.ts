import { describe, expect, it } from 'vitest';
import { changesBetween } from './edit-support.ts';
import { expectSound, expectWidened, lostAuthors, missingEntries } from './oracle.ts';

// The oracle holds every mark to its ledger entry: one without reads as nobody's (#2598). Each
// planted write below loses another person's author, and each check must fail on it.

const ledger = (marks: string) =>
  `<!-- redlines\npeople:\n  ada: {name: Ada}\n  bo: {name: Bo Chen}\nmarks:\n${marks}-->\n`;
const BO = '  bqxk: {by: bo, at: 2026-10-31T09:00Z}\n';
const ADA = '  zdmw: {by: ada, at: 2026-11-01T09:00Z}\n';
const before = `Far <!--ins bqxk-->away<!--/bqxk--> text.\n\nEdit here.\n\n${ledger(BO)}`;
const edited = (marks: string) =>
  `Far <!--ins bqxk-->away<!--/bqxk--> text.\n\nEdit <!--ins zdmw-->now <!--/zdmw-->here.\n\n${ledger(marks)}`;

const planted = [
  ['his entry dropped', edited(ADA), 'bqxk: bo → unknown'],
  [
    'his entry kept under another id',
    edited(`${ADA}  bqxm: {by: bo, at: 2026-10-31T09:00Z}\n`),
    'bqxk: bo → unknown',
  ],
  [
    'his mark given another author',
    edited(`${ADA}  bqxk: {by: ada, at: 2026-10-31T09:00Z}\n`),
    'bqxk: bo → ada',
  ],
] as const;

describe('the oracle and the ledger entries (#2598)', () => {
  it('passes the write that keeps his entry', () => {
    const after = edited(`${ADA}${BO}`);
    expect(missingEntries(after)).toEqual([]);
    expect(lostAuthors(before, after)).toEqual([]);
    expect(() => expectSound('kept', after)).not.toThrow();
    expect(() => expectWidened('kept', before, changesBetween(before, after))).not.toThrow();
  });
  for (const [name, after, lost] of planted) {
    it(`${name}: expectWidened fails`, () => {
      expect(lostAuthors(before, after)).toEqual([lost]);
      expect(() => expectWidened(name, before, changesBetween(before, after))).toThrow(
        'marks that lost their author',
      );
    });
  }
  for (const [name, after] of planted.slice(0, 2)) {
    it(`${name}: expectSound fails`, () => {
      expect(missingEntries(after)).toEqual(['bqxk']);
      expect(() => expectSound(name, after)).toThrow('marks without a ledger entry');
    });
  }
  it('his mark in the old text of her replacement, its entry dropped: both fail', () => {
    const held = `Far text.\n\n<!--sub zdmw Edit <!-\\-ins bqxk-\\->here<!-\\-/bqxk-\\->.-->Edit now.<!--/zdmw-->\n\n`;
    const was = `Far text.\n\nEdit <!--ins bqxk-->here<!--/bqxk-->.\n\n${ledger(BO)}`;
    expect(missingEntries(held + ledger(ADA))).toEqual(['bqxk']);
    expect(lostAuthors(was, held + ledger(ADA))).toEqual(['bqxk: bo → unknown']);
    expect(lostAuthors(was, held + ledger(ADA + BO))).toEqual([]);
  });
});
