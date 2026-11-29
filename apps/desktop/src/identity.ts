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

/** The person using this window: the app's, or Ada in a plain browser tab. */
export function currentIdentity(): Promise<Author> {
  return '__TAURI_INTERNALS__' in window ? appIdentity() : Promise.resolve(BROWSER_IDENTITY);
}
