import { describe, expect, it } from 'vitest';
import { authorOf, guessedFrom, prefillFrom } from './identity.ts';

describe('the author the app’s identity makes', () => {
  it('is the account’s full name, with the handle from its short name, without a Git name (#1323)', () => {
    expect(authorOf({ name: 'Ada Lovelace', email: null, login: 'ada' })).toEqual({
      name: 'Ada Lovelace',
      handle: 'ada',
    });
  });

  it('takes the handle from the email first', () => {
    expect(authorOf({ name: 'Ada Lovelace', email: 'countess@example.org', login: 'ada' })).toEqual(
      { name: 'Ada Lovelace', handle: 'countess', email: 'countess@example.org' },
    );
  });

  it('takes it from Git’s name, as before, when the app gives no short name', () => {
    expect(authorOf({ name: 'Ada Lovelace', email: null })).toEqual({
      name: 'Ada Lovelace',
      handle: 'ada-lovelace',
    });
    // A short name that makes no handle is passed over for the name.
    expect(authorOf({ name: 'Ada Lovelace', email: null, login: '123' })).toEqual({
      name: 'Ada Lovelace',
      handle: 'ada-lovelace',
    });
  });
});

describe('where the setup says the name and handle came from (#1869)', () => {
  it('says git’s settings when git gave the name', () => {
    expect(prefillFrom({ name: 'Ada Lovelace', email: 'ada@example.org', source: 'git' })).toBe(
      'Filled in from your git settings.',
    );
    // With no email the handle is made from git's name: git's still.
    expect(prefillFrom({ name: 'Ada Lovelace', email: null, source: 'git' })).toBe(
      'Filled in from your git settings.',
    );
  });

  it('says this Mac’s account when its full name, or short name, gave the name', () => {
    expect(
      prefillFrom({ name: 'Ada Lovelace', email: null, login: 'ada', source: 'account' }),
    ).toBe('Filled in from this Mac’s account.');
    expect(prefillFrom({ name: 'ada', email: null, login: 'ada', source: 'account' })).toBe(
      'Filled in from this Mac’s account.',
    );
  });

  it('names both when the handle is git’s email and the name the account’s', () => {
    const identity = {
      name: 'Ada Lovelace',
      email: 'lovelace@example.org',
      login: 'ada',
      source: 'account' as const,
    };
    // The handle authorOf makes is the email's, so the line says so.
    expect(authorOf(identity).handle).toBe('lovelace');
    expect(prefillFrom(identity)).toBe(
      'The name is from this Mac’s account, the handle from your git settings.',
    );
  });

  it('says nothing when the app found neither, or is an older app that doesn’t say', () => {
    expect(prefillFrom({ name: 'Me', email: null, source: 'none' })).toBeNull();
    expect(prefillFrom({ name: 'Ada Lovelace', email: null })).toBeNull();
  });

  it('gives the author with its line', () => {
    expect(
      guessedFrom({ name: 'Ada Lovelace', email: null, login: 'ada', source: 'account' }),
    ).toEqual({
      author: { name: 'Ada Lovelace', handle: 'ada' },
      from: 'Filled in from this Mac’s account.',
    });
  });
});
