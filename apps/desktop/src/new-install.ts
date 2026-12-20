// Help › Start as a New Install… and Restore My Setup (#1874), in builds that aren't releases.
//
// Start as a New Install… asks first, in a question that says what it sets aside; then every
// window asks about its unsaved documents, as a restart to update does, and the app quits and
// starts again. The new process sets the setup aside before anything of WebKit starts
// (`src-tauri/src/new_install.rs`, which lists every place), and runs the real first run. Restore My
// Setup puts it all back the same way, and can be chosen only while a setup is set aside. What a
// start couldn't set aside or put back is said in a warning, which stays until it has been read.

import type { Notifications } from './ui/notifications.ts';

/** What a start did, as `new_install.rs` reports it. */
export interface SetupReport {
  step: string;
  done: string[];
  problems: string[];
}

/** Whether a setup is set aside, and what this start did. */
export interface SetupState {
  setAside: string | null;
  report: SetupReport | null;
}

export interface NewInstallDeps {
  invoke<T>(command: string): Promise<T>;
  notifications: Pick<Notifications, 'show'>;
  /** Every window asks about its unsaved documents; false when one was cancelled. */
  askEach(): Promise<boolean>;
  /** The menu's state changed: Restore My Setup can be chosen, or not. */
  changed(): void;
}

export interface NewInstallCommands {
  startAsNewInstall(): void;
  restoreSetup(): void;
  canRestoreSetup(): boolean;
}

/** The question's words: what is set aside, and how to get it back. */
export function questionText(setAside: boolean): string {
  return setAside
    ? 'Start as a new install again? What this install made is cleared, and the setup you set ' +
        'aside stays for Help › Restore My Setup.'
    : 'Start as a new install? Redlines sets aside its settings and saved windows, your name, ' +
        'handle and color, the agents’ settings and answers, the skills and the command line it ' +
        'installed, its caches and the web view’s storage, then starts again with its first run. ' +
        'Help › Restore My Setup puts it all back.';
}

/** What a start couldn't do, in a sentence. */
export function problemText(report: SetupReport): string {
  const what = report.step === 'restore' ? 'Restore My Setup' : 'Start as a New Install';
  return `${what} couldn’t do all of it: ${report.problems.join('; ')}.`;
}

export function newInstallCommands(deps: NewInstallDeps): NewInstallCommands {
  let setAside = false;
  void deps
    .invoke<SetupState>('setup_state')
    .then((state) => {
      setAside = state.setAside !== null;
      deps.changed();
      if (state.report && state.report.problems.length > 0) {
        deps.notifications.show({
          kind: 'warning',
          key: 'new-install',
          text: problemText(state.report),
        });
      }
    })
    .catch((error: unknown) => console.warn('Could not read the setup set aside', error));

  /** Asks every window about its documents, then quits and starts again doing `command`. */
  const again = async (command: string): Promise<void> => {
    if (!(await deps.askEach())) return;
    await deps.invoke(command);
  };

  return {
    startAsNewInstall: () => {
      deps.notifications.show({
        kind: 'ask',
        key: 'new-install',
        text: questionText(setAside),
        action: {
          label: 'Start as New Install',
          run: (card) => {
            card.setBusy(true);
            void again('start_as_new_install')
              .catch((error: unknown) => console.warn('Could not start as a new install', error))
              .finally(() => card.close());
          },
        },
      });
    },
    restoreSetup: () => {
      void again('restore_setup').catch((error: unknown) =>
        console.warn('Could not restore the setup', error),
      );
    },
    canRestoreSetup: () => setAside,
  };
}
