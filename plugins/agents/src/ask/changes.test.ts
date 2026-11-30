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
    expect(change?.id).toMatch(/^[a-z0-9]{4}$/);
    expect(parse(after).marks.map((mark) => mark.id)).toContain(change?.id);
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

  it('is empty for an edit that added nothing', () => {
    expect(addedChanges(PLAN, PLAN, 'claude-ada')).toEqual([]);
  });
});
