// The first run's window (#2350, design §5.11a): the onboarding's first three screens (who the person
// is, the agents, the installs) in a window of their own, which holds the commands they install
// with. The document window opens it (`open_welcome`), asks for it through the page's storage and
// runs the tour when it says it is done (welcome-request.ts). The window fits its height to the
// screen it shows, so that no screen scrolls at any text size or zoom, and closes when the screens
// end; closed in the middle, it starts again at the next launch.

import { createClaudeProvider } from '@redlines/agent-claude';
import { createCodexProvider } from '@redlines/agent-codex';
import type { AgentProvider } from '@redlines/plugin-api';
import { LogicalSize, getCurrentWindow } from '@tauri-apps/api/window';
import { agentsUnavailable } from '../agents-available.ts';
import { findProgram, runProgram } from '../agent-program-calls.ts';
import { setAppearance } from '../appearance-command.ts';
import { devIdentity, devQuickLook } from '../dev-answers.ts';
import { guessedIdentity } from '../identity.ts';
import { runWelcome, type InstallResult } from '../onboarding.ts';
import { noteFinished } from '../onboarding-state.ts';
import { QUICK_LOOK_IN_SETTINGS, quickLookOn, type QuickLookState } from '../quick-look-state.ts';
import { loadSettings, updateSettings } from '../settings.ts';
import { installContextMenus } from '../ui/context-menu.ts';
import { followTheme } from '../window-theme.ts';
import { reportWelcome, type WelcomeResult } from '../welcome-request.ts';
import '@redlines/themes/fonts.css';
import '@redlines/themes/tokens.css';
import '../zoom.css';
import '../ui/welcome-sheet.css';
import './welcome.css';

const isTauri = '__TAURI_INTERNALS__' in window;
/** On Windows the app has no agents yet: the screen of the agents says so. */
const noAgentsHere = isTauri ? agentsUnavailable() : null;

let settings = loadSettings();
followTheme(document.documentElement, settings, { ...(isTauri ? { setAppearance } : {}) });
installContextMenus(document);

const guessed = devIdentity() ?? (await guessedIdentity().catch(() => undefined));
const git = guessed && { name: guessed.author.name, handle: guessed.author.handle };
const devQuickLookState = devQuickLook();

/** The agents found on this Mac, asked of their programs as Preferences asks. */
async function found(): Promise<{ id: string; name: string }[]> {
  const refuse = () => Promise.reject(new Error('The first run starts no agent.'));
  const processes = { which: findProgram, exec: runProgram, start: refuse };
  const providers: AgentProvider[] = [
    createClaudeProvider(processes),
    createCodexProvider(processes),
  ];
  const states = await Promise.all(
    providers.map(async (provider) => {
      const state = await (!isTauri && import.meta.env.DEV
        ? import('../preferences/dev-detect.ts').then(({ devDetect }) => devDetect(provider.id))
        : provider.detect());
      return { provider, state };
    }),
  );
  return states
    .filter(({ state }) => state.found)
    .map(({ provider }) => ({ id: provider.id, name: provider.name }));
}

const pretend = async (line: string): Promise<InstallResult> => {
  await new Promise((resolve) => setTimeout(resolve, 150));
  return { ok: true, line };
};

const onTauri = isTauri ? await import('../onboarding-tauri.ts') : null;
const installs = onTauri
  ? onTauri.tauriInstalls
  : {
      skills: () => pretend('Installed for Claude and Codex.'),
      quickLook: async () => {
        let state: QuickLookState | null;
        try {
          state = await (devQuickLookState?.turnOn() ?? Promise.resolve(null));
        } catch (refusal) {
          return { ok: false, line: refusal instanceof Error ? refusal.message : String(refusal) };
        }
        return state === null || quickLookOn(state)
          ? pretend('On: press Space on a document in Finder.')
          : pretend(QUICK_LOOK_IN_SETTINGS);
      },
      commandLine: () => pretend('Installed: type redlines in Terminal.'),
    };
const hasQuickLook = onTauri ? await onTauri.quickLookAvailable() : true;

/**
 * Makes the window as tall as what it shows, from its top: the screen's words, fields and buttons,
 * at whatever text size and zoom, so that nothing scrolls. The page measures in its own pixels, which
 * the zoom makes larger than the window's points; the ratio of the two converts.
 */
async function fit(): Promise<void> {
  if (!isTauri) return;
  const win = getCurrentWindow();
  const scale = await win.scaleFactor();
  const inner = (await win.innerSize()).toLogical(scale);
  const points = inner.height / window.innerHeight;
  // The card's own bottom: the body is never shorter than the window, so its height can't shrink it.
  const card = document.querySelector('.rl-onb');
  if (!card) return;
  const wanted = Math.ceil(card.getBoundingClientRect().bottom * points);
  if (Math.abs(wanted - inner.height) < 1) return;
  await win.setSize(new LogicalSize(inner.width, wanted));
}

// The title bar's room at the top of the card drags the window, as a title bar would.
document.addEventListener('mousedown', (event) => {
  if (!isTauri || event.button !== 0 || event.clientY > 32) return;
  if (event.target instanceof Element && event.target.closest('button, input, select')) return;
  void getCurrentWindow().startDragging();
});

let shown = false;
const resized = new ResizeObserver(() => {
  void fit()
    .catch((error: unknown) => console.error('Could not fit the first run’s window', error))
    .then(async () => {
      if (shown || !isTauri) return;
      shown = true;
      await document.fonts.ready;
      await getCurrentWindow().show();
      await getCurrentWindow().setFocus();
    });
});
// The card is drawn by runWelcome below; each screen it draws changes its size.
const watchCard = new MutationObserver(() => {
  const card = document.querySelector('.rl-onb');
  if (!card) return;
  watchCard.disconnect();
  resized.observe(card);
});
watchCard.observe(document.body, { childList: true, subtree: true });

let reported = false;
/** Says how the screens ended, once. `finished` notes the onboarding done, so that the next launch
 * doesn't show it; a window closed in the middle leaves it to start again at the next launch. */
function report(result: WelcomeResult, finished: boolean): void {
  if (reported) return;
  reported = true;
  if (finished) noteFinished(localStorage);
  reportWelcome(result);
}

// Closing the window (⌘W) in the middle ends the setup with no tour, as quitting would.
if (isTauri) {
  void getCurrentWindow().onCloseRequested(() => report('skipped', false));
}

const ended = await runWelcome({
  container: document.body,
  identity: settings.identity ?? git ?? { name: '', handle: '' },
  // Where the guess came from, only while it is what the fields show (#1869).
  ...(!settings.identity && guessed?.from ? { identityFrom: guessed.from } : {}),
  saveIdentity: (name, handle) => {
    settings = updateSettings({ identity: { name, handle } });
  },
  color: settings.authorColor,
  saveColor: (color) => {
    settings = updateSettings({ authorColor: color });
  },
  agents: noAgentsHere ? () => Promise.resolve([]) : found,
  ...(noAgentsHere ? { agentsUnavailable: noAgentsHere } : {}),
  defaultAgent: settings.defaultAgent,
  saveDefaultAgent: (id) => {
    settings = updateSettings({ defaultAgent: id });
  },
  quickLook: hasQuickLook,
  quickLookOn: onTauri
    ? onTauri.quickLookAlreadyOn
    : () => (devQuickLookState?.state() ?? Promise.reject(new Error('none'))).then(quickLookOn),
  install: installs,
  restoreFocus: () => {},
});
// The onboarding is done with its questions, and the document window runs the tour.
report(ended, true);
if (isTauri) await getCurrentWindow().close();
