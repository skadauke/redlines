// A Preferences setting named in a sentence is a link to it (#1879): "Preferences › Agents" in "To
// stop being asked, set Agents may read in Preferences › Agents." opens Preferences at the Agents
// pane, scrolled to Agents may read, which it marks for a moment. One helper for every such sentence,
// so that they read and behave alike.
//
// The link is a button, not an `<a href>`: it asks the app to open its own window, and never
// navigates, so nothing that decides where a link may go is asked.

/** The panes of the Preferences window, by the name the interface gives them. */
const PANES = {
  General: 'general',
  Appearance: 'appearance',
  Editor: 'editor',
  Agents: 'agents',
  Shortcuts: 'shortcuts',
} as const;

/** A pane of the Preferences window, as the app asks for it. */
export type PreferencesPane = (typeof PANES)[keyof typeof PANES];

/** Where a link in a sentence goes: a pane, and the setting in it (its row's label), if one. */
export interface PreferencesLinkTarget {
  pane: PreferencesPane;
  setting?: string;
}

const NAMED = /Preferences › (General|Appearance|Editor|Agents|Shortcuts)/;

/**
 * `text`, with the first "Preferences › <Pane>" in it a link that calls `open` with the pane and
 * `setting`, the label of the row the sentence names (as it is shown). Plain text when there is no
 * `open` (the page can't open Preferences) or the sentence names no pane. `className` gives the
 * button the look of the links around it; it is `rl-prefs-link` too.
 */
export function preferencesLinked(
  text: string,
  open: ((place: PreferencesLinkTarget) => void) | undefined,
  options: { setting?: string; className?: string } = {},
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const found = open ? NAMED.exec(text) : null;
  if (!found || !open) {
    fragment.append(text);
    return fragment;
  }
  const pane = PANES[found[1] as keyof typeof PANES];
  const place: PreferencesLinkTarget = options.setting
    ? { pane, setting: options.setting }
    : { pane };
  const link = document.createElement('button');
  link.type = 'button';
  link.className = options.className ? `rl-prefs-link ${options.className}` : 'rl-prefs-link';
  link.textContent = found[0];
  link.setAttribute(
    'aria-label',
    options.setting ? `Open ${found[0]} at ${options.setting}` : `Open ${found[0]}`,
  );
  link.addEventListener('click', (event) => {
    // A link inside something that acts on a click (a note, a card) is its own action.
    event.stopPropagation();
    open(place);
  });
  const before = text.slice(0, found.index);
  const after = text.slice(found.index + found[0].length);
  if (before) fragment.append(before);
  fragment.append(link);
  if (after) fragment.append(after);
  return fragment;
}
