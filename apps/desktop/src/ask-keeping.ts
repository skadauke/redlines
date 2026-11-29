// What the app keeps for Ask's bubble (#1378), on this Mac and never in a document: the size the
// person gave it by its edges, and whether they were told that every ask is kept in the sidebar's
// Chat. The hint is said once, the first time a bubble with an answer is closed, as a tip on the
// Chat tab (`ui/chat-tip.ts`); after that, never again. A bubble closed with no answer leaves it
// for later.

import type { BubbleSize } from '@redlines/agents';

const SIZE_KEY = 'redlines.ask-bubble-size';
const HINT_KEY = 'redlines.ask-chat-hint';

/** What the hint says. */
export const CHAT_HINT = 'Every ask is kept in Chat.';

/** How long the sidebar takes to slide open (`.rl-sidebar`'s width transition), and a little more. */
export const SIDEBAR_SLIDE_MS = 240;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The bubble's size, kept in `store`: null when none was kept, or what was kept can't be read. */
export function bubbleSizeIn(store: Store): {
  load(): BubbleSize | null;
  save(size: BubbleSize): void;
} {
  return {
    load() {
      try {
        const value: unknown = JSON.parse(store.getItem(SIZE_KEY) ?? 'null');
        if (typeof value !== 'object' || value === null) return null;
        const { width, height } = value as Record<string, unknown>;
        if (typeof width !== 'number' || !Number.isFinite(width)) return null;
        return {
          width,
          height: typeof height === 'number' && Number.isFinite(height) ? height : null,
        };
      } catch {
        return null;
      }
    },
    save(size) {
      try {
        store.setItem(SIZE_KEY, JSON.stringify(size));
      } catch {
        // Kept for the window only (Ask keeps it), then.
      }
    },
  };
}

export interface ChatHintDeps {
  store: Store;
  /** Shows the hint, pointing at the Chat tab. */
  show(text: string): void;
}

/**
 * What a closed bubble does: the first one closed that had an answer says, once, where the answer
 * is kept. A bubble closed with no answer has nothing in the chat, and says nothing.
 */
export function chatHint(deps: ChatHintDeps): (info: { kept: boolean }) => void {
  let shown = false;
  return ({ kept }) => {
    if (!kept || shown) return;
    try {
      if (deps.store.getItem(HINT_KEY) !== null) {
        shown = true;
        return;
      }
      deps.store.setItem(HINT_KEY, '1');
    } catch {
      // Said once in this window, then.
    }
    shown = true;
    deps.show(CHAT_HINT);
  };
}
