// Whether the app's two Quick Look extensions are on (#1872): the preview that Space shows in Finder,
// and the thumbnails Finder draws. The app reads what this user chose for each from `pluginkit`
// (quick_look.rs, `quick_look_state`) and can turn both on itself (`turn_on_quick_look`), as their
// switches in System Settings do; where that doesn't take, it opens System Settings at the Quick Look
// extensions and names the two switches as System Settings shows them. The onboarding's Quick Look
// row and Preferences' read the same state. No command here: the windows call them.

/**
 * What this user chose for one extension: on, off, never chosen (the system's default applies,
 * which nothing can read), not registered with macOS at all, or unknown, where the app couldn't
 * ask (pluginkit failed or took too long).
 */
export type Election = 'on' | 'off' | 'unset' | 'missing' | 'unknown';

/** Both extensions, as the app's `quick_look_state` answers. */
export interface QuickLookState {
  preview: Election;
  thumbnails: Election;
}

/** The two switches, in the words System Settings uses (their `CFBundleDisplayName`). */
export const QUICK_LOOK_SWITCHES = 'Redlines Quick Look and Redlines Thumbnails';

/** Whether both are on, chosen so, as nothing else can be told. */
export function quickLookOn(state: QuickLookState): boolean {
  return state.preview === 'on' && state.thumbnails === 'on';
}

/** Whether the app couldn't read either one. */
export function quickLookUnknown(state: QuickLookState): boolean {
  return state.preview === 'unknown' || state.thumbnails === 'unknown';
}

/** Whether either was turned off in System Settings. */
export function quickLookTurnedOff(state: QuickLookState): boolean {
  return state.preview === 'off' || state.thumbnails === 'off';
}

/** What to do where the app couldn't turn them on, said once System Settings is open. */
export const QUICK_LOOK_IN_SETTINGS = `System Settings is open at the Quick Look extensions: turn on ${QUICK_LOOK_SWITCHES} there.`;
