// What the dev log makes of what the window tells the person (#1561, #1388). In a build that isn't
// a release, each notice is a line of the log (an alert), and then what it was:
// - a refusal is an entry too: its words, the text around it with its marks and their ledger
//   entries, the last keys and commands (`DevLog.writeRefusal`). The editor's own refusals are
//   (`onNotice`), and so are the refusals that a command of a plugin says (`refuse`: Format,
//   Paragraph, Review's Accept and Reject, the outline);
// - an edit that was widened to keep the file and the document alike (#1188) refused nothing: it is
//   a `note` line, with no entry (it was 10 of the 30 entries of build 23's log);
// - any other notice ("Copied the answer.", "Couldn’t open the image.") is its alert line alone.
// A release build keeps no log, and keeps the refusals (#1562): each is an entry, with the text
// around it and no keys, for Report a Problem to offer; every other notice it shows and nothing else.

import { type Editor, isWidenedNotice } from '@redlines/editor';
import { textAround } from './dev-log-context.ts';
import { type DevLog, documentHash, type EventContext } from './dev-log.ts';
import type { Notice } from './ui/notice.ts';

/**
 * Where a refusal or a question happened, for the dev log (#1388): the text around the selection,
 * with its marks and their entries, the selection, Track Changes, the view and the document's hash.
 * The editor is read when this is called, before the hash is waited for: the selection and the text
 * are those of the moment.
 */
export async function eventContext(editor: Editor, name: string): Promise<EventContext> {
  const { state } = editor.view;
  const { anchor, head } = state.selection.main;
  const source = state.doc.toString();
  const ui = editor.getUiState();
  return {
    hash: await documentHash(editor.getDoc()),
    document: { name, length: source.length },
    selection: { anchor, head },
    tracking: ui.tracking,
    view: ui.view,
    around: textAround(source, { anchor, head }),
  };
}

interface LoggedNotices {
  /** The editor's `onNotice`: a refusal, or the notice of an edit that was widened. */
  fromEditor: (message: string) => void;
  /** What a command of a plugin says when it did nothing (`refuse` in its options): a refusal. */
  refuse: (message: string) => void;
}

/**
 * Makes the notice keep each flash in the dev log as an alert (it replaces `notice.flash`), and
 * says how a refusal and a widened edit's notice are kept besides (see the top of this file).
 * `context` reads where the window is, for an entry.
 */
export function logNotices(
  notice: Notice,
  devLog: DevLog,
  context: () => Promise<EventContext>,
  /** Shows a refusal that offers a button as a card, and says whether it did (linked-notices.ts). */
  card: (message: string) => boolean = () => false,
): LoggedNotices {
  if (devLog.enabled) {
    const flash = notice.flash.bind(notice);
    notice.flash = (text) => {
      devLog.log('alert', text);
      flash(text);
    };
  }
  const refuse = (message: string) => {
    if (devLog.keepsRefusals) void context().then((read) => devLog.writeRefusal(message, read));
    if (!card(message)) return notice.flash(message);
    // A card is no flash, which would have made the line of the log.
    if (devLog.enabled) devLog.log('alert', message);
  };
  return {
    refuse,
    fromEditor: (message) => {
      if (!isWidenedNotice(message)) return refuse(message);
      devLog.log('note', message);
      notice.flash(message);
    },
  };
}
