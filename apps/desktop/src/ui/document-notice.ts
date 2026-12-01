// What the document says of itself (#1325): that the file asks everyone to track changes, that it
// changed on disk or was moved, that it couldn't be saved, what it refused. It is a card that stays
// until its cross closes it, or the document no longer says it. Where it shows follows from what it
// is (#1556, `messages.ts`): news, such as a file's own setting or a change that came in, in the
// lower-right corner, and a warning or a refusal at the top center.

import type { MessageKind } from './messages.ts';
import type { Notification, Notifications } from './notifications.ts';

/** The key every document notice is shown with: a new one takes the place of the last. */
const DOCUMENT_NOTICE_KEY = 'document-notice';

interface DocumentNotice {
  /**
   * Shows what the document says, `text`, once, as a message of `kind`; closes it for null.
   * `onDismiss` runs when the person closes it, for the document to stop saying it.
   */
  set(text: string | null, kind: MessageKind, onDismiss: () => void): void;
}

export function createDocumentNotice(notifications: Pick<Notifications, 'show'>): DocumentNotice {
  let shown: { text: string; kind: MessageKind; card: Notification } | null = null;
  return {
    set(text, kind, onDismiss) {
      // The same notice again (the document reported for something else): it is up, or was closed.
      if (text !== null && shown?.text === text && shown.kind === kind) return;
      shown?.card.close();
      shown = null;
      if (text === null) return;
      const card = notifications.show({ text, kind, key: DOCUMENT_NOTICE_KEY, onDismiss });
      shown = { text, kind, card };
    },
  };
}
