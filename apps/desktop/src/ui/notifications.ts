// Notifications: small cards for what the app says that is more than a passing word. News and
// questions stack in the lower-right corner of the window, where they must not interrupt, such as
// an update that is ready (#34); a warning (something went wrong, or may be lost) and a refusal that
// stays stack at the top center instead, under the title bar and above the line of passing words
// (`notice.ts`), where the person is looking (#1556). Which place a card is in follows from its
// kind (`messages.ts`). They are drawn in the theme's grays, never take the focus and never make a
// sound. Each says one thing, may offer an action, and can be dismissed; it stays until it is
// handled, unless it only passes by. Their buttons are on the keyboard's way, Esc dismisses the one
// that has the keyboard, and the keyboard then goes back to where it was.

import { readingMs, WORD_MS } from '@redlines/plugin-api';
import { icon } from './icons.ts';
import { isTopKind, type MessageKind } from './messages.ts';

export { WORD_MS };

/** How long a notification that passes by stays, unless the pointer or the keyboard is on it. */
export const PASSING_MS = 4000;

/** The time a notification is up before its words: the eye finding it, and the hand a moment. */
export const READING_BASE_MS = 2000;

/**
 * How long a notification that passes by stays on screen: the time to read its text (a base time
 * and its words at 200 a minute), or `timeout`, whichever is longer, so that a short one stays as
 * long as its caller asked and a long one is not gone before it is read.
 */
export function stayMs(text: string, timeout: number): number {
  return Math.max(timeout, readingMs(text, READING_BASE_MS));
}

interface NotificationAction {
  label: string;
  /** Does what the notification offers. The notification stays until this closes it. */
  run(notification: Notification): void;
}

export interface NotificationOptions {
  text: string;
  /**
   * What the message is, which decides where it shows (`messages.ts`): a refusal or a warning at
   * the top center, news or a question in the lower right. Every message the app shows says it, and
   * is in the table of the design; without one, a card that has buttons to answer with is a
   * question and any other is news.
   */
  kind?: MessageKind;
  action?: NotificationAction;
  /** A second button, beside the action, for what is less likely to be wanted (Allow Once, with Allow Always as the action, #529). */
  secondaryAction?: NotificationAction;
  /** The dismiss button's word, such as "Later"; without one, the button is a cross. */
  dismissLabel?: string;
  /**
   * Closes it after this many milliseconds, or after the time to read its text if that is longer
   * (`stayMs`); without it, it stays until it is handled. The time starts again each time the
   * pointer or the keyboard has been on it.
   */
  timeout?: number;
  /** A notification shown with the same key replaces this one. */
  key?: string;
  /** Called when the person dismisses it, not when it closes otherwise. */
  onDismiss?(): void;
}

export interface Notification {
  readonly element: HTMLElement;
  /** Takes it away. */
  close(): void;
  /** Turns its buttons off while its action is under way, or on again. */
  setBusy(busy: boolean): void;
}

/** The most cards that stay at the top center: a fourth takes the oldest one's place. */
export const TOP_CARDS = 3;

/** The kind of a notification that doesn't say: a question when it has buttons to answer with. */
export function kindOf(options: NotificationOptions): MessageKind {
  return (
    options.kind ??
    (options.action || options.secondaryAction || options.dismissLabel !== undefined
      ? 'ask'
      : 'news')
  );
}

export interface Notifications {
  show(options: NotificationOptions): Notification;
  /** Takes every notification away. */
  clear(): void;
  destroy(): void;
}

export interface NotificationsOptions {
  /**
   * Where the warnings and refusals stack, in the column at the top center that `createNotice`
   * makes. Without one they are in the corner with the rest.
   */
  top?: HTMLElement;
}

export function createNotifications(
  container: HTMLElement,
  options: NotificationsOptions = {},
): Notifications {
  const corner = document.createElement('section');
  corner.className = 'rl-notifications';
  corner.setAttribute('aria-label', 'Notifications');
  corner.setAttribute('aria-live', 'polite');
  container.append(corner);

  // The warnings and refusals, above the passing line, where the person is looking.
  let top: HTMLElement | null = null;
  if (options.top) {
    top = document.createElement('section');
    top.className = 'rl-notifications rl-notifications-top';
    top.setAttribute('aria-label', 'Warnings');
    // A warning that stays is an alert; the cards at the corner are read when it is quiet.
    top.setAttribute('role', 'alert');
    options.top.prepend(top);
  }
  const stackOf = (kind: MessageKind) => (top && isTopKind(kind) ? top : corner);

  const open = new Set<{ notification: Notification; key?: string; passes: boolean }>();
  // Where the keyboard was before it came to a notification, to give it back there.
  let returnTo: HTMLElement | null = null;
  const onFocus = (event: FocusEvent) => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      !corner.contains(target) &&
      !(top && top.contains(target))
    ) {
      returnTo = target;
    }
  };
  document.addEventListener('focusin', onFocus);
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
    returnTo = document.activeElement;
  }

  function show(options: NotificationOptions): Notification {
    for (const entry of open) {
      if (options.key !== undefined && entry.key === options.key) entry.notification.close();
    }

    const kind = kindOf(options);
    const card = document.createElement('div');
    card.className = 'rl-notification';
    card.dataset['kind'] = kind;
    if (options.key !== undefined) card.dataset['key'] = options.key;
    const text = document.createElement('p');
    text.className = 'rl-notification-text';
    text.textContent = options.text;
    const buttons = document.createElement('div');
    buttons.className = 'rl-notification-buttons';
    card.append(text, buttons);

    const makeButton = (className: string, label: string | null, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = className;
      if (label === null) {
        b.setAttribute('aria-label', 'Dismiss');
        b.append(icon('close', 12));
      } else {
        b.textContent = label;
      }
      b.addEventListener('click', onClick);
      buttons.append(b);
      return b;
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    let hovered = false;
    let closed = false;
    const notification: Notification = {
      element: card,
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        open.delete(entry);
        const hadFocus = card.contains(document.activeElement);
        card.remove();
        if (hadFocus) giveFocusBack();
      },
      setBusy(busy) {
        for (const b of buttons.querySelectorAll('button')) b.disabled = busy;
      },
    };
    const entry = { notification, key: options.key, passes: options.timeout !== undefined };
    const dismiss = () => {
      notification.close();
      options.onDismiss?.();
    };

    // The action comes last, where the Mac puts the default button. A card with only a cross has
    // it beside the text.
    const { action, dismissLabel } = options;
    if (dismissLabel === undefined) {
      makeButton('rl-notification-close', null, dismiss);
    } else {
      makeButton('rl-notification-dismiss', dismissLabel, dismiss);
    }
    if (options.secondaryAction) {
      card.classList.add('rl-notification-wide');
      const { secondaryAction } = options;
      makeButton('rl-notification-dismiss', secondaryAction.label, () =>
        secondaryAction.run(notification),
      );
    }
    if (action) makeButton('rl-notification-action', action.label, () => action.run(notification));
    if (!action && dismissLabel === undefined) card.classList.add('rl-notification-compact');

    // A notification that passes by waits while the pointer or the keyboard is on it.
    const wait = () => {
      clearTimeout(timer);
      if (options.timeout === undefined || hovered || card.contains(document.activeElement)) return;
      timer = setTimeout(() => notification.close(), stayMs(options.text, options.timeout));
    };
    card.addEventListener('pointerenter', () => {
      hovered = true;
      wait();
    });
    card.addEventListener('pointerleave', () => {
      hovered = false;
      wait();
    });
    card.addEventListener('focusin', wait);
    card.addEventListener('focusout', () => setTimeout(wait));
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    });

    open.add(entry);
    const stack = stackOf(kind);
    // At the top the cards cover the page: past the cap, the oldest that stays gives way.
    if (stack === top && options.timeout === undefined) {
      const staying = [...open].filter(
        (e) => e !== entry && e.notification.element.parentElement === top && !e.passes,
      );
      for (const old of staying.slice(0, Math.max(0, staying.length - (TOP_CARDS - 1)))) {
        old.notification.close();
      }
    }
    stack.append(card);
    wait();
    return notification;
  }

  function giveFocusBack() {
    if (returnTo?.isConnected) returnTo.focus();
  }

  return {
    show,
    clear() {
      for (const { notification } of [...open]) notification.close();
    },
    destroy() {
      for (const { notification } of [...open]) notification.close();
      document.removeEventListener('focusin', onFocus);
      corner.remove();
      top?.remove();
    },
  };
}
