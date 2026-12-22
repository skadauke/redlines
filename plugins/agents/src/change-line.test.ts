// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { changeLine, changeWords, countChanges } from './change-line.ts';

describe('the line of an answer’s changes (#1880)', () => {
  const words = (...states: Parameters<typeof countChanges>[1]) =>
    changeWords(countChanges('Claude', states));

  it('says who changed the text, and how many changes there are', () => {
    expect(words('pending')).toBe('Claude changed the text');
    expect(words('pending', 'pending', 'pending')).toBe('Claude made 3 changes');
  });

  it('says how many are undecided once some are decided', () => {
    expect(words('pending', 'accepted', 'pending')).toBe('2 of Claude’s 3 changes are undecided');
    expect(words('pending', 'gone')).toBe('1 of Claude’s 2 changes are undecided');
  });

  it('says what became of them when none is left', () => {
    expect(words('accepted')).toBe('Claude’s change was accepted');
    expect(words('rejected')).toBe('Claude’s change was rejected');
    expect(words('gone')).toBe('Claude’s change is no longer in the text');
    expect(words('accepted', 'accepted')).toBe('Claude’s 2 changes were accepted');
    expect(words('rejected', 'rejected')).toBe('Claude’s 2 changes were rejected');
    expect(words('gone', 'gone')).toBe('Claude’s 2 changes are no longer in the text');
    expect(words('accepted', 'rejected', 'gone', 'accepted')).toBe(
      'Of Claude’s 4 changes, 2 accepted, 1 rejected, 1 no longer in the text',
    );
  });

  it('offers Show only while a change is undecided and there is a way to it', () => {
    let shown = 0;
    const show = () => (shown += 1);
    const line = changeLine(countChanges('Claude', ['pending']), show, 'here');
    expect(line.classList).toContain('here');
    expect(line.textContent).toBe('Claude changed the text · Show');
    line.querySelector('button')?.click();
    expect(shown).toBe(1);
    expect(changeLine(countChanges('Claude', ['accepted']), show, 'here').textContent).toBe(
      'Claude’s change was accepted',
    );
    expect(changeLine(countChanges('Claude', ['pending']), undefined, 'here').textContent).toBe(
      'Claude changed the text',
    );
  });

  it('draws an agent’s name as text', () => {
    const line = changeLine(countChanges('<b>Bold</b>', ['pending']), () => {}, 'here');
    expect(line.querySelector('b')).toBeNull();
    expect(line.textContent).toBe('<b>Bold</b> changed the text · Show');
  });
});
