// A message that leaves by itself (#1863): it is up for the time its words take to read (`stayMs`,
// `reading.ts`), and waits while the pointer or the keyboard is on it. This is
// `@redlines/plugin-api/leaving`, apart from the API's index, which code without a page reads too.

import { stayMs } from './reading.ts';

/** A message that is waiting to leave. */
export interface Leaving {
  /** Stops waiting: the message is gone, or stays. */
  stop(): void;
}

/**
 * Calls `leave` once the message drawn in `element` has been up for its time (`stayMs` of `text`
 * and `floorMs`). It waits while the pointer rests on the element or the keyboard is in it, and the
 * whole time starts again when they have left.
 */
export function leaveWhenRead(
  element: HTMLElement,
  text: string,
  floorMs: number,
  leave: () => void,
): Leaving {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A message that takes another's place may come up under a pointer that is resting there.
  let hovered = element.matches(':hover');
  let stopped = false;
  const wait = () => {
    clearTimeout(timer);
    if (stopped || hovered || element.contains(element.ownerDocument.activeElement)) return;
    timer = setTimeout(
      () => {
        stop();
        leave();
      },
      stayMs(text, floorMs),
    );
  };
  const onEnter = () => {
    hovered = true;
    wait();
  };
  const onLeave = () => {
    hovered = false;
    wait();
  };
  // The keyboard has left only once the focus has landed somewhere else.
  const onFocusOut = () => setTimeout(wait);
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    element.removeEventListener('pointerenter', onEnter);
    element.removeEventListener('pointerleave', onLeave);
    element.removeEventListener('focusin', wait);
    element.removeEventListener('focusout', onFocusOut);
  };
  element.addEventListener('pointerenter', onEnter);
  element.addEventListener('pointerleave', onLeave);
  element.addEventListener('focusin', wait);
  element.addEventListener('focusout', onFocusOut);
  wait();
  return { stop };
}
