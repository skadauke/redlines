// The editor's spell check, left out: what a bundle that never turns it on has in place of
// `spelling/spelling.ts`.
//
// `createEditor` imports the spell check whole, and draws its flags only when it is given a checker
// (`options.spelling`). The website's embed passes none (it asks for no spell check, and the browser's
// own is off), so its code, about 2.4 KB gzipped, is dead weight. A bundler that resolves the module
// to this file instead (apps/website-embed/vite.config.ts) leaves it out, and the editor then
// behaves as it does with no checker: it flags nothing, ignores nothing and learns nothing.
//
// The app keeps the real module. `no-spelling.test.ts` holds this file to its exports and types.

import type * as Real from './spelling/spelling.ts';

export const createSpellingCache: typeof Real.createSpellingCache = () => ({
  answers: new Map(),
  guesses: new Map(),
});

export const isIgnored: typeof Real.isIgnored = () => false;

/** The extension of a checker: with none drawn, none is added. */
export const spelling: typeof Real.spelling = () => [];

export const checkNow: typeof Real.checkNow = () => Promise.resolve();

export const spellingAt: typeof Real.spellingAt = () => null;

export const spellingSuggestions: typeof Real.spellingSuggestions = () => null;

export const ignoreSpelling: typeof Real.ignoreSpelling = () => {};

export const forgetSpelling: typeof Real.forgetSpelling = () => {};

export const learnSpelling: typeof Real.learnSpelling = () => {};
