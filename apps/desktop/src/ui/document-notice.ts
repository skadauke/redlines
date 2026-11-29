// What the document says of itself (#1325): that the file asks everyone to track changes, that it
// changed on disk or was moved, that it couldn't be saved. It is news that must not interrupt, so it
// is a notification in the lower-right corner, as the others are (AGENTS.md), and not a line over
// the title. It stays until its cross closes it, or the document no longer says it.

import type { Notification, Notifications } from './notifications.ts';

/** The key every document notice is shown with: a new one takes the place of the last. */
export const DOCUMENT_NOTICE_KEY = 'document-notice';

export interface DocumentNotice {
  /**
   * Shows what the document says, `text`, once; closes it for null. `onDismiss` runs when the
   * person closes it, for the document to stop saying it.
   */
  set(text: string | null, onDismiss: () => void): void;
}

export function createDocumentNotice(notifications: Pick<Notifications, 'show'>): DocumentNotice {
  let shown: { text: string; card: Notification } | null = null;
  return {
    set(text, onDismiss) {
      // The same notice again (the document reported for something else): it is up, or was closed.
      if (text !== null && shown?.text === text) return;
      shown?.card.close();
      shown = null;
      if (text === null) return;
      const card = notifications.show({ text, key: DOCUMENT_NOTICE_KEY, onDismiss });
      shown = { text, card };
    },
  };
}
