// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHANGED_ON_DISK,
  DELETED_ON_DISK,
  PICTURE_LINKS_NOT_SAVED,
  TRACKING_FOR_EVERYONE,
} from '../document.ts';
import { createDocumentNotice } from './document-notice.ts';
import { createNotice } from './notice.ts';
import { createNotifications, type Notifications } from './notifications.ts';

let notifications: Notifications | null = null;
afterEach(() => {
  notifications?.destroy();
  notifications = null;
  document.body.replaceChildren();
});

const cards = () => [...document.querySelectorAll('.rl-notification')];
const texts = () => cards().map((card) => card.querySelector('.rl-notification-text')?.textContent);

describe('the document’s notice (#1325)', () => {
  it('is a notification in the corner, shown once, and closed by its cross', () => {
    notifications = createNotifications(document.body);
    const notice = createDocumentNotice(notifications);
    const dismiss = vi.fn();
    notice.set(TRACKING_FOR_EVERYONE, 'news', dismiss);
    expect(texts()).toEqual([TRACKING_FOR_EVERYONE]);
    // The document reports again, saying the same: one card still.
    notice.set(TRACKING_FOR_EVERYONE, 'news', dismiss);
    expect(cards()).toHaveLength(1);
    cards()[0]!.querySelector<HTMLButtonElement>('.rl-notification-close')!.click();
    expect(cards()).toHaveLength(0);
    expect(dismiss).toHaveBeenCalledOnce();
    // The document then says nothing, as `dismissNotice` makes it, and nothing comes back.
    notice.set(null, 'news', dismiss);
    expect(cards()).toHaveLength(0);
  });

  it('takes the place of the one before, and goes when the document no longer says it', () => {
    notifications = createNotifications(document.body);
    const notice = createDocumentNotice(notifications);
    const dismiss = vi.fn();
    notice.set(TRACKING_FOR_EVERYONE, 'news', dismiss);
    notice.set(CHANGED_ON_DISK, 'news', dismiss);
    expect(texts()).toEqual([CHANGED_ON_DISK]);
    // Saved, say: the document says nothing now, and its card goes, with no dismissal.
    notice.set(null, 'news', dismiss);
    expect(cards()).toHaveLength(0);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('stays beside other notifications, which it leaves alone', () => {
    notifications = createNotifications(document.body);
    notifications.show({ text: 'Redlines 0.3 is ready.' });
    const notice = createDocumentNotice(notifications);
    notice.set(CHANGED_ON_DISK, 'news', () => {});
    notice.set(null, 'news', () => {});
    expect(texts()).toEqual(['Redlines 0.3 is ready.']);
  });
});

describe('where the document’s notice shows (#1556)', () => {
  const where = (card: Element) => (card.closest('.rl-notifications-top') ? 'top' : 'corner');

  it('puts news in the corner, and a warning or a refusal at the top center', () => {
    const top = createNotice(document.body);
    notifications = createNotifications(document.body, { top: top.column });
    const notice = createDocumentNotice(notifications);
    notice.set(CHANGED_ON_DISK, 'news', () => {});
    expect(cards().map(where)).toEqual(['corner']);
    notice.set(DELETED_ON_DISK, 'warning', () => {});
    expect(texts()).toEqual([DELETED_ON_DISK]);
    expect(cards().map(where)).toEqual(['top']);
    notice.set('There is already a file called b.md.', 'refusal', () => {});
    expect(cards().map(where)).toEqual(['top']);
    notice.set(PICTURE_LINKS_NOT_SAVED, 'warning', () => {});
    expect(texts()).toEqual([PICTURE_LINKS_NOT_SAVED]);
  });

  it('shows the same words again when what they are has changed', () => {
    const top = createNotice(document.body);
    notifications = createNotifications(document.body, { top: top.column });
    const notice = createDocumentNotice(notifications);
    notice.set('Something.', 'news', () => {});
    notice.set('Something.', 'warning', () => {});
    expect(cards().map(where)).toEqual(['top']);
  });
});
