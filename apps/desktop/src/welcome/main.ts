// The first run's window (#2350, design §5.11a): the onboarding's screens (the welcome, who the
// person is, the agents, Finder and Terminal, and the offer to try it, #2351) in a window of their own, which holds the commands they install
// with. The document window opens it (`open_welcome`), asks for it through the page's storage and
// runs the tour when it says it is done (welcome-request.ts). The window is as wide as the app's
// zoom and fits its height to the screen it shows, so that no screen scrolls; only where the
// screen is taller than the Mac's, the window stops at the Mac's and the words scroll above the
// buttons. It closes when the screens end; closed in the middle, it starts again at the next launch.

import { invoke } from '@tauri-apps/api/core';

import { createClaudeProvider } from '@redlines/agent-claude';
import { createCodexProvider } from '@redlines/agent-codex';
import type { AgentProvider } from '@redlines/plugin-api';
import { getCurrentWindow } from '@tauri-apps/api/window';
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
import { applyZoom, initialZoom } from '../zoom-level.ts';
import { forwardKeys, naturalBottom } from './fit.ts';
import caret from '../../src-tauri/icons/family/caret.png';
import '@redlines/themes/fonts.css';
import '@redlines/themes/tokens.css';
import '../zoom.css';
import '../ui/welcome-sheet.css';
import './welcome.css';
import { swallowBackAndForward } from '../text-system-keys.ts';

// ⌃⌘← and ⌃⌘→ do nothing here, without a sound (#2341).
swallowBackAndForward();

const isTauri = '__TAURI_INTERNALS__' in window;
/** On Windows the app has no agents yet: the screen of the agents says so. */
const noAgentsHere = isTauri ? agentsUnavailable() : null;

// The app's zoom, which the app hands the page: the frame's sizes are worked out from it (zoom.css).
applyZoom(document.documentElement, initialZoom() ?? 1);

let settings = loadSettings();
followTheme(document.documentElement, settings, { ...(isTauri ? { setAppearance } : {}) });
installContextMenus(document);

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

// A key pressed where nothing in the card has the focus (after a click on its words) still
// reaches the card: Escape skips, Tab goes to its fields and buttons.
forwardKeys(document);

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
/**
 * Makes the window as tall as what it shows, from its top: the screen's words, fields and buttons,
 * at whatever text size and zoom, so that nothing scrolls. The page measures in its own pixels, which
 * the zoom makes larger than the window's points; the ratio of the two converts. The app keeps the
 * window within the screen (`fit_welcome`), and says when it cut the height: then the words scroll,
 * and the buttons stay in view under them. Outside the app the page's own height stands in for the
 * screen's.
 */
async function fit(): Promise<void> {
  const card = document.querySelector<HTMLElement>('.rl-onb');
  if (!card) return;
  // What the card would take with nothing scrolling, even while its words scroll.
  const bottom = naturalBottom(card);
  if (!isTauri) {
    document.body.classList.toggle('rl-welcome-cut', bottom > window.innerHeight);
    return;
  }
  const win = getCurrentWindow();
  const scale = await win.scaleFactor();
  const inner = (await win.innerSize()).toLogical(scale);
  const points = inner.height / window.innerHeight;
  const wanted = Math.ceil(bottom * points);
  const cut = document.body.classList.contains('rl-welcome-cut');
  if (Math.abs(wanted - inner.height) < 1 && !cut) return;
  const nowCut = await invoke<boolean>('fit_welcome', { height: wanted });
  document.body.classList.toggle('rl-welcome-cut', nowCut);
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

try {
  const guessed = devIdentity() ?? (await guessedIdentity().catch(() => undefined));
  const git = guessed && { name: guessed.author.name, handle: guessed.author.handle };
  const hasQuickLook = onTauri ? await onTauri.quickLookAvailable() : true;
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
    icon: caret,
    restoreFocus: () => {},
  });
  // The onboarding is done with its questions, and the document window runs the tour.
  report(ended, true);
} catch (error) {
  // A page that failed before its screens ended: the document window isn't left waiting for a
  // window that never shows, and the setup starts again at the next launch.
  console.error('The first run’s window failed', error);
  report('skipped', false);
}
if (isTauri) await getCurrentWindow().close();
