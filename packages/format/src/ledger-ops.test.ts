import { describe, expect, it } from 'vitest';
import { applyLedgerOps, emptyLedgerMap, ledgerOps } from './ledger-map.ts';
import type { LedgerMap } from './ledger-map.ts';
import type { MarkEntry, Thread } from './types.ts';

const at = '2026-11-17T10:00Z';
const entry = (by: string) => ({ by, at, kind: 'ins' }) as unknown as MarkEntry;
const thread = (id: string, over: Partial<Thread> = {}): Thread => ({
  id,
  by: 'ada',
  at,
  likes: [],
  replies: [],
  text: 'Why?',
  ...over,
});

function withMarks(...ids: string[]): LedgerMap {
  const map = emptyLedgerMap();
  for (const id of ids) map.marks.set(id, entry('ada'));
  return map;
}

describe('ledgerOps', () => {
  it('has none for the same ledger', () => {
    expect(ledgerOps(withMarks('a', 'b'), withMarks('a', 'b'))).toEqual([]);
  });

  it('removes and adds marks by id, and leaves the keys of another ledger alone', () => {
    const ops = ledgerOps(withMarks('a', 'b'), withMarks('b', 'c'));
    const result = applyLedgerOps(withMarks('a', 'b', 'd'), ops);
    expect([...result.marks.keys()].sort()).toEqual(['b', 'c', 'd']);
  });

  it('adds a reply and a like to a thread that someone else resolved meanwhile', () => {
    const before = emptyLedgerMap();
    before.threads.set('t', thread('t'));
    const after = emptyLedgerMap();
    after.threads.set(
      't',
      thread('t', {
        likes: [{ by: 'bo', at }],
        replies: [{ id: 'r1', by: 'bo', at: '2026-11-17T10:05Z', text: 'Because.' }],
      }),
    );
    const theirs = emptyLedgerMap();
    theirs.threads.set('t', thread('t', { resolved: { by: 'ada', at } }));
    const t = applyLedgerOps(theirs, ledgerOps(before, after)).threads.get('t')!;
    expect(t.replies.map((r) => r.id)).toEqual(['r1']);
    expect(t.likes.map((l) => l.by)).toEqual(['bo']);
  });

  it('keeps two replies, one from each ledger', () => {
    const before = emptyLedgerMap();
    before.threads.set('t', thread('t'));
    const mine = emptyLedgerMap();
    mine.threads.set('t', thread('t', { replies: [{ id: 'r1', by: 'bo', at, text: 'One.' }] }));
    const theirs = emptyLedgerMap();
    theirs.threads.set('t', thread('t', { replies: [{ id: 'r2', by: 'ada', at, text: 'Two.' }] }));
    const t = applyLedgerOps(theirs, ledgerOps(before, mine)).threads.get('t')!;
    expect(t.replies.map((r) => r.id)).toEqual(['r2', 'r1']);
  });

  it('carries a reply edited and a reply deleted onto a ledger that got another reply meanwhile', () => {
    const one = { id: 'r1', by: 'bo', at, text: 'One.' };
    const two = { id: 'r2', by: 'bo', at, text: 'Two.' };
    const before = emptyLedgerMap();
    before.threads.set('t', thread('t', { replies: [one, two] }));
    const after = emptyLedgerMap();
    const edited = { ...one, text: 'One, edited.', edited: '2026-11-17T10:09Z' };
    after.threads.set('t', thread('t', { replies: [edited] }));
    const ops = ledgerOps(before, after);
    expect(ops).toEqual([
      { op: 'setReply', thread: 't', reply: edited },
      { op: 'removeReply', thread: 't', id: 'r2' },
    ]);
    const theirs = emptyLedgerMap();
    const three = { id: 'r3', by: 'ada', at, text: 'Three.' };
    theirs.threads.set('t', thread('t', { replies: [one, two, three] }));
    const t = applyLedgerOps(theirs, ops).threads.get('t')!;
    expect(t.replies).toEqual([edited, three]);
    // A reply that is gone there is not brought back by an edit, nor removed twice.
    const gone = emptyLedgerMap();
    gone.threads.set('t', thread('t'));
    expect(applyLedgerOps(gone, ops).threads.get('t')!.replies).toEqual([]);
  });

  it('turns one ledger into the other when applied to the first', () => {
    const before = withMarks('a');
    before.threads.set('t', thread('t'));
    const after = withMarks('a', 'b');
    after.threads.set('t', thread('t', { text: 'Edited.', resolved: { by: 'bo', at } }));
    after.settings.tracking = 'everyone';
    after.extra.set('x', 'one');
    const result = applyLedgerOps(before, ledgerOps(before, after));
    expect(Object.fromEntries(result.marks)).toEqual(Object.fromEntries(after.marks));
    expect(result.threads.get('t')).toEqual(after.threads.get('t'));
    expect(result.settings).toEqual(after.settings);
    expect(result.extra).toEqual(after.extra);
  });
});
