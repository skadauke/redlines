// The open document: which file it is, whether it has unsaved edits, and what happens when the file
// changes on disk while it is open (for example when Claude edits it from the command line).
//
// Two texts are kept apart: the base, which the editor last synced with the file (by opening,
// reloading or saving it), and the disk, the file's text when last seen. Unsaved edits are changes
// from the base. Neither side is ever overwritten without asking: a change on disk reloads the
// document only when it has no unsaved edits, and Save looks at the disk again before writing.
//
// An agent's edits in a run arrive here too (`applyAgentEdit`): they show at once as steps to undo,
// and while there are no unsaved edits each is written to the file as it lands, so the file holds
// what the screen shows (design: Where the tools run, Saving).
//
// A change on disk is a step too, which Undo takes back, named for the author's agents when it is
// nothing but their work, such as Claude for Ada writing with the `redlines` command line in a
// terminal (`agentWorkOf`). While there are unsaved edits, what changed on disk comes in as tracked
// changes by its writer, under the edits (`outsideChange`, #1352), and a notice says what came in;
// only where it can't be placed among them do the edits stay apart, and Save asks before it
// overwrites the file.

import {
  CHANGED_ON_DISK_NAME,
  outsideChange,
  placedWhole,
  rebaseAgentEdit,
  type AgentStep,
  type Editor,
} from '@redlines/editor';
import { agentWorkOf, parse, type Handle } from '@redlines/format';
import { documentKind, markdownDialect } from './file-names.ts';
import {
  basename,
  dirname,
  FileExistsError,
  isDocument,
  NOT_A_DOCUMENT,
  NotADocumentError,
  NotUtf8Error,
  type Host,
} from './host.ts';
import type { Message, MessageKind } from './ui/messages.ts';

export interface DocumentState {
  /** The file, or null for a document that was never saved. */
  path: string | null;
  name: string;
  /** The editor's text differs from the base: there are unsaved edits. */
  dirty: boolean;
  /** A message for the person, such as a conflict with the file on disk. */
  notice: string | null;
  /**
   * What the notice is (#1556), which decides where it shows: news (the file asks everyone to track
   * changes, or it changed on disk), what was refused, or a warning. Set with the notice.
   */
  noticeKind?: MessageKind;
  /**
   * An agent's edits are being written to the file: nothing is unsaved, but it isn't on disk yet,
   * so quitting must wait for it.
   */
  writing: boolean;
  /**
   * The document is the app's own text, shown to be read (`showReadOnly`): nothing changes it, and
   * it has no file. Absent for any other document.
   */
  readOnly?: boolean;
  /**
   * The document is the app's own text to try the app in (`showDemo`, #2351): it can be edited,
   * but it has no file and never has unsaved edits, so nothing asks to save it, and nothing keeps
   * it: no autosave, no recent document, no recovery. Save writes a copy, which is an ordinary
   * document. Absent for any other document.
   */
  demo?: boolean;
}

/**
 * Whether the window shows the document as edited: the title bar's "Edited", the dot in the close
 * button (#1348) and the question on quitting all read this one state. A window writing an agent's
 * edits counts, and so does one with comments waiting to be kept (`draftsPending`): the file is
 * behind what the window holds until they are done.
 */
export function isEdited(state: DocumentState, draftsPending = false): boolean {
  return state.dirty || state.writing || draftsPending;
}

export const CHANGED_ON_DISK = 'This file changed on disk. Your unsaved edits are kept.';
/**
 * What a change on disk brought in under unsaved edits (#1352): `marks` tracked changes by
 * `writer`, who is "Changed on disk" when the file names no one, and `untracked` plain edits that
 * came in as they were written, which no suggestion could hold.
 */
export function mergedFromDisk(writer: string, marks: number, untracked = 0): string {
  const by = writer === CHANGED_ON_DISK_NAME ? 'Changed on disk' : `Changed on disk by ${writer}`;
  const count = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;
  const plain = untracked > 0 ? `${count(untracked)} not tracked` : '';
  if (marks === 0) {
    return `${by}, and merged with your unsaved edits${plain ? `: ${plain}` : ''}.`;
  }
  return `${by}: ${count(marks)}, now in your review${plain ? `, and ${plain}` : ''}.`;
}
export const DELETED_ON_DISK = 'This file was moved or deleted. Save to keep it.';
export const NOT_WATCHED =
  'Redlines can’t watch this file for changes. Reopen it to see changes made elsewhere.';
/**
 * Shown once when a file that asks everyone to track changes (`tracking: everyone`, format §5.6)
 * opens, for the editor starts it with Track Changes on (design §5.4). Anyone can still turn
 * tracking off, and the notice makes that a deliberate choice.
 */
export const TRACKING_FOR_EVERYONE =
  'Track Changes is on, because this file asks everyone to track their changes.';
const CHANGED_NOT_UTF8 = 'This file changed on disk and is no longer UTF-8 text.';
/** How a Save was asked for. */
interface SaveOptions {
  /**
   * The person asked for it (the Save and Save As… commands, the close question's Save): a
   * failure is said in a sheet too, in this window (#1443). A save made for someone else (the
   * session's leader saving for another window, an agent's run) says it in the card alone.
   */
  tell?: boolean;
}

/** Why a window that doesn't lead its document's session couldn't save (#1443). */
export const SESSION_DID_NOT_SAVE =
  'The window that writes this document’s file didn’t save it. Your edits are still here, in every window of the document.';

/**
 * Why a file couldn't be written, in plain words, from the system's error (#1443). The edits stay
 * in the window, which the sentence says.
 */
export function whyNotWritten(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error);
  const kept = 'Your edits are still here. Save As… puts them in a new file.';
  if (/denied|not permitted|EACCES|EPERM|read-only|EROFS/i.test(said)) {
    return `Redlines isn’t allowed to write it, or the disk is read-only. ${kept}`;
  }
  if (error instanceof NotADocumentError) return `${said} ${kept}`;
  if (/No such file or directory|ENOENT|ENOTDIR/i.test(said)) {
    return `Its folder isn’t there any more. ${kept}`;
  }
  if (/no space left|ENOSPC|quota|EDQUOT/i.test(said)) return `The disk is full. ${kept}`;
  return `Something went wrong while writing it. ${kept}`;
}
/** Why Move To… moved nothing: the name chosen isn't a document's. */
const SAVES_DOCUMENTS_ONLY_TO_MOVE =
  'Redlines moves a document only to a name a document can have, such as one ending in .md.';
/**
 * Save As or Move To… copied the pictures, and the links pointed at the copies aren't written yet
 * (#1350).
 */
export const PICTURE_LINKS_NOT_SAVED =
  'The pictures were copied, but the new file’s links to them couldn’t be saved. Save to write them.';
const UNTITLED = 'Untitled';

/** What the controller needs of the editor. */
type DocumentEditor = Partial<Pick<Editor, 'prepare'>> &
  Pick<
    Editor,
    | 'getDoc'
    | 'undo'
    | 'redo'
    | 'setTracking'
    | 'getParsed'
    | 'setDoc'
    | 'setKind'
    | 'reloadDoc'
    | 'applyAgentEdit'
    | 'recordView'
    | 'recordTracking'
    | 'setReadOnly'
  >;

/**
 * What the controller needs of a session: this document in several windows, one of which, the
 * leader, saves the file (src/session.ts). In a session the other windows never read, watch or
 * write the file: they ask the leader.
 */
export interface DocumentSession {
  /** This window runs the session's authority and writes the file. */
  readonly leading: boolean;
  /** Everything this window made is confirmed by the authority: closing it loses none of it. */
  readonly confirmed: boolean;
  /** How many windows the session has, for the leader. */
  readonly members: number;
  /** Has the file written, by the leader: the text it holds, or null when it couldn't. */
  save(): Promise<string | null>;
  /**
   * This window, the leader, wrote the file by its own Save: tells the other windows what it holds,
   * for none of them asked, and each shows the document as edited until told (#1596).
   */
  shareSaved(text: string): void;
}

/** Line breaks as the session keeps them, for a window that has only the session's text. */
const lf = (text: string): string => text.replace(/\r\n?/g, '\n');

interface DocumentOptions {
  /**
   * Whether an agent's run is live in this window. Its tools act on this document, so nothing may
   * replace it meanwhile: a file to open goes to a new window, as for a window in use.
   */
  isRunLive?: () => boolean;
  /**
   * Whether a comment or a reply is being written in the editor, with text in its box. Another
   * document would drop it, so opening one asks first, and a file opens in a new window instead
   * of here when the window is otherwise untouched.
   */
  hasDraft?: () => boolean;
  /**
   * Another document is about to be set in the editor, which draws it at once: the path it will
   * have (null for one not saved), before the state that says so.
   */
  onLoading?: (path: string | null) => void;
  /**
   * The handle this window writes as: a change on disk that is its agents' work alone is a step.
   * Without it, none is.
   */
  author?: () => Handle;
  /**
   * The folder the save dialog opens in for a document with no file yet (Preferences, General), or
   * null for none. Asked each time the dialog opens, so a change in Preferences counts at once. A
   * saved document's Save As starts in its own folder, whatever this says.
   */
  newDocumentFolder?: () => string | null;
  /**
   * Save As put the document's file `from` at `to`, in another folder: its local pictures go along
   * (#1350). Resolves to whether their links in the document changed, which Save As then writes
   * too, so that the new file shows them.
   */
  carryPictures?: (from: string, to: string) => Promise<boolean>;
}

/** What reading the file found: its text, no file, or bytes that aren't UTF-8. */
const GONE = Symbol('gone');
const NOT_UTF8 = Symbol('not UTF-8');
type DiskRead = string | typeof GONE | typeof NOT_UTF8;

export class DocumentController {
  readonly #host: Host;
  readonly #editor: DocumentEditor;
  readonly #onState: (state: DocumentState) => void;
  #state: DocumentState = {
    path: null,
    name: UNTITLED,
    dirty: false,
    notice: null,
    writing: false,
  };
  /** The text the editor last synced with the file. */
  #base = '';
  /** The file's text when last read or written, or null when it is gone or unreadable. */
  #disk: string | null = '';
  #unwatch: (() => void) | null = null;
  /** The question about unsaved edits, while it is up. */
  #question: Promise<boolean> | null = null;
  #savedAt: Date | null = null;
  readonly #isRunLive: () => boolean;
  readonly #hasDraft: () => boolean;
  readonly #onLoading: (path: string | null) => void;
  readonly #author: (() => Handle) | null;
  readonly #newDocumentFolder: () => string | null;
  readonly #carryPictures: ((from: string, to: string) => Promise<boolean>) | null;
  /** Counts the document's changes on disk that became steps, for each its own group. */
  #diskSteps = 0;
  /**
   * The last change on disk brought in under unsaved edits: the file's text before it, and the
   * editor's before and after. A file changed back takes that step back (#1620).
   */
  #lastMerge: { file: string; before: string; after: string } | null = null;
  /** Counts the documents this window has held: a new one each time another replaces it. */
  #generation = 0;
  /** The session this document is in, with other windows, or null. */
  #session: DocumentSession | null = null;
  /** The leader has said what the file holds, for a window that joined a session. */
  #sessionSaved = false;
  /** Agent edits being written to the file, one after another. */
  #agentWrites: Promise<void> = Promise.resolve();
  /** How many agent edits are waiting to be written, or being written. */
  #agentPending = 0;

  constructor(
    host: Host,
    editor: DocumentEditor,
    onState: (state: DocumentState) => void,
    options: DocumentOptions = {},
  ) {
    this.#host = host;
    this.#editor = editor;
    this.#onState = onState;
    this.#isRunLive = options.isRunLive ?? (() => false);
    this.#hasDraft = options.hasDraft ?? (() => false);
    this.#onLoading = options.onLoading ?? (() => {});
    this.#author = options.author ?? null;
    this.#newDocumentFolder = options.newDocumentFolder ?? (() => null);
    this.#carryPictures = options.carryPictures ?? null;
  }

  /**
   * Bumped whenever another document replaces this one (opening, New), and not when the same one
   * reloads or is saved: a run started in one document can tell it is no longer there.
   */
  get generation(): number {
    return this.#generation;
  }

  /** When the document was last written to a file, in this window; null if it hasn't been. */
  get savedAt(): Date | null {
    return this.#savedAt;
  }

  get state(): DocumentState {
    return this.#state;
  }

  /**
   * The window holds nothing yet: an empty document that was never saved, for a file to take. Not
   * while a run is live, whose document must stay, or while a comment is being written, which
   * stays with its document.
   */
  get untouched(): boolean {
    return (
      this.#state.path === null &&
      !this.#state.dirty &&
      // A document to read, or to try the app in, is something, though it has no file and nothing
      // unsaved (#1597, #2351).
      !this.#state.readOnly &&
      !this.#state.demo &&
      !this.#isRunLive() &&
      !this.#hasDraft()
    );
  }

  /**
   * Opens a file in place of the current document, after asking about unsaved edits. A file that
   * isn't a document opens nothing, and says so: nothing is asked of the document that is open.
   */
  async open(path: string): Promise<void> {
    if (!isDocument(path)) return this.#fail({ kind: 'refusal', text: NOT_A_DOCUMENT }, path);
    if (!(await this.#confirmReplace())) return;
    const before = this.#editor.getDoc();
    let text: string;
    try {
      // What a .qmd or .Rmd file needs comes while it is read, before a key can reach it (#2237).
      [text] = await Promise.all([this.#host.read(path), this.#prepare(path)]);
    } catch (error) {
      this.#failToOpen(basename(path), error);
      return;
    }
    if (await this.#stillReplaceable(before)) this.#load(path, text);
  }

  /**
   * Says in a notice that the file at `path` can't be opened, such as one that the app was asked
   * to open but the window may not use; for a file that isn't a document, that Redlines doesn't
   * open it, as the app says too for a folder named like one. Any other reason, which is
   * technical, goes to the console.
   */
  couldNotOpen(path: string, reason: unknown): void {
    if (isDocument(path) && reason !== NOT_A_DOCUMENT) this.#failToOpen(basename(path), reason);
    else this.#fail({ kind: 'refusal', text: NOT_A_DOCUMENT }, reason);
  }

  /**
   * Asks for a file and opens it: here while this window is untouched, and otherwise in a new
   * window, for there is one document per window. It looks after the dialog, so what was typed
   * meanwhile stays.
   */
  async openWithDialog(): Promise<void> {
    let file: { path: string; text: string } | null;
    try {
      file = await this.#host.open();
    } catch (error) {
      this.#failToOpen('the file', error);
      return;
    }
    if (!file) return;
    // The panel lets through any file of a type that conforms to plain text's, which the host
    // refuses before reading it; the same for a host that reads it anyway.
    if (!isDocument(file.path))
      return this.#fail({ kind: 'refusal', text: NOT_A_DOCUMENT }, file.path);
    // What a .qmd or .Rmd file needs comes first (#2237); a key typed meanwhile makes the window
    // no longer untouched, and the file opens in a new one.
    await this.#prepare(file.path);
    if (this.untouched) {
      this.#load(file.path, file.text);
      return;
    }
    await this.#host.openWindow(file.path).catch((error: unknown) => {
      this.#failToOpen(basename(file.path), error);
    });
  }

  /** Starts an empty, untitled document. */
  async create(): Promise<void> {
    if (await this.#confirmReplace()) this.#load(null, '');
  }

  /**
   * Starts an untitled document that holds `text`, as if it had been typed or pasted into an empty
   * one: it has unsaved edits, so closing it asks whether to save, and Save asks where. Like any
   * document with edits, it is clean again if the text is all taken away. The text goes in as a
   * document is loaded: not as an edit, which Track Changes would mark, and with no history to
   * undo it away. An empty `text` is `create()`.
   */
  async createWith(text: string): Promise<void> {
    if (text === '') return this.create();
    if (await this.#confirmReplace()) this.#load(null, text, '');
  }

  /**
   * Shows `text` as a document the person reads and can't edit, under `name` (#1597): the app's own
   * text, such as its acknowledgements. It has no file and nothing unsaved, so closing and quitting
   * ask nothing about it, and nothing changes it (`Editor.setReadOnly`). Save writes a copy, where
   * the person says (`saveAs`), which is an ordinary document. Another document opened in the
   * window is editable.
   */
  async showReadOnly(name: string, text: string): Promise<void> {
    if (await this.#confirmReplace()) this.#load(null, text, text, { name, mode: 'readOnly' });
  }

  /**
   * Shows `text` as a document to try the app in, under `name` (#2351): the app's own, edited as
   * any document is, with Track Changes as the window has it. It has no file, and its edits are
   * never unsaved: closing and quitting ask nothing about it, nothing saves it by itself, and it is
   * never a recent document or recovered after a crash, since no file holds it. Save and Save As
   * ask where to write a copy, which is then an ordinary document in this window.
   */
  async showDemo(name: string, text: string): Promise<void> {
    if (await this.#confirmReplace()) this.#load(null, text, text, { name, mode: 'demo' });
  }

  /**
   * Saves the unsaved edits, or asks where when there is no file yet. When the file changed on
   * disk since the editor last synced with it, asks first whether to overwrite it. Resolves to
   * whether the edits are saved.
   */
  async save(options: SaveOptions = {}): Promise<boolean> {
    // An agent's edit being written changes the file this compares with.
    await this.#agentWrites;
    const path = this.#state.path;
    if (path === null) return this.saveAs(options);
    // A window that doesn't lead its session never writes: the leader does, once, for all.
    if (this.#session && !this.#session.leading) {
      const text = await this.#session.save();
      if (text === null) {
        this.#say({ kind: 'warning', text: `Couldn’t save ${this.#state.name}.` });
        return options.tell ? this.#saveFailed(SESSION_DID_NOT_SAVE) : false;
      }
      this.savedBySession(text);
      return true;
    }
    // Nothing to write, unless the file is gone: then Save puts it back.
    if (!this.#state.dirty && this.#disk !== null) return true;
    // The watcher may not have reported a change yet, or ever: look at the disk now.
    const current = await this.#read(path);
    if (current !== GONE && current !== this.#base) {
      const choice = await this.#host.askToOverwrite(this.#state.name);
      if (choice === 'cancel') return false;
      if (choice === 'saveAs') return this.saveAs(options);
    }
    // Track Changes and the view the document is in go into the file with the edits (format §5.6).
    this.#editor.recordTracking();
    this.#editor.recordView();
    const text = this.#editor.getDoc();
    try {
      await this.#host.write(path, text);
    } catch (error) {
      this.#fail({ kind: 'warning', text: `Couldn’t save ${this.#state.name}.` }, error);
      return options.tell ? this.#saveFailed(whyNotWritten(error)) : false;
    }
    this.#saved(path, text);
    // The other windows of the document didn't ask: they hear it from here (#1596).
    this.#session?.shareSaved(text);
    return true;
  }

  /**
   * A Save the person asked for didn't happen: a sheet says so and why, besides the card, which
   * is easily missed (#1443). Save As… from it asks where to put the edits instead. Resolves to
   * whether they are saved.
   */
  async #saveFailed(why: string): Promise<boolean> {
    const choice = await this.#host.tellSaveFailed(this.#state.name, why);
    return choice === 'saveAs' ? this.saveAs({ tell: true }) : false;
  }

  /** Asks where to save, then saves there. Resolves to whether it saved. */
  async saveAs(options: SaveOptions = {}): Promise<boolean> {
    // As Save does: a document with edits, or no file yet, takes Track Changes and its view into the
    // file. One with neither isn't made edited by asking where to write a copy.
    if (this.#state.dirty || this.#state.path === null) {
      this.#editor.recordTracking();
      this.#editor.recordView();
    }
    const text = this.#editor.getDoc();
    let path: string | null;
    try {
      // A document with no file starts in the folder Preferences name; a saved one, in its own.
      path = await this.#host.saveAs(
        text,
        this.#state.path ?? `${this.#state.name}.md`,
        this.#state.path === null ? this.#newDocumentFolder() : null,
      );
    } catch (error) {
      // A name that isn't a document's says so, and nothing was written.
      const why =
        error instanceof NotADocumentError ? error.message : `Couldn’t save ${this.#state.name}.`;
      this.#fail({ kind: 'warning', text: why }, error);
      // A Save As… the person chose, from the menu or the sheet, says why in a sheet again.
      return options.tell ? this.#saveFailed(whyNotWritten(error)) : false;
    }
    if (path === null) return false;
    const from = this.#state.path;
    const moved = path !== from;
    // The new name may make it another kind of file: Markdown, or text or code.
    this.#editor.setKind(documentKind(path) ?? 'markdown', markdownDialect(path) ?? 'gfm');
    this.#saved(path, text);
    if (moved) this.#watch(path);
    // Into another folder: the pictures go along, and links that had to change are written too.
    if (from !== null && dirname(from) !== dirname(path) && this.#carryPictures) {
      const relinked = await this.#carryPictures(from, path).catch((error: unknown) => {
        console.error('Could not take the pictures along', error);
        return false;
      });
      if (relinked && this.#state.path === path) {
        if (await this.save()) return true;
        // The file holds the old links: said, and Save writes them once it can.
        this.#update({ notice: PICTURE_LINKS_NOT_SAVED, noticeKind: 'warning' });
        return false;
      }
    }
    return true;
  }

  /**
   * Gives the file another name in its folder. The edits, the undo history and the watch stay with
   * the document. A document with no file has no name to change, so Save As asks for one. Resolves
   * to whether the document now has the name (also when it already did); a notice says why not.
   */
  async rename(newName: string): Promise<boolean> {
    const path = this.#state.path;
    if (path === null) return this.saveAs();
    const typed = newName.trim();
    if (typed === '') return false;
    if (!isFileName(typed)) {
      this.#update({
        notice: `“${typed}” isn’t a name a file can have.`,
        noticeKind: 'refusal',
      });
      return false;
    }
    const wanted = withExtension(typed, this.#state.name);
    if (wanted === this.#state.name) return true;
    // The other windows of the document would go on with the old name (#1350).
    if (this.#inOtherWindows()) {
      this.#update({
        notice: 'Close the document’s other windows to rename it.',
        noticeKind: 'refusal',
      });
      return false;
    }
    const folder = dirname(path);
    const target = `${folder}${folder.endsWith('/') ? '' : '/'}${wanted}`;
    try {
      await this.#host.rename(path, target);
    } catch (error) {
      if (error instanceof FileExistsError) {
        this.#update({
          notice: `There is already a file called ${wanted}.`,
          noticeKind: 'refusal',
        });
      } else {
        this.#fail({ kind: 'refusal', text: `Couldn’t rename ${this.#state.name}.` }, error);
      }
      return false;
    }
    // Another file may have been opened while the file was renamed.
    if (this.#state.path !== path) return true;
    this.#update({ path: target, name: wanted });
    this.#editor.setKind(documentKind(target) ?? 'markdown', markdownDialect(target) ?? 'gfm');
    this.#watch(target);
    return true;
  }

  /**
   * File › Move To… (#1350): moves the document's file to the place chosen in the save panel, in
   * any folder, as Finder would. Its pictures go along, copied (`carryPictures`): when links had to
   * change and the document had no unsaved edits, the move writes them too, so the moved file shows
   * its pictures; with unsaved edits, nothing else is written unasked, and the notice says Save
   * writes the links. A document with no file has nothing to move, so Save As asks where to put it.
   * Resolves to whether the document is at the place chosen.
   */
  async moveTo(): Promise<boolean> {
    const path = this.#state.path;
    if (path === null) return this.saveAs();
    // The other windows of the document would go on at the old place (#1350).
    if (this.#inOtherWindows()) {
      this.#update({
        notice: 'Close the document’s other windows to move it.',
        noticeKind: 'refusal',
      });
      return false;
    }
    let target: string | null;
    try {
      target = await this.#host.chooseMoveTarget(path);
    } catch (error) {
      this.#fail({ kind: 'refusal', text: `Couldn’t move ${this.#state.name}.` }, error);
      return false;
    }
    if (target === null || target === path || this.#state.path !== path) return false;
    if (!isDocument(target)) {
      this.#update({ notice: SAVES_DOCUMENTS_ONLY_TO_MOVE, noticeKind: 'refusal' });
      return false;
    }
    // An agent's edit being written goes to the file where it is now.
    await this.#agentWrites;
    let left: string | null;
    try {
      left = await this.#host.moveFile(path, target);
    } catch (error) {
      if (error instanceof FileExistsError) {
        this.#update({
          notice: `There is already a file called ${basename(target)} there.`,
          noticeKind: 'refusal',
        });
      } else {
        this.#fail({ kind: 'refusal', text: `Couldn’t move ${this.#state.name}.` }, error);
      }
      return false;
    }
    if (this.#state.path !== path) return true;
    const clean = !this.#state.dirty;
    // Copied across volumes with the original left behind: the document is the copy, and says so.
    this.#update({
      path: target,
      name: basename(target),
      ...(left ? { notice: left, noticeKind: 'warning' } : {}),
    });
    this.#editor.setKind(documentKind(target) ?? 'markdown', markdownDialect(target) ?? 'gfm');
    this.#watch(target);
    if (dirname(path) === dirname(target) || !this.#carryPictures) return true;
    const relinked = await this.#carryPictures(path, target).catch((error: unknown) => {
      console.error('Could not take the pictures along', error);
      return false;
    });
    if (!relinked || this.#state.path !== target) return true;
    if (clean && (await this.save())) return true;
    this.#update({ notice: PICTURE_LINKS_NOT_SAVED, noticeKind: 'warning' });
    return true;
  }

  /**
   * Called after every edit with the editor's text. Edits that bring back the base leave the
   * document clean. When the file changed on disk while there were edits, and they are undone,
   * no edits are left to keep: the file as it is now becomes the text, as it does for a document
   * without edits, and the notice that spoke of the edits goes.
   */
  markEdited(text: string = this.#editor.getDoc()): void {
    // The document to try the app in has nothing to save, whatever is typed in it (#2351).
    if (this.#state.demo) return;
    const dirty =
      this.#session?.leading === false ? lf(text) !== lf(this.#base) : text !== this.#base;
    const disk = this.#disk;
    // While an agent's edits are being written, the disk is behind the base on purpose.
    if (!dirty && disk !== null && disk !== this.#base && this.#agentPending === 0) {
      this.#base = disk;
      this.#takeFromDisk(disk);
      this.#update({ dirty: false, notice: null });
      return;
    }
    if (dirty !== this.#state.dirty) this.#update({ dirty });
  }

  /**
   * Called when the file changes on disk. Without unsaved edits the document takes the file's text,
   * as a step; with them, what changed comes in under the edits as tracked changes, and a notice
   * says what came in. Where it can't, the edits stay in the editor, the file stays as it is, and a
   * notice says so.
   */
  async externalChange(): Promise<void> {
    // The leader sees the file; this window gets what it saved, and what changed arrives as edits.
    if (this.#session && !this.#session.leading) return;
    // The change may be an agent's edit landing while a later one is already on screen: look once
    // they are all on disk, when the echo of one is known for what it is.
    if (this.#agentPending > 0) await this.#agentEditsWritten();
    const path = this.#state.path;
    if (path === null) return;
    const text = await this.#read(path);
    if (path === this.#state.path) this.#sawOnDisk(text);
  }

  /** What the document does about what its file was just found to hold. */
  #sawOnDisk(text: DiskRead): void {
    if (text === GONE || text === NOT_UTF8) {
      // The document stays as it is, with or without edits, and Save writes it back.
      this.#disk = null;
      this.#update({
        notice: text === GONE ? DELETED_ON_DISK : CHANGED_NOT_UTF8,
        noticeKind: 'warning',
      });
      return;
    }
    // The echo of our own save, or nothing new.
    if (text === this.#disk) return;
    this.#disk = text;
    const lastMerge = this.#lastMerge;
    this.#lastMerge = null;
    if (text === this.#editor.getDoc()) {
      // The file now holds what the editor shows, such as a deleted file put back.
      this.#base = text;
      this.#update({ dirty: false, notice: null });
    } else if (!this.#state.dirty) {
      this.#base = text;
      // A file that newly asks everyone to track changes is read as one that is opened: the editor
      // turns Track Changes on (`reloadDoc`), and the person is told why (design §5.4, #364).
      const newlyAsks = this.#takeFromDisk(text);
      this.#update({
        dirty: false,
        notice: newlyAsks ? TRACKING_FOR_EVERYONE : null,
        noticeKind: 'news',
      });
    } else if (text === this.#base) {
      // A file changed back to the base is no conflict.
      this.#update({ notice: null });
    } else if (
      lastMerge?.file === text &&
      this.#editor.getDoc() === lastMerge.after &&
      this.#takeBack(text, lastMerge.before)
    ) {
      // The file changed back to what it was before the last change came in, and nothing was done
      // since: that change is taken back, rather than another put on it that undoes it.
      this.#update({ notice: null });
    } else {
      // What came in, or that the change on disk stays apart from the edits: news either way.
      const merged = this.#mergeFromDisk(text);
      this.#update({ notice: merged ?? CHANGED_ON_DISK, noticeKind: 'news' });
    }
    // What came in is what the file holds: the other windows hear it, as after a save (#1596), or
    // each would go on saying Edited. One with edits of its own stays Edited.
    if (this.#base === text) this.#session?.shareSaved(text);
  }

  /**
   * Brings what changed on disk, from the base to `text`, in under the unsaved edits (#1352): as
   * tracked changes by its writer, placed among the edits as an agent's edit is, in one step that
   * Undo takes back. The file's text is then the base, so Save writes over it without asking.
   * Returns what to tell, or null when the change can't be placed whole among the edits, which then
   * stay apart from it.
   */
  #mergeFromDisk(text: string): string | null {
    const base = this.#base;
    const path = this.#state.path;
    const dialect = path === null ? undefined : markdownDialect(path);
    const current = this.#editor.getDoc();
    let incoming: ReturnType<typeof outsideChange>;
    let placed: ReturnType<typeof rebaseAgentEdit>;
    try {
      incoming = outsideChange(base, text, dialect ? { dialect } : {});
      placed = rebaseAgentEdit(current, base, incoming.text);
      // A change of the writer's whose text the edits took away, or a placing that doesn't hold it
      // whole: neither side is given up, and they stay apart (#1620).
      if (placed.dropped.length > 0 || !placedWhole(current, base, incoming.text, placed.text)) {
        return null;
      }
    } catch (error) {
      console.error('Could not bring the change on disk in under the edits', error);
      return null;
    }
    // The agent the work is by, when it is nothing but the author's agents'.
    const writer = this.#agentWorkOn(text, base)?.agent ?? incoming.writer;
    const asked = this.#editor.getParsed().ledger.tracking === 'everyone';
    // Set first: the step reports an edit, which compares against it.
    this.#base = text;
    this.#diskSteps++;
    try {
      // Placed once, here: the editor takes it as it is.
      this.#editor.applyAgentEdit(
        incoming.text,
        { group: `disk-${this.#diskSteps}`, agent: writer },
        base,
        placed,
      );
    } catch (error) {
      this.#base = base;
      console.error('Could not take the change on disk as a step', error);
      return null;
    }
    this.#lastMerge = { file: base, before: current, after: this.#editor.getDoc() };
    const said = mergedFromDisk(writer, incoming.marks, incoming.untracked);
    // A file that newly asks everyone to track changes turns Track Changes on, as opening it does
    // (design §5.4), and says why.
    if (!asked && this.#editor.getParsed().ledger.tracking === 'everyone') {
      this.#editor.setTracking(true);
      return `${said} ${TRACKING_FOR_EVERYONE}`;
    }
    return said;
  }

  /**
   * Takes back the last change on disk brought in, the newest step, now that the file is `file`
   * again: the editor shows `before` once more. Says whether it did.
   */
  #takeBack(file: string, before: string): boolean {
    const base = this.#base;
    // Set first: the step taken back reports an edit, which compares against it.
    this.#base = file;
    if (!this.#editor.undo()) {
      this.#base = base;
      return false;
    }
    if (this.#editor.getDoc() === before) return true;
    // Not the step it was: what was undone is put back, and the change goes on as any does.
    this.#editor.redo();
    this.#base = base;
    return false;
  }

  /**
   * Shows the file's `text` in place of the editor's, which has no unsaved edits, as a step, one
   * per change on disk, which Undo takes back (#1352): named for the author's agents when it is
   * nothing but their work, and otherwise "Change on Disk". A file that newly asks everyone to track
   * changes is read as one that is opened, a reload, which starts the history over and turns Track
   * Changes on; so is a change the editor can't take as a step. Asked once per change on disk, never
   * per keystroke. Says whether the file newly asks everyone to track changes.
   */
  #takeFromDisk(text: string): boolean {
    const asked = this.#editor.getParsed().ledger.tracking === 'everyone';
    if (asked || parse(text).ledger.tracking !== 'everyone') {
      const work = this.#agentWorkOn(text);
      this.#diskSteps++;
      try {
        this.#editor.applyAgentEdit(text, {
          group: `disk-${this.#diskSteps}`,
          agent: work?.agent ?? CHANGED_ON_DISK_NAME,
        });
        return false;
      } catch (error) {
        // The editor must show the file it now counts as saved: a reload, as for any change.
        console.error('Could not take the change on disk as a step', error);
      }
    }
    this.#editor.reloadDoc(text);
    return !asked && this.#editor.getParsed().ledger.tracking === 'everyone';
  }

  /**
   * Whose work alone turns `from`, the editor's text by default, into `text`: the author's agents',
   * or null.
   */
  #agentWorkOn(text: string, from: string = this.#editor.getDoc()): { agent: string } | null {
    if (!this.#author) return null;
    try {
      return agentWorkOf(from, text, this.#author());
    } catch (error) {
      // A change that can't be told apart is a change from outside, as before.
      console.error('Could not tell whose change on disk this is', error);
      return null;
    }
  }

  /**
   * An agent's edit in a run: the whole new text, from the text the editor has now. It shows at
   * once, keeping the caret and the scroll, as a step of `step`'s that Undo takes back. While
   * the document has a file and no unsaved edits, it is also written to the file, and the document
   * stays clean; otherwise it joins the unsaved edits, and Save writes both. Edits are written in
   * the order they came, and never over a file that changed elsewhere meanwhile, which instead
   * leaves them unsaved, with the notice that says so. Resolves once it is written, or isn't to be.
   */
  applyAgentEdit(next: string, step: AgentStep, base?: string): Promise<void> {
    const path = this.#state.path;
    // A document that is no longer the text the agent worked from has the edit placed on it
    // (`base`), so what was typed meanwhile stays; it is then not the file's text to write.
    const stale = base !== undefined && base !== this.#editor.getDoc();
    if (path === null || this.#state.dirty || this.#disk === null || stale) {
      this.#applyToEditor(next, step, base);
      return Promise.resolve();
    }
    // A window that doesn't lead never writes the file: the leader does, once, for all of them, as
    // for a Save, and every window hears it (#1625).
    const session = this.#session;
    if (session && !session.leading) return this.#applyThroughLeader(session, next, step, base);
    // Set first: the edit reports an edit, which compares against it, and must find a write
    // pending.
    const before = this.#base;
    this.#base = next;
    this.#pending(1);
    try {
      this.#applyToEditor(next, step, base);
    } catch (error) {
      // Nothing changed, and nothing is to be written.
      this.#base = before;
      this.#pending(-1);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const written = this.#agentWrites.then(() => this.#writeAgentEdit(path, next));
    // A write that went wrong doesn't hold up the next, or Save.
    this.#agentWrites = written.catch(() => {});
    return written;
  }

  /** An agent's edit in a window that doesn't lead: shown here, then written by the leader. */
  #applyThroughLeader(
    session: DocumentSession,
    next: string,
    step: AgentStep,
    base?: string,
  ): Promise<void> {
    this.#pending(1);
    try {
      this.#applyToEditor(next, step, base);
    } catch (error) {
      this.#pending(-1);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const written = this.#agentWrites.then(async () => {
      try {
        const text = await session.save();
        if (text === null)
          this.#say({ kind: 'warning', text: `Couldn’t save ${this.#state.name}.` });
        else this.savedBySession(text);
      } finally {
        this.#pending(-1);
      }
    });
    this.#agentWrites = written.catch(() => {});
    return written;
  }

  /** Hands the edit to the editor, with the text its tool read when it has one. */
  #applyToEditor(next: string, step: AgentStep, base?: string): void {
    if (base === undefined) this.#editor.applyAgentEdit(next, step);
    else this.#editor.applyAgentEdit(next, step, base);
  }

  async #writeAgentEdit(path: string, next: string): Promise<void> {
    try {
      // A later agent edit, a save or another document came since: this text isn't the one to
      // write, or is written already.
      const current = () => this.#state.path === path && this.#base === next;
      if (!current()) return;
      const disk = await this.#read(path);
      if (!current()) return;
      if (disk !== this.#disk) {
        // Changed elsewhere, and the watcher hasn't said so yet: the edits stay, unsaved.
        if (this.#disk !== null) this.#base = this.#disk;
        this.#update({ dirty: this.#editor.getDoc() !== this.#base });
        this.#sawOnDisk(disk);
        return;
      }
      await this.#host.write(path, next);
      this.#disk = next;
      this.#savedAt = new Date();
      this.#update({ dirty: this.#editor.getDoc() !== this.#base });
    } catch (error) {
      if (this.#state.path === path && this.#disk !== null) this.#base = this.#disk;
      this.#fail({ kind: 'warning', text: `Couldn’t save ${this.#state.name}.` }, error);
      this.#update({ dirty: this.#editor.getDoc() !== this.#base });
    } finally {
      this.#pending(-1);
    }
    // After the try, as Save does: a throw here is no failed write. The other windows didn't ask for
    // it: they hear what the file holds (#1625), and one with edits of its own stays edited.
    if (this.#disk === next) this.#session?.shareSaved(next);
  }

  /** Counts an agent edit waiting to be written, or one that no longer is, and says when it's busy. */
  #pending(by: 1 | -1): void {
    this.#agentPending += by;
    const writing = this.#agentPending > 0;
    if (writing !== this.#state.writing) this.#update({ writing });
  }

  /** Resolves once no agent edit is waiting to be written or being written, also ones that came
   * meanwhile. */
  async #agentEditsWritten(): Promise<void> {
    while (this.#agentPending > 0) await this.#agentWrites;
  }

  /**
   * Puts back the edits a crash cut short (#693): the document is the one that was open, as it is
   * now, and `text` is what it held when its recovery copy was last kept. The file stays what it
   * is, so the edits are unsaved, and the text goes in as a reload does: not as an edit, which
   * Track Changes would mark. Resolves to whether it did, which it doesn't when the person has
   * typed already, or the text is what the document holds.
   */
  restore(path: string | null, text: string): boolean {
    if (path !== this.#state.path || this.#state.dirty || this.#editor.getDoc() === text) {
      return false;
    }
    this.#editor.reloadDoc(text);
    this.markEdited(text);
    return true;
  }

  /**
   * Shows the file as it was saved, in place of the edits that were recovered (#693). They are
   * given up: the document has no unsaved edits afterwards.
   */
  async showSavedVersion(): Promise<void> {
    const path = this.#state.path;
    const saved = path === null ? '' : await this.#read(path);
    if (typeof saved !== 'string' || path !== this.#state.path) return;
    this.#base = saved;
    this.#disk = saved;
    this.#editor.reloadDoc(saved);
    this.#update({ dirty: false, notice: null });
  }

  /**
   * The document is open in another window too: a window that doesn't lead its session always is,
   * and the leader is while it has other members.
   */
  #inOtherWindows(): boolean {
    const session = this.#session;
    return session !== null && (!session.leading || session.members > 1);
  }

  /** Dismisses the notice, or only the one that says `only`, so that another one stays. */
  dismissNotice(only?: string): void {
    const { notice } = this.#state;
    if (notice !== null && (only === undefined || notice === only)) this.#update({ notice: null });
  }

  /**
   * Before another document replaces this one: asks about unsaved edits, then about a comment being
   * written, which the new document would drop with the editor's state. Resolves to whether to go
   * on. The question about a comment is the host's, and its answer is for this one drop only.
   */
  async #confirmReplace(): Promise<boolean> {
    if (!(await this.confirmDiscard())) return false;
    return !this.#hasDraft() || this.#host.askToDiscardDraft();
  }

  /**
   * Before unsaved edits would be lost, asks whether to save them. Resolves to whether to go on:
   * false when the person cancels or the save doesn't happen. There is one question at a time, and
   * all who ask while it is up share its answer: the app quitting while the close button's question
   * is up doesn't stack a second, which closing the window would leave unanswered.
   */
  confirmDiscard(): Promise<boolean> {
    return this.#confirm(false);
  }

  /**
   * Before the app quits: waits for agent edits being written, and if unsaved edits are left, brings
   * the window forward with `toFront` and asks about them. Resolves to whether to go on. A window
   * writing an agent's edits reports itself busy (`writing`), so quitting asks it this. A document
   * in several windows is asked about once, in the window that leads: every window closes.
   */
  async confirmQuit(toFront: () => Promise<void>): Promise<boolean> {
    if (this.#agentPending > 0) await this.#agentEditsWritten();
    if (!this.#state.dirty) return true;
    if (this.#session && !this.#session.leading && this.#session.confirmed) return true;
    try {
      await toFront();
    } catch (error) {
      // The question is what matters, and it shows on the window wherever that is.
      console.warn('Could not bring the window to the front', error);
    }
    return this.#confirm(true);
  }

  /**
   * In a session what is unsaved is the session's, not this window's (#1347): the authority has
   * what this window made, in its log, and nothing is written until someone saves. A window that
   * closes while another of the document stays open asks nothing, the leader too, which hands the
   * log to the next; the last one asks, as a window alone does. A window with edits the authority
   * doesn't have yet asks as ever, and so does every leader when the app quits (`quitting`).
   */
  async #confirm(quitting: boolean): Promise<boolean> {
    // An agent's edit being written looks saved already: it is only once it is on disk.
    if (this.#agentPending > 0) await this.#agentEditsWritten();
    if (!this.#state.dirty) return true;
    const session = this.#session;
    if (session?.confirmed && !quitting && (!session.leading || session.members > 1)) return true;
    this.#question ??= this.#askAboutEdits().finally(() => {
      this.#question = null;
    });
    return this.#question;
  }

  async #askAboutEdits(): Promise<boolean> {
    const choice = await this.#host.askToSave(this.#state.name);
    if (choice === 'save') return this.save({ tell: true });
    return choice === 'discard';
  }

  /**
   * This window is a window of a session, as its leader or as one of the others. Edits that came
   * from the session are the person's own and unsaved until the leader saves them.
   */
  enterSession(session: DocumentSession): void {
    this.#session = session;
    if (!session.leading) this.dispose();
  }

  /** The window leads, now: the leader before it closed. It sees the file again. */
  becameLeader(): void {
    if (this.#state.path !== null) this.#watch(this.#state.path);
    // What this window had of the file's text may be older than the session's: look again.
    this.markEdited();
  }

  /** The window is out of its session and holds the document alone again. */
  leaveSession(): void {
    const was = this.#session;
    this.#session = null;
    if (was && !was.leading && this.#state.path !== null) this.#watch(this.#state.path);
  }

  /**
   * Starts a window that was opened to join a session: it holds the document at `path` with no
   * text yet. The text comes from the session (`sessionLoaded`), and the file isn't read.
   */
  followSession(path: string): void {
    this.#sessionSaved = false;
    this.#generation++;
    this.#diskSteps = 0;
    this.#base = '';
    this.#disk = '';
    this.#savedAt = null;
    this.#onLoading(path);
    this.#editor.setKind(documentKind(path) ?? 'markdown', markdownDialect(path) ?? 'gfm');
    this.#state = {
      path,
      name: basename(path),
      dirty: false,
      notice: null,
      writing: false,
    };
    this.#onState(this.#state);
  }

  /** The session's text is in the editor: it is the file's, as far as this window knows. */
  sessionLoaded(): void {
    // The leader may have told what the file holds already: then the session's text is not it.
    if (!this.#sessionSaved) {
      const text = this.#editor.getDoc();
      this.#base = text;
      this.#disk = text;
    }
    this.#update({ dirty: lf(this.#editor.getDoc()) !== lf(this.#base) });
  }

  /** What the file holds, as far as this window knows; null when it is gone or unreadable. */
  get diskText(): string | null {
    return this.#disk;
  }

  /** The leader wrote the file, and `text` is what it holds. */
  savedBySession(text: string): void {
    this.#sessionSaved = true;
    // The session's text has LF line breaks; a file with CRLF ones keeps them in this window too, or
    // the window that leads next would write the file with other ones.
    const shown = this.#editor.getDoc();
    if (/\r\n/.test(text) && !shown.includes('\r')) {
      this.#editor.reloadDoc(shown.replace(/\n/g, '\r\n'));
    }
    this.#savedAt = new Date();
    this.#base = text;
    this.#disk = text;
    this.#update({ dirty: lf(this.#editor.getDoc()) !== lf(text), notice: null });
  }

  /** Stops watching the file. */
  dispose(): void {
    this.#unwatch?.();
    this.#unwatch = null;
  }

  /**
   * After a slow read, checks that nothing was typed meanwhile, or asks about it; text typed
   * during the read is never replaced unseen.
   */
  async #stillReplaceable(before: string): Promise<boolean> {
    return this.#editor.getDoc() === before || this.confirmDiscard();
  }

  async #read(path: string): Promise<DiskRead> {
    try {
      return await this.#host.read(path);
    } catch (error) {
      return error instanceof NotUtf8Error ? NOT_UTF8 : GONE;
    }
  }

  /** Loads what a document at `path` needs before it is edited (`Editor.prepare`); never rejects. */
  #prepare(path: string): Promise<void> {
    const dialect = markdownDialect(path);
    return dialect && this.#editor.prepare ? this.#editor.prepare(dialect) : Promise.resolve();
  }

  /**
   * Shows `text` as the document at `path`, the text of the file. `saved` is what the document
   * counts as saved, which is `text` unless it starts with unsaved edits: an untitled document made
   * with text starts from an empty one (`createWith`), and the text is its edit.
   */
  #load(
    path: string | null,
    text: string,
    saved: string = text,
    own?: { name: string; mode: 'readOnly' | 'demo' },
  ): void {
    this.#generation++;
    this.#diskSteps = 0;
    this.#lastMerge = null;
    // Set first: replacing the editor's text may report an edit, which compares against it.
    this.#base = saved;
    this.#disk = saved;
    this.#savedAt = null;
    this.#onLoading(path);
    this.#editor.setDoc(
      text,
      (path !== null && documentKind(path)) || 'markdown',
      (path !== null && markdownDialect(path)) || 'gfm',
    );
    const everyone = this.#editor.getParsed().ledger.tracking === 'everyone';
    // A document to read: made so before the window is told what it holds.
    if (own?.mode === 'readOnly') this.#editor.setReadOnly(true);
    // A file that asks everyone to track changes says so, as news (#1556).
    const told = everyone
      ? { notice: TRACKING_FOR_EVERYONE, noticeKind: 'news' as const }
      : { notice: null };
    this.#state = {
      path,
      name: own?.name ?? (path === null ? UNTITLED : basename(path)),
      dirty: text !== saved,
      ...told,
      writing: this.#agentPending > 0,
      ...(own?.mode === 'readOnly' ? { readOnly: true } : {}),
      ...(own?.mode === 'demo' ? { demo: true } : {}),
    };
    this.#onState(this.#state);
    this.#watch(path);
  }

  #saved(path: string, text: string): void {
    this.#lastMerge = null;
    this.#savedAt = new Date();
    this.#base = text;
    this.#disk = text;
    // The copy of a document to read is an ordinary document (#1597).
    const wasReadOnly = this.#state.readOnly === true;
    if (wasReadOnly) this.#editor.setReadOnly(false);
    // And so is the copy of the document to try the app in (#2351).
    const wasDemo = this.#state.demo === true;
    this.#update({
      path,
      name: basename(path),
      // Typing may have gone on while the file was written.
      dirty: this.#editor.getDoc() !== text,
      notice: null,
      ...(wasReadOnly ? { readOnly: false } : {}),
      ...(wasDemo ? { demo: false } : {}),
    });
  }

  #watch(path: string | null): void {
    this.dispose();
    if (path === null) return;
    this.#host
      .watch(path, () => void this.externalChange())
      .then(
        (unwatch) => {
          // Another file may have been opened while the watcher started.
          if (this.#state.path === path && this.#unwatch === null) this.#unwatch = unwatch;
          else unwatch();
        },
        (error: unknown) => {
          console.error(NOT_WATCHED, error);
          if (this.#state.path === path) {
            this.#update({ notice: NOT_WATCHED, noticeKind: 'warning' });
          }
        },
      );
  }

  #failToOpen(name: string, error: unknown): void {
    const said = error instanceof NotUtf8Error || error instanceof NotADocumentError;
    this.#fail({ kind: 'refusal', text: said ? error.message : `Couldn’t open ${name}.` }, error);
  }

  /**
   * Says in a notice what didn't work; the details, often technical, go to the console. A failed
   * Save is a warning, since the edits may be lost; a failed open, rename or move is a refusal:
   * what the person tried didn't happen (#1556).
   */
  #fail(message: Message, error: unknown): void {
    console.error(message.text, error);
    this.#say(message);
  }

  /**
   * Shows `message` as the document's notice. The same one again, such as a second failed Save, is
   * shown anew: the notice goes for a moment, so that its card comes back if it was closed.
   */
  #say({ text, kind }: Message): void {
    if (this.#state.notice === text) this.#update({ notice: null });
    this.#update({ notice: text, noticeKind: kind });
  }

  #update(change: Partial<DocumentState>): void {
    this.#state = { ...this.#state, ...change };
    if (this.#state.notice === null) delete this.#state.noticeKind;
    this.#onState(this.#state);
  }
}

/**
 * `name` as typed, which stays a document's name: as it is when it ends in a document's extension,
 * and otherwise with the extension of `current` after the words typed, so that for `plan.md`
 * `notes` is `notes.md` and `notes.ts` is `notes.ts.md`, and for `notes.txt` `v1.2 notes` is
 * `v1.2 notes.txt`.
 */
function withExtension(name: string, current: string): string {
  const dot = current.lastIndexOf('.');
  return isDocument(name) || dot <= 0 ? name : name + current.slice(dot);
}

function isFileName(name: string): boolean {
  return name !== '.' && name !== '..' && !/[/\\\0]/.test(name);
}
