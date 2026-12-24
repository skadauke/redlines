// A window of the desktop app: the title bar, the editor under it in a scroller, the file sidebar,
// the menu bar and the document controller, wired together, with the theme applied; in the app,
// quiet updates, which notifications tell of; and the agents a comment can ask, whose runs act on
// this window's document. Each window runs all of this for its own document, and `windows.ts` is
// what they do together; the updates are the app's, and the window shows them (`updates.ts`).

import { EditorView } from '@codemirror/view';
import { createAcpProvider } from '@redlines/agent-acp';
import { createClaudeProvider } from '@redlines/agent-claude';
import { createCodexProvider } from '@redlines/agent-codex';
import {
  attachPicker,
  blockedMessage,
  type BlockedNotice,
  createAltDescriber,
  createAltText,
  createAsk,
  createChat,
  documentKeeper,
  trackChanges,
  createLiveLines,
  documentPassages,
  createMacAgents,
  createRuns,
  defaultFirst,
  renderCommentText,
  type PreferencesPlace,
  fileLinks,
  type CommentTextDeps,
} from '@redlines/agents';
import { codeFileHighlight, codeLanguagesFor } from '@redlines/code';
import {
  createEditor,
  dropProjectImage,
  edgeScroll,
  type EdgeScroll,
  editorDocumentHtml,
  imageSources,
  leaveProjectImage,
  openingCaret,
  overProjectImage,
  PLAIN_ONLY_TRACKING,
  READ_ONLY_DOCUMENT,
  selectByStep,
  selectEverything,
  setImageSrcs,
  type Author,
  type CropRect,
  type EditorTyping,
  type EditorUiState,
  type ImageSpot,
  type UntrackedAsker,
} from '@redlines/editor';
import { EditError, newestView } from '@redlines/format';
import { createEmoji } from '@redlines/emoji';
import { createFormatting } from '@redlines/formatting';
import { type AppCommand, createToolbar, MENU_ORDER, pageClipboard } from '@redlines/toolbar';
import { createTables } from '@redlines/tables';
import type { AgentInfo, AgentScope } from '@redlines/plugin-api';
import { createReview, manifest as reviewManifest } from '@redlines/review';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { trackAgentRuns } from './agent-activity.ts';
import { createRunLog } from './run-log.ts';
import { announceAgentsChanged, waitForSignIn, watchAgentsChanged } from './agent-changes.ts';
import { createAgentUpdates, offersOf } from './agent-updates.ts';
import { hostUpdates } from './agent-updates-host.ts';
import { agentsUnavailable, noAgents } from './agents-available.ts';
import {
  acpAgents,
  createProcesses,
  createRelay,
  homeAccess,
  homeReach,
  listedAcpAgents,
} from './agent-host.ts';
import { openCitation, opensFromLink } from './citation-open.ts';
import { createFileHistory } from './file-history.ts';
import { openPassageFile } from './chat-sources.ts';
import { reportIconRotation } from './dock-icon.ts';
import { createDocumentData, createShelf, memoryStorage } from './document-data.ts';
import {
  DocumentController,
  isEdited,
  TRACKING_FOR_EVERYONE,
  type DocumentState,
} from './document.ts';
import { joinSession, type Session } from './session.ts';
import { answerCommandLine, type Asked } from './command-line-documents.ts';
import type { SyncState } from '@redlines/sync';
import { tauriSessionPorts } from './session-tauri.ts';
import { browserSessionPorts, tabsCanShare } from './session-browser.ts';
import { documentKind, markdownDialect } from './file-names.ts';
import { findWorks, prepareWork } from './citation-insert.ts';
import { createCitationSheet } from './ui/citation-sheet.ts';
import {
  basename,
  createHost,
  dirname,
  NOT_A_DOCUMENT,
  type Host,
  type ProjectRoot,
  type WindowStart,
} from './host.ts';
import { addImages, type ImageAdding } from './image-add.ts';
import { croppedFile } from './image-crop.ts';
import { createImageWatch } from './image-watch.ts';
import { createImageSizes } from './image-sizes.ts';
import {
  localImagePath,
  localPicturePath,
  localPictureUrl,
  pictureFolderOf,
  relativeImagePath,
} from './images.ts';
import { exposeForJourneys } from './journey-hook.ts';
import {
  appMenuModel,
  drawnCommandsCheck,
  type MenuCommands,
  type MenuState,
} from './menu-model.ts';
import {
  createNativeMenu,
  installPlusKeys,
  installShortcuts,
  installTextSystemKeys,
  type NativeMenu,
} from './native-menu.ts';
import { HEADINGS_EVENT, NO_HEADINGS } from '@redlines/outline';
import { activatePlugins, DESKTOP_PLUGINS } from './plugins.ts';
import {
  requestPane,
  type RequestedAction,
  type RequestedPane,
} from './preferences/pane-request.ts';
import { handWritten, menuPaletteCommands } from './menu-palette.ts';
import {
  carryAlong,
  foundText,
  localPictureLinks,
  missingText,
  outsideText,
  type Carried,
  type Found,
} from './pictures-along.ts';
import { fillPrintPage, plainPageHtml, printPage, printTitle } from './print.ts';
import { exportToWord } from './word-export.ts';
import { isQuartoFile, renderWithQuarto } from './quarto-render.ts';
import {
  embeddedSources,
  embeddedText,
  saveCopyWithPictures,
  saveEmbeddedAsFiles,
} from './pictures-inside.ts';
import { openWord } from './word-import.ts';
import { addRecent, dropRecent, reportRecent, shownRecent } from './recent.ts';
import { createShortcutBook, shortcutEntries } from './shortcut-book.ts';
import { publishShortcutEntries } from './shortcuts-published.ts';
import { displayKey } from './shortcuts.ts';
import { placeAt, placeBack, readingPlace, topRoom, type ReadingPlace } from './reading-place.ts';
import {
  authorFrom,
  meetPeopleInSettings,
  loadSettings,
  reopenLastDocument,
  sidebarAtFirstFile,
  updateSettings,
  keepWindowOwn,
  watchSettings,
  type Settings,
} from './settings.ts';
import { followScrollbar } from './scrollbar.ts';
import { systemSpellChecker, watchLearnedWords } from './system-spelling.ts';
import { bundledSpellChecker, watchLearned } from '@redlines/spelling';
import { bubbleSizeIn, chatHint, SIDEBAR_SLIDE_MS } from './ask-keeping.ts';
import { showChatTip } from './ui/chat-tip.ts';
import { applyTextSize } from './text-size.ts';
import { followTextZoom } from './text-zoom.ts';
import { closeQuietly } from './close-window.ts';
import { historyIsDocuments, routeHistory, takesText, type HistoryRoute } from './undo-target.ts';
import { createDocumentNotice } from './ui/document-notice.ts';
import { createNotice } from './ui/notice.ts';
import { createNoticeRoom } from './ui/notice-room.ts';
import { installContextMenus } from './ui/context-menu.ts';
import { fieldSpelling } from './ui/field-spelling.ts';
import { createDevLog, tauriDevLogLink, type MarkState } from './dev-log.ts';
import { noteCommands, showBugMenu } from './dev-log-menu.ts';
import { eventContext, logNotices } from './dev-log-notices.ts';
import { linkedNotice } from './linked-notices.ts';
import { runTour } from './onboarding.ts';
import { watchWelcomeResult, type WelcomeResult } from './welcome-request.ts';
import { noteStarted, shouldOnboard } from './onboarding-state.ts';
import welcomeDocument from './welcome-document.md?raw';
import { askDevNote } from './ui/dev-note.ts';
import { askAboutRefusals } from './ui/report-refusals.ts';
import { createUntrackedAnswers } from './untracked-answers.ts';
import { createUntrackedSheet } from './ui/untracked-sheet.ts';
import { createNotifications, PASSING_MS } from './ui/notifications.ts';
import { namedFileReader, unreadMessage } from './named-files.ts';
import { tooBroadNotice } from './project-notice.ts';
import { createRecovery, tauriRecoveryLink, type Recovery } from './recovery.ts';
import { simulateFailure, tauriCrashLink, watchCrashes, type CrashWatch } from './crash.ts';
import { browserChatStore, tauriChatStore } from './chat-store.ts';
import { createSidebar, SIDEBAR_COVERS } from './ui/sidebar.ts';
import { installTitleHints } from './ui/title-hints.ts';
import { createTitleBar, TOOLTIP_MS } from './ui/titlebar.ts';
import { createEditorWordCount } from './ui/word-count.ts';
import { relaunch, tauriUpdateLink } from './update-link.ts';
import { newInstallCommands } from './new-install.ts';
import { presentUpdates } from './update-notifications.ts';
import { windowUpdates } from './updates.ts';
import {
  applyZoom,
  followZoom,
  initialZoom,
  nextZoom,
  tauriZoomLink,
  type PageZoom,
} from './zoom.ts';
import { setAppearance } from './appearance-command.ts';
import { followTheme } from './window-theme.ts';
import { connectWindow, followFocus, restartAfterAsking, tauriWindowLink } from './windows.ts';
import '@redlines/themes/fonts.css';
import '@redlines/themes/tokens.css';
import './zoom.css';
import './styles.css';
import './print.css';
import './ui/title-hints.css';

const isTauri = '__TAURI_INTERNALS__' in window;
const host = createHost();

/** Opens a web address in the default browser, which only the app can run (a tab opens its own). */
function openAddress(address: string): void {
  if (!isTauri) {
    window.open(address, '_blank', 'noopener,noreferrer');
    return;
  }
  invoke('open_link', { url: address }).catch((error: unknown) => {
    console.error('Could not open the link', error);
    notice.flash('Couldn’t open the link.');
  });
}

function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`index.html has no ${selector}`);
  return found;
}

// The theme first, so the window never shows unstyled, and the window itself in its appearance;
// both follow every window's changes to them, and the system's (window-theme.ts).
let settings = loadSettings();
// A window starts with its sidebar closed: its first file opens it if Preferences say so, and the
// document a launch reopens shows it as it was left (#1891, `sidebarAtFirstFile`).
settings = { ...settings, sidebarOpen: false };
/** The window's first file has opened, and the sidebar is as it said. */
let firstFileShown = false;
/** The document a launch reopens is opening. */
let reopening = false;
// Whether this launch is the first, which shows the onboarding (onboarding.ts). Worked out before
// anything can save a setting, which would make the app look as if it had been used before.
const firstLaunch = shouldOnboard(localStorage);
const windowTheme = followTheme(document.documentElement, settings, {
  ...(isTauri ? { setAppearance } : {}),
});
// The window zoom the app handed this page, before anything draws (zoom.ts); 1 in a browser.
applyZoom(document.documentElement, initialZoom() ?? 1);

const gitAuthor: Author = await host.identity().catch(() => ({ handle: 'me', name: 'Me' }));
// Who makes the changes: the name from Preferences, or git's until it is set. One object, changed
// in place when Preferences change it, because the review plugin keeps hold of it.
const author: Author = { ...authorFrom(settings, gitAuthor) };

/** What the tour's cards wait on: called after each edit and each change of the window's state. */
const tourWatchers = new Set<() => void>();
const tellTour = () => {
  for (const watcher of tourWatchers) watcher();
};

const setAuthor = (next: Author) => {
  for (const key of Object.keys(author)) delete (author as unknown as Record<string, unknown>)[key];
  Object.assign(author, next);
};

/** How typing helps, as Preferences say. */
const typingOf = (from: Settings): EditorTyping => ({
  spellCheck: from.spellCheck,
  smartPunctuation: from.smartPunctuation,
  closePairs: from.closePairs,
});

// The text size is the document's and its notes', not the title bar's (text-size.ts).
const showTextSize = () => applyTextSize(document.documentElement, settings.textSize);
showTextSize();

const app = element('.rl-app');
const main = element('.rl-main');
const scroller = element('.rl-scroller');
const notice = createNotice(main);
// Spelling and grammar, underlined by the editor itself (#1391): the system's checker through the
// app, and the bundled dictionary where the app has none, and in a plain browser. The editor and
// the text fields' right-click menu share it (#1627).
const spellChecker = isTauri
  ? systemSpellChecker(() => bundledSpellChecker())
  : bundledSpellChecker();
// What a right-click shows, here and in every window of the app (ui/context-menu.ts, #1575): the
// system's menu never, a text field's Cut, Copy, Paste and Select All, and what a control offers.
// Paste is the Mac's own where the host has it, so that what a web page put on the clipboard is
// converted as ⌘V does it, and the clipboard's text otherwise. A misspelled word in a comment's box
// has the checker's guesses, Ignore Spelling and Learn Spelling at the top (#1627), through the
// document's editor, which is made below.
installContextMenus(document, {
  ...(host.pasteInDocument
    ? { paste: () => host.pasteInDocument?.() ?? Promise.resolve(false) }
    : {}),
  readText: () => host.readClipboardText(),
  notice: (message) => notice.flash(message),
  spelling: fieldSpelling({
    checker: spellChecker,
    on: () => settings.spellCheck,
    ignore: (word) => editor.ignoreSpelling(word),
    learn: (word) => editor.learnSpelling(word),
  }),
});
// The dev log, in a build that isn't a release (dev-log.ts, #1205): what the person is told, and
// what the editor refuses, is kept in it, and so are errors and agent runs below.
const devLog = await createDevLog(isTauri ? tauriDevLogLink() : null);
// Each notice is a line of it, and a refusal, whoever says it, is an entry too (dev-log-notices.ts,
// #1561): the editor's own through `onNotice`, and a command's through `refuse`.
const notices = logNotices(
  notice,
  devLog,
  () => eventContext(editor, controller.state.name),
  (message) => {
    const linked = linkedNotice(message, {
      openPreferences: () => openPreferencesPane('general'),
      openInPlain: () => editor.showView('raw'),
    });
    if (linked) notifications.show(linked);
    return linked !== null;
  },
);
if (devLog.enabled) devLog.watchKeys(document);
// The warnings and refusals that stay are cards at the top center, in the notice's column; news and
// questions are in the lower right (ui/messages.ts, #1556).
const notifications = createNotifications(app, { top: notice.column });
const documentNotice = createDocumentNotice(notifications);

let doc: DocumentState | null = null;
/** Tells the runs that the document changed; set once they are made. */
let runsSawChange = () => {};
/**
 * Each agent run's changes of state, in the dev log (#2100): a comment's run, a question in Ask and
 * a message in the chat. Its last line for each run is in a dev log mark.
 */
const runLog = createRunLog((text) => {
  if (devLog.enabled) devLog.log('agent', text);
});
/** Where the pictures of a drop on the window go while Write to Log… is open, in place of the
 * document. */
let takeDrop: ((id: number) => void) | null = null;
let ui: EditorUiState | null = null;
/** The window zoom: the app's, followed in the app (zoom.ts), and none in a browser. */
let zoom: PageZoom | null = null;
/** What the menu bar was last told, which ⌘+ typed as "+" asks whether its row is enabled. */
let menuState: MenuState | null = null;
/** Whether Quarto is installed where the app looks for it (File › Render with Quarto…, #1605). */
let quartoFound = false;
/** Whether a render with Quarto is under way in this window: it renders one document at a time. */
let quartoRendering = false;
/** Whether comments being written wait a moment to be kept (`ReviewOptions.onDraftsPending`). */
let draftsPending = false;

// The app's other windows, which this one asks about unsaved edits, and is asked by.
const windows = isTauri
  ? await connectWindow(tauriWindowLink(), askAboutThisWindow, {
      // A window opened for text can't be asked about it in its first moments, and its text would go
      // with a quit or a close: the app holds both, and the person tries again.
      held: (what) =>
        notice.flash(
          what === 'quit'
            ? 'A window is still opening. Try again in a moment.'
            : 'This window is still opening. Try closing it again in a moment.',
        ),
    })
  : null;

/**
 * Before the app quits: waits for an agent's edits being written, then, if this window has unsaved
 * edits, comes to the front and asks.
 */
function askAboutThisWindow(): Promise<boolean> {
  // The comments being written are kept now, rather than in a moment the app may not have.
  review.saveDrafts();
  return controller.confirmQuit(async () => {
    const here = getCurrentWindow();
    await here.unminimize();
    await here.setFocus();
  });
}

/** This document's session, when it is in several windows (src/session.ts). */
let session: Session | null = null;
let sessionState: SyncState = 'synced';
let sessionPeers = 0;

/** Where the document stands among its windows, for the title bar; nothing for a document alone. */
function sessionStatus(): string | undefined {
  if (!session) return undefined;
  if (sessionState === 'offline') return 'Offline: your edits are kept';
  if (sessionState === 'ended') return 'No longer in the session';
  // Which window this is, as Word numbers the windows of one document ("Window 2"): 1 to N, the
  // highest the number of windows open.
  if (sessionPeers === 0) return undefined;
  return session.number === null ? `In ${sessionPeers + 1} windows` : `Window ${session.number}`;
}

/** Joins the session of the document at `path`, as its leader when there is none yet. */
async function beginSession(path: string, follow = false): Promise<void> {
  session = await joinSession(isTauri ? tauriSessionPorts() : browserSessionPorts(path), editor, {
    path,
    follow,
    person: { handle: author.handle, name: author.name },
    // The leader writes the file, for every window of the document.
    diskText: () => controller.diskText,
    save: async () => ((await controller.save()) ? controller.diskText : null),
    onSaved: (text) => controller.savedBySession(text),
    onLoaded: () => {
      controller.sessionLoaded();
      // The session's text replaced the editor's whole, which is no edit to count after (#1324).
      wordCount.refresh();
    },
    onLead: () => {
      controller.becameLeader();
      if (import.meta.env.DEV) document.documentElement.dataset['session'] = 'leading';
    },
    onState: (state) => {
      sessionState = state;
      render();
    },
    onPeers: (peers) => {
      sessionPeers = peers.length;
      render();
    },
    // The windows were numbered again: one before this one closed (#1349).
    onNumber: () => render(),
    tracking: () => editor.getUiState().tracking,
    onTracking: (on) => {
      if (editor.getUiState().kind === 'plain-only' || on === editor.getUiState().tracking) return;
      setTrackingHere(on);
    },
    notice: (message) => notice.flash(message),
  });
  controller.enterSession(session);
  // Debug only (two-windows.html): what the journeys wait for.
  if (import.meta.env.DEV) {
    document.documentElement.dataset['session'] = session.leading ? 'leading' : 'following';
  }
}

/** Takes this window out of its session, as when it opens another document. */
async function endSession(): Promise<void> {
  const ended = session;
  session = null;
  sessionPeers = 0;
  sessionState = 'synced';
  controller.leaveSession();
  await ended?.stop();
}

/**
 * The acknowledgements, for the window About Redlines opens (#1597): the notices of what the app
 * includes, as a Markdown document the person reads and can't edit. They and their conversion are
 * loaded here, and by no other window, which has no use for them.
 */
async function showAcknowledgements(): Promise<void> {
  const [{ ACKNOWLEDGEMENTS, noticesAsMarkdown }, notices] = await Promise.all([
    import('./acknowledgements.ts'),
    import('../src-tauri/notices/third-party-notices.txt?raw'),
  ]);
  await controller.showReadOnly(ACKNOWLEDGEMENTS, noticesAsMarkdown(notices.default));
}

/** The name of the app's own document to try it in (#2351), in the title bar and the Help menu. */
const WELCOME_DOCUMENT = 'Welcome to Redlines';

/**
 * Welcome to Redlines, here (#2351): the app's own document to try it in, with Track Changes on.
 * It is edited as any document is, but it has no file and nothing in it is ever unsaved
 * (`DocumentController.showDemo`).
 */
async function showWelcomeDocument(): Promise<void> {
  await controller.showDemo(WELCOME_DOCUMENT, welcomeDocument);
  if (controller.state.demo) editor.setTracking(true, { inFile: false });
}

/**
 * Help › Welcome to Redlines, in every build (#2351): here when this window holds nothing, and
 * otherwise in a window of its own, which the app keeps one of.
 */
async function openWelcomeDocument(): Promise<void> {
  if (controller.untouched) return showWelcomeDocument();
  if (isTauri) {
    await invoke('open_welcome_document').catch((error: unknown) => {
      console.error('Could not open Welcome to Redlines', error);
    });
  } else window.open('/?welcome-document');
}

/** Another window with this document's text, kept in step with this one's: a session. */
async function openAnotherWindow(): Promise<void> {
  const path = controller.state.path;
  if ((!isTauri && !tabsCanShare) || path === null) return;
  try {
    if (!session) await beginSession(path);
    await host.openWindow(path, undefined, undefined, true);
  } catch (error) {
    console.error('Could not open another window on this document', error);
    notice.flash('Couldn’t open another window on this document.');
  }
}

const openInNewWindow = (path?: string, line?: number) =>
  host.openWindow(path, line).catch((error: unknown) => {
    console.error('Could not open a new window', error);
    notice.flash('Couldn’t open a new window.');
  });

/**
 * The folder whose images the preview loads: the sidebar's folder for the document, once the app
 * has allowed the page to load from it (`showImages`). Null until then, and in a browser tab.
 */
let imageFolder: string | null = null;
/**
 * The folders the preview loads the document's pictures from: its project's folder and, beside it,
 * the folder its pictures may come from, the home folder or its drive (#1557). A picture outside the
 * project shows when it is in the second. Includes and the files a document names stay with the
 * project (`imageFolder`). Null until the app has allowed the page to load from them.
 */
let pictureFolders: readonly string[] | null = null;
/** Settles when the project of the open document is found (`showImages`): what reads beside it waits. */
let projectKnown: Promise<void> = Promise.resolve();
let projectPending = false;
let projectFound: () => void = () => {};

/** From the moment a document starts loading until its project is found, what reads beside it waits. */
function awaitProject(): void {
  if (projectPending) return;
  projectPending = true;
  projectKnown = new Promise<void>((resolve) => {
    projectFound = () => {
      projectPending = false;
      resolve();
    };
  });
}
/** The path of the document the preview is drawing, which its relative images are found from. */
let imageDocument: string | null = null;

/** The file that an include names, as the open document writes it: null where it is none. */
function includedFile(path: string): string | null {
  const document = imageDocument;
  const project = imageFolder ?? (isTauri ? null : '');
  return document && project !== null ? localImagePath(path, document, project) : null;
}

/** The text of a file the open document names: an include, its bibliography or its style. */
const readNamed = namedFileReader({ ready: () => projectKnown, resolve: includedFile, host });
/** The card that says a bibliography couldn't be read, while it shows. */
let unreadCard: { close(): void } | null = null;

/** The size of each local image file, read from its header once and kept until it is saved again. */
const imageSizes = createImageSizes((paths) => host.imageSizes(paths));

/** How long the images wait for their sizes before they are drawn anyway, in ms. */
const SIZES_WAIT_MS = 400;

/**
 * Asks the sizes of the local images `srcs`, as the document at `document` writes them, found in
 * `root`, and waits for the answers (a moment at most), so that each picture is drawn with its box
 * the first time and the page doesn't move as it loads (#1367). The sizes are kept: a later draw
 * has them at once.
 */
function knowImageSizes(
  srcs: readonly string[],
  document: string | null = imageDocument,
  folders: readonly string[] | null = pictureFolders,
): Promise<void> {
  if (document === null || folders === null) return Promise.resolve();
  const files = srcs
    .map((src) => localPicturePath(src, document, folders))
    .filter((file): file is string => file !== null);
  if (files.length === 0) return Promise.resolve();
  // A size known already is an answer at once.
  const answered = Promise.all(files.map((file) => Promise.resolve(imageSizes.of(file)))).then(
    () => {},
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>((done) => {
    timer = setTimeout(done, SIZES_WAIT_MS);
  });
  return Promise.race([answered, waited]).finally(() => clearTimeout(timer));
}

/** How long typing pauses before the images of the lines in view are asked their sizes, in ms. */
const SIZES_PAUSE_MS = 250;
let sizesTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * After an edit, once typing pauses: the sizes of the images in view that the text has newly
 * written (a path typed or changed, an agent's edit), asked before the caret leaves the path and
 * the picture is drawn. Only the lines in view are read, so a long document costs nothing.
 */
function askImageSizesSoon(): void {
  clearTimeout(sizesTimer);
  sizesTimer = setTimeout(() => void knowImageSizes(editor.localImages(true)), SIZES_PAUSE_MS);
}

/** The images the preview has drawn, which are looked at again when the window regains the focus. */
const imageWatch = createImageWatch((paths) => host.imageStamps(paths));

/**
 * Opens the local image `src`, as the document writes it, in Preview. The app says no to any file
 * that isn't an image inside the project folder (`open_default`), and its line is shown.
 */
function openImageInPreview(src: string): void {
  const document = imageDocument;
  const folders = pictureFolders;
  const path = document && folders !== null ? localPicturePath(src, document, folders) : null;
  // The folder that holds it: the project's, or the reach's for one outside the project (#1557).
  const root = path !== null && folders !== null ? pictureFolderOf(path, folders) : null;
  if (path === null || root === null) {
    notice.flash('Couldn’t open the image.');
    return;
  }
  host.openDefault(path, root).catch((error: unknown) => {
    notice.flash(error instanceof Error ? error.message : String(error));
  });
}

/**
 * Crop… (`image.crop`, #624): writes the part `crop` of the local image `src` as a copy in the
 * project's folder for images, beside the others, and answers with the path the document links the
 * copy by. The original file stays. The app reads the picture (`image_for_crop`), under the rules
 * that hold what the page may load; a plain page in development reads it from its own memory.
 */
async function cropLocalImage(src: string, crop: CropRect): Promise<string> {
  const document = imageDocument;
  const folders = pictureFolders;
  const path = document && folders !== null ? localPicturePath(src, document, folders) : null;
  if (document === null || path === null) {
    throw new Error('Only an image in this document’s folder can be cropped.');
  }
  let blob: Blob;
  if (isTauri) {
    const read = await invoke<{ mimeType: string; data: string }>('image_for_crop', { path }).catch(
      (error: unknown) => {
        throw new Error(error instanceof Error ? error.message : String(error), { cause: error });
      },
    );
    const bytes = Uint8Array.from(atob(read.data), (char) => char.charCodeAt(0));
    blob = new Blob([bytes], { type: read.mimeType });
  } else {
    const url = host.imageUrl(path);
    const response = url === null ? null : await fetch(url).catch(() => null);
    if (!response?.ok) throw new Error('The image file isn’t there.');
    blob = await response.blob();
  }
  const file = await croppedFile(blob, path, crop);
  const added = await host.addImages(document, loadSettings().imageFolderName, {
    kind: 'files',
    files: [file],
    pasted: false,
  });
  const copy = added.paths[0];
  if (copy === undefined) throw new Error(added.refused[0] ?? 'Couldn’t save the cropped image.');
  return copy;
}

/**
 * The person comes back from Preview, where an image was saved: the images whose files changed are
 * drawn again from the file, the others as they are, and the document's text is not touched.
 */
async function refreshSavedImages(): Promise<void> {
  // Drawn again first, so that the images the text shows now are the ones looked at.
  imageWatch.begin();
  editor.refreshImages();
  const changed = await imageWatch.check();
  if (changed.length) {
    imageSizes.forget(changed);
    // Drawn again with their new sizes, not first without one.
    await knowImageSizes(editor.localImages());
    editor.refreshImages();
  }
}

/** The system's beep, as the Mac makes it for a key or an item that does nothing. */
function beep(): void {
  if (isTauri) void invoke('beep').catch(() => {});
}

/**
 * Whether the app can hand the document's file to another app by a drag: the Mac's, which draws the
 * title bar's document icon for it (src-tauri/src/drag.rs). A plain browser has no file to hand
 * over, and Windows and Linux no drag to hand it by.
 */
const canDragFile = isTauri && /Macintosh/.test(navigator.userAgent);

/**
 * Starts dragging the document's file out of the window, once the title bar's document icon has
 * been dragged: the app does it, as a native title bar's proxy icon would, and a drop in Finder,
 * Mail or Terminal hands over the file.
 */
function dragFile(): void {
  const path = doc?.path;
  if (!path || !canDragFile) return;
  invoke<boolean>('start_file_drag', { path }).catch((error: unknown) => {
    console.error('Could not drag the file', error);
  });
}

// Every command's key, with the person's own over its own (shortcuts.ts): the editor's keys, the
// menu bar and the browser's key handling all ask it. A change is kept in the settings.
const shortcutBook = createShortcutBook(settings.shortcuts, (shortcuts) => {
  settings = { ...settings, shortcuts: updateSettings({ shortcuts }).shortcuts };
});

// Crashes (#692): an error CodeMirror catches goes to the watch, which is made below, once there
// is a document to take the shape of.
let crashes: CrashWatch | null = null;
/** How many of the newest refusals Report a Problem offers to include (as many as fit go in). */
const REFUSALS_OFFERED = 5;
// Unsaved edits are kept in the app's support folder while there are any (recovery.ts, #693).
let recovery: Recovery | null = null;
const untrackedAnswers = createUntrackedAnswers();

/**
 * The system's "Add period with double-space", as the app last said: asked at the start and each
 * time the window takes the focus, after a visit to System Settings.
 */
let periodSubstitution = false;
if (isTauri) {
  const askPeriod = () =>
    void invoke<boolean>('period_substitution').then(
      (on) => (periodSubstitution = on),
      () => {},
    );
  askPeriod();
  window.addEventListener('focus', askPeriod);
}

/** The "Make edit?" question, each asked and answered as a dev log entry (#1388). */
function loggedQuestions(asker: UntrackedAsker): UntrackedAsker {
  if (!devLog.keepsRefusals) return asker;
  return {
    skip: (reason) => asker.skip(reason),
    ask: async (reason, words) => {
      // The text as it is when the question is asked (read at once), before the answer changes it.
      const context = eventContext(editor, controller.state.name);
      const answer = await asker.ask(reason, words);
      const question = words.detail ? `${words.title} ${words.detail}` : words.title;
      void context.then((read) =>
        devLog.writeQuestion(question, answer === 'make' ? 'Make Edit' : 'Cancel', {
          ...read,
          reason,
        }),
      );
      return answer;
    },
  };
}

const editor = createEditor(element('#editor'), {
  doc: '',
  commandKeys: shortcutBook.commandKeys,
  onError: (error) => {
    devLog.log('error', error instanceof Error ? error.message : String(error));
    crashes?.caught(error);
  },
  author,
  // An edit no mark can hold (front matter, typing in Raw) asks first, and is made untracked on a yes.
  askUntracked: loggedQuestions(
    createUntrackedSheet({
      container: app,
      path: () => controller.state.path,
      answers: untrackedAnswers,
      restoreFocus: () => editor.focus(),
    }),
  ),
  // Track Changes is the document's, as Word's is: the ledger records it when the file is saved for
  // another reason (format §5.6); turning it on or off never edits the file.
  saveTracking: true,
  people: settings.people,
  // The first time a document shows someone, they are recorded with their color, for every window.
  onNewPeople: (handles) => {
    settings = { ...settings, people: meetPeopleInSettings(handles, settings.people) };
    editor.setPeople(settings.people);
  },
  // A chunk's `{r}` in a .qmd or .Rmd file is read for its language.
  codeLanguages: codeLanguagesFor(() => {
    try {
      return controller.state.path;
    } catch {
      return null; // the controller is made after the editor
    }
  }),
  // ⌘-click on a link opens its address (http, https or mailto: the editor lets no other through)
  // in the default browser or mail app, which only the app can run; a browser tab opens it itself.
  openLink: (address) => openAddress(address),
  resolveImage: (src) => {
    const path = imageDocument;
    if (!path || pictureFolders === null) return null;
    // The URL of an image saved again carries a version, so that it loads from the file again.
    return localPictureUrl(src, path, pictureFolders, (file) => {
      const url = host.imageUrl(file);
      return url === null ? null : imageWatch.url(file, url);
    });
  },
  // A copy embeds the bytes of the selection's local images, read as an agent's are: only inside the
  // document's folder, as PNG, JPEG, GIF or WebP, up to 3.5 MB; any other keeps its address.
  imageData: (src) => readImageForAgent(src).catch(() => null),
  imageSize: (src) => {
    const path = imageDocument;
    const file =
      path && pictureFolders !== null ? localPicturePath(src, path, pictureFolders) : null;
    return file === null ? null : imageSizes.of(file);
  },
  // The formatter of citations is loaded only when a document names a bibliography.
  citations: () => import('@redlines/citations'),
  // A bibliography or style that can't be read is said once, in a card that a read closes.
  onBibliographyUnread: (files) => {
    if (files.length === 0) {
      unreadCard?.close();
      unreadCard = null;
      return;
    }
    unreadCard = notifications.show({
      key: 'bibliography-unread',
      kind: 'warning',
      text: unreadMessage(files),
    });
  },
  // What is typed in a grid table of a .qmd or .Rmd file is fitted to its cell by the Quarto
  // plugin's code, loaded when such a file opens (#2237).
  gridTables: () => import('@redlines/format/grid-fit').then((module) => module.gridFitting),
  // Math is drawn as MathML by Temml, loaded when a document has a formula.
  math: () => import('temml').then((module) => module.default),
  // An include of a Quarto document (`{{< include _part.qmd >}}`) is read and opened as a file of
  // its own, as a local image is found: relative to the document, and only inside its project (a
  // browser tab's one folder in memory has no path of its own).
  includes: {
    // Its bibliography and style are read by the same path (named-files.ts).
    read: readNamed,
    // A ⇧-click on Open asks for a window of its own (#1587).
    open: (path, options) => {
      const file = includedFile(path);
      if (file === null) return;
      host
        .allowDocument(file)
        .then(() => (options?.newWindow ? openInNewWindow(file) : controller.open(file)))
        .catch((error: unknown) => {
          notice.flash(typeof error === 'string' ? error : 'Couldn’t open the included file.');
        });
    },
    // What Quarto leaves beside the document and above it (the outputs under its chunks) is read
    // by the same path, from the document's own place.
    documentPath: () => imageDocument,
  },
  // A double-click on a local image opens its file in Preview, which the app does, and a browser
  // tab has no such app (the development page has a stand-in, for the journeys).
  openImage: isTauri || import.meta.env.DEV ? (src) => openImageInPreview(src) : undefined,
  // A missing picture's box offers Find… (#1350), which looks in the app; a dev page says so.
  findPictures: isTauri
    ? () => {
        if (doc?.path) void findPictures(doc.path);
      }
    : import.meta.env.DEV
      ? () => notice.flash('Find Pictures… looks in the app.')
      : undefined,
  // Crop… (#624): a cropped copy of the picture goes in the project's folder for images.
  cropImage: isTauri || import.meta.env.DEV ? (src, crop) => cropLocalImage(src, crop) : undefined,
  typing: typingOf(settings),
  spelling: spellChecker,
  // A word ended with a space, punctuation or Return gets the system's correction (its
  // autocorrection, or a text replacement), which only the app can ask for; a plain
  // browser has none. Asked only while Preferences' spell check is on (the editor sees to that).
  correctWord: isTauri
    ? (word, before) => invoke<string | null>('correct_word', { word, before })
    : undefined,
  // Two spaces after a word make a period, while the system's setting says so (#1440).
  doubleSpacePeriod: isTauri ? () => periodSubstitution : undefined,
  showLineBreakMarks: settings.showLineBreakMarks,
  markupView: settings.markupView,
  onChange: (text) => {
    controller.markEdited(text);
    crashes?.documentChanged();
    recovery?.changed();
    // Images the text shows now are watched once the typing pauses, and new ones asked their sizes.
    imageWatch.settle();
    askImageSizesSoon();
    // A run whose comment is gone, taken back with Undo or however, stops.
    runsSawChange();
    tellTour();
  },
  // An edit the editor refuses, such as a tracked change inside code, says why; so does one it
  // widened, which refuses nothing (#1188).
  onNotice: notices.fromEditor,
  // Image files pasted into the document, or dropped on it where the page gets the drop itself (a
  // browser tab): saved in the project’s folder for images, and linked at the place they came to.
  onImageFiles: (files, spot, pasted) =>
    void addImages(imageAdding, spot, { kind: 'files', files, pasted }),
  // The pictures of a paste from Google Docs are at Google's addresses, which the page can't fetch:
  // the app does (`fetch_remote_image`, Google's image hosts only), and the bytes are saved like any
  // pasted picture. A plain browser has none, and the pictures stay linked.
  onFetchImage: isTauri
    ? async (url) => {
        try {
          const read = await invoke<{ mimeType: string; data: string }>('fetch_remote_image', {
            url,
          });
          const extension = {
            'image/jpeg': 'jpg',
            'image/png': 'png',
            'image/gif': 'gif',
            'image/webp': 'webp',
            'image/bmp': 'bmp',
          }[read.mimeType];
          if (!extension) return null;
          const bytes = Uint8Array.from(atob(read.data), (char) => char.charCodeAt(0));
          return { bytes, type: read.mimeType, extension };
        } catch {
          return null;
        }
      }
    : undefined,
  // An image dragged from the sidebar is the project's own file: linked by its path, not copied.
  projectImageLink: (dragged) => relativeImagePath(controller.state.path, dragged),
  projectImageFolder: () => controller.state.path !== null,
  // An Undo or Redo with nothing to take: the Mac's beep.
  onNothingToUndo: () => beep(),
  onUiState: (state) => {
    ui = state;
    // The markup view chosen last is kept for every window, for what each opens next.
    if (state.markupView !== settings.markupView) changeSettings({ markupView: state.markupView });
    render();
    tellTour();
  },
});
ui = editor.getUiState();
// A word learned in another window is spelled right here too: the app tells every window, and the
// bundled dictionary's words are shared through the page's storage.
if (isTauri) {
  void watchLearnedWords((word) => editor.forgetSpelling(word)).catch((error: unknown) =>
    console.error('Could not follow the words learned', error),
  );
}
watchLearned((word) => editor.forgetSpelling(word));
// An agent's `redlines` command on the document open here reads what this window shows and hands
// it the edit, which lands as the agent's step (#1351); the file is written when it is saved.
if (isTauri) {
  const here = getCurrentWebviewWindow();
  void answerCommandLine(
    {
      listen: (event, handler) => here.listen<Asked>(event, ({ payload }) => handler(payload)),
      answer: (id, answer) => invoke('command_line_answer', { id, answer }),
    },
    editor,
  ).catch((error: unknown) => console.error('Could not listen for the command line', error));
}
// The agents on this Mac, run through their own programs; a plain browser has none. Claude and
// Codex have providers of their own, and the agents the person added, which the app keeps (Preferences
// doesn't offer adding one for now), are each run through the Agent Client Protocol provider.
const processes = createProcesses();
let webAsks = 0;
const webAccess = {
  web: () => loadSettings().webAccess,
  allowWeb: () => void updateSettings({ webAccess: true }),
  askWeb: (_agent: string, name: string, signal: AbortSignal) =>
    new Promise<'once' | 'always' | 'no'>((resolve) => {
      const done = (answer: 'once' | 'always' | 'no') => (card: { close(): void }) => {
        signal.removeEventListener('abort', stopped);
        card.close();
        resolve(answer);
      };
      // Its own key: another run's card doesn't take this one's place.
      const card = notifications.show({
        key: `web-access ${++webAsks}`,
        kind: 'ask',
        text: `${name} wants to use the web, to look something up or check a source.`,
        dismissLabel: 'Don’t Allow',
        onDismiss: () => done('no')(card),
        secondaryAction: { label: 'Allow Once', run: done('once') },
        action: { label: 'Allow Always', run: done('always') },
      });
      const stopped = () => done('no')(card);
      signal.addEventListener('abort', stopped, { once: true });
    }),
};
// On Windows the app has no agents yet (agents-available.ts): nothing looks for one or runs one,
// and Ask, the chat and the @ picker say so.
const noAgentsHere = isTauri ? agentsUnavailable() : null;
const hostAgents = noAgentsHere
  ? noAgents(noAgentsHere)
  : !isTauri && import.meta.env.DEV
    ? // A plain page has no agent programs: in development a scripted one stands in, which answers
      // an Ask with a canned answer, so that the bubble can be seen and checked in a browser.
      await import('./dev-agents.ts').then(({ createDevAgents }) => createDevAgents(webAccess))
    : createMacAgents(
        isTauri ? [createClaudeProvider(processes), createCodexProvider(processes)] : [],
        createRelay(),
        {
          // What the person named each agent in Preferences, read at every look.
          handles: () => loadSettings().agentHandles,
          // The model the person chose for each agent, read at every run.
          models: () => loadSettings().agentModels,
          // The web (#529): one switch for every agent. An agent that reaches for it with the
          // switch off asks here: Allow Once, or Allow Always, which turns the switch on.
          ...webAccess,
          ...(isTauri
            ? {
                more: async () =>
                  (await listedAcpAgents()).map(({ id, name, program, args, bridge, gateway }) =>
                    createAcpProvider(processes, {
                      id,
                      name,
                      command: program,
                      args,
                      ...(bridge === undefined ? {} : { bridge }),
                      ...(gateway === true ? { gateway: true as const } : {}),
                    }),
                  ),
              }
            : {}),
        },
      );
// Every run goes through these agents, so they know whether one is under way in this window, and the
// other windows' word of theirs: the update notices wait for none (#1558).
const agentWork = trackAgentRuns(hostAgents);
const agents = agentWork.agents;
// An agent added or removed by another window, or one that Preferences has updated, signed in or
// found changed, is looked for again at the next comment box.
if (isTauri && !noAgentsHere) acpAgents.watch(() => agents.forget());
watchAgentsChanged(() => agents.forget());
/**
 * The agents found when a comment box last opened, for its @ picker, which can't wait for them.
 * `agents` keeps what detection found for a minute, so a box opening doesn't run it each time.
 */
let knownAgents: AgentInfo[] = [];
const lookForAgents = () =>
  agents.list().then(
    (found) => (knownAgents = found),
    (error: unknown) => console.warn('Could not look for agents', error),
  );

// What plugins keep of each document, such as the comments being written, which outlast the window:
// in the page's storage in the app, and in memory in a plain browser, as its saves are. It is bound
// to this window's document by its real path, with any link followed, so that the file is the same
// whichever way it was opened, and it moves with the document on Rename and Save As.
const documentData = createDocumentData(
  createShelf(isTauri ? localStorage : memoryStorage()),
  (path) => (isTauri ? invoke<string>('real_path', { path }) : Promise.resolve(path)),
);

/** The @ picker for a box that asks an agent: a comment's, and the question of an Ask. */
const attachAgentPicker = (field: HTMLTextAreaElement, agentsOnly = false) => {
  void lookForAgents();
  return attachPicker(field, {
    getParsed: () => editor.getParsed(),
    getMet: () => settings.people,
    me: author.handle,
    getOwnColor: () => author.color,
    // The default agent comes first in the list (#528).
    agents: () => defaultFirst(knownAgents, loadSettings().defaultAgent),
    agentsOnly,
    // On Windows, a row that says agents aren't there yet.
    ...(noAgentsHere ? { unavailable: noAgentsHere } : {}),
    // For someone with no OpenClaw agent yet: a last row that opens its setup, a window of its own.
    ...(isTauri && !noAgentsHere
      ? {
          connectOpenClaw: () => {
            void invoke('open_openclaw_setup').catch((error: unknown) => {
              console.error('Could not open the OpenClaw setup', error);
              notice.flash('Couldn’t open the OpenClaw setup.');
            });
          },
        }
      : {}),
  });
};

// The formatting commands are the Insert, Format and Paragraph menus.
createFormatting(editor, {
  author,
  notice: (message) => notice.flash(message),
  refuse: notices.refuse,
});
createTables(editor, { tooltipMs: TOOLTIP_MS });
// Emoji shortcodes: the ones in a file are drawn as their emoji, and a colon with two letters lists
// matching emoji, as Preferences allow (asked each time).
createEmoji(editor, { enabled: () => settings.emojiSuggestions });

/**
 * What adding images to this window's document needs of it (image-add.ts): its file, which a
 * document with no file is saved to first, after asking; where the settings say images go, as
 * they are when the images arrive; and the host, which saves them (src-tauri/src/image_files.rs).
 */
const imageAdding: ImageAdding = {
  document: () => ({ path: controller.state.path, name: controller.state.name }),
  folderName: () => loadSettings().imageFolderName,
  saveFirst: async () =>
    (await host.askToSaveForImage()) && (await controller.saveAs({ tell: true })),
  addImages: (path, folder, source) => host.addImages(path, folder, source),
  // Their sizes are known before their links are written, so that each is drawn with its box.
  beforeInsert: (srcs) => knowImageSizes(srcs),
  notice: (message) => notice.flash(message),
};

/**
 * Insert Image… (`image.insert`, #308): chooses image files in the system's panel and adds them as
 * a drop or a paste does, at the caret. The app's own command, not a plugin's, since the panel is.
 * A document with no file is saved first, before the panel: there is no folder for them until then.
 */
async function insertChosenImages(spot: ImageSpot): Promise<void> {
  try {
    if (controller.state.path === null && !(await imageAdding.saveFirst())) return spot.release();
    const source = await host.chooseImages();
    if (!source) return spot.release();
    await addImages(imageAdding, spot, source);
  } catch (error) {
    spot.release();
    notice.flash(error instanceof Error ? error.message : String(error));
  }
}

editor.commands.register([
  {
    id: 'image.insert',
    title: 'Image…',
    menu: 'insert',
    group: 'insert',
    run: () => {
      const spot = editor.imageSpot();
      if (!spot) return false;
      void insertChosenImages(spot);
      return true;
    },
  },
]);

/**
 * Insert Citation… (`citation.insert`, #1603): a work looked up by its DOI or in Crossref, added to
 * the document's bibliography (`references.bib` beside it, named in the front matter, when it has
 * none) and cited at the caret as `[@key]`, in one step. The lookup goes out only when the person
 * presses Look Up (`host.lookupCitation`). The app's own command, since the sheet and the files are.
 */
const citationSheet = createCitationSheet({
  container: app,
  find: (input, source) => findWorks(host, input, source),
  insert: async (work) => {
    const prepared = await prepareWork(
      { host, text: () => editor.getDoc(), resolve: includedFile },
      work,
    );
    const { view } = editor;
    const at = view.state.selection.main.to;
    // A space apart from the word before it, as a citation is written after one.
    const before = view.state.sliceDoc(Math.max(0, at - 1), at);
    const cite = `${before !== '' && !/[\s([]/.test(before) ? ' ' : ''}[@${prepared.key}]`;
    // The citation goes in first, alone, as the person's own insertion (tracked while Track Changes
    // is on); the entry is written only once it is in, so that an edit the editor holds leaves
    // nothing behind in the bibliography.
    const length = view.state.doc.length;
    view.dispatch({
      changes: { from: at, insert: cite },
      selection: { anchor: at + cite.length },
      userEvent: 'input.type',
      scrollIntoView: true,
    });
    if (view.state.doc.length === length) {
      throw new Error('The citation can’t be put there.');
    }
    await prepared.write();
    // The front matter's line is an edit of its own: it can't be tracked, so the editor asks as it
    // does for any such edit, and the citation doesn't wait on the answer.
    if (prepared.field) {
      const front = view.state.doc.length;
      view.dispatch({ changes: prepared.field, userEvent: 'input.type' });
      if (view.state.doc.length === front) {
        notice.flash(
          `Added ${prepared.key} to ${prepared.file}. Name it in the front matter (bibliography: ${prepared.file}) to draw the citation.`,
        );
        return;
      }
    }
    notice.flash(
      prepared.reused
        ? `Cited ${prepared.key}, which ${prepared.file} has already.`
        : `Added ${prepared.key} to ${prepared.file}.`,
    );
  },
  restoreFocus: () => editor.focus(),
});

editor.commands.register([
  {
    id: 'citation.insert',
    title: 'Citation…',
    menu: 'insert',
    group: 'insert',
    run: () => {
      const name = controller.state.name;
      if (markdownDialect(name) !== 'pandoc') {
        notice.flash('Citations are for Quarto documents (.qmd).');
        return true;
      }
      if (controller.state.path === null) {
        notice.flash('Save the document first, so that its bibliography has a folder to go in.');
        return true;
      }
      citationSheet.open();
      return true;
    },
  },
]);

// How a link in a comment or an agent's answer opens (#1881): a web address in the browser, a file
// inside the document's project in Redlines, at its line.
const linkOpening: CommentTextDeps = {
  openLink: (address) => openAddress(address),
  documentPath: () => controller.state.path,
  projectFolder: async (path) => {
    const root = await projectOf(path);
    // As for images: a folder too broad to be a project is no place to look (#451).
    return root.tooBroad ? null : root.folder;
  },
  // A tab's folder is in memory, where a path is what it is: a file that isn't there has none.
  realPath: isTauri
    ? (path) => invoke<string>('real_path', { path })
    : async (path) => {
        const name = path.replace(/^\/+/, '');
        if (name === '' || (await host.exists(name))) return path;
        throw new Error(`${path} does not exist`);
      },
  // A document opens in a window, and an image or a PDF in its default app; any other
  // file, which could be a program or an archive, opens nothing, and says so.
  opensIn: opensFromLink,
  open: (path, line) =>
    void openCitation(
      {
        allowDocument: (file) => host.allowDocument(file),
        openInNewWindow,
        notice: (message) => notice.flash(message),
      },
      path,
      line,
    ),
  openDefault: (path, root) => {
    host.openDefault(path, root).catch((error: unknown) => {
      notice.flash(error instanceof Error ? error.message : String(error));
    });
  },
  cannotOpen: () => notice.flash(NOT_A_DOCUMENT),
};

// A menu lists its commands in the order they are registered: Add Comment and Ask… come last in the Review menu, after its own rows: its
// commands, and Ask… follows it (createAsk, below).
const review = createReview(editor, {
  author,
  // Why the toolbar's Accept or Reject was refused: a line that doesn't interrupt.
  notice: (message) => notice.flash(message),
  refuse: notices.refuse,
  showResolved: settings.showResolved,
  // The comments being written are kept for their document, and come back when it opens again.
  documentData: documentData.forPlugin(reviewManifest),
  // While they wait to be written, quitting asks this window, which writes them first.
  onDraftsPending: (pending) => {
    draftsPending = pending;
    reportWindow();
    render();
  },
  // The only way a run starts: a comment posted in this window's box.
  onPosted: (comment) => runs.posted(comment),
  attachToField: attachAgentPicker,
  extras: {
    renderText: (entry, person) => renderCommentText(entry, person, linkOpening),
    // A run's live line: never in the file.
    footer: (thread) => liveLines.footer(thread),
    // A resolved thread's note stays while its run asks, so that Show has a note to show.
    keepShown: (thread) => liveLines.keepsShown(thread),
  },
});

// The toolbar: shown only when summoned (⇧⌘P at the caret, a right-click at
// the pointer, in place of WebKit's own menu), or at the bottom of the window by preference
// (settings.toolbarAtBottom, below). Its items are commands of the registry, so it
// registers after the plugins whose commands it shows, and, like them, before the menus are drawn.
// A spelling suggestion comes with the editor's underline (system-spelling.ts).
const toolbar = createToolbar(editor, {
  container: main,
  // A right-click on a change, a comment or a highlight, and ⇧⌘P there, stack its review card above
  // the bar, as one widget (#1190).
  bubbleAt: (at) => review.bubbleAt(at),
  // And the right-click selects the whole of that comment, change or highlight, in place of the
  // word under the pointer (#1576).
  rangeAt: (at) => review.rangeAt(at),
  // The palette (type with the toolbar open) searches the app's own commands and settings beside
  // the registry's; a setting is a live control in its line (toolbar-commands.ts).
  appCommands: () => toolbarCommands(),
  // Ask has no way yet to start with a question typed: its box opens for the selection.
  askAbout: () => void editor.commands.run('ask.start'),
  onChange: () => render(),
  // A bar at the pointer has the place's card in itself: hovering shows no other over the page.
  onFloating: (floating) => review.holdCards(floating),
  tooltipMs: TOOLTIP_MS,
  notice: (message) => notice.flash(message),
  // Paste is the Mac's own where the host has it (the clipboard's HTML is converted as ⌘V does it),
  // and the clipboard's text otherwise.
  clipboard: pageClipboard(
    editor,
    () => host.readClipboardText(),
    // A tab has none, and reads the clipboard in the click that asked, as it did.
    'pasteInDocument' in host
      ? () => host.pasteInDocument?.() ?? Promise.resolve(false)
      : undefined,
  ),
});

// The title bar's outline button is pressed while the outline shows as a window, and dimmed while
// the document has no headings to outline (#1581).
document.addEventListener('rl-outline-floating', () => render());
document.addEventListener(HEADINGS_EVENT, () => render());

const documentHost: Host = {
  ...host,
  // Drafts discarded to open another document are forgotten, not kept for the next time it opens.
  askToDiscardDraft: async () => {
    const discard = await host.askToDiscardDraft();
    if (discard) review.discardDrafts();
    return discard;
  },
};

/** Where the person is in a file: the selection, and the line at the top of what shows. */
interface FilePlace {
  anchor: number;
  head: number;
  top: ReadingPlace;
}

// File › Back and Forward (#1865): the files this window has shown, as a browser keeps its pages.
// Every document that takes the window is told to it (`showDocument`), whoever opened it.
const fileHistory = createFileHistory<FilePlace>({
  // As a click in the sidebar opens a file: the question about unsaved edits, then the keyboard.
  open: (path) => openHere(path),
  exists: (path) => host.exists(path),
  // A run's tools act on this window's document: the file opens in a new window, as from the sidebar.
  opensElsewhere: () => runs.isLive(),
  openInNewWindow: (path) => void openInNewWindow(path),
  onChange: () => render(),
});

/** Puts the caret and the scroll of a file gone back to where they were left. */
function putBack(place: FilePlace): void {
  const { length } = editor.view.state.doc;
  // The file may have changed meanwhile: a place past its end is its end.
  editor.view.dispatch({
    selection: { anchor: Math.min(place.anchor, length), head: Math.min(place.head, length) },
    effects: placeBack(editor.view, scroller, place.top),
  });
  // Drafts that come back for the document leave the place as it is.
  review.keepPlace();
}

/**
 * Puts the caret of a file opened anew where its first block's text starts, past its `#`, `>` or
 * `-`, so that what is typed at once goes into that block, not in front of it (#2229). Plain opens
 * at the file's start. Nothing scrolls to it: the file shows from its top.
 */
function placeOpeningCaret(): void {
  editor.view.dispatch({ selection: { anchor: openingCaret(editor.view.state) } });
}

// A run's document is the editor's: only another document in the editor stops it
// (`documentReplaced`).
const controller = new DocumentController(documentHost, editor, showDocument, {
  // A run's tools act on this document: while one is live, a file opens in a new window.
  isRunLive: () => runs.isLive(),
  // A comment or reply with text in its box would go with the document: ask first.
  hasDraft: () => review.hasDraft(),
  // The editor draws a new document before `showDocument` hears of it: until then its images
  // would be looked for in the folder of the document it replaces.
  onLoading: (path) => {
    // The place in the document that goes, for Back and Forward to come back to (#1865).
    const { anchor, head } = editor.view.state.selection.main;
    fileHistory.leaving({ anchor, head, top: placeAt(editor.view, scroller, null) });
    if (path === imageDocument) return;
    imageDocument = path;
    imageFolder = null;
    pictureFolders = null;
    awaitProject();
  },
  // A change on disk that is nothing but the work of this person's agents is a step to undo.
  author: () => author.handle,
  // Save for a document with no file opens its dialog in the folder Preferences name, if any.
  newDocumentFolder: () => loadSettings().newDocumentFolder,
  // Save As into another folder takes the pictures along (#1350), in the app, which copies them.
  ...(isTauri ? { carryPictures } : {}),
});

// A document to read says why nothing goes in when the person types, pastes, cuts or drops on it
// (#1597): the editor takes no change and says nothing, for the window chose to show it so.
for (const type of ['beforeinput', 'paste', 'cut', 'drop']) {
  editor.view.contentDOM.addEventListener(type, (event) => {
    if (!doc?.readOnly) return;
    // Undo and Redo have nothing to give back, and say so themselves.
    if (event instanceof InputEvent && event.inputType.startsWith('history')) return;
    notice.flash(READ_ONLY_DOCUMENT);
  });
}

/**
 * Copies the document's local pictures to where the document saved at `to` finds them, and points
 * the links that had to change at the copies (an edit, tracked as any is). A notification says what
 * was copied, and asks before a picture from outside the document's project is (#1557). Resolves to
 * whether a link changed.
 */
function carryPictures(from: string, to: string): Promise<boolean> {
  return carryAlong(
    {
      carry: (links, outside) =>
        invoke<Carried>('carry_images', {
          from,
          to,
          links,
          folder: loadSettings().imageFolderName,
          ...(outside ? { outside: true } : {}),
        }),
      relink: (links) => setImageSrcs(editor.view, links),
      show: (options) => void notifications.show(options),
      holds: (path) => doc?.path === path,
    },
    to,
    localPictureLinks(imageSources(editor.view.state)),
  );
}

/**
 * A document that opens with local pictures that aren't where its links say, as after a move made
 * in Finder (#1350): a notification says how many, and offers Find Pictures….
 */
async function lookForMissingPictures(path: string): Promise<void> {
  const links = localPictureLinks(imageSources(editor.view.state));
  if (links.length === 0) return;
  const missing = await invoke<number>('missing_pictures', { document: path, links }).catch(
    (error: unknown) => {
      console.warn('Could not look for missing pictures', error);
      return 0;
    },
  );
  if (missing === 0 || doc?.path !== path) return;
  notifications.show({
    text: missingText(missing),
    key: 'pictures-missing',
    kind: 'ask',
    action: {
      label: 'Find Pictures…',
      run: (card) => {
        card.setBusy(true);
        void findPictures(path).finally(() => card.close());
      },
    },
  });
}

/**
 * A document that opens with pictures inside its text (#1604): they don't show on GitHub and cost
 * an agent many tokens to read, so a quiet notification offers to save them as files.
 */
function offerPicturesAsFiles(path: string): void {
  const embedded = embeddedSources(imageSources(editor.view.state)).length;
  if (embedded === 0 || doc?.path !== path) return;
  notifications.show({
    text: embeddedText(embedded),
    key: 'pictures-embedded',
    kind: 'ask',
    action: {
      label: 'Save as Files',
      run: (card) => {
        card.setBusy(true);
        void saveEmbeddedAsFiles({
          host,
          view: editor.view,
          path,
          folderName: () => loadSettings().imageFolderName,
          show: (options) => void notifications.show(options),
        })
          .then((saved) => {
            if (saved > 0) {
              imageWatch.forget();
              imageSizes.forget();
              editor.refreshImages();
            }
          })
          .finally(() => card.close());
      },
    },
    dismissLabel: 'Not Now',
  });
}

/**
 * Find Pictures…: the app looks for the missing pictures in the folders the document was in before
 * and in its project, and copies them beside it or links them where they are; the links that
 * changed are pointed at them as one edit, one Undo, tracked as any edit is. A notification says
 * what was found.
 */
async function findPictures(path: string, copy = false): Promise<void> {
  const links = localPictureLinks(imageSources(editor.view.state));
  let found: Found;
  try {
    found = await invoke<Found>('find_pictures', {
      document: path,
      links,
      folder: loadSettings().imageFolderName,
      copy,
    });
  } catch (error) {
    console.error('Could not find the pictures', error);
    notifications.show({
      text: 'Couldn’t look for the pictures.',
      key: 'pictures-missing',
      kind: 'warning',
    });
    return;
  }
  if (doc?.path !== path) return;
  const relink = new Map(found.relinked.map(({ from: was, to: now }) => [was, now]));
  const changed = relink.size > 0 ? setImageSrcs(editor.view, relink) : 0;
  // Pictures copied to where their links lead are drawn now, from URLs the page hasn't loaded.
  if (found.copied > 0) {
    imageWatch.forget();
    imageSizes.forget();
    editor.refreshImages();
  }
  // Found outside the project: copying them beside the document is asked first, naming where.
  const ask = copy ? null : outsideText(found.outside);
  if (ask) {
    notifications.show({
      text: found.found > 0 ? `${foundText(found, changed)} ${ask}` : ask,
      key: 'pictures-missing',
      kind: 'ask',
      action: {
        label: 'Copy',
        run: (card) => {
          card.setBusy(true);
          void findPictures(path, true).finally(() => card.close());
        },
      },
    });
    return;
  }
  // All found passes by, as news; what is left missing stays said, as a warning.
  const all = found.found === found.missing && found.refused.length === 0 && !found.stopped;
  notifications.show({
    text: foundText(found, changed),
    key: 'pictures-missing',
    kind: all ? 'news' : 'warning',
    ...(all ? { timeout: PASSING_MS } : {}),
  });
}

/** The document the runs were last told of. */
let shownGeneration = controller.generation;
/** The document the chat was last pointed at. */
let chatGeneration = -1;

/**
 * Puts the keyboard in the document, unless it is in the editor already, as in a comment box that
 * a draft came back in.
 */
const focusEditor = () => {
  if (!editor.view.dom.contains(document.activeElement)) editor.focus();
};

/** The file whose name the editor is colored by, with the extension that does it. */
let coloredAs: { path: string; remove: () => void } | null = null;

/**
 * Colors a text or code file as its name says (`codeFileHighlight`), and takes the colors off when
 * another file, or a Markdown one, takes its place or its name changes.
 */
function colorFile(path: string | null): void {
  const wanted = path !== null && documentKind(path) === 'plain-only' ? path : null;
  if (coloredAs?.path === wanted) return;
  coloredAs?.remove();
  coloredAs = wanted
    ? {
        path: wanted,
        remove: editor.addExtension(codeFileHighlight(wanted, editor.getDoc().length)),
      }
    : null;
}

function showDocument(state: DocumentState): void {
  colorFile(state.path);
  const replaced = controller.generation !== shownGeneration;
  if (replaced) {
    shownGeneration = controller.generation;
    // Another document took this one's place: the old one's runs have nothing to act on, and its
    // words are not this one's.
    runs.documentReplaced();
    wordCount.refresh();
  }
  // Another document took this window: it leaves the document's session.
  if (session && state.path !== session.path) void endSession();
  const renamed = state.name !== doc?.name;
  const moved = state.path !== doc?.path;
  // A save: what the chat keeps of the file's identity is renewed (#1592).
  if (state.path !== null && !moved && doc?.dirty === true && !state.dirty) {
    void chatStore.touch(state.path).catch(() => {});
  }
  doc = state;
  imageDocument = state.path;
  // A step of the window's history (#1865); one that Back or Forward brought has its place back.
  const leftAt = fileHistory.shows(state.path, controller.generation);
  // Another document took the window: the scroll of the one before is no place in it (#2185). A
  // file opened anew starts at its top, and one Back or Forward brought is put back from there,
  // among lines drawn and measured: from the old scroll, CodeMirror reached its line through the
  // estimated heights of lines it hadn't drawn, and the place came back a third of a screen off.
  if (replaced) scroller.scrollTop = 0;
  if (leftAt) putBack(leftAt);
  else if (replaced) placeOpeningCaret();
  if (renamed && isTauri) void getCurrentWindow().setTitle(state.name);
  if (moved || controller.generation !== chatGeneration) {
    chatGeneration = controller.generation;
    chat.follow(state.path, controller.generation, state.name);
  }
  if (moved && state.path !== null && !firstFileShown) {
    firstFileShown = true;
    const open = sidebarAtFirstFile(
      loadSettings(),
      reopening,
      settings.sidebarOpen,
      matchMedia(SIDEBAR_COVERS).matches,
    );
    if (open !== settings.sidebarOpen) settings = { ...settings, sidebarOpen: open };
  }
  if (moved) void showInSidebar(state.path);
  if (moved) void showImages(state.path);
  // The next launch can reopen it (Preferences, General).
  if (moved && state.path) {
    const recent = addRecent(loadSettings().recent, state.path);
    updateSettings({ lastDocument: state.path, recent });
    settings = { ...settings, recent };
    void refreshRecent();
  }
  recovery?.follow(state);
  // What the document says of itself is a notification in the corner, as all news is (#1325).
  documentNotice.set(state.notice, state.noticeKind ?? 'warning', () => controller.dismissNotice());
  // The plugins' data is the document's: another document, or the same at another path.
  documentData.follow(controller.generation, state.path);
  reportWindow();
  render();
}

/**
 * Tells the app what this window holds. A window writing an agent's edits counts as having edits,
 * so that quitting asks it, and waits; so does one with comments waiting to be kept, which it keeps
 * before it answers, with no question for a clean document.
 */
function reportWindow(): void {
  if (doc) windows?.reportDocument(doc.path, isEdited(doc, draftsPending));
}

// The document's chat (#1194): a column in the sidebar's second view, kept per document in the
// app's own data. It runs the agents as Ask does, and reads the same things; what it needs from
// later in this file is looked up when it is used, so that it can be made here, for the sidebar.
// What became of the changes an Ask's agent suggested, which the chat's history says (#1593): it
// watches the editor from here on, so that a decision made anywhere is seen.
const changeTracker = trackChanges(editor);
const memoryChats = isTauri ? null : browserChatStore();
const chatStore = memoryChats ?? tauriChatStore();
/**
 * An agent that couldn't read a file inside what it may read, from a comment's run, Ask or the chat
 * alike (#383): which file, why and what to do.
 */
function tellBlockedRead(notice: BlockedNotice): void {
  const { text, action } = blockedMessage(notice);
  notifications.show({
    key: `blocked ${notice.thread} ${notice.cause} ${notice.place ?? ''}`,
    // The agent couldn't do what it was asked to: a warning, with what to do about it.
    kind: 'warning',
    text,
    ...(action
      ? {
          action: {
            label: action.label,
            run: (card) => {
              if (action.do === 'log') showAgentLogs();
              else openFilesAndFoldersSettings();
              card.close();
            },
          },
        }
      : {}),
  });
}

const chat = createChat({
  agents,
  author,
  document: {
    path: () => controller.state.path,
    generation: () => controller.generation,
    read: () => editor.getDoc(),
  },
  projectRoot: (path) => projectOf(path),
  settings: {
    access: () => agentSettings.access(),
    consent: (agent, folder) => agentSettings.consent(agent, folder),
    setConsent: (agent, folder, answer) => agentSettings.setConsent(agent, folder, answer),
  },
  defaultAgent: () => loadSettings().defaultAgent ?? undefined,
  chosenModel: (agent) => loadSettings().agentModels[agent],
  // A read the agent couldn't make, said as a comment's run says it (#383).
  onBlocked: tellBlockedRead,
  // Its changes of state, in the dev log (#2100).
  onLine: (run, line) => runLog.seen(run, line),
  store: chatStore,
  changes: changeTracker,
  // Keep in Document (#1592): a kept answer is a comment thread, shown in the margin as it is made.
  keeper: documentKeeper({
    editor: () => editor,
    author,
    showThread: (thread) => review.showThread(thread),
  }),
  notice: (message) => notice.flash(message),
  showLog: () => showAgentLogs(),
  openPreferences: (place) => openAgentPreferences(place),
  openLink: (address) => openAddress(address),
  // A file an answer links to opens as a comment's link to it does (#1881).
  ...fileLinks(linkOpening),
  // A cited passage (#1381): one in this document is selected, one in another file opens it.
  passages: documentPassages(
    () => editor.view,
    (file, quote) =>
      void openPassageFile(
        {
          documentPath: () => controller.state.path,
          projectFolder: async (path) => {
            const root = await projectOf(path);
            return root.tooBroad ? null : root.folder;
          },
          realPath: (path) =>
            isTauri ? invoke<string>('real_path', { path }) : Promise.resolve(path),
          opensIn: opensFromLink,
          allowDocument: (path) => host.allowDocument(path),
          read: (path) => host.read(path),
          openInNewWindow,
          openDefault: (path, root) => host.openDefault(path, root),
          notice: (message) => notice.flash(message),
        },
        file,
        quote,
      ),
    (message) => notice.flash(message),
  ),
});

/** Whether the client point is over the document's page, beside the sidebar and under the title bar. */
function insidePage(at: { x: number; y: number }): boolean {
  const box = editor.view.dom.getBoundingClientRect();
  return at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom;
}

/**
 * The page's scroll while an image is dragged out of the sidebar and held at its edge, as every
 * drag's is (#1364), and where the pointer was last.
 */
let imageScroll: { scroll: EdgeScroll; at: { x: number; y: number } } | null = null;

function imageDragAt(at: { x: number; y: number }): void {
  if (!imageScroll) {
    const scroll = edgeScroll(editor.view, {
      onScroll: () => {
        const last = imageScroll?.at;
        if (last && insidePage(last)) overProjectImage(editor.view, last.y);
      },
    });
    imageScroll = { scroll, at };
  }
  imageScroll.at = at;
  imageScroll.scroll.move(at.x, at.y);
}

function imageDragEnd(): void {
  imageScroll?.scroll.stop();
  imageScroll = null;
}

const sidebar = createSidebar(app, {
  host,
  chat: chat.el,
  onView: (view) => {
    if (view === 'chat') chat.focus();
  },
  foot: {
    name: () => author.name,
    settings: () => {
      if (isTauri) void invoke('open_preferences');
      else notice.flash('Preferences are in the app.');
    },
    report: (button) => {
      // A dev build keeps a log (#1387): the button's menu offers it beside the report.
      if (devLog.enabled && isTauri) {
        void showBugMenu(button, {
          report: () => commands.reportProblem(),
          writeToLog: () => void writeToLog(),
          revealDevLog: () => devLog.reveal(),
        });
      } else if (crashes) void crashes.reportProblem();
      else notice.flash('Problem reports are in the app.');
    },
  },
  openFile: (path, { newWindow }) => {
    if (newWindow) void openInNewWindow(path);
    else {
      void openHere(path).then(() => {
        // A sidebar that covers the page has done its work once a document is chosen.
        if (matchMedia(SIDEBAR_COVERS).matches && settings.sidebarOpen && doc?.path === path) {
          changeSettings({ sidebarOpen: false });
          render();
        }
      });
    }
  },
  isRunLive: () => runs.isLive(),
  showPlainOnly: () => settings.showPlainOnlyFiles,
  // An image dragged out of the sidebar: over the page it shows where it goes, and letting go writes
  // its link there (#1198). Elsewhere, such as over the sidebar itself, it goes nowhere.
  imageDrag: {
    over: (at) => {
      if (insidePage(at)) overProjectImage(editor.view, at.y);
      else leaveProjectImage(editor.view);
      imageDragAt(at);
    },
    drop: (at, path) => {
      imageDragEnd();
      if (insidePage(at)) {
        dropProjectImage(editor.view, at.y, path, at.x);
        editor.view.focus();
      } else leaveProjectImage(editor.view);
    },
    leave: () => {
      imageDragEnd();
      leaveProjectImage(editor.view);
    },
  },
  onResize: (sidebarWidth) => changeSettings({ sidebarWidth }),
  onClose: () => {
    changeSettings({ sidebarOpen: false });
    render();
  },
  notice: (message) => notice.flash(message),
});

/**
 * The project of the document at `path` (spec: Scope): its repository, or else its own folder.
 * The sidebar shows it, and it is the folder an agent may read, so the two are always the same.
 */
const projectOf = (path: string) => host.projectRoot(path);

/**
 * Lets the preview load the images in the project of the document at `path`: its sidebar folder,
 * which the app allows the page to load from. The images are drawn again once that is so.
 */
function showImages(path: string | null): Promise<void> {
  imageFolder = null;
  pictureFolders = null;
  imageWatch.forget();
  imageSizes.forget();
  editor.refreshImages();
  if (path === null) {
    projectFound();
    return Promise.resolve();
  }
  awaitProject();
  return findProject(path).finally(() => projectFound());
}

async function findProject(path: string): Promise<void> {
  try {
    const [root, reach] = await Promise.all([projectOf(path), host.allowImages(path)]);
    // Another file may have opened meanwhile.
    if (reach === null || doc?.path !== path) return;
    // The home folder and what is above it is no project: only the document's own folder loads
    // its images, which paste and crop write there (#451). Its pictures may come from further,
    // anywhere in the reach (#1557).
    const folder = root.tooBroad ? dirname(path) : root.folder;
    const folders = reach === folder ? [folder] : [folder, reach];
    // Drawn once, each with its box: not first without a size, and again when it comes. The folders
    // are the preview's only after the wait, so that nothing drawn meanwhile is drawn without one.
    await knowImageSizes(editor.localImages(), path, folders);
    if (doc?.path !== path) return;
    imageFolder = folder;
    pictureFolders = folders;
    editor.refreshImages();
    imageWatch.settle();
    // A document moved elsewhere may have left its pictures behind (#1350).
    if (isTauri) {
      void lookForMissingPictures(path);
      offerPicturesAsFiles(path);
    }
  } catch (error) {
    console.warn('Could not allow the images of the document', error);
  }
}

/** Shows the project of the document at `path` in the sidebar, once it is found. */
async function showInSidebar(path: string | null): Promise<void> {
  if (path === null) return sidebar.setDocument(null);
  const root = await projectOf(path).catch((error: unknown): ProjectRoot => {
    console.warn('Could not find the project of the document', error);
    // Its own folder, as outside a repository.
    return { folder: dirname(path), isRepo: false, tooBroad: false };
  });
  // Another file may have opened meanwhile.
  if (doc?.path !== path) return;
  sidebar.setDocument({ path, root });
  // The home folder, or a folder above it, is no project (#451): say why there is no folder.
  const notice = tooBroadNotice(root);
  if (notice) notifications.show(notice);
}

/** Opens the document at `path` in the editor, in place of the one it shows. */
async function openHere(path: string): Promise<void> {
  await controller.open(path);
  focusEditor();
}

const consentKey = (agent: string, folder: string) => `${agent}|${folder}`;

/**
 * What an agent may read, as Preferences and the person's answers say: a run's and an Ask's. Preferences'
 * Agents may read is `access` (#1594); an answer is kept for a folder, under `*` for every agent held
 * to a folder, else under the agent's own id.
 */
const agentSettings = {
  access: () => settings.agentAccess,
  consent: (agent: string, folder: string) => loadSettings().consent[consentKey(agent, folder)],
  setConsent: (agent: string, folder: string, answer: AgentScope | 'no') =>
    changeSettings({
      consent: {
        ...loadSettings().consent,
        [consentKey(agent, folder)]: answer,
      },
    }),
};

const runs = createRuns({
  agents,
  author,
  document: {
    path: () => controller.state.path,
    plainOnly: () => editor.getUiState().kind === 'plain-only',
    generation: () => controller.generation,
    read: () => editor.getDoc(),
    parsed: () => editor.getParsed(),
    save: () => controller.save(),
    applyAgentEdit: (next, step, base) => controller.applyAgentEdit(next, step, base),
  },
  // A project that can't be found fails the run on its line, rather than guessing a folder.
  projectRoot: projectOf,
  // What an agent may read at This folder and my home folder, and what macOS is holding back of
  // it; a browser has none.
  ...(isTauri ? { homeReach, homeAccess } : {}),
  settings: agentSettings,
  // An agent that couldn't read a file inside what it may read: which file, why and what to do.
  onBlocked: tellBlockedRead,
  // The agent may have changed files the sidebar lists.
  onEnded: () => void sidebar.refresh(),
});
runsSawChange = () => runs.documentChanged();
// Each change of state of an agent run is a line of the dev log: which agent, and how it stands.
if (devLog.enabled) runs.subscribe((thread) => runLog.seen(thread, runs.line(thread)));
// Each thread's live line, drawn again in its note whenever it changes. A failure the person
// can't see, or a question waiting where nobody sees it, in a thread scrolled away, is also told of
// in the lower-right corner.
const liveLines = createLiveLines({
  runs,
  author,
  getParsed: () => editor.getParsed(),
  getMet: () => settings.people,
  refresh: (thread) => review.refreshThread(thread),
  showLog: () => showAgentLogs(),
  openPreferences: (place) => openAgentPreferences(place),
  showThread: (thread) => review.showThread(thread),
  focusDocument: () => editor.focus(),
  notify: ({ key, kind, text, action }) =>
    notifications.show({
      key,
      kind,
      text,
      ...(action
        ? {
            action: {
              label: action.label,
              run: (card) => {
                // Show that showed nothing leaves the card, which goes when the question does.
                if (action.run() !== false) card.close();
              },
            },
          }
        : {}),
    }),
});

/** Opens System Settings where the person lets Redlines read a folder macOS protects. */
function openFilesAndFoldersSettings(): void {
  if (!isTauri) return notice.flash('System Settings are on the Mac.');
  invoke('open_files_and_folders_settings').catch((error: unknown) => {
    console.error('Could not open System Settings', error);
    notice.flash('Couldn’t open System Settings.');
  });
}

// Ask: a question about the selection, answered in a bubble beside it. It runs the agents as a
// comment's run does, with the tools that read, and one that suggests a change (#1593): a tracked
// change in the agent's name, in the selection, which the bubble lists to accept or reject. Nothing
// else is written to the file. Registered here, after the review interface, it follows Add Comment
// and Highlight in the Format menu.
const ask = createAsk(editor, {
  agents,
  // An answer's links open as a comment's do (#1881).
  openLink: (address) => openAddress(address),
  ...fileLinks(linkOpening),
  author,
  // What became of its changes, as the chat's history says it (#1880).
  changes: changeTracker,
  document: {
    path: () => controller.state.path,
    generation: () => controller.generation,
    read: () => editor.getDoc(),
  },
  // An agent's change goes in as a comment's run's does: a step to undo, tracked in its name.
  edits: { apply: (next, step, base) => controller.applyAgentEdit(next, step, base) },
  projectRoot: projectOf,
  settings: agentSettings,
  // An Ask that names no agent goes to the one the person chose in Preferences (#528), unless this
  // document's chat was given another: each document can override the default (#1595).
  defaultAgent: () => loadSettings().defaultAgent ?? undefined,
  documentAgent: () => chat.pickedAgent(),
  // The model the bubble's list starts at: Preferences' choice for the agent (#530, #507).
  chosenModel: (agent) => loadSettings().agentModels[agent],
  // Every answered Ask is a turn in the document's chat too (#1194); Open in Chat shows it there.
  onTurn: (turn) => chat.addTurn(turn),
  // A read the agent couldn't make, said as a comment's run says it (#383).
  onBlocked: tellBlockedRead,
  // Its changes of state, in the dev log (#2100).
  onLine: (run, line) => runLog.seen(run, line),
  openInChat: (conversation) => openChat(conversation),
  // A question typed and not sent, whose text was deleted, waits in the chat's field (#1378).
  keepInChat: (text) => {
    chat.keepDraft(text);
    notice.flash('The text you asked about is gone. Your question is in Chat.');
  },
  // The bubble's size, and the hint, once, that every ask is kept in Chat (#1378).
  bubbleSize: bubbleSizeIn(localStorage),
  closed: chatHint({
    store: localStorage,
    // A tip on the sidebar's Chat tab, in the tour's look; a closed sidebar opens first, and the
    // tip comes once it has slid in.
    show: (text) => {
      const wasOpen = settings.sidebarOpen;
      if (!wasOpen) {
        changeSettings({ sidebarOpen: true });
        render();
      }
      const put = () =>
        showChatTip({
          anchor: () => document.getElementById('rl-sidebar-tab-chat'),
          container: app,
          text,
        });
      if (wasOpen) put();
      else setTimeout(put, SIDEBAR_SLIDE_MS);
    },
  }),
  notice: (message) => notice.flash(message),
  // Only agents: an @ of a person means nothing in a question to an agent.
  attachToField: (field) => attachAgentPicker(field, true),
  showThread: (thread) => review.showThread(thread),
  // Where the rail shows its notes, it lays the bubble out among them, level with the selection,
  // and the notes make room for it; elsewhere (narrow window, Clean, no comments) Ask hangs the
  // bubble by the selection itself.
  pinToRail: (el, anchor, lost) => review.pinToRail(el, anchor, lost),
  showLog: () => showAgentLogs(),
  openPreferences: (place) => openAgentPreferences(place),
  // A long answer worth keeping or editing: an Untitled document in a new window. Ask keeps the
  // bubble until the window is open, and says so in a notice when it can't be (a browser tab is
  // refused text on purpose); this logs why.
  openInNewWindow: (text) =>
    host.openWindow(undefined, undefined, text).catch((error: unknown) => {
      console.error('Could not open a new window', error);
      throw error;
    }),
});

// Alt Text (#553): the Image menu's Alt Text… opens a bubble by the image, with a field for the
// description. It writes nothing until Save, and then as any edit (tracked with Track Changes on).
createAltText(editor, {
  notice: (message) => notice.flash(message),
  generation: () => controller.generation,
  // "Describe with <agent>": the agent is shown the one picture and nothing else (agent.ts).
  describer: createAltDescriber({
    agents,
    author,
    document: { path: () => controller.state.path, generation: () => controller.generation },
    readImage: readImageForAgent,
  }),
});

/**
 * The bytes of the local picture `src` for Export to Word: only one inside the document's project
 * folder (the one its sidebar shows) (`localImagePath`), read by the app under the rules that hold what the page may load
 * (`image_for_crop`). Undefined for any other address or a file the app won't give.
 */
async function readImageForWord(src: string): Promise<Uint8Array | undefined> {
  const document = imageDocument;
  const folders = pictureFolders ?? (isTauri ? null : ['']);
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || document === null || folders === null) return undefined;
  let relative: string;
  try {
    relative = decodeURIComponent(src.replace(/[?#].*$/s, ''));
  } catch {
    return undefined;
  }
  const path = localPicturePath(relative, document, folders);
  if (path === null) return undefined;
  try {
    if (isTauri) {
      const read = await invoke<{ mimeType: string; data: string }>('image_for_crop', { path });
      return Uint8Array.from(atob(read.data), (char) => char.charCodeAt(0));
    }
    const url = host.imageUrl(path);
    const response = url === null ? null : await fetch(url);
    return response?.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

/** The most bytes of a picture an agent is shown, as the app's own command holds it to. */
const AGENT_IMAGE_BYTES = 3_670_016;

/**
 * The picture `src` of the document, as the bytes an agent is shown (Alt Text, #553): only a local
 * image inside the document's project folder (`localImagePath`), read by the app, which holds it to
 * the folders its sidebars show, to PNG, JPEG, GIF and WebP, and to 3.5 MB (`image_for_agent`). A plain
 * page in development reads it from its own memory, with the same limits.
 */
async function readImageForAgent(src: string): Promise<{ mimeType: string; data: string }> {
  const document = imageDocument;
  const folders = pictureFolders;
  const path = document && folders !== null ? localPicturePath(src, document, folders) : null;
  if (path === null) throw new Error('Only an image in this document’s folder can be described.');
  if (isTauri) {
    try {
      return await invoke<{ mimeType: string; data: string }>('image_for_agent', { path });
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error), { cause: error });
    }
  }
  const url = host.imageUrl(path);
  if (url === null) throw new Error('The image file isn’t there.');
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) throw new Error('The image file isn’t there.');
  const blob = await response.blob();
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(blob.type)) {
    throw new Error('Only PNG, JPEG, GIF and WebP pictures can be described.');
  }
  if (blob.size > AGENT_IMAGE_BYTES)
    throw new Error('That image is larger than 3.5 MB, which is too big to describe.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return { mimeType: blob.type, data: btoa(binary) };
}

/**
 * Opens Preferences on the Agents pane, where an agent is updated or signed in: what a failed
 * run's line offers when the agent is too old or signed out. The window can't update or sign in an
 * agent itself; it asks for the pane, and Preferences shows it.
 */
/**
 * Opens Preferences › Agents at `place`: a failed run's button opens the sheet of the agent that
 * failed, or Add Agent… (#1878), and a sentence's link the row of its setting (#1879). For Sign
 * In…, whether Preferences then started the agent's sign-in.
 */
function openAgentPreferences(place?: PreferencesPlace): void | Promise<boolean> {
  if (typeof place === 'object' && 'setting' in place) {
    openPreferencesPane('agents', undefined, place.setting);
    return;
  }
  // Listening before asking, so that an answer can't come first.
  const begun =
    typeof place === 'object' && place.signIn === true ? waitForSignIn(place.agent) : undefined;
  openPreferencesPane(
    'agents',
    place === 'add'
      ? 'add'
      : place
        ? { agent: place.agent, ...(place.signIn === true ? { signIn: true as const } : {}) }
        : undefined,
  );
  return begun;
}

/**
 * Opens Preferences on `pane` (the palette's lines for the panes, and the Agents pane above), with
 * what to do there besides showing it, if anything (the palette's Add Agent…, Check Agents Again),
 * and the setting to show (a sentence's link to it, #1879).
 */
function openPreferencesPane(
  pane: RequestedPane,
  action?: RequestedAction,
  setting?: string,
): void {
  // Asked first, in a browser tab too, where the journeys read what was asked and the dev page's
  // Preferences (preferences.html) takes it.
  requestPane(pane, Date.now(), action, setting);
  if (!isTauri) return notice.flash('Preferences are in the app.');
  invoke('open_preferences').catch((error: unknown) => {
    console.error('Could not open Preferences', error);
    notice.flash('Couldn’t open Preferences.');
  });
}

/** Opens the folder of agent logs in Finder (Help ▸ Show Agent Logs, and a failed run's line). */
function showAgentLogs(): void {
  if (!isTauri) return notice.flash('The agent logs are in the app.');
  // On Windows there are no agents, and no logs of theirs.
  if (noAgentsHere) return notice.flash(noAgentsHere);
  invoke('agent_logs_open').catch((error: unknown) => {
    console.error('Could not open the agent logs', error);
    notice.flash('Couldn’t open the agent logs.');
  });
}

/**
 * A window that opens a document finds the copy of its unsaved edits, if the page's process ended or
 * the app crashed meanwhile, and puts the edits back.
 */
async function restoreAfterCrash(): Promise<void> {
  const kept = await recovery?.find();
  if (!kept || !controller.restore(kept.path, kept.text)) return;
  await crashes?.recovered(() => {
    void controller.showSavedVersion();
    recovery?.discard();
  });
}

const toggleTracking = () => {
  // A text or code file has no Track Changes: its menu item and key are disabled; this says why.
  if (editor.getUiState().kind === 'plain-only') return notice.flash(PLAIN_ONLY_TRACKING);
  const on = !editor.getUiState().tracking;
  setTrackingHere(on);
  // Track Changes belongs to the document: every other window of it follows.
  void session?.shareTracking(on);
};

/** Turns Track Changes on or off in this window, and says so (design §5.4). */
const setTrackingHere = (on: boolean) => {
  // The switch writes nothing and edits nothing: the file records it when it is saved (format §5.6).
  editor.setTracking(on);
  // The notice that a file asking for tracking opened with has done its work: the choice is made.
  controller.dismissNotice(TRACKING_FOR_EVERYONE);
  // Every switch says so (design §5.4).
  notice.flash(on ? 'Track Changes is on' : 'Track Changes is off');
};

/** Review ▸ Accept All Changes and Stop Tracking: the selection's changes, or all, then Track Changes off. */
const acceptAllAndStopTracking = () => {
  // The count is the changes at the click: what the notification says it accepted.
  const count = editor.getUiState().acceptAllCount;
  try {
    // Said once the changes are accepted: at once, or when the person answers Accept to the
    // question of a change that holds other people's (#2325). Cancel says nothing.
    editor.acceptAllAndStopTracking(() => announceAccepted(count));
  } catch (error) {
    if (!(error instanceof EditError)) throw error;
    return notices.refuse(error.message);
  }
};

/** The notification of Accept All Changes and Stop Tracking, after it accepted `count` changes. */
const announceAccepted = (count: number) => {
  controller.dismissNotice(TRACKING_FOR_EVERYONE);
  const accepted = editor.getDoc();
  // Said with the count, and with the way back: one Undo gives the changes and Track Changes back.
  notifications.show({
    key: 'accept-all',
    kind: 'news',
    text: `${count === 1 ? '1 change' : `${count} changes`} accepted. Track Changes is off.`,
    action: {
      label: 'Undo',
      run: (shown) => {
        // Only while nothing was written since: a later edit is Edit ▸ Undo's to take back.
        if (editor.getDoc() === accepted) editor.undo();
        else notice.flash('The document changed since. Use Edit ▸ Undo.');
        shown.close();
      },
    },
    timeout: 8000,
  });
};

/**
 * Saves a change to the settings. Each window keeps its own file sidebar and its own text size,
 * whatever another saved: what is stored for the sidebar is what a new window starts with, and the
 * stored text size is the Default text size of Preferences, which only Preferences changes (#557).
 */
const changeSettings = (change: Partial<Settings>) => {
  settings = keepWindowOwn(settings, updateSettings(change), change);
};

/** The panes of the Preferences window, by name, for the palette. */
const PREFERENCE_PANES: readonly (readonly [RequestedPane, string])[] = [
  ['general', 'General'],
  ['editor', 'Editor'],
  ['appearance', 'Appearance'],
  ['agents', 'Agents'],
  ['shortcuts', 'Shortcuts'],
];

/**
 * What the toolbar's palette offers besides the registry's commands: the app's own commands and
 * the settings that are no part of the page's editing, each with the control that fits it. They
 * read the live state when they are asked for, as the palette draws them again after each change.
 */
function toolbarCommands(): AppCommand[] {
  const ui = () => editor.getUiState();
  // The key the person's book gives a row now (none: null), as the palette draws it.
  const keyFor = (row: string, fixed: string) => {
    const key = shortcutBook.keyOf(row);
    return key ? displayKey(key) : shortcutBook.entries().length ? undefined : fixed;
  };
  return [
    {
      ...handWritten('Review/Track Changes'),
      keys: keyFor('Review/Track Changes', '⇧⌘E'),
      synonyms: ['suggest', 'suggesting', 'redline'],
      control: {
        kind: 'switch',
        get: () => ui().tracking,
        set: (on) => {
          if (on !== ui().tracking) toggleTracking();
        },
      },
    },
    {
      ...handWritten('Review/Show Resolved Comments'),
      synonyms: ['done', 'closed'],
      control: {
        kind: 'switch',
        get: () => settings.showResolved,
        set: (on) => {
          if (on !== settings.showResolved) toggleResolved();
        },
      },
    },
    {
      id: 'app.appearance',
      title: 'Appearance',
      synonyms: ['dark mode', 'light mode', 'theme', 'night'],
      control: {
        kind: 'choice',
        options: [
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
          { value: 'system', label: 'System' },
        ],
        get: () => settings.appearance,
        set: (value) => {
          if (value !== 'light' && value !== 'dark' && value !== 'system') return;
          changeSettings({ appearance: value });
          windowTheme.show(settings);
        },
      },
    },
    {
      // The View menu's names (#2358): the menu word says the rest.
      ...handWritten('View/Clean'),
      keys: keyFor('View/Clean', '⌥⌘1'),
      synonyms: ['preview', 'read', 'show'],
      run: () => editor.showView('clean'),
    },
    {
      ...handWritten('View/Redlines'),
      keys: keyFor('View/Redlines', '⌥⌘2'),
      synonyms: ['changes', 'markup', 'show'],
      run: () => editor.showView('redlines'),
    },
    {
      ...handWritten('View/Plain'),
      keys: keyFor('View/Plain', '⌥⌘3'),
      synonyms: ['markdown', 'source', 'raw', 'show'],
      run: () => editor.showView('raw'),
    },
    {
      ...handWritten('View/Simple Look'),
      keys: keyFor('View/Simple Look', '⌥⌘4'),
      synonyms: ['plain', 'quiet'],
      run: () => editor.switchLook(),
    },
    {
      ...handWritten('Redlines/Preferences…'),
      keys: keyFor('Redlines/Preferences…', '⌘,'),
      synonyms: ['settings', 'options', 'open'],
      run: () => commands.openPreferences(),
    },
    {
      ...handWritten('Redlines/Check for Updates…'),
      run: () => commands.checkForUpdates(),
      available: () => updateNotifications !== undefined,
    },
    // The agents (#1382): the pane's own buttons, which the palette reaches by name. Updating an
    // agent and its skill is offered where there is an update to make (#1558). Where the system
    // has no agents, none of them is offered.
    ...(noAgentsHere
      ? []
      : ([
          {
            id: 'app.agents.add',
            title: 'Add Agent…',
            synonyms: ['agent', 'claude', 'codex', 'openclaw', 'connect', 'new'],
            run: () => openPreferencesPane('agents', 'add'),
          },
          {
            id: 'app.agents.settings',
            title: 'Agent Settings…',
            synonyms: ['agents', 'claude', 'codex', 'openclaw', 'preferences'],
            run: () => openPreferencesPane('agents'),
          },
          {
            id: 'app.agents.check',
            title: 'Check Agents Again',
            synonyms: ['agents', 'claude', 'codex', 'sign in', 'update', 'version'],
            run: () => openPreferencesPane('agents', 'check'),
          },
          ...(agentUpdates
            ? ([
                {
                  id: 'app.agents.update-claude',
                  title: 'Update Claude Code',
                  synonyms: ['upgrade', 'claude', 'version', 'agent'],
                  run: () =>
                    void agentUpdates.apply(offersOf(agentUpdates.offers(), 'program', 'claude')),
                  available: () => offersOf(agentUpdates.offers(), 'program', 'claude').length > 0,
                },
                {
                  id: 'app.agents.update-codex',
                  title: 'Update Codex',
                  synonyms: ['upgrade', 'codex', 'version', 'agent'],
                  run: () =>
                    void agentUpdates.apply(offersOf(agentUpdates.offers(), 'program', 'codex')),
                  available: () => offersOf(agentUpdates.offers(), 'program', 'codex').length > 0,
                },
                {
                  id: 'app.agents.update-skill',
                  title: 'Update the Redlines Skill',
                  synonyms: ['upgrade', 'skill', 'claude', 'codex', 'agent'],
                  run: () => void agentUpdates.apply(offersOf(agentUpdates.offers(), 'skill')),
                  available: () => offersOf(agentUpdates.offers(), 'skill').length > 0,
                },
              ] satisfies AppCommand[])
            : []),
          {
            id: 'app.agents.web',
            title: 'Let Agents Use the Web',
            synonyms: ['web', 'internet', 'search', 'online'],
            control: {
              kind: 'switch',
              get: () => settings.webAccess,
              set: (on) => {
                if (on !== settings.webAccess) changeSettings({ webAccess: on });
              },
            },
          },
        ] satisfies AppCommand[])),
    // Each pane of Preferences, to go to it by name (the Preferences window has its own search).
    ...PREFERENCE_PANES.map(([pane, label]): AppCommand => ({
      id: `app.preferences.${pane}`,
      title: `Open ${label} Preferences`,
      synonyms: ['settings', 'options', 'preferences', label.toLowerCase()],
      run: () => openPreferencesPane(pane),
    })),
    // Every other row of the menu bar (About Redlines, New, Open, the exports, zoom, …).
    ...menuPaletteCommands(
      menuModel,
      () => menuState,
      ({ row }) => {
        const key = row.id ? shortcutBook.keyOf(row.id) : null;
        return key ? displayKey(key) : undefined;
      },
    ),
  ];
}

const NO_CLIPBOARD_TEXT = 'The clipboard has no text to paste.';

/** "125%", for the notices that say a level. */
const percent = (level: number) => `${Math.round(level * 100)}%`;

/** Zooms every window `by` steps of the ladder, or back to 100% with `to`, and says so. */
const changeZoom = (change: { by: number } | { to: number }) => {
  if (!zoom) return;
  const from = zoom.level();
  const level = nextZoom(from, change);
  if (level === from) return;
  void zoom.ask(level).catch((error: unknown) => {
    console.error('Could not zoom the windows', error);
    notice.flash('Couldn’t zoom the windows.');
  });
  notice.flash(`Zoom ${percent(level)}`);
  // The menu follows at once, so that a key pressed again at an end finds its row disabled.
  render();
};

// The text size: the keys, a pinch on the trackpad and another window's change, each keeping the
// reading place (text-zoom.ts). The pinch holds the rail until the fingers lift.
const textZoom = followTextZoom(window, {
  view: editor.view,
  scroller,
  root: document.documentElement,
  size: () => settings.textSize,
  // This window's own: a zoom never changes the default that new windows open at.
  save: (textSize) => {
    settings = { ...settings, textSize };
    // The menu's Larger and Smaller Text are enabled by the size: told of it now, not at the next
    // render, which a change of the text size isn't (#1389).
    if (menuState) {
      menuState = { ...menuState, textSize };
      nativeMenu?.update(menuState);
    }
  },
  holdRail: (held) => review.holdRail(held),
  say: (text) => notice.flash(text),
});

const toggleWordCount = () => {
  changeSettings({ showWordCount: !settings.showWordCount });
  wordCount.setVisible(settings.showWordCount);
  render();
};

/** Show Sidebar (⌃⌘S): the sidebar open at what it showed last, Files or Chat; again, closed. */
const toggleSidebar = () => {
  changeSettings({ sidebarOpen: !settings.sidebarOpen });
  render();
};

/**
 * Opens the sidebar at the chat: at the conversation `conversation` (an Ask's, #1592) and its newest
 * message, with the keyboard in the composer.
 */
const openChat = (conversation?: string) => {
  sidebar.setView('chat');
  if (!settings.sidebarOpen) changeSettings({ sidebarOpen: true });
  render();
  chat.show(conversation);
  chat.reveal();
  chat.focus();
};

/** Show Chat (⌃⌘C): the sidebar open at the document's chat; again, closed. */
const showChat = () => {
  if (settings.sidebarOpen && sidebar.view === 'chat') changeSettings({ sidebarOpen: false });
  else {
    sidebar.setView('chat');
    if (!settings.sidebarOpen) changeSettings({ sidebarOpen: true });
  }
  render();
};

// The review bar (@redlines/review). These menu items are enabled only for documents with redlines.
const openReview = () => review.startReview();
// Resolved comments in the rail: a choice kept with the settings, like the text size, so that the
// windows and the next launch follow it.
const toggleResolved = () => {
  changeSettings({ showResolved: !settings.showResolved });
  review.setShowResolved(settings.showResolved);
  render();
};

/**
 * File › Rename, and a double-click on the file name: a document with a file gets a field for its
 * name, and an Untitled one, which has no name to change, Save As, which asks for one.
 */
function renameDocument(): void {
  if (doc?.path) titleBar.beginRename();
  else void controller.saveAs({ tell: true });
}

installTitleHints();

const titleBar = createTitleBar(element('#titlebar'), {
  keyOf: (id) => shortcutBook.keyOf(id),
  showOutline: () => void editor.commands.run('outline.focus'),
  setView: (view) => editor.showView(view),
  switchLook: () => editor.switchLook(),
  toggleTracking,
  openReview,
  toggleResolved,
  toggleSidebar,
  renameDocument: () => renameDocument(),
  dragFile,
  scrollPage: (dx, dy) => scroller.scrollBy({ left: dx, top: dy, behavior: 'instant' }),
  rename: async (newName) => {
    const from = controller.state.path;
    const renamed = await controller.rename(newName);
    // The file is under its new name in the list (it took the top when the document moved).
    if (from && controller.state.path !== from) {
      const recent = dropRecent(loadSettings().recent, from);
      settings = { ...settings, recent: updateSettings({ recent }).recent };
      void refreshRecent();
    }
    return renamed;
  },
  documentFacts: () => ({
    newestText: newestView(editor.getDoc()).text,
    savedAt: controller.savedAt,
  }),
});

// A key changed here or in Preferences: the title bar's hints and menus show it (#551).
shortcutBook.subscribe(() => titleBar.keysChanged());

// The toolbar is at the bottom of the window from the start when the person wants it there.
toolbar.setAtBottom(settings.toolbarAtBottom);

// The title bar floats over the top of the scroller, and the text passes under it (styles.css): the
// editor keeps what it scrolls to clear of it, as of the find bar, and the bar stops short of a
// classic scrollbar.
editor.addExtension(topRoom(() => titleBar.room()));
// Text is kept clear of the cards at the top center too, and the cards of the find bar (#1556).
editor.addExtension(createNoticeRoom(notice.column, scroller).margin);
followScrollbar(scroller, main);

// The word count in the lower right corner, counted on idle after the text or the selection last
// changed (a document that opens is counted by `showDocument`), and what the editor scrolls to is
// kept clear of its fade (word-count.ts).
const wordCount = createEditorWordCount(main, editor, { visible: settings.showWordCount });

// Updates (#34), in the app only: checked soon after it starts and every few hours, unless turned
// off, and downloaded in the background. Restarting into the new version asks each window about its
// unsaved edits first, as quitting does, and the new version reopens the documents. The app checks,
// downloads and installs for all the windows (#122); this one shows what it says, and asks.
// Failures leave a trace in the app's log and offer a report (crash.ts, #692); the app is where they
// are logged, so a browser tab has none.
if (isTauri) {
  recovery = createRecovery({
    link: tauriRecoveryLink(),
    label: getCurrentWindow().label,
    getText: () => editor.getDoc(),
  });
  const crashLink = tauriCrashLink();
  crashes = watchCrashes({
    link: crashLink,
    notifications,
    // Report a Problem offers the refusals the Mac kept: it asks first, and only the newest go in
    // the report, if the person says so (#1562).
    refusals: {
      recent: () => devLog.recentRefusals(REFUSALS_OFFERED),
      ask: (kept, fit) =>
        askAboutRefusals({
          container: app,
          kept: kept.length,
          fit,
          restoreFocus: () => editor.focus(),
        }),
    },
    getText: () => editor.getDoc(),
    where: () => {
      const room = scroller.scrollHeight - scroller.clientHeight;
      return room > 0 ? `${Math.round((scroller.scrollTop / room) * 100)}% down` : 'at the top';
    },
  });
  if (import.meta.env.DEV) {
    // In a debug build: `__simulateFailure('throw' | 'reject' | 'hang' | 'panic' | 'terminate')`.
    (window as unknown as { __simulateFailure: (kind: string) => void }).__simulateFailure = (
      kind,
    ) => simulateFailure(kind, crashLink);
  }
}

const updates = isTauri ? windowUpdates(tauriUpdateLink()) : null;
const updateNotifications =
  updates &&
  presentUpdates({
    updates,
    notifications,
    restart: () =>
      windows
        ? restartAfterAsking(windows, () => updates.install(), relaunch)
        : Promise.resolve(false),
  });

// The agents' programs and the Redlines skill (#1558, agent-updates.ts): once a day a notification
// says when one can be updated, and with Keep agents' programs and the Redlines skill up to date
// on, the app runs the updates itself. Neither comes while an agent is at work in any window. In a
// plain page in development, `?agent-updates` stands scripted answers in, for a look at the card.
const devAgentUpdates =
  !isTauri && import.meta.env.DEV && location.search.includes('agent-updates');
const agentUpdates =
  noAgentsHere === null && (isTauri || devAgentUpdates)
    ? createAgentUpdates({
        host: devAgentUpdates
          ? await import('./dev-agent-updates.ts').then(({ devUpdateHost }) => devUpdateHost())
          : {
              agents: [
                // The agent is Claude; its program, whose version an update gives, is Claude Code.
                { id: 'claude', name: 'Claude', program: 'Claude Code' },
                { id: 'codex', name: 'Codex' },
              ].map(({ id, name, program }) => ({
                id,
                name,
                ...(program === undefined ? {} : { program }),
                // The program as it is now, not as it was found a minute ago.
                installed: async () => {
                  agents.forget?.();
                  const found = (await agents.list()).find((one) => one.id === id);
                  return found?.state.found ? found.state.version : undefined;
                },
              })),
              latest: hostUpdates.latest,
              update: hostUpdates.update,
              skill: { status: hostUpdates.skillStatus, install: hostUpdates.skillInstall },
            },
        notifications,
        busy: () => agentWork.busy(),
        automatic: () => loadSettings().keepAgentsUpdated,
        // A program that was updated is another program: the windows look at it again.
        changed: () => {
          agents.forget?.();
          announceAgentsChanged();
        },
      })
    : undefined;
if (agentUpdates) {
  agentUpdates.start();
  if (devAgentUpdates) void agentUpdates.tick();
}

/** Whether the onboarding is under way, so that a second ask (Replay) doesn't start another. */
let onboarding = false;

/**
 * The first-launch onboarding (#1206, design §5.11a). Its welcome, three questions and offer to
 * try it are a window of their own (#2350), which holds the app's install commands (this window is
 * granted none of them): it is opened, and says through the page's storage how it ended. This
 * window then runs the tour.
 */
async function runOnboarding(): Promise<void> {
  if (onboarding) return;
  onboarding = true;
  try {
    noteStarted(localStorage);
    const ended = new Promise<WelcomeResult>((resolve) => watchWelcomeResult(resolve));
    await invoke('open_welcome');
    if ((await ended) === 'finished') await runWelcomeTour();
  } catch (error) {
    console.error('Could not run the onboarding', error);
  } finally {
    onboarding = false;
  }
}

/** Bo's change in Welcome to Redlines, which the tour's third card asks to accept or reject. */
const TRY_CHANGE = 'b4qd';

/**
 * Every part of a change as it is drawn: the struck text, which carries the change's id, and the
 * new text of a substitution, found by where it is in the file.
 */
function changeParts(id: string): HTMLElement[] {
  const struck = [...document.querySelectorAll<HTMLElement>(`.cm-content [data-mark="${id}"]`)];
  const mark = editor.getParsed().marks.find((each) => each.id === id);
  if (!mark?.segments.length) return struck;
  const from = mark.segments[0]!.content.from;
  const to = mark.segments.at(-1)!.content.to;
  const added = [...document.querySelectorAll<HTMLElement>('.cm-content .rl-ins')].filter(
    (part) => {
      try {
        const at = editor.view.posAtDOM(part);
        return at >= from && at < to;
      } catch {
        return false;
      }
    },
  );
  return [...struck, ...added];
}

/**
 * Set in the page's storage, which every window shares, when the tour is to run in the window of
 * Welcome to Redlines, because the window Try It was pressed in holds the person's text (#2351).
 * The window that shows the document takes it, once, within a minute.
 */
const TOUR_PENDING = 'redlines.tour-pending';

/** Runs the tour here if another window asked for it and this window shows Welcome to Redlines. */
function takePendingTour(): void {
  const asked = Number(localStorage.getItem(TOUR_PENDING));
  if (!asked || !controller.state.demo) return;
  localStorage.removeItem(TOUR_PENDING);
  if (Date.now() - asked < 60_000) void runWelcomeTour();
}
addEventListener('storage', (event) => {
  if (event.key === TOUR_PENDING && event.newValue) takePendingTour();
});

/**
 * The tour (#2351): Welcome to Redlines in this window, and a card for each of making a change,
 * switching views and back, and accepting or rejecting Bo's change, each waiting for it, then the
 * last card.
 */
async function runWelcomeTour(): Promise<void> {
  const reviewWasOpen = review.isBarOpen();
  // The first run's window was in front: the tour is in this one.
  if (isTauri)
    await getCurrentWindow()
      .setFocus()
      .catch(() => {});
  await runTour({
    container: app,
    // An untouched first window takes the document. A window that holds the person's text keeps
    // it: the document opens in a window of its own, which runs the tour (`takePendingTour`). The
    // plain page's sample gives way to it, for a look at the cards.
    openWelcome: async () => {
      if (controller.state.demo) return true;
      if (controller.untouched || !isTauri) {
        await showWelcomeDocument();
        return true;
      }
      localStorage.setItem(TOUR_PENDING, String(Date.now()));
      await openWelcomeDocument();
      return false;
    },
    anchors: {
      pen: () => [...document.querySelectorAll<HTMLElement>('[data-tour="pen"]')],
      views: () => [...document.querySelectorAll<HTMLElement>('[data-tour="views"]')],
      // Every part of the change: a substitution is its struck text and its new text.
      change: () => changeParts(TRY_CHANGE),
    },
    keys: {
      nextChange: (() => {
        const key = shortcutBook.keyOf('Review/Next Change');
        return key ? displayKey(key) : null;
      })(),
    },
    // Review Changes, if a step opened it, is closed for the last card.
    tidy: () => {
      if (!reviewWasOpen && review.isBarOpen()) review.closeBar();
    },
    watch: (changed) => {
      tourWatchers.add(changed);
      return () => tourWatchers.delete(changed);
    },
    ownChanges: () =>
      editor
        .getParsed()
        .marks.filter((mark) => mark.entry.by === author.handle && mark.kind !== 'cmt').length,
    view: () => editor.getUiState().view,
    undecided: () => editor.getParsed().marks.some((mark) => mark.id === TRY_CHANGE),
    othersChanges: () =>
      editor
        .getParsed()
        .marks.filter((mark) => mark.entry.by !== author.handle && mark.kind !== 'cmt').length,
    // Right before the change, which Next Change goes to from there; from its start it would go
    // to the change after it.
    toChange: () => {
      const first = editor.getParsed().marks.find((mark) => mark.id === TRY_CHANGE)?.segments[0];
      if (!first) return;
      const at = Math.max(0, first.open.from - 1);
      editor.view.dispatch({
        selection: { anchor: at },
        effects: EditorView.scrollIntoView(at, { y: 'center' }),
      });
    },
    name: () => author.name,
    restoreFocus: () => editor.focus(),
  });
}

// Help › Start as a New Install… and Restore My Setup (#1874): dev builds of the app only. In a
// plain page in development, `?new-install=start` or `?new-install=restore` stands scripted
// answers in (a setup set aside, and a restore that left the preferences), and asks the question,
// for a look at the cards.
const scriptedNewInstall =
  !isTauri && import.meta.env.DEV ? new URLSearchParams(location.search).get('new-install') : null;
const newInstallHere =
  isTauri && devLog.enabled && windows
    ? newInstallCommands({
        invoke: (command) => invoke(command),
        notifications,
        askEach: () => windows.askEach(new Set()),
        changed: () => render(),
      })
    : scriptedNewInstall !== null
      ? newInstallCommands({
          invoke: <T>(command: string) =>
            Promise.resolve(
              (command === 'setup_state'
                ? {
                    setAside:
                      '~/Library/Application Support/Redlines Set Aside/2026-12-20 10.00.00',
                    report: {
                      step: 'restore',
                      done: [],
                      problems: ['the preferences couldn’t go back: import failed'],
                      testInstall: null,
                    },
                  }
                : undefined) as T,
            ),
          notifications,
          askEach: () => Promise.resolve(false),
          changed: () => render(),
        })
      : null;
if (newInstallHere && scriptedNewInstall === 'start') newInstallHere.startAsNewInstall();
if (newInstallHere && scriptedNewInstall === 'restore') newInstallHere.restoreSetup();
const newInstall = newInstallHere ?? {};

const commands: MenuCommands = {
  create: () => void openInNewWindow(),
  open: () => void controller.openWithDialog().then(focusEditor),
  // Opens as Open does: in this window while it is untouched, else in a new one.
  openRecent: (path) => (controller.untouched ? void openHere(path) : void openInNewWindow(path)),
  goBack: () => void fileHistory.back(),
  goForward: () => void fileHistory.forward(),
  clearRecent: () => {
    settings = { ...settings, recent: updateSettings({ recent: [] }).recent };
    void refreshRecent();
    // Nor does the next launch let the windows use them again, but for the documents still open.
    void host.forgetDocuments().catch((error: unknown) => {
      console.error('Could not forget the recent documents', error);
    });
  },
  // The person asked: a failure is said in a sheet too (#1443).
  save: () => void controller.save({ tell: true }),
  saveAs: () => void controller.saveAs({ tell: true }),
  saveCopyWithPictures: () =>
    void saveCopyWithPictures({
      host,
      state: editor.view.state,
      name: doc?.name ?? 'Untitled',
      path: doc?.path ?? null,
      images: readImageForWord,
      show: (options) => void notifications.show(options),
    }).catch((error: unknown) => {
      console.error('Could not save a copy with pictures inside', error);
      notice.flash('Couldn’t save the copy.');
    }),
  moveTo: () => void controller.moveTo(),
  rename: renameDocument,
  openAnotherWindow: () => void openAnotherWindow(),
  revealInFinder: () => {
    if (doc?.path) {
      void host.reveal(doc.path).catch((error: unknown) => {
        console.error('Could not show the file in Finder', error);
        notice.flash('Couldn’t show the file in Finder.');
      });
    }
  },
  print: () =>
    void printPage({
      print: () => host.print(),
      prepare: () => fillPrintPage(printableHtml(), document, printTitle(controller.state.name)),
      back: [editor.view.dom, element('#titlebar')],
    }).catch((error: unknown) => {
      console.error('Could not print', error);
      notice.flash('Couldn’t print.');
    }),
  exportPdf: () => {
    const path = controller.state.path;
    void (async () => {
      const release = await fillPrintPage(
        printableHtml(),
        document,
        printTitle(controller.state.name),
      );
      try {
        const folder = path === null ? null : path.slice(0, Math.max(0, path.lastIndexOf('/')));
        const written = await host.exportPdf(controller.state.name, folder);
        if (written) notice.flash('Saved the PDF.');
      } finally {
        release();
      }
    })().catch((error: unknown) => {
      console.error('Could not export the PDF', error);
      notice.flash('Couldn’t export the PDF.');
    });
  },
  renderWithQuarto: () => {
    const path = controller.state.path;
    // One render at a time in a window: the app refuses another, and says so in words no one needs.
    if (!isQuartoFile(path) || quartoRendering) return;
    quartoRendering = true;
    void renderWithQuarto({
      host,
      path,
      name: controller.state.name,
      // The text as the file has it, with its pending changes: the render takes them accepted.
      text: editor.getDoc(),
      working: (cancel) =>
        notifications.show({
          key: 'quarto-render',
          text: 'Rendering with Quarto…',
          kind: 'ask',
          // Its one button, and Esc on it, stop Quarto and all it started.
          dismissLabel: 'Cancel',
          onDismiss: cancel,
        }),
      say: (words) => notice.flash(words),
    })
      .catch((error: unknown) => {
        console.error('Could not render with Quarto', error);
        notice.flash('Couldn’t render with Quarto.');
      })
      .finally(() => {
        quartoRendering = false;
      });
  },
  openDocx: () =>
    void openWord({
      host,
      // An untouched window takes it; another window is opened for it where the app can (a browser
      // tab can't be given text, and asks before it replaces what it has).
      open: (markdown) =>
        controller.untouched || !isTauri
          ? controller.createWith(markdown)
          : host.openWindow(undefined, undefined, markdown),
      folderName: () => loadSettings().imageFolderName,
      openFile: (path) =>
        controller.untouched || !isTauri
          ? openHere(path)
          : openInNewWindow(path).then(() => undefined),
      show: (options) => void notifications.show(options),
    }).catch((error: unknown) => {
      console.error('Could not open the Word file', error);
      notice.flash('Couldn’t open the Word file.');
    }),
  exportWord: () =>
    void exportToWord({
      host,
      text: editor.getDoc(),
      name: doc?.name ?? 'Untitled',
      path: doc?.path ?? null,
      images: readImageForWord,
      files: (path) => readNamed(path).then((text) => text ?? undefined),
      show: (options) => void notifications.show(options),
      canReveal: isTauri,
    }).catch((error: unknown) => {
      console.error('Could not export to Word', error);
      notice.flash('Couldn’t export to Word.');
    }),
  quit: () => void windows?.quit(),
  setView: (view) => editor.showView(view),
  switchLook: () => editor.switchLook(),
  toggleSidebar,
  showChat,
  toggleWordCount,
  toggleTracking,
  acceptAllAndStopTracking,
  openReview,
  toggleResolved,
  undo: () => undoOrRedo(false),
  redo: () => undoOrRedo(true),
  selectMore: () => selectFromMenu(false),
  selectAll: () => selectFromMenu(true),
  pastePlain: () =>
    void host.readClipboardText().then(
      (text) => (text ? editor.pastePlain(text) : notice.flash(NO_CLIPBOARD_TEXT)),
      () => notice.flash(NO_CLIPBOARD_TEXT),
    ),
  zoomIn: () => changeZoom({ by: 1 }),
  zoomOut: () => changeZoom({ by: -1 }),
  actualSize: () => changeZoom({ to: 1 }),
  biggerText: () => textZoom.step(1),
  smallerText: () => textZoom.step(-1),
  actualTextSize: () => textZoom.reset(),
  nextChange: () => review.next(),
  previousChange: () => review.previous(),
  checkForUpdates: () => void updateNotifications?.checkForUpdates(),
  openAbout: () => {
    if (isTauri) void invoke('open_about');
    else notice.flash('About is in the app.');
  },
  openPreferences: () => {
    if (isTauri) void invoke('open_preferences');
    else notice.flash('Preferences are in the app.');
  },
  showAgentLogs,
  welcomeDocument: () => void openWelcomeDocument(),
  reportProblem: () => {
    if (crashes) void crashes.reportProblem();
    else notice.flash('Problem reports are in the app.');
  },
  revealCrashLog: () => {
    if (crashes) void crashes.revealLog();
    else notice.flash('The log is in the app.');
  },
  // Dev builds only: a release build has no dev log, and its Help menu has neither row.
  ...(devLog.enabled
    ? {
        writeToLog: () => void writeToLog(),
        revealDevLog: () => devLog.reveal(),
        replayOnboarding: () => void runOnboarding(),
        ...newInstall,
      }
    : {}),
};

/**
 * Write to Log… (#1387): the window's state, and a picture of it, taken before the sheet covers it;
 * then the person's note and screenshots, written as a mark in a folder of its own.
 */
async function writeToLog(): Promise<void> {
  if (document.querySelector('.rl-dev-note')) return;
  const state = markState();
  const windowShot = await devLog.snapshot();
  const answer = await askDevNote({
    container: app,
    restoreFocus: () => editor.focus(),
    windowShot,
    takeDrops: (add) => {
      takeDrop = (id) => void devLog.dropped(id).then(add);
      return () => (takeDrop = null);
    },
  });
  if (answer === null) return;
  await devLog.writeMark(answer.note, answer.images, state);
  notice.flash('Written to the dev log.');
}

/** What a mark holds of the window, besides the person's note (dev-log.ts, `MarkState`). */
function markState(): MarkState {
  const { state } = editor.view;
  const ui = editor.getUiState();
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const texts = (selector: string) =>
    Array.from(document.querySelectorAll(selector), (node) => node.textContent?.trim() ?? '');
  return {
    text: editor.getDoc(),
    name: controller.state.name,
    path: controller.state.path,
    dirty: controller.state.dirty,
    selection: [
      state.selection.main,
      ...state.selection.ranges.filter((r) => r !== state.selection.main),
    ].map(({ anchor, head: end, from, to }) => ({ anchor, head: end, from, to })),
    caret: { line: line.number, column: head - line.from + 1 },
    view: ui.view,
    tracking: ui.tracking,
    textSize: settings.textSize,
    zoom: zoom?.level() ?? null,
    window: {
      width: window.innerWidth,
      height: window.innerHeight,
      scale: window.devicePixelRatio,
      scrollTop: editor.view.scrollDOM.scrollTop,
    },
    open: {
      sheets: texts('[aria-modal="true"] .rl-sheet-title, [aria-modal="true"] h1'),
      notice: texts('.rl-notice:not([hidden])')[0] || null,
      notifications: texts('.rl-notification-text'),
    },
    runs: [...runLog.lines().values()],
  };
}

// The plugins register their commands here, before the menus are drawn from the registry. Of the
// app's host they get only what fits the plugin API's yet: each its own document data, if it asks.
activatePlugins(editor, {}, DESKTOP_PLUGINS, {
  author,
  notice: (message) => notice.flash(message),
  refuse: notices.refuse,
  toast: ({ text, action }) =>
    notifications.show({
      text,
      key: 'plugin toast',
      // What a plugin says after what the person did, such as Replace All's count: news.
      kind: 'news',
      timeout: 8000,
      ...(action
        ? {
            action: {
              label: action.label,
              run: (card) => {
                action.run();
                card.close();
              },
            },
          }
        : {}),
    }),
  documentData: (manifest) => documentData.forPlugin(manifest),
});

// The menus show the commands registered by now: plugins register theirs above this line.
if (devLog.enabled) noteCommands(commands, (name) => devLog.noteCommand(name));
// The menus list their commands in the palette's order (#2358): one list, the menu bar and the palette.
const menuModel = appMenuModel(commands, editor.commands, {
  browser: !isTauri,
  order: MENU_ORDER,
});
shortcutBook.setEntries(shortcutEntries(menuModel, editor.commands.list()));
// The Shortcuts pane of Preferences lists them, and has no menu bar of its own to read them from.
publishShortcutEntries(shortcutBook.entries());
const checkDrawnCommands = drawnCommandsCheck(editor.commands);

let nativeMenu: NativeMenu | null = null;

/** The documents of Open Recent that are still there: the list the menu shows. */
let recentShown: readonly string[] = [];
/** Whether the app has been told the list once, for the Dock icon's menu. */
let recentReported = false;

/** Asks whether Quarto is installed, again each time the window comes to the front. */
function checkQuarto(): void {
  void host
    .findQuarto?.()
    .then((found) => {
      if (found === quartoFound) return;
      quartoFound = found;
      render();
    })
    .catch(() => {});
}

/**
 * Looks again at which of the recent documents are still there, and redraws the menu if that
 * changed. Called when the list changes, anywhere, and when the window gets focus.
 */
async function refreshRecent(): Promise<void> {
  const asked = settings.recent;
  const found = await shownRecent(asked, (path) => host.exists(path));
  // The list changed while it was being looked at: the change asked again.
  if (asked.join('\n') !== settings.recent.join('\n')) return;
  if (found.join('\n') === recentShown.join('\n') && recentReported) return;
  recentShown = found;
  // The Dock icon's menu lists them too (#2353); the first list is told even when it is empty, so
  // that a list cleared while the app was away is cleared there as well.
  if (isTauri) reportRecent(found);
  recentReported = true;
  render();
}

/** A control that takes no text: a button, a list, or a checkbox or other input of that kind. */
const isControl = (element: Element): boolean =>
  element instanceof HTMLButtonElement ||
  element instanceof HTMLSelectElement ||
  (element instanceof HTMLInputElement && !takesText(element));

/**
 * Edit › Select More (⌘A) and Select All (⇧⌘A) (#2354). On the Mac the menu's key comes before the
 * page's keymap, so this is where ⌘A lands. A text field with the keys, wherever it is (a comment
 * box, a box of the rail and the find bar are inside the editor's element), selects its own text,
 * as the Mac's own Select All did, and keeps the focus. With the keys in another window (a field of
 * Preferences, the OpenClaw setup or the first run, which have no menu bar of their own), the app
 * sends the Mac's `selectAll:` there. Only the document's own text goes by steps.
 */
function selectFromMenu(all: boolean): void {
  if (!document.hasFocus()) {
    if (isTauri) void invoke<boolean>('select_all_in_field').catch(() => false);
    return;
  }
  const active = document.activeElement;
  const isDocument = active instanceof Node && editor.view.contentDOM.contains(active);
  if (active && !isDocument && takesText(active)) {
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
      active.select();
    else document.execCommand('selectAll');
    return;
  }
  // A checkbox, a radio button, a button or a list outside the document keeps the focus, and
  // nothing a person can't see is selected behind it (#2193).
  if (active && !isDocument && isControl(active)) return;
  (all ? selectEverything : selectByStep)(editor.view);
  focusEditor();
}

/**
 * The Edit menu's Undo and Redo (`undo-target.ts`). The keys themselves never get here from the
 * document or from a field the page handles: the page sees them first.
 */
const historyRoute: HistoryRoute = {
  editor: {
    dom: editor.view.dom,
    undo: () => editor.undo(),
    redo: () => editor.redo(),
  },
  active: () => document.activeElement,
  windowHasKeys: () => document.hasFocus(),
  askApp: isTauri ? (redo) => invoke<boolean>('undo_in_field', { redo }) : null,
  pageUndo: (redo) => void document.execCommand(redo ? 'redo' : 'undo'),
  beep,
  fail: (error) => console.error('Could not undo in the field', error),
};
const historyIsTheDocuments = () =>
  historyIsDocuments(editor.view.dom, document.activeElement, document.hasFocus());
const undoOrRedo = (redo: boolean) => routeHistory(historyRoute, redo);

/**
 * What a printed page holds: the document as it reads now, clean, with no marks (`print.css`), or
 * the Original while the window shows that. A text or code file is its text as it is.
 */
function printableHtml(): string {
  const current = ui ?? editor.getUiState();
  if (current.kind === 'plain-only') return plainPageHtml(editor.getDoc());
  // `view` has no Original yet; a window that shows one prints it.
  return editorDocumentHtml(editor.view, (current.view as string) === 'original');
}

function render(): void {
  if (!doc || !ui) return;
  checkDrawnCommands();
  app.dataset['sidebar'] = settings.sidebarOpen ? 'open' : 'closed';
  sidebar.setWidth(settings.sidebarWidth);
  sidebar.setOpen(settings.sidebarOpen);
  titleBar.update({
    name: doc.name,
    // The same state the close button's dot and the quit read (`reportWindow`).
    dirty: isEdited(doc, draftsPending),
    ...(doc.readOnly ? { readOnly: true } : {}),
    ...(sessionStatus() ? { sync: sessionStatus()! } : {}),
    fileDraggable: doc.path !== null && canDragFile,
    plainOnly: ui.kind === 'plain-only',
    view: ui.view,
    tracking: ui.tracking,
    hasRedlines: ui.hasRedlines,
    sidebarOpen: settings.sidebarOpen,
    showResolved: settings.showResolved,
    outlineShown: document.querySelector('.rl-outline[data-floating]') !== null,
    // The outline is out of the page's sight where it has no heading to show.
    ...(document.querySelector<HTMLElement>('.rl-outline')?.hidden
      ? { outlineWhy: NO_HEADINGS }
      : {}),
  });
  menuState = {
    plainOnly: ui.kind === 'plain-only',
    view: ui.view,
    tracking: ui.tracking,
    hasRedlines: ui.hasRedlines,
    canAcceptAll: ui.canAcceptAll,
    sidebarOpen: settings.sidebarOpen,
    sidebarView: sidebar.view,
    showResolved: settings.showResolved,
    showWordCount: settings.showWordCount,
    zoom: zoom?.level() ?? null,
    textSize: settings.textSize,
    hasFile: doc.path !== null,
    quartoRender: quartoFound && isQuartoFile(doc.path),
    recent: recentShown,
    canGoBack: fileHistory.canGoBack,
    canGoForward: fileHistory.canGoForward,
    backTo: fileHistory.backPath && basename(fileHistory.backPath),
    forwardTo: fileHistory.forwardPath && basename(fileHistory.forwardPath),
    activeCommands: ui.activeCommands,
    enabledCommands: ui.enabledCommands,
    disabledReasons: ui.disabledReasons,
    commandTitles: ui.commandTitles,
    undo: ui.undo,
    redo: ui.redo,
    canUndo: ui.canUndo,
    canRedo: ui.canRedo,
    inDocument: historyIsTheDocuments(),
  };
  nativeMenu?.update(menuState);
}

if (isTauri) {
  // The window's close button, File › Close and ⌘W all ask about unsaved edits first.
  void getCurrentWindow().onCloseRequested(async (event) => {
    // A window opened for text is held in its first moments: its page can't be asked about the
    // text yet, and Tauri destroys the window when this handler lets it close, whatever the app
    // prevented, so this is what holds it (the app tells the person: `close-held`).
    if (await windows?.starting().catch(() => false)) {
      event.preventDefault();
      return;
    }
    // The comments being written outlast the window: they are kept now.
    review.saveDrafts();
    if (!(await controller.confirmDiscard())) event.preventDefault();
    // Closing the window stops its runs: nothing after this acts on its document.
    else {
      // The others go on: the next window leads the session, and none is left with a stale caret.
      await endSession();
      // Closed without saving, or with nothing unsaved: no copy is kept of it.
      recovery?.discard();
      runs.stopAll();
      ask.close();
      // Hidden first, destroyed a few frames later: its web view stops drawing before it goes (#1860).
      event.preventDefault();
      await closeQuietly(getCurrentWindow());
    }
  });
  // The document first: drawing the menu bar takes a moment, and a new window shouldn't wait for it
  // to show what it was opened for.
  const start = await host.windowStart().catch((error: unknown): WindowStart => {
    console.error('Could not ask what this window was opened for', error);
    return { path: null, line: null, text: null, session: false };
  });
  if (start.acknowledgements) {
    // The window About Redlines opened: the notices, as a document to read (#1597).
    await showAcknowledgements();
  } else if (start.welcome) {
    // The window Help › Welcome to Redlines opened (#2351), and the tour, if Try It asked for it.
    await showWelcomeDocument();
    takePendingTour();
  } else if (start.session && start.path !== null) {
    // Another window on a document: its text is the session's, which the window's leader gives.
    controller.followSession(start.path);
    await beginSession(start.path, true).catch(async (error: unknown) => {
      // The window that showed it closed first: this one holds the file on its own.
      console.error('Could not join the session', error);
      await controller.open(start.path!);
    });
  } else if (start.path === null) {
    // A window opened for text starts with an Untitled document that holds it, unsaved.
    await (start.text ? controller.createWith(start.text) : controller.create());
  } else {
    await controller.open(start.path);
    if (start.line !== null && controller.state.path === start.path) {
      editor.scrollToLine(start.line);
      // The line asked for stays in view: drafts that come back don't scroll away from it.
      review.keepPlace();
    }
  }
  // The window zoom is the app's: this page follows it, and asks it for another (zoom.ts). Before
  // WebKit's zoom changes it takes its reading place and puts away what was placed for the old
  // layout; once `--rl-zoom` is the new level it puts the place back (reading-place.ts).
  let kept: ReadingPlace | null = null;
  zoom = await followZoom(tauriZoomLink(), {
    root: document.documentElement,
    win: window,
    level: initialZoom() ?? 1,
    settings: () => settings.zoom,
    save: (level) => changeSettings({ zoom: level }),
    before: () => {
      kept = readingPlace(editor.view, scroller);
      titleBar.closeMenus();
      review.closePopovers();
      toolbar.hide();
    },
    after: (level, from) => {
      if (kept) {
        editor.view.dispatch({ effects: placeBack(editor.view, scroller, kept, from / level) });
        kept = null;
      }
      render();
    },
  }).catch((error: unknown) => {
    console.error('Could not follow the window zoom', error);
    return null;
  });
  // The zoom rows were disabled until now.
  render();
  // ⌘+ typed as "+" reaches Zoom In through the page: the menu bar's keys have no plus key.
  if (/Macintosh/.test(navigator.userAgent)) {
    installPlusKeys(menuModel, () => menuState, shortcutBook);
    // ⌃⌘← and ⌃⌘→ (Back and Forward) are the text system's before the menu bar's (#2341).
    installTextSystemKeys(menuModel, () => menuState, shortcutBook);
  }
  // A file the app gives this window, from its command line, the system (`open -a Redlines
  // plan.md`) or a drop on a window, opens in place of the empty document. Should the window have
  // been used by the time it opens, it takes a window of its own. The app gives documents alone.
  await host
    .listenForFiles(
      (path) => (controller.untouched ? openHere(path) : openInNewWindow(path)),
      // A file the window may not use, or that isn't a document, is told to the person, not
      // dropped. This comes after the files that could be opened, which clear the notice that is
      // showing.
      (path, reason) => controller.couldNotOpen(path, reason),
    )
    .catch((error: unknown) => console.error('Could not listen for files to open', error));
  // Image files dropped on the window go to its document, not to the files to open. The app keeps
  // them and says where they landed, in points of the page, which the window zoom scales.
  await host
    .listenForImageDrops((drop) => {
      if (takeDrop) return takeDrop(drop.id);
      // A sheet is modal: what is dropped on it isn't the document's.
      if (document.querySelector('[aria-modal="true"]')) return;
      const level = zoom?.level() ?? 1;
      const spot = editor.imageSpot({ x: drop.x / level, y: drop.y / level });
      if (spot) void addImages(imageAdding, spot, { kind: 'given', id: drop.id });
    })
    .catch((error: unknown) => console.error('Could not listen for images dropped', error));
  // A launch with no file to open: the document that was open last, when Preferences ask for it.
  // New is always empty, so this is for the first window alone.
  if (controller.untouched && getCurrentWindow().label === 'main') {
    await reopenLastDocument(settings, async (path) => {
      await host.read(path);
      // It shows the sidebar as it was left (#1891).
      reopening = true;
      try {
        await controller.open(path);
      } finally {
        reopening = false;
      }
    });
  }
  // A new document always starts with Track Changes off (#660): the switch is the document's own,
  // written at save, so no setting and no earlier document decides it.
  // After a crash: the edits the window had, put back, with a card that says so (#693).
  void restoreAfterCrash();
  windows?.ready();
  nativeMenu = await createNativeMenu(menuModel, shortcutBook).catch((error: unknown) => {
    // Without a menu bar, the shortcuts still work as key presses.
    console.error('Could not build the menu bar', error);
    installShortcuts(menuModel, shortcutBook);
    return null;
  });
  if (nativeMenu) {
    await followFocus(getCurrentWebviewWindow(), nativeMenu).catch((error: unknown) => {
      console.error('Could not follow the window’s focus', error);
    });
  }
  // The app keeps a copy of this setting, to know it at the next start, before there is a window.
  reportIconRotation(settings.rotateIcon);
  updates?.setAutomatic(settings.checkForUpdates);
  // The first launch: the first window, with nothing opened for it, begins the onboarding.
  if (firstLaunch && getCurrentWindow().label === 'main' && start.path === null && !start.text) {
    void runOnboarding();
  }
} else {
  installShortcuts(menuModel, shortcutBook);
  const query = new URLSearchParams(location.search);
  const joining = query.get('join');
  if (import.meta.env.DEV && query.has('acknowledgements')) {
    // Debug only (the acknowledgements journey): the window the app opens for them, in the plain page.
    await showAcknowledgements();
  } else if (import.meta.env.DEV && query.has('welcome-document')) {
    // Debug only (the welcome document's journey): the window Help › Welcome to Redlines opens.
    await showWelcomeDocument();
  } else if (joining !== null && tabsCanShare) {
    // Another tab on a document: its text is the session's, which the tab that leads gives.
    controller.followSession(joining);
    await beginSession(joining, true).catch(async (error: unknown) => {
      console.error('Could not join the session', error);
      await controller.open('sample.md');
    });
  } else {
    await controller.open('sample.md');
    // Debug only (the two-windows page, src/two-windows.ts): this tab starts the session.
    if (import.meta.env.DEV && query.get('session') === 'host' && tabsCanShare) {
      await beginSession('sample.md').catch((error: unknown) => {
        console.error('Could not start the session', error);
      });
    }
  }
  // Debug only (the onboarding journey): `?onboarding` runs the tour in the plain page. Its first
  // three screens are the first run's own page (`/welcome.html`, #2350).
  if (import.meta.env.DEV && query.has('onboarding')) void runWelcomeTour();
  // Debug only (apps/desktop/journeys): the Playwright journeys start a document and read the
  // editor through this, in the plain page only. Nothing in a release build or the app has it.
  if (import.meta.env.DEV) {
    exposeForJourneys(editor, controller, {
      dockToolbar: (docked) => toolbar.setAtBottom(docked),
      refuse: notices.fromEditor,
      // The offer Report a Problem makes (the page has no report to make it from).
      askAboutRefusals: (kept, fit) =>
        askAboutRefusals({ container: app, kept, fit, restoreFocus: () => editor.focus() }),
      openFile: async (path, text) => {
        await host.write(path, text);
        await controller.open(path);
      },
      keepMovedChat: async (key, text) => {
        await chatStore.write(key, text);
        memoryChats?.gone.add(key);
      },
      // The menu bar is the app's, and a page has none: a journey chooses a row through this, which
      // runs it only while the menu would have it enabled.
      menuRow: (text) => {
        const rows = menuModel.menus.flatMap((menu) => menu.rows);
        const row = rows.find((r) => 'action' in r && r.text === text);
        if (!row || !('action' in row) || !menuState) return null;
        const enabled = !row.disabled && (row.enabled?.(menuState) ?? true);
        return {
          enabled,
          checked: row.checked?.(menuState) ?? false,
          run: () => {
            if (enabled) row.action();
            return enabled;
          },
        };
      },
    });
  }
}

// Preferences are a window of their own. Their changes arrive here as they are made, and so do
// those made in another window of the app. The file sidebar is each window's own.
watchSettings((changed) => {
  const plainOnlyListed = settings.showPlainOnlyFiles;
  settings = keepWindowOwn(settings, changed);
  shortcutBook.load(settings.shortcuts);
  review.setShowResolved(settings.showResolved);
  wordCount.setVisible(settings.showWordCount);
  if (settings.showPlainOnlyFiles !== plainOnlyListed) void sidebar.refresh();
  toolbar.setAtBottom(settings.toolbarAtBottom);
  editor.view.requestMeasure();
  editor.setTyping(typingOf(settings));
  editor.setShowLineBreakMarks(settings.showLineBreakMarks);
  // The markup view another window chose reaches this one's next switches, not the view it shows.
  editor.setMarkupView(settings.markupView);
  editor.setPeople(settings.people);
  const next = authorFrom(settings, gitAuthor);
  if (next.handle !== author.handle || next.name !== author.name || next.color !== author.color) {
    setAuthor(next);
    editor.setAuthor({ ...author });
    // The sidebar's foot shows the name.
    sidebar.refreshFoot();
  }
  updates?.setAutomatic(settings.checkForUpdates);
  // Another window may have opened a file.
  void refreshRecent();
  render();
});

// Debug only (print-check.ts): the first thing a person would try, without the dialog.
if (import.meta.env.DEV && import.meta.env['VITE_PRINT_CHECK']) {
  void import('./print-check.ts').then(({ runPrintCheck }) => runPrintCheck(editor));
}

// Debug only (block-check.ts): block editing's keys and inputs, in WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_BLOCK_CHECK']) {
  void import('./block-check.ts').then(({ runBlockCheck }) => runBlockCheck(editor));
}

// Debug only (table-check.ts): tables' layout, pointer, keys and typing, in WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_TABLE_CHECK']) {
  void import('./table-check.ts').then(({ runTableCheck }) => runTableCheck(editor));
}

// Debug only (palette-check.ts): the toolbar's right-click and hints, and Ask's
// bubble with the page's scripted agent, in WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_PALETTE_CHECK']) {
  void import('./palette-check.ts').then(({ runPaletteCheck }) =>
    runPaletteCheck(editor, { ask: !isTauri }),
  );
}

// Debug only (sync-check.ts): one document in two windows, side by side, in WebKit.
if (
  import.meta.env.DEV &&
  (import.meta.env['VITE_SYNC_CHECK'] || new URLSearchParams(location.search).has('sync-check'))
) {
  void import('./sync-check.ts').then(({ runSyncCheck }) => runSyncCheck());
}

// Debug only (sheet-check.ts): the sheet of every interface element, for the look sweep.
if (
  import.meta.env.DEV &&
  (import.meta.env['VITE_SHEET_CHECK'] || new URLSearchParams(location.search).has('sheet-check'))
) {
  void import('./sheet-check.ts').then(({ runSheetCheck }) =>
    runSheetCheck(editor, { notify: (options) => notifications.show(options) }),
  );
}

// Debug only (simple-check.ts): the click on a change bar and Simple's drawing, in WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_SIMPLE_CHECK']) {
  void import('./simple-check.ts').then(({ runSimpleCheck }) => runSimpleCheck(editor));
}

// Debug only (struck-check.ts): deleted and replaced blocks, the caret over them and their cards, in
// WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_STRUCK_CHECK']) {
  void import('./struck-check.ts').then(({ runStruckCheck }) => runStruckCheck(editor));
}

// Debug only (zoom-check.ts): the column, the rail and the window zoom, in WebKit.
if (import.meta.env.DEV && import.meta.env['VITE_ZOOM_CHECK']) {
  void import('./zoom-check.ts').then(({ runZoomCheck }) =>
    runZoomCheck({
      editor,
      scroller,
      zoom,
      textZoom,
      textSize: {
        get: () => settings.textSize,
        save: (size) => {
          settings = { ...settings, textSize: size };
        },
      },
      surfaces: {
        review,
        setSidebar: (open) => {
          changeSettings({ sidebarOpen: open });
          render();
        },
        notice,
        notifications,
      },
      mode: String(import.meta.env['VITE_ZOOM_CHECK']),
    }),
  );
}

// Pick up files added to the project while the app was in the background.
window.addEventListener('focus', () => {
  void sidebar.refresh();
  void refreshRecent();
  void refreshSavedImages();
  checkQuarto();
});
// Undo and Redo are the document's or a field's, by where the keys are: the menu follows them,
// also when they go to another window, Preferences.
for (const type of ['focus', 'blur', 'focusin', 'focusout']) window.addEventListener(type, render);
void refreshRecent();
checkQuarto();
render();
focusEditor();
