// The system a window runs on, for the little that differs by it in the page: which modifier
// "Cmd or Ctrl" is, and which keys the system keeps for itself (docs/platforms.md).

export type System = 'mac' | 'windows' | 'linux';

/** The system the page runs on, from the browser's platform: anything not the Mac's or Windows' is Linux's. */
export function currentSystem(
  platform: string = typeof navigator === 'undefined' ? '' : navigator.platform,
): System {
  if (/Mac|iPhone|iPad/.test(platform)) return 'mac';
  if (/Win/.test(platform)) return 'windows';
  return 'linux';
}

/** The system's name, as a sentence says it. */
export function systemName(system: System): string {
  return { mac: 'macOS', windows: 'Windows', linux: 'Linux' }[system];
}
