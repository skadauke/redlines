// Who is using the app. Its own file, so that a window that needs only this (Preferences, for the
// name its Git identity shows) reaches the app's `identity` command and no other of the host's.

import type { Author } from '@redlines/editor';
import { invoke } from '@tauri-apps/api/core';
import { deriveHandle, toHandle } from './handle.ts';

/**
 * The person using the app in a plain browser tab: Ada, who wrote the welcome document with the
 * others, so that her changes in it show as yours.
 */
export const BROWSER_IDENTITY: Author = {
  handle: 'ada',
  name: 'Ada Lovelace',
  email: 'ada@example.org',
};

/** What the app's `identity` command answers (lib.rs). */
export interface AppIdentity {
  name: string;
  email: string | null;
  /** The account's short name, when the name is the account's full name and not Git's. */
  login?: string | null;
  /**
   * Where the name came from (#1869): git's `user.name`, this Mac's account (its full name, else
   * its short name), or neither, when the name is `Me`.
   */
  source?: 'git' | 'account' | 'none';
}

/** The author the app found, with a line that says where it came from, or null where none fits. */
export interface Guessed {
  author: Author;
  from: string | null;
}

/** The person using the app, from the app's Git configuration, else the Mac's account. */
export async function appIdentity(): Promise<Author> {
  return authorOf(await invoke<AppIdentity>('identity'));
}

/**
 * The author the app's answer makes: its handle from the email, else from the account's short name
 * when the name is the account's full name (`skadauke`, not `stephan-kadauke`, #1323), else from
 * the name.
 */
export function authorOf({ name, email, login }: AppIdentity): Author {
  const from = login && toHandle(login) ? login : name;
  return { handle: deriveHandle(from, email), name, ...(email ? { email } : {}) };
}

/**
 * What the setup's first step says under the name and handle it filled in (#1869): where they came
 * from, in plain words. The name's source is the app's; the handle comes from git's email when
 * `authorOf` made it from that, else from the account's short name, else from the name and so
 * from where the name came from. Null when the app found neither (the name is `Me`).
 */
export function prefillFrom(identity: AppIdentity): string | null {
  const name = identity.source;
  if (name !== 'git' && name !== 'account') return null;
  const local = identity.email?.split('@')[0] ?? '';
  const handle = toHandle(local) ? 'git' : name;
  if (name === 'git') return 'Filled in from your git settings.';
  return handle === 'git'
    ? 'The name is from this Mac’s account, the handle from your git settings.'
    : 'Filled in from this Mac’s account.';
}

/** The app's answer as an author, and where it came from (#1869). */
export function guessedFrom(identity: AppIdentity): Guessed {
  return { author: authorOf(identity), from: prefillFrom(identity) };
}

/**
 * The person this window guesses before Preferences hold one, and where the guess came from: the
 * app's, or Ada in a plain browser tab, from nowhere it can say.
 */
export async function guessedIdentity(): Promise<Guessed> {
  return '__TAURI_INTERNALS__' in window
    ? guessedFrom(await invoke<AppIdentity>('identity'))
    : { author: BROWSER_IDENTITY, from: null };
}

/** The person using this window: the app's, or Ada in a plain browser tab. */
export function currentIdentity(): Promise<Author> {
  return '__TAURI_INTERNALS__' in window ? appIdentity() : Promise.resolve(BROWSER_IDENTITY);
}
