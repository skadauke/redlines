import { describe, expect, it } from 'vitest';
import { authorOf } from './identity.ts';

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
