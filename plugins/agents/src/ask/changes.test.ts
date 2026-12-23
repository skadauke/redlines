import { applyChanges, parse, suggestReplaceAsOne } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { addedChanges } from './changes.ts';

const PLAN =
  'The rollout begins after the security review has been completed.\n\nThe tests run in CI.\n';
const AGENT = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };
const edit = (text: string, old: string, now: string, by = AGENT) => {
  const { changes } = suggestReplaceAsOne(text, old, now, {
    author: by,
    time: '2026-11-30T05:00Z',
  });
  return applyChanges(text, changes);
};

describe('the changes an edit added (#1593)', () => {
  it('previews a replacement: the words it takes out and the words that take their place', () => {
    const after = edit(
      PLAN,
      'after the security review has been completed',
      'once security signs off',
    );
    const [change, ...more] = addedChanges(PLAN, after, 'claude-ada');
    expect(more).toEqual([]);
    expect(change).toMatchObject({
      kind: 'replace',
      old: 'after the security review has been completed',
      new: 'once security signs off',
    });
    expect(change?.ids).toHaveLength(1);
    expect(change?.ids[0]).toMatch(/^[a-z0-9]{4}$/);
    expect(parse(after).marks.map((mark) => mark.id)).toEqual(change?.ids);
  });

  it('is one change for the marks of one suggestion, which are decided as one', () => {
    // Two words changed apart in a paragraph are a mark each: one edit. (A split or a join of
    // paragraphs is one replacement of the whole blocks, #2187.)
    const after = edit(
      PLAN,
      'security review has been completed.',
      'privacy review has been done.',
    );
    const marks = parse(after).marks;
    expect(marks.length).toBeGreaterThan(1);
    const changes = addedChanges(PLAN, after, 'claude-ada');
    expect(changes).toHaveLength(1);
    expect(changes[0]?.ids).toEqual(marks.map((mark) => mark.id));
    expect(changes[0]?.kind).toBe('replace');
    // Two edits are two changes, each with its own marks.
    const again = edit(after, 'The rollout', 'The launch');
    expect(addedChanges(after, again, 'claude-ada').map(({ ids }) => ids.length)).toEqual([1]);
    expect(addedChanges(PLAN, again, 'claude-ada')).toHaveLength(2);
  });

  it('previews an insertion and a deletion', () => {
    const inserted = edit('One two.\n', 'two', 'two three');
    expect(
      addedChanges('One two.\n', inserted, 'claude-ada').map(({ kind, new: now }) => [kind, now]),
    ).toEqual([['insert', ' three']]);
    const deleted = edit('One two three.\n', 'two ', '');
    expect(
      addedChanges('One two three.\n', deleted, 'claude-ada').map(({ kind, old }) => [kind, old]),
    ).toEqual([['delete', 'two ']]);
  });

  it('lists only what the edit added, and only the agent’s: a mark that was there, and another author’s, are left out', () => {
    const first = edit(PLAN, 'the security review', 'security');
    const second = edit(first, 'The tests run', 'The checks run');
    const added = addedChanges(first, second, 'claude-ada');
    expect(added).toHaveLength(1);
    expect(added[0]?.new).toContain('checks');
    const someone = edit(PLAN, 'The tests run', 'The checks run', {
      handle: 'bo',
      name: 'Bo Chen',
    } as typeof AGENT);
    expect(addedChanges(PLAN, someone, 'claude-ada')).toEqual([]);
  });

  it('cuts words that are very long, for the chat to keep, and keeps the marks whole', () => {
    const long = `${'word '.repeat(600)}end`;
    const after = edit(`${long}\n`, long, 'short');
    const [change] = addedChanges(`${long}\n`, after, 'claude-ada');
    expect(change?.old.length).toBeLessThanOrEqual(1000);
    expect(change?.old.endsWith('…')).toBe(true);
    expect(change?.new).toContain('short');
    expect(change?.ids.length).toBeGreaterThan(0);
  });

  it('is empty for an edit that added nothing', () => {
    expect(addedChanges(PLAN, PLAN, 'claude-ada')).toEqual([]);
  });
});
