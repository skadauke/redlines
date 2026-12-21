import { describe, expect, it, vi } from 'vitest';
import {
  newInstallCommands,
  problemText,
  questionText,
  REMINDER,
  RESTORE_QUESTION,
  type NewInstallDeps,
  type SetupState,
} from './new-install.ts';
import type { NotificationOptions } from './ui/notifications.ts';

/** The commands over fakes: the setup's state, the windows' answer, and what was shown. */
function rig(state: SetupState, answer = true) {
  const shown: NotificationOptions[] = [];
  const invoked: string[] = [];
  const changed = vi.fn();
  const card = { element: {} as HTMLElement, close: vi.fn(), setBusy: vi.fn() };
  const deps: NewInstallDeps = {
    invoke: <T>(command: string) => {
      invoked.push(command);
      return Promise.resolve((command === 'setup_state' ? state : undefined) as T);
    },
    notifications: {
      show: (options) => {
        shown.push(options);
        return card;
      },
    },
    askEach: () => Promise.resolve(answer),
    changed,
  };
  return { commands: newInstallCommands(deps), shown, invoked, changed, card };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Start as a New Install and Restore My Setup (#1874)', () => {
  it('asks first, saying what it sets aside, and starts again only after the windows answer', async () => {
    const { commands, shown, invoked, card } = rig({ setAside: null, report: null });
    await settle();
    commands.startAsNewInstall();
    expect(invoked).toEqual(['setup_state']);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.kind).toBe('ask');
    expect(shown[0]!.text).toBe(questionText(false));
    expect(shown[0]!.text).toMatch(/settings.*name, handle and color.*skills.*command line/);
    shown[0]!.action!.run(card);
    await settle();
    expect(card.setBusy).toHaveBeenCalledWith(true);
    expect(invoked).toEqual(['setup_state', 'start_as_new_install']);
    expect(card.close).toHaveBeenCalled();
  });

  it('does nothing when a window keeps its unsaved document', async () => {
    const { commands, invoked, shown, card } = rig(
      { setAside: '/h/set aside/x', report: null },
      false,
    );
    await settle();
    commands.restoreSetup();
    shown.at(-1)!.action!.run(card);
    await settle();
    expect(invoked).toEqual(['setup_state']);
  });

  it('can restore only while a setup is set aside, and says so to the menu', async () => {
    const none = rig({ setAside: null, report: null });
    await settle();
    expect(none.commands.canRestoreSetup()).toBe(false);
    const some = rig({ setAside: '/h/Redlines Set Aside/2026-12-20 10.00.00', report: null });
    expect(some.commands.canRestoreSetup()).toBe(false);
    await settle();
    expect(some.changed).toHaveBeenCalled();
    expect(some.commands.canRestoreSetup()).toBe(true);
    // Restore asks first, and says nothing is lost.
    some.commands.restoreSetup();
    const question = some.shown.at(-1)!;
    expect(question).toMatchObject({ kind: 'ask', text: RESTORE_QUESTION });
    expect(some.invoked).toEqual(['setup_state']);
    question.action!.run(some.card);
    await settle();
    expect(some.invoked).toEqual(['setup_state', 'restore_setup']);
    some.commands.startAsNewInstall();
    expect(some.shown.at(-1)!.text).toBe(questionText(true));
  });

  it('says on every start while a setup is set aside that this is a new install', async () => {
    const some = rig({ setAside: '/h/Redlines Set Aside/2026-12-20 10.00.00', report: null });
    await settle();
    expect(some.shown).toEqual([{ kind: 'news', key: 'new-install-reminder', text: REMINDER }]);
    const none = rig({ setAside: null, report: null });
    await settle();
    expect(none.shown).toEqual([]);
  });

  it('warns when a start couldn’t set aside or put back all of it, and says nothing when it did', async () => {
    const report = {
      step: 'restore',
      done: [],
      problems: ['the preferences couldn’t go back'],
      testInstall: null,
    };
    const failed = rig({ setAside: null, report });
    await settle();
    expect(failed.shown).toEqual([
      { kind: 'warning', key: 'new-install-problem', text: problemText(report) },
    ]);
    expect(problemText(report)).toBe(
      'Restore My Setup couldn’t do all of it: the preferences couldn’t go back.',
    );
    const fine = rig({
      setAside: null,
      report: { step: 'new install', done: ['x'], problems: [], testInstall: null },
    });
    await settle();
    expect(fine.shown).toEqual([]);
  });
});
