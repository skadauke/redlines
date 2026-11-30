// For tests: what the bubble would measure. happy-dom lays nothing out, so a test says how high the
// parts of the bubble are, and this puts each where the column lays it, one under the other, from
// the padding at the top: the exchange as high as it is shown, then the live line, the actions and
// the composer.

/** The padding above the exchange, and the margins between the parts under it, in pixels. */
const PADDING = 6;
const LIVE_MARGIN = 2;
const GAP = 6;

export interface Parts {
  /** The height of all the exchange's text, which it scrolls when it is shown at less. */
  all: number;
  /** The height the exchange is shown at: less than `all` when the bubble is too small for it. */
  shown: number;
  live?: number;
  actions?: number;
  composer: number;
}

const define = (el: Element, name: string, value: number) =>
  Object.defineProperty(el, name, { configurable: true, get: () => value });

/**
 * Lays out the bubble `root` as `parts` say. Returns the height of what is not the exchange: from
 * the top of the box to the end of the composer, less the exchange's own, which is what the bubble
 * holds at the least besides a part of the exchange and the padding under the composer.
 */
export function fakeLayout(root: HTMLElement, parts: Parts): number {
  const part = (selector: string) => {
    const found = root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`No ${selector} in the bubble`);
    return found;
  };
  const place = (selector: string, top: number, height: number): number => {
    const el = part(selector);
    define(el, 'offsetTop', top);
    define(el, 'offsetHeight', height);
    return top + height;
  };
  const exchange = part('.rl-qa-exchange');
  define(exchange, 'scrollHeight', parts.all);
  let bottom = place('.rl-qa-exchange', PADDING, parts.shown);
  bottom = place('.rl-qa-live', bottom + LIVE_MARGIN, parts.live ?? 0);
  bottom = place('.rl-qa-actions', bottom + GAP, parts.actions ?? 0);
  bottom = place('.rl-qa-composer', bottom + GAP, parts.composer);
  return bottom - parts.shown;
}
