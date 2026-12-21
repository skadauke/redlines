// What the Agents pane shows in a plain page in development (`pnpm dev`), where there are no agent
// programs to ask: both found and signed in, as the page's scripted agent stands in for Claude. It
// lets the pane's list, the agents' sheets and the journeys be seen in a browser. Never in a
// release build, and never in the app.

import type { SetupResult } from '@redlines/agents';
import { updateResult } from '../agent-setup-result.ts';
import type { AgentState } from '@redlines/plugin-api';

const FOUND: Record<string, AgentState> = {
  claude: { found: true, signedIn: true, version: '2.1.400', path: '/opt/agents/bin/claude' },
  codex: { found: true, signedIn: true, version: '0.40.0', path: '/opt/agents/bin/codex' },
};

/** The scripted state of an agent of the page. */
export const devDetect = (id: string): Promise<AgentState> =>
  Promise.resolve(FOUND[id] ?? { found: false, help: 'No such agent.' });

/**
 * The page's update (#1889): it takes a moment, so that it can be seen running, and brings the
 * agent to the newest version; `?update=fail` in the page's address makes it fail, with a log.
 */
export const devUpdate = (id: string): Promise<SetupResult> =>
  new Promise((resolve) =>
    setTimeout(() => {
      if (new URLSearchParams(location.search).get('update') === 'fail') {
        // As the app says it: an updater that may not write where the program is.
        resolve(
          updateResult({
            ran: `npm install -g ${id === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code'}@latest`,
            ok: false,
            code: 243,
            last_line: 'npm error code EACCES',
            timed_out: false,
            stopped: false,
            quick: false,
            logged: true,
          }),
        );
        return;
      }
      const found = FOUND[id];
      if (found?.found) FOUND[id] = { ...found, version: id === 'codex' ? '0.41.0' : '2.1.400' };
      resolve({ ok: true, message: '' });
    }, 1500),
  );

/** The newest version, as the page says: Codex has a newer one, Claude Code is current. */
export const devLatest = (id: string): Promise<string> =>
  id === 'codex' ? Promise.resolve('0.41.0') : Promise.resolve('2.1.400');
