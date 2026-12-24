// The level of the window zoom a page starts at, and `--rl-zoom` set to it (design §5.1), apart from
// zoom.ts, which talks to the app: a window that only lays itself out at the app's zoom, as the
// first run's does, imports this and is granted none of the app's zoom commands.

import { ZOOM_LADDER } from './text-size.ts';

/** The level the app's initialization script handed this page (`window.__REDLINES_ZOOM__`), if a rung. */
export function initialZoom(): number | null {
  const level = (window as unknown as { __REDLINES_ZOOM__?: unknown }).__REDLINES_ZOOM__;
  return typeof level === 'number' && ZOOM_LADDER.includes(level) ? level : null;
}

/** Sets `--rl-zoom` on `root`. */
export function applyZoom(root: HTMLElement, level: number): void {
  root.style.setProperty('--rl-zoom', String(level));
}
