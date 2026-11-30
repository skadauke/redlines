// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { FIND_BAR_EVENT } from '@redlines/find';
import { createNotice } from './notice.ts';
import { createNoticeRoom, shiftBelowFind } from './notice-room.ts';
import { createNotifications } from './notifications.ts';

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

describe('shiftBelowFind (#1556)', () => {
  // A card in the middle of a 900 wide window, under the title bar; the bar at the top right.
  const card = box(300, 56, 600, 97);

  it('puts the column below the find bar when the two overlap', () => {
    expect(shiftBelowFind(card, box(428, 76, 888, 116))).toBe(116 + 8 - 56);
  });

  it('leaves it where it is when the bar is beside it, below it or gone', () => {
    expect(shiftBelowFind(card, box(928, 76, 1388, 116))).toBe(0);
    expect(shiftBelowFind(card, box(428, 140, 888, 180))).toBe(0);
    expect(shiftBelowFind(card, null)).toBe(0);
    expect(shiftBelowFind(null, box(428, 76, 888, 116))).toBe(0);
  });
});

describe('the column’s room', () => {
  afterEach(() => document.body.replaceChildren());

  function setup() {
    const main = document.createElement('div');
    const scroller = document.createElement('div');
    document.body.append(scroller, main);
    const notice = createNotice(main);
    const notifications = createNotifications(main, { top: notice.column });
    const room = createNoticeRoom(notice.column, scroller);
    return { notice, notifications, room };
  }

  /** Lays what happy-dom doesn't: the rectangles of the column's cards and of the find bar. */
  function lay(el: Element, rect: ReturnType<typeof box>) {
    el.getBoundingClientRect = () =>
      ({
        ...rect,
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
      }) as DOMRect;
  }

  it('moves below the find bar while it overlaps a card, and back when Find closes', () => {
    const { notice, notifications, room } = setup();
    const card = notifications.show({ text: 'Couldn’t save plan.md.', kind: 'warning' });
    const shiftNow = () => notice.column.style.getPropertyValue('--rl-notices-shift');
    lay(card.element, box(300, 56, 600, 97));
    const bar = document.createElement('div');
    bar.className = 'rl-find-bar';
    lay(bar, box(428, 76, 888, 116));
    document.body.append(bar);
    document.dispatchEvent(new Event(FIND_BAR_EVENT));
    expect(shiftNow()).toBe('68px');
    // The card is now drawn below the bar: asking again keeps it there, it doesn't jump back.
    lay(card.element, box(300, 124, 600, 165));
    document.dispatchEvent(new Event(FIND_BAR_EVENT));
    expect(shiftNow()).toBe('68px');
    bar.remove();
    document.dispatchEvent(new Event(FIND_BAR_EVENT));
    expect(shiftNow()).toBe('');
    room.destroy();
  });

  it('asks the editor to keep text below the cards while one shows, and not after', () => {
    const { notice, notifications, room } = setup();
    const margin = () => {
      const view = { state: null } as never;
      const source = (room.margin as unknown as { value: (v: unknown) => { top: number } | null })
        .value;
      return source(view);
    };
    expect(margin()).toBeNull();
    const card = notifications.show({ text: 'Couldn’t save plan.md.', kind: 'warning' });
    lay(notice.column, box(0, 56, 900, 105));
    expect(margin()).toEqual({ top: 105 });
    card.close();
    expect(margin()).toBeNull();
    room.destroy();
  });
});
