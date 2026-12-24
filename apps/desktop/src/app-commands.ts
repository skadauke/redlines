// The commands the app registers of its own (#2358): Accept All Changes and Stop Tracking, which
// turns Track Changes off, and Paste as Plain Text, which reads the app's clipboard. Here, apart
// from main.ts, so that the test of the menu bar and the palette (`menu-alignment.test.ts`) mounts
// them as the app does.

import { changesToAccept, type EditorCommand } from '@redlines/editor';

/** What the two commands do, which only the app can. */
export interface AppCommandHost {
  acceptAllAndStopTracking(): void;
  pastePlain(): void;
}

export function appCommands(host: AppCommandHost): EditorCommand[] {
  return [
    {
      id: 'review.acceptAllStop',
      // From a comment box or the find bar too, as the menu bar's row did.
      runsInFields: true,
      title: 'Accept All Changes and Stop Tracking',
      menu: 'review',
      group: 'decide',
      // Read from the state asked about: the editor's UI state asks every command's reason, so this
      // one can't ask it back.
      disabledReason: (state) =>
        changesToAccept(state).length > 0 ? undefined : 'There are no changes to accept.',
      run: () => {
        host.acceptAllAndStopTracking();
        return true;
      },
    },
    {
      id: 'edit.pastePlain',
      title: 'Paste as Plain Text',
      shortcut: 'Shift-Mod-v',
      menu: 'edit',
      group: 'clipboard',
      runsInFields: true,
      run: () => {
        host.pastePlain();
        return true;
      },
    },
  ];
}
