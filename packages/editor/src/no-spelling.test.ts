// @vitest-environment happy-dom
// The stand-in for the spell check (no-spelling.ts) has the module's exports, with its types, and
// does what the module does with no checker.

import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import * as standIn from './no-spelling.ts';
import * as real from './spelling/spelling.ts';

describe('the spell check left out', () => {
  it('has every export of the module, with its type', () => {
    // A missing export or another signature is a type error here.
    const same: typeof real = standIn;
    expect(Object.keys(same).sort()).toEqual(Object.keys(real).sort());
  });

  it('flags nothing, ignores nothing and learns nothing', () => {
    const state = EditorState.create({ doc: 'Teh cat.' });
    const view = new EditorView({ state });
    expect(standIn.spellingAt(state, 1)).toBeNull();
    expect(standIn.spellingSuggestions(view, 1)).toBeNull();
    expect(standIn.isIgnored(state, 'spelling', 'Teh')).toBe(false);
    expect(
      standIn.spelling({ check: () => Promise.resolve([]) }, standIn.createSpellingCache()),
    ).toEqual([]);
    standIn.ignoreSpelling(view, 'Teh');
    standIn.forgetSpelling(view, 'Teh');
    standIn.learnSpelling(view, 'Teh');
    expect(view.state.doc.toString()).toBe('Teh cat.');
    view.destroy();
  });
});
