// What a plain browser answers in the app's place, for a look at the first run and at Preferences
// in `pnpm dev`: who the person is and where that came from, and the state of the Quick Look
// extensions. Nothing here is used in the app, or in a release build.

import { guessedFrom, type AppIdentity, type Guessed } from './identity.ts';
import type { QuickLookState } from './quick-look-state.ts';

const isTauri = '__TAURI_INTERNALS__' in window;

/**
 * In a plain browser, `?identity-from=<source>` answers as the app does on a Mac where the name and
 * handle come from `git` (its name and email), the `account` (its full and short names), the
 * account's name with git's email (`mixed`), or `none` (#1869), with Ada's made-up names, for a
 * look at the line under the setup's fields. The page's own code makes the line from it.
 */
export function devIdentity(): Guessed | null {
  if (!import.meta.env.DEV || isTauri) return null;
  const asked = new URLSearchParams(location.search).get('identity-from');
  const answers: Record<string, AppIdentity> = {
    git: { name: 'Ada Lovelace', email: 'ada@example.org', source: 'git' },
    account: { name: 'Ada Lovelace', email: null, login: 'ada', source: 'account' },
    mixed: { name: 'Ada Lovelace', email: 'ada@example.org', login: 'ada', source: 'account' },
    none: { name: 'Me', email: null, source: 'none' },
  };
  const answer = asked === null ? undefined : answers[asked];
  return answer ? guessedFrom(answer) : null;
}

/**
 * In a plain browser, `?quick-look=<state>` draws the Quick Look rows of the onboarding and of
 * Preferences › General as on a Mac where the two extensions are `on`, `off` (turned off in System
 * Settings), `unset` (never chosen) or `unknown` (pluginkit couldn't be asked), where turning them
 * on `fails`, or in a copy that isn't the installed one (`elsewhere`), which the app refuses with
 * the words of quick_look.rs (#1872). Turn On turns them on but in the last two, and the dev page's
 * System Settings opens nowhere.
 */
export function devQuickLook(): {
  state: () => Promise<QuickLookState>;
  turnOn: () => Promise<QuickLookState>;
} | null {
  if (!import.meta.env.DEV || isTauri) return null;
  const asked = new URLSearchParams(location.search).get('quick-look');
  if (asked === null) return null;
  const election = (['on', 'off', 'unset', 'unknown'] as const).find((e) => e === asked) ?? 'unset';
  let state: QuickLookState = { preview: election, thumbnails: election };
  return {
    state: () => Promise.resolve(state),
    turnOn: () => {
      if (asked === 'elsewhere') {
        // NOT_INSTALLED in quick_look.rs, the words of the app's refusal.
        return Promise.reject(
          new Error(
            'Only the Redlines in Applications turns these on, and this copy runs from somewhere ' +
              'else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines ' +
              'Thumbnails in System Settings.',
          ),
        );
      }
      if (asked !== 'fails' && asked !== 'unknown') state = { preview: 'on', thumbnails: 'on' };
      return Promise.resolve(state);
    },
  };
}
