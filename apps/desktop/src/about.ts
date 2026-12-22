// About Redlines: the app's name and its build tag, which says which build this is, for telling
// testers' copies apart (src-tauri/src/build_tag.rs). The About item opens a small window of the
// app's own (`open_about`, src/about/main.ts), on every system, and it is the only place that shows
// the build tag.

import { invoke } from '@tauri-apps/api/core';

export interface About {
  name: string;
  /** `0.1.0` for a release, `0.1.0-dev` for any other build. */
  version: string;
  /** The commit, `1a2b3c4`, and for any build but a release the time it was built. */
  build: string;
}

export function loadAbout(): Promise<About> {
  return invoke<About>('about');
}

/** The version line: "Version 0.1.0 (1a2b3c4)", as the system's About panel showed the build tag. */
export function versionLine(about: About): string {
  return `Version ${about.version} (${about.build})`;
}

/**
 * Writes the version line into `element`: "Version 0.1.0 " and then the build tag in its
 * parentheses, in a span that never breaks (#2231). A test build's tag is long
 * (`build 25 · 1a2b3c4-20261101.1430`), and the line may break only before it, so that the tag goes
 * whole to a line of its own, never split at its hyphen or its spaces.
 */
export function showVersion(element: HTMLElement, about: About): void {
  if (!about.version) {
    element.textContent = '';
    return;
  }
  const build = element.ownerDocument.createElement('span');
  build.className = 'rl-about-build';
  build.textContent = `(${about.build})`;
  element.replaceChildren(`Version ${about.version} `, build);
}

/** The copyright line, which is the license's own (LICENSE). */
export const COPYRIGHT = 'Copyright © 2026 Stephan Kadauke';
