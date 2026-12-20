// The update host of a plain page in development (`pnpm dev`, `?agent-updates`): Claude Code has a
// newer version out and its skill is older than the app's (Codex's is as new), so that the notification, its Update and
// Not Now, and the palette's commands can be seen and checked in a browser. Never in a release
// build, and never in the app.

import type { UpdateHost } from './agent-updates.ts';

export function devUpdateHost(): UpdateHost {
  const found: Record<string, { installed: string; latest: string }> = {
    claude: { installed: '2.1.400', latest: '2.2.0' },
    codex: { installed: '0.40.0', latest: '0.40.0' },
  };
  let skill = 2;
  return {
    agents: [
      { id: 'claude', name: 'Claude', program: 'Claude Code' },
      { id: 'codex', name: 'Codex' },
    ].map(({ id, name, program }) => ({
      id,
      name,
      ...(program === undefined ? {} : { program }),
      installed: () => Promise.resolve(found[id]?.installed),
    })),
    latest: (id) => Promise.resolve(found[id]?.latest ?? '0.0.0'),
    // An update takes a moment, and leaves the program as new as the one that is out.
    update: (id) =>
      new Promise((resolve) =>
        setTimeout(() => {
          const one = found[id];
          if (one) one.installed = one.latest;
          resolve({ ok: true, message: '' });
        }, 600),
      ),
    skill: {
      status: (id) =>
        Promise.resolve({
          state: id !== 'claude' || skill === 3 ? ('current' as const) : ('older' as const),
          version: id === 'claude' ? skill : 3,
          current: 3,
        }),
      install: () => {
        skill = 3;
        return Promise.resolve({});
      },
    },
  };
}
