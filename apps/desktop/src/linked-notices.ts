// A refusal that has a way out the person can take from the notice itself (#1601): "Add your name
// in Preferences to track changes." offers Open Preferences, which shows the pane where the name is
// set, and "The list of changes at the end of this file is damaged…" offers Open in Plain, where the
// ledger can be fixed. Both are refusals, so they are cards at the top center (`messages.ts`), with
// the one button; every other refusal is passing words. The editor and the format say the words
// (`NEEDS_AUTHOR`, `UNREADABLE_LEDGER`), and this reads them back.

import { NEEDS_AUTHOR } from '@redlines/editor';
import { UNREADABLE_LEDGER } from '@redlines/format';
import type { NotificationOptions } from './ui/notifications.ts';

/** How long such a card stays unless the pointer or the keyboard is on it: it has a button to read. */
const LINKED_MS = 8000;

/** What the notices' buttons do. */
interface LinkedActions {
  /** Shows Preferences, on the pane where the person's name is set. */
  openPreferences: () => void;
  /** Shows the document in Plain, where its text is the file's own. */
  openInPlain: () => void;
}

/** The card for a refusal that offers a button, or null for a message that has none. */
export function linkedNotice(message: string, actions: LinkedActions): NotificationOptions | null {
  const offer = (label: string, run: () => void): NotificationOptions => ({
    key: 'linked-notice',
    kind: 'refusal',
    text: message,
    timeout: LINKED_MS,
    action: {
      label,
      run: (card) => {
        card.close();
        run();
      },
    },
  });
  if (message === NEEDS_AUTHOR) return offer('Open Preferences', actions.openPreferences);
  if (message === UNREADABLE_LEDGER) return offer('Open in Plain', actions.openInPlain);
  return null;
}
