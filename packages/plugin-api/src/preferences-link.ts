// A Preferences setting named in a sentence is a link to it (#1879): "Preferences › Agents" in "To
// stop being asked, set Agents may read in Preferences › Agents." opens Preferences at the Agents
// pane, scrolled to Agents may read, which it marks for a moment. One helper for every such sentence,
// so that they read and behave alike.
//
// The link is made only where the app's own sentence puts it: the caller gives the words before and
// after it, and the pane, from a fixed list, gives its words. Nothing is looked for in the text,
// which may hold words someone else wrote (an agent's name), so they can never make a link or choose
// where it goes. The link is a button, not an `<a href>`: it asks the app to open its own window,
// and never navigates, so nothing that decides where a link may go is asked.

/** The panes of the Preferences window, by the name the interface gives them. */
const PANES = {
  general: 'General',
  appearance: 'Appearance',
  editor: 'Editor',
  agents: 'Agents',
  shortcuts: 'Shortcuts',
} as const;

/** A pane of the Preferences window, as the app asks for it. */
export type PreferencesPane = keyof typeof PANES;

/** Where a link in a sentence goes: a pane, and the setting in it (its row's label), if one. */
export interface PreferencesLinkTarget {
  pane: PreferencesPane;
  setting?: string;
}

/**
 * `before`, a link to `target` whose words are "Preferences › <the pane's name>", then `after`. The
 * link calls `open` with `target`. Without `open` (the page can't open Preferences) the words are
 * text, and the sentence reads the same. `className` gives the button the look of the links around
 * it; it is `rl-prefs-link` too.
 */
export function preferencesLinked(
  before: string,
  target: PreferencesLinkTarget,
  after: string,
  open: ((target: PreferencesLinkTarget) => void) | undefined,
  className?: string,
): DocumentFragment {
  const words = `Preferences › ${PANES[target.pane]}`;
  const fragment = document.createDocumentFragment();
  if (before) fragment.append(before);
  if (!open) fragment.append(words);
  else {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = className ? `rl-prefs-link ${className}` : 'rl-prefs-link';
    link.textContent = words;
    link.setAttribute(
      'aria-label',
      target.setting ? `Open ${words} at ${target.setting}` : `Open ${words}`,
    );
    link.addEventListener('click', (event) => {
      // A link inside something that acts on a click (a note, a card) is its own action.
      event.stopPropagation();
      open(target);
    });
    fragment.append(link);
  }
  if (after) fragment.append(after);
  return fragment;
}
