// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRACKING_FOR_EVERYONE, CHANGED_ON_DISK } from '../document.ts';
import { createDocumentNotice } from './document-notice.ts';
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
    notice.set(TRACKING_FOR_EVERYONE, dismiss);
    expect(texts()).toEqual([TRACKING_FOR_EVERYONE]);
    // The document reports again, saying the same: one card still.
    notice.set(TRACKING_FOR_EVERYONE, dismiss);
    expect(cards()).toHaveLength(1);
    cards()[0]!.querySelector<HTMLButtonElement>('.rl-notification-close')!.click();
    expect(cards()).toHaveLength(0);
    expect(dismiss).toHaveBeenCalledOnce();
    // The document then says nothing, as `dismissNotice` makes it, and nothing comes back.
    notice.set(null, dismiss);
    expect(cards()).toHaveLength(0);
  });

  it('takes the place of the one before, and goes when the document no longer says it', () => {
    notifications = createNotifications(document.body);
    const notice = createDocumentNotice(notifications);
    const dismiss = vi.fn();
    notice.set(TRACKING_FOR_EVERYONE, dismiss);
    notice.set(CHANGED_ON_DISK, dismiss);
    expect(texts()).toEqual([CHANGED_ON_DISK]);
    // Saved, say: the document says nothing now, and its card goes, with no dismissal.
    notice.set(null, dismiss);
    expect(cards()).toHaveLength(0);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('stays beside other notifications, which it leaves alone', () => {
    notifications = createNotifications(document.body);
    notifications.show({ text: 'Redlines 0.3 is ready.' });
    const notice = createDocumentNotice(notifications);
    notice.set(CHANGED_ON_DISK, () => {});
    notice.set(null, () => {});
    expect(texts()).toEqual(['Redlines 0.3 is ready.']);
  });
});
