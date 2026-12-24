// The editor's public interface. Hosts (the desktop app, the React component, VS Code) and
// plugins such as @redlines/review use only what is here.

import type { UntrackedAsker } from './tracked/ask.ts';
import type { Language, LanguageDescription } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { DecisionOutcome } from './tracked/decided.ts';
import type {
  GridFitting,
  Handle,
  MarkRange,
  Parsed,
  Range,
  Twin,
  TwinKind,
} from '@redlines/format';

/**
 * How the document is shown (design §5.3): Clean, Redlines or Plain, and Redlines in one of its two
 * looks, the full markup (`'redlines'`) or the simple look (`'simple'`: deletions hidden,
 * insertions in their author's color without the underline, change bars and comments kept). Simple is no view of its own: a click on a
 * change bar, or `Editor.switchLook`, switches the two looks, so a View menu lists three views
 * (`MenuView`) and a switch for the look.
 */
export type ViewMode = 'clean' | 'simple' | 'redlines' | 'raw';

/**
 * What a file is, from its extension (the host decides): Markdown has three views, Track Changes
 * and a ledger; a Plain-only file (text or code) is text in Plain and nothing else: no marks are
 * read or written, and the commands that make them are disabled with their reason.
 */
export type DocumentKind = 'markdown' | 'plain-only';

/** What the host gives the editor to read and open an included file by its path as written. */
export interface IncludeHost {
  /** The text of the included file, or null where it can't be read. */
  read(path: string): Promise<string | null>;
  /**
   * Opens the included file, as a document of its own. With `newWindow` (a ⇧-click on Open, #1587)
   * in a window of its own, where the host has windows.
   */
  open(path: string, options?: { newWindow?: boolean }): void;
  /**
   * The path of the open document, as the host has it, for what Quarto leaves beside a document and
   * above it (`_freeze/`, `keep-md`, `keep-ipynb`; read through `read`, which stays inside the
   * project). Without it, no outputs are shown.
   */
  documentPath?(): string | null;
}

/** A file named for a document's citations that can't be used: unread, or holding no entry. */
export interface BibliographyTrouble {
  path: string;
  problem: 'unread' | 'empty';
}

/** The dialect of a Markdown file (format §9.1): GitHub's, or pandoc's in `.qmd` and `.Rmd`. */
export type MarkdownDialect = 'gfm' | 'pandoc';

/**
 * The views a View menu lists (design §5.3): Clean, Redlines and Plain. Redlines is the view in
 * either of its looks (`menuViewOf`), and `Editor.showView` shows it: from Clean or Plain in the look
 * shown last, and from the simple look as the full markup.
 */
export type MenuView = 'clean' | 'redlines' | 'raw';

/**
 * The look of Redlines that a click on a change bar or `switchLook` chose last, the full markup (`'redlines'`) or
 * the simple look (`'simple'`). It is the look the editor shows where it picks Redlines for you.
 */
export type MarkupView = 'simple' | 'redlines';

/** The person editing, whose changes and comments carry this identity. */
export interface Author {
  handle: Handle;
  name: string;
  email?: string;
  agent?: boolean;
  for?: Handle;
  /**
   * The author color the person picked for their own changes and comments, 1 to 8 (design §5.5,
   * #1316): the first, red, when absent. It is the person's on this host, never written to a file,
   * and no one else is given it in a document.
   */
  color?: number;
}

/** What the host's controls need to show. */
export interface EditorUiState {
  /** What the document is: a Plain-only document has no other view and no Track Changes. */
  kind: DocumentKind;
  view: ViewMode;
  /** The look of Redlines chosen last, with a click on a change bar or `switchLook`, which an automatic switch shows. */
  markupView: MarkupView;
  /** Whether your edits are tracked (design §5.4). */
  tracking: boolean;
  /**
   * The file has redlines (design §5.3): pending changes, highlights or comment threads. Marks
   * the editor doesn't draw yet, such as format changes, don't count.
   */
  hasRedlines: boolean;
  /**
   * Pending changes in document order, for the review bar: the insertions, deletions,
   * substitutions and inserted line breaks that the editor draws and decides. The halves of a
   * move are drawn but left out, because v0.1 doesn't accept or reject them.
   */
  changes: MarkRange[];
  /** The ids of the registered commands that say they are active here, in registered order. */
  activeCommands: readonly string[];
  /**
   * The ids of the registered commands that can run here, in registered order: those with no
   * `disabledReason` and those whose `disabledReason` says nothing here.
   */
  enabledCommands: readonly string[];
  /**
   * Why each registered command that can't run here can't, by id, in the words of the interface:
   * what the thing is, then what to do ("The first item of a list can't be indented: there is no
   * item to put it under."). A menu or toolbar draws the command grayed and shows this as its hover
   * hint; a key with no menu item shows it as a notice. A command that can run is not in it, and
   * every command that can't is: `enabledCommands` is every registered command that is not here. The
   * Edit menu's Undo and Redo are not commands: their hints are under `edit.undo` and `edit.redo`,
   * when there is more to say than "nothing to undo" (the file changed on disk).
   */
  disabledReasons: Readonly<Record<string, string>>;
  /**
   * The current title of each registered command whose title reads the state, by id: `Delete 2
   * Rows`. A command with a plain title is not in it.
   */
  commandTitles: Readonly<Record<string, string>>;
  /** What Undo would take back, for the Edit menu ("Typing", "Claude’s Changes"), or null for nothing, or a step with no name. */
  undo: string | null;
  /** What Redo would bring back, likewise. */
  redo: string | null;
  /** Whether there is a step to undo: the Edit menu's Undo is enabled only then. */
  canUndo: boolean;
  /**
   * Whether Accept All Changes and Stop Tracking has something to accept: a pending change in the
   * selection, or with only a caret, in the document.
   */
  canAcceptAll: boolean;
  /** How many changes Accept All Changes and Stop Tracking would accept now: the count to show. */
  acceptAllCount: number;
  /** Whether there is a step to redo. */
  canRedo: boolean;
}

/**
 * Something to do, for the keyboard and for a host's menus: a plugin registers it, the core binds
 * its key, and a host with menus draws it from the registry, so it works the same from either.
 */
export interface EditorCommand {
  /** Unique, such as 'format.bold'. */
  id: string;
  /**
   * The menu item's text. A function reads the state, for a title that counts the selection
   * (`Delete 3 Rows`); the UI state reports it (`EditorUiState.commandTitles`), and a menu that
   * draws items from the registry follows it.
   */
  title: string | ((state: EditorState) => string);
  /**
   * CodeMirror notation, such as 'Mod-b'. The core binds it. In the registry's list it is the key
   * the command has now, which the person may have changed (`CommandKeys`).
   */
  shortcut?: string;
  /** Only in the registry's list, and only on a command whose key was changed: the key it came with, or "" for none. */
  defaultShortcut?: string;
  /** Where a host with menus shows it. */
  menu?:
    'file' | 'edit' | 'insert' | 'format' | 'paragraph' | 'table' | 'image' | 'view' | 'review';
  /** Items with different groups get a separator between them. */
  group?: string;
  /**
   * Whether a menu may run it while focus is in a text field outside the editor, such as find's
   * own box, which then handles its keys itself. Default: false.
   */
  runsInFields?: boolean;
  /**
   * Whether its key goes on to the core's binding when the command is disabled or did nothing, as
   * ⌘↩ does outside a table, where it is Return at the end of a block. Default: false, a key
   * belongs to its command. A function decides by the state: a table's ⌥↑ at the first row is
   * disabled and still the table's, and outside a table it is the core's.
   */
  keyFallsThrough?: boolean | ((state: EditorState) => boolean);
  /**
   * Where its key is the command's: elsewhere the key goes on to the next binding, as if the command
   * had none, without a word. Default: everywhere. ⌘K crops a picture that is selected and is Link…
   * everywhere else (#1884); ⌘E centers a selected picture, a table's column, and is Use Selection
   * for Find elsewhere.
   */
  keyWhere?: (state: EditorState) => boolean;
  /**
   * The kinds of HTML block whose structure it changes (a heading's level, a list item's depth, a
   * table's rows and columns). In HTML of one of these kinds that has an exact Markdown twin
   * (#690), the command first converts the block to its twin, as one change, and then runs; in
   * HTML of one that has none it is disabled, with the reason in its hint, and its own
   * `disabledReason` is not asked.
   */
  structure?: readonly TwinKind[];
  /**
   * With Track Changes on, a pending conversion can't be acted on until it is decided (a block
   * change can't start at a pending change). A command that can say what it would make of the
   * twin gives it here, and the conversion is written as that, in one substitution; the command
   * does not run. Null: the conversion is written as it is and the command runs after it.
   */
  twinAs?(twin: Twin): string | null;
  /** Returns false when it did nothing. */
  run(editor: Editor): boolean;
  /** For a check mark in a menu. */
  isActive?(state: EditorState): boolean;
  /**
   * Why the command can't run in `state`, as one sentence for people (what the thing is, then what
   * to do), or undefined when it can. A disabled command is never run: its menu item and toolbar
   * button are grayed with this as the hint, and its key says it as a notice. There is no
   * `isEnabled`: a command that can't run always has a reason, so that a grayed command is never
   * silent (hardening.md: a key that does nothing and says nothing is a bug).
   */
  disabledReason?(state: EditorState): string | undefined;
}

/** The person's own keys for the registry's commands. */
export interface CommandKeys {
  /** The key the command has now in CodeMirror's notation, or undefined for none; `fallback` is its own. */
  keyOf(id: string, fallback: string | undefined): string | undefined;
  /** Calls `listener` when a key changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void;
}

export interface CommandRegistry {
  /**
   * Adds commands and binds their shortcuts. Returns a function that takes them out. They stay when
   * another document is opened (`setDoc`).
   *
   * A command's key comes before the core's, and is the command's even when it did nothing.
   *
   * @throws Error when an id is taken, or a shortcut has a modifier CodeMirror can't read. Then none
   *   of them is added.
   */
  register(commands: readonly EditorCommand[]): () => void;
  /** The commands, in the order they were registered. */
  list(): readonly EditorCommand[];
  /**
   * Runs a command by id, as a menu does: not while focus is in a text field outside the editor,
   * unless the command says it `runsInFields`.
   * Returns false when it did nothing: no such command, a disabled one, or one that did nothing.
   */
  run(id: string): boolean;
}

/** Someone this machine has met and the author color (2 to 8) they were given (design §5.5). */
export interface MetPerson {
  handle: string;
  color: number;
}

/**
 * Where the links of images being added will be written, held while the host saves the images
 * (`EditorOptions.onImageFiles`, `Editor.imageSpot`). The spot follows the text around it, so what
 * is written in the document meanwhile moves nothing.
 */
export interface ImageSpot {
  /**
   * Writes a link to each path, `![](path)` with the path as a link destination needs it written,
   * at the spot: one after another, a space apart, and nothing else. They take the place of the text
   * the selection held when a paste took the spot, but only while it is all still there: text
   * written in it meanwhile stays, and the links go after it; text written at its edges stays
   * outside. For a spot that held no text, the links go before what was written at it meanwhile. It
   * is the person's own insertion, tracked while Track Changes is on, and one step for Undo, which
   * the Edit menu calls Insert Image. The caret goes to the end of the links if it is still at the
   * spot, and stays where the person put it otherwise; the preview draws the image all the same.
   * Paths are as the document should reach the files, relative to it (`images/shot.png`). A spot is
   * used once. Returns whether the links went in: when the document refuses them, or was replaced
   * since, so that the spot is gone, the reason is said through `onNotice`.
   */
  insert(paths: readonly string[]): boolean;
  /** Lets the spot go, when no image will be added. A spot that was used is let go already. */
  release(): void;
  /**
   * Present where the links can go in only without tracking, beside another person's change: asks
   * the person first, and says whether to go on. Called before the images are saved, so that on
   * Cancel nothing is saved; the spot is then let go.
   */
  ready?(): Promise<boolean>;
}

export interface EditorOptions {
  /** The file's text, with any line endings. */
  doc: string;
  /** What the file is; default 'markdown'. `setDoc` takes the next file's. */
  kind?: DocumentKind;
  /** The Markdown dialect of the file, which decides how an image's size is written; default 'gfm'. */
  dialect?: MarkdownDialect;
  author: Author;
  /**
   * Default: the view the ledger says (`view`, format §5.6), else the markup view when the
   * document has redlines, else 'clean' (design §5.3).
   */
  view?: ViewMode;
  /**
   * The look of Redlines the editor shows where it picks Redlines for you: when a document with
   * redlines opens (and records no view in its ledger), and when a tracked change or a comment is
   * made in Clean. Default: 'redlines', the full markup; with 'simple', such a document opens in
   * Redlines' simple look. The host is told when the person chooses another, with a click on a
   * change bar (`EditorUiState.markupView`).
   */
  markupView?: MarkupView;
  /**
   * Whether your edits start out tracked (design §5.4). Default: true when the ledger says
   * `tracking: everyone` (format §5.6).
   */
  tracking?: boolean;
  /**
   * Whether Track Changes, as the person switches it, is the document's to record, as `tracking:
   * everyone` in its ledger when the host saves the file (`recordTracking`, format §5.6), so that
   * the file remembers it. Default: false, and `setTracking` changes only this editor's state, for a
   * host with no file.
   */
  saveTracking?: boolean;
  /**
   * How typing helps. Default: the browser's own spell check and nothing else. The help goes
   * through the normal input path, so Track Changes records it like any typing.
   */
  typing?: EditorTyping;
  /**
   * The spell checker whose verdicts the editor draws as underlines of its own, while
   * `typing.spellCheck` is on (#1391); the browser's own check is then off. Default: none, and the
   * browser checks spelling as it does.
   */
  spelling?: SpellChecker;
  /**
   * Asks the host for the system's correction of a word that a space, punctuation, Return or
   * Shift-Return ends (design §5.1, #1440): its autocorrection, or the person's text replacement.
   * WebKit corrects as you type only while it checks the document, which it doesn't when the
   * editor has a `spelling` checker, and never at Return, which the editor handles. `before` is
   * the text of the block up to the word, for its language. The answer is the corrected word, or
   * null; it is made, as WebKit's corrections are, only if the word is still exactly where it was. Asked only while `typing.spellCheck` is on, of a word in prose, and
   * never in Plain. Default: none, and nothing is asked.
   */
  correctWord?: (word: string, before: string) => Promise<string | null>;
  /**
   * Whether the system's "Add period with double-space" is on, asked at each space typed after a
   * space that follows a word: then the first space becomes a period, as a correction of its own
   * (#1440). Default: none, and two spaces stay two spaces.
   */
  doubleSpacePeriod?: () => boolean;
  /**
   * Whether an inserted or a deleted line break shows its mark in Redlines (design §5.5): a small
   * pilcrow (¶) at the break, or a struck one for each line break deleted. Default: false, and the
   * change bar marks the line; deleted text that held line breaks is drawn with a space between
   * the words they parted.
   */
  showLineBreakMarks?: boolean;
  /**
   * Finds the language of a fenced code block from its info string (the word after the opening
   * fence), so that the block is parsed, and colored once the language loads. Default: none, and
   * code stays plain. @redlines/code provides it, with the colors.
   */
  codeLanguages?: (info: string) => Language | LanguageDescription | null;
  /**
   * Opens a link's address, for a ⌘-click on a link (Ctrl-click off a Mac): the host decides how, in
   * the browser or the mail app. Only `http`, `https` and `mailto` addresses reach it (a `www.`
   * address is the web's), and a hint on the link names the click after the title bar's pause.
   * Default: none, and a link is text like any other: no click opens it and no hint shows.
   */
  openLink?: (address: string) => void;
  /**
   * Turns the path of a local image, as written in the document and decoded (`img/a b.png`), into
   * a URL the page can load, or null to show the image's alt text. The host knows where the
   * document is and which folders the page may load from. Default: none, and a local image shows
   * its alt text. A URL is loaded as it is, except inside a pending change, where it is never
   * fetched (and shows its alt text) until the change is accepted; a local image inside one loads.
   */
  resolveImage?: (src: string) => string | null;
  /**
   * The bytes of a local image's file (base64 and its MIME type), given the path as `resolveImage`
   * is, or null when it can't be read. A copy embeds the images of the selection with them, since
   * Word and Google Docs fail to load an address of the app's own. Default: none.
   */
  imageData?: (src: string) => Promise<{ mimeType: string; data: string } | null>;
  /**
   * The size in px of a local image's file, given the path as `resolveImage` is: read from the
   * file's header, so that the page holds the image's room before it loads and doesn't move when
   * it arrives. May answer later (a promise); null for a size not known. Default: none.
   */
  imageSize?: (src: string) =>
    | { width: number; height: number }
    | null
    | Promise<{
        width: number;
        height: number;
      } | null>;
  /**
   * Opens the file of a local image in another app, for a double-click on the image, and for the
   * `image.edit` command (Edit Image in Preview): given the image's path as the document writes it,
   * decoded and relative to the document (`img/a b.png`). The host knows where the document is and
   * what may be opened. A remote image is never given: it has no file, and a double-click on it
   * does nothing. Default: none, and a double-click does what it does anywhere in the text, and
   * the command isn't registered.
   */
  openImage?: (src: string) => void;
  /**
   * Find Pictures… (#1350): a local picture whose file isn't where its link says is drawn as a box
   * with its file's name and Find…, which calls this. Default: none, and the box has no Find….
   */
  findPictures?: () => void;
  /**
   * How the editor reads and opens the files that a Quarto document includes (`{{< include
   * _part.qmd >}}`, drawn as a block in a `.qmd`, decision 4 of docs/research/quarto.md): given the
   * path as the document writes it. The host knows where the document is and which files may be
   * read. Default: none, and the block names the file and does no more.
   */
  includes?: IncludeHost;
  /**
   * Loads the formatter of citations (`import('@redlines/citations')`), which draws `[@smith2020]`
   * as "(Smith 2020)" from the bibliography that a Quarto document's front matter names, read
   * through `includes`. It is the host's to import, so that a page that doesn't (the website's
   * embed) never holds it. Default: none, and a citation shows its keys.
   */
  citations?: () => Promise<typeof import('@redlines/citations')>;
  /**
   * Called with the bibliography and style files that a Quarto document's front matter names and
   * that can't be used: `includes` couldn't read them, or a bibliography holds no entry that can be
   * read. The host says so: the citations that name them show their keys. Called again each time
   * that list changes, with none once every file is used or none is named. Default: none.
   */
  onBibliographyUnread?: (files: BibliographyTrouble[]) => void;
  /**
   * Loads the engine that draws math (`$x^2$`, `$$ E = mc^2 $$`): TeX in, MathML out (Temml's
   * `renderToString`). It is the host's to import, so that a page that doesn't (the website's
   * embed) never holds it, and it is called only when a document has a formula. Default: none, and
   * a formula shows its source.
   */
  /**
   * Loads the fitting of edits to grid tables, the Quarto plugin's part of them
   * (`import('@redlines/format/grid-fit').then((m) => m.gridFitting)`, #2237), which puts what is
   * typed in a table of a `.qmd` or `.Rmd` file into its cell. It is the host's to import, so that
   * a page that doesn't (the website's embed) never holds it, and it is called once, the first time
   * a pandoc document is opened (`prepare`). Default: none, and an edit in a grid table is written
   * as it is where the table keeps its cells, and refused otherwise (format §9.7).
   */
  gridTables?: () => Promise<GridFitting>;
  math?: () => Promise<{
    renderToString(
      tex: string,
      options?: { displayMode?: boolean; throwOnError?: boolean },
    ): string;
  }>;
  /**
   * Makes the cropped copy of a local image for the `image.crop` command (Crop…, #624), which the
   * crop box calls on Done: given the image's path as the document writes it, decoded, and the part
   * to keep, as fractions of its width and height. Writes the copy beside the original, in the
   * project's folder for images, never replacing a file, and answers with the copy's path as the
   * document links it, or rejects with a sentence for the person. The editor points the image at the
   * copy (one change, tracked with Track Changes on) and keeps its width and alignment. Default:
   * none, and the command isn't registered.
   */
  cropImage?: (
    src: string,
    crop: { x: number; y: number; width: number; height: number },
  ) => Promise<string>;
  /**
   * Called when image files are pasted into the document, or dropped on it, with the files and the
   * spot their links will go to (`ImageSpot`). The host saves each file where the document can
   * reach it, then writes the links with `spot.insert`, or lets the spot go. `pasted` tells
   * clipboard data, which has no name of its own worth keeping, from files dropped. Only image
   * files count, and a clipboard with HTML on it, such as an image copied in a browser, is left to
   * the HTML (design §5.10), whose images keep their addresses. The editor says why it takes no
   * image where it can't (Plain while Track Changes is on, code) through `onNotice`, and the host is
   * not called. Default: none, and the browser does what it does with such a paste or a drop.
   */
  onImageFiles?: (files: File[], spot: ImageSpot, pasted: boolean) => void;
  /**
   * Called for each picture of a pasted page that is at a web address the host fetches (Google
   * Docs' pictures), with that address. Resolves to the picture's bytes, which are then saved
   * through `onImageFiles` like any pasted picture, or null when it can't be fetched: the picture
   * then stays linked to its address, and the person is told. Default: none, and such pictures stay
   * linked.
   */
  onFetchImage?: (url: string) => Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    type: string;
    extension: string;
  } | null>;
  /**
   * Called when an image file of the project is dragged into the document from the sidebar
   * (`PROJECT_IMAGE_TYPE` in the drag's data, holding the file's path), with that path. Returns the
   * path to write for it, relative to the document as `ImageSpot.insert` takes it, or null when it
   * can't be linked (the editor then writes nothing). The file is not copied: it is the project's
   * own. While the drag is over the document a line shows the gap between blocks it will land at,
   * and the link is written there as a block of its own. Default: none, and such a drag is left
   * alone.
   */
  projectImageLink?: (dragged: string) => string | null;
  /**
   * Whether the document has a folder that a project image is linked from (it is saved). Where it
   * says no, the document takes no such drag: no line, no drop, and a drop that comes anyway says
   * to save the document first. Default: yes.
   */
  projectImageFolder?: () => boolean;
  /**
   * The people this machine has met, in the order of meeting, each with their author color
   * (design §5.5): a person keeps their color in every document. Default: none, and colors come
   * from handles alone, so the same people look the same in a document wherever it is opened.
   */
  people?: readonly MetPerson[];
  /**
   * Called, once for each person, with the handles of people in a document whom `people` has no
   * color for, so that the host records them (in order) and hands the new record back with
   * `setPeople`. Never called without `people`. `meetPeople` makes the new record.
   */
  onNewPeople?: (handles: string[]) => void;
  /** Extra CodeMirror extensions, such as @redlines/review's. */
  extensions?: Extension[];
  /** Called after every change to the document, with what `getDoc()` returns. */
  onChange?: (doc: string) => void;
  /** Called when the view, tracking, the pending changes or the state of a command change. */
  onUiState?: (state: EditorUiState) => void;
  /**
   * Called with a short message, written for people, when the editor refuses an edit, such as a
   * tracked change inside code, where its markers would not be read, typing in Plain while Track
   * Changes is on, or an Undo after the file changed on disk. Nothing was changed.
   */
  onNotice?: (message: string) => void;
  /** The person's own keys for the commands (`CommandKeys`); the commands' own until given. */
  commandKeys?: CommandKeys;
  /** Called with an error that CodeMirror caught in an extension, which it logs otherwise. */
  onError?: (error: unknown) => void;
  /**
   * The alert of an edit that no mark can hold: an edit in the YAML front matter, and typing in Raw,
   * with Track Changes on. The host shows a sheet that offers to make the edit without tracking
   * (`ask`, answered `make` or `cancel`) and keeps "Don't ask again" (`skip`). The edit waits for the
   * answer. Without it those edits are refused through `onNotice`.
   */
  askUntracked?: UntrackedAsker;
  /**
   * Called when Undo or Redo, by key or through `undo()` and `redo()`, finds nothing to take and
   * nothing to say: the host beeps, as the Mac does. The key is taken all the same, so that it
   * never reaches the page's own undo.
   */
  onNothingToUndo?: (redo: boolean) => void;
}

/** An agent's edit placed on newer text (`rebaseAgentEdit`): the text, and what couldn't go. */
export interface RebasedAgentEdit {
  text: string;
  dropped: readonly { removed: string; insert: string }[];
}

/** What an agent's edit did on the text it met. */
export interface AgentEditOutcome {
  /** The edit was placed on newer text, not written as it was. */
  rebased: boolean;
  /** The agent's changes that could not be placed, since the text they changed is gone. */
  dropped: readonly { removed: string; insert: string }[];
}

/** An agent's edit, for the history: what it is part of, and who made it (design: What a step is). */
export interface AgentStep {
  /**
   * A run's id, or a change on disk's. Edits of one group join one step while nothing of yours
   * comes between.
   */
  group: string;
  /** The agent as people read it: 'Claude', or 'Claude and Codex' for a change on disk by both. */
  agent: string;
}

/**
 * What a spell checker found in a block's text (#1391): a misspelled word, or a stretch with a
 * grammar mistake, by its UTF-16 offsets in the text it was given.
 */
export interface SpellingIssue {
  from: number;
  to: number;
  kind: 'spelling' | 'grammar';
  /**
   * The replacements, best first: none for a word the checker has no guess for. Left out for a
   * misspelled word whose guesses the checker gives apart (`SpellChecker.suggest`).
   */
  suggestions?: readonly string[];
  /** For grammar: what is wrong, in a sentence. */
  message?: string;
}

/**
 * The host's spell checker, which the editor asks about the prose in view: the system's on the Mac,
 * a bundled dictionary elsewhere. The editor draws what it finds itself.
 */
export interface SpellChecker {
  /**
   * The issues of each text, in order: each is a paragraph, a heading or a table cell. A checker
   * whose time ran out answers the first texts only, and is asked about the rest again.
   */
  check(texts: readonly string[]): Promise<readonly (readonly SpellingIssue[])[]>;
  /**
   * The guesses for a misspelled word that `check` gave without them, best first; `before` is the
   * block's text before it, for its language. The editor asks as soon as the word is drawn.
   */
  suggest?(word: string, before: string): Promise<readonly string[]>;
  /** Adds a word to the person's dictionary. Without it, Learn Spelling is not offered. */
  learn?(word: string): Promise<void> | void;
}

/** A word or a stretch the spell checker flagged, as the editor keeps it. */
export interface SpellingFlag {
  kind: 'spelling' | 'grammar';
  /** The flagged text, as the page shows it. */
  word: string;
  /** Left out while a misspelled word's guesses are still being asked for. */
  suggestions?: readonly string[];
  message?: string;
}

/** How typing helps (Preferences, Editor). */
export interface EditorTyping {
  /**
   * Spell check: the editor's own underlines when the editor has a `spelling` checker, and the
   * browser's otherwise.
   */
  spellCheck: boolean;
  /** Curly quotes, and an em dash for two hyphens, except in code and in Plain. */
  smartPunctuation: boolean;
  /** Closing brackets and backticks as you type them, except in code and in Plain. */
  closePairs: boolean;
}

export interface Editor {
  /** The CodeMirror view, for plugins. Its document always has LF line breaks. */
  readonly view: EditorView;
  /** The commands plugins add, which the core binds to keys and a host may show in its menus. */
  readonly commands: CommandRegistry;
  /**
   * The file's text. While the document is unchanged since it was loaded or last set, this is
   * the string the editor was given, byte for byte, whatever its line endings. After an edit,
   * each line break the file had keeps its own style (format §9.2), and each new one is written
   * in the file's line ending: the style of the given string's first line break, or LF when it
   * had none.
   */
  getDoc(): string;
  /**
   * Replaces the whole document and clears the undo history, as when a file is opened. The
   * file's line ending is taken from the new string, and the view and Track Changes start over
   * from their defaults: Clean when the document has no redlines, whatever its ledger says; otherwise
   * the view the ledger says (`view: clean`, `view: redlines` or `view: simple`, format §5.6), or
   * else the markup view; and tracking on when the file asks for it (`tracking: everyone`).
   */
  setDoc(doc: string, kind?: DocumentKind, dialect?: MarkdownDialect): void;
  /**
   * Changes what the open document is, when its file's name changes (a rename, Save As): the
   * document is read again as that kind, and its text stays as it is.
   */
  setKind(kind: DocumentKind, dialect?: MarkdownDialect): void;
  /**
   * Loads what a document of `dialect` needs before it is edited: for pandoc's, the fitting of
   * grid tables (`gridTables`). A host awaits it before it shows a `.qmd` or `.Rmd` file, so that
   * no key reaches a grid table before the fitting has come; `setDoc` and `setKind` start it too.
   * Resolves at once where there is nothing to load or it has come, and never rejects.
   */
  prepare(dialect: MarkdownDialect): Promise<void>;
  /**
   * Brings in a new version of the same file, such as one an agent changed on disk. Only the
   * lines that differ are replaced, each trimmed to the characters that differ, so the selection
   * and the scroll position stay where they are, and the reload is not an edit to undo. A reload
   * that changes the text starts the undo history over: the steps before it were made to the old
   * version, and undoing or redoing them over the new one could take an agent's work apart, so
   * there is nothing to undo or redo, and Undo and Redo say so through `onNotice`. Its transaction
   * is annotated `Transaction.remote` and the user event `reload`. The file's line ending is taken
   * from the new string. It is for changes on disk; an agent's edit is `applyAgentEdit`. The view
   * stays, even when the document loses its last redline, except that a document that gains
   * redlines while shown Clean switches to Redlines. Track Changes stays too, except that a file
   * that newly asks everyone to track (`tracking: everyone`, format §5.6) turns it on, as opening
   * such a file does, which writes nothing; a file that stops asking leaves it as it is.
   */
  reloadDoc(doc: string): void;
  /**
   * Brings in an agent's edit: the whole new text of the file, which the agent's tool worked out
   * from `getDoc()`. As a reload, only the lines that differ are replaced, and the selection and the
   * scroll stay where the text stayed; unlike one, it is a step to undo, joined to the newest step
   * when that is `step.group`'s, and Track Changes leaves it as it is. `getDoc()` is then `next`
   * byte for byte; Undo gives back the text before, byte for byte, and Redo `next`.
   *
   * With `base`, the text the agent's tool read to work out `next`, and a document that is no longer
   * that text (someone typed meanwhile), what the agent changed is placed on the text as it is, and
   * what others wrote since stays: the edit is a push, not a whole-text write. A change of the
   * agent's whose text is gone is left out and told in the outcome; nothing throws for it. The
   * ledger's entries are merged by key, so both writers' marks and comments are kept. With no `base`,
   * or a document still at it, the edit is `next`, as before. `placed` is what `rebaseAgentEdit`
   * gave for this edit on `getDoc()`, for a caller that looked at it first, so that it isn't
   * worked out twice.
   */
  applyAgentEdit(
    next: string,
    step: AgentStep,
    base?: string,
    placed?: RebasedAgentEdit,
  ): AgentEditOutcome;
  /**
   * The parse of the document as CodeMirror holds it, with LF line breaks, so its offsets are
   * CodeMirror positions. Its `text` matches `getDoc()` only when all the file's line breaks
   * are LF.
   */
  getParsed(): Parsed;
  getUiState(): EditorUiState;
  /**
   * Shows a view in exactly the look named. Choosing 'simple' or 'redlines' also makes it the
   * markup view (the look chosen last). A host with a View menu shows its entries with `showView`.
   */
  setViewMode(mode: ViewMode): void;
  /**
   * Shows a view as a View menu lists them (`MenuView`): Clean, Redlines or Plain. Redlines is
   * shown in the look that was shown last: the one a click on a change bar or `switchLook` chose
   * (`EditorUiState.markupView`), unless the review bar has shown the full markup since; from Clean
   * or Plain it chooses no look. Chosen while the simple look shows, it is the way back to the full
   * markup, as a click on a change bar is (#1156), and chooses it. When the full markup shows
   * already, it does nothing.
   */
  showView(view: MenuView): void;
  /**
   * Turns Redlines' simple look on or off, as a click on a change bar does and with the same
   * effect: the full markup goes to the simple look and the simple look to the full markup, the
   * look becomes the one chosen last (`EditorUiState.markupView`), and the line the person is
   * looking at (the one with the caret when it is on the screen, else the first on it) stays where
   * it was. It does nothing in Clean and Plain, which have no look. A host's View menu has it as a
   * switch (design §5.3), so that the looks need no pointer.
   */
  switchLook(): void;
  /**
   * Changes the look of Redlines that an automatic switch shows, such as when the person chose
   * another in another window. It never changes the view that is shown: only a choice made here
   * does.
   */
  setMarkupView(mode: MarkupView): void;
  /**
   * Turns Track Changes on or off (design §5.4). While it is on, what you type, delete, paste or
   * drop becomes tracked changes by `author`, with the markers and ledger entries the format
   * writes (format §3.6); a tracked change made in Clean switches the view to Redlines, and Plain is
   * read-only, where an edit says why through `onNotice`. While it is off, an edit is an edit of
   * the text itself (format §3.10): what you type joins no pending change, and what you delete is
   * gone, with the marks that have no text left; an edit with no legal form says why through
   * `onNotice`. On or off, outside Plain, Backspace and Delete never delete a marker.
   *
   * The switch changes the editor's state and nothing else: it makes no edit, so it never makes the
   * document edited and has no step to undo, and it writes nothing to the file (format §5.6). With
   * `saveTracking`, the host records it in the ledger as `tracking: everyone` when it saves the
   * file for another reason (`recordTracking`).
   *
   * `options.inFile` says whether this switch is the document's to record: by default as the
   * `saveTracking` option says, and `false` keeps it to this editor, for a Track Changes that is a
   * person's own preference and not the file's (new documents that start tracked).
   */
  setTracking(on: boolean, options?: { inFile?: boolean }): void;
  /**
   * Writes Track Changes, as the person last chose it (`setTracking`), to the ledger: the line
   * `tracking: everyone` goes in or comes out (format §5.6). For the host to call when it saves the
   * file, with `recordView`. Nothing is recorded for a document where the person chose nothing, or
   * chose it as a preference of their own. It never makes a ledger: a file with none, which a first
   * change gives one, a ledger that holds nothing else and a ledger that can't be read are left as
   * they are, and it is never why a save fails. It is no step of its own: it joins the newest step,
   * which Undo takes back with it, and with every step taken back it waits for the next save.
   */
  recordTracking(): void;
  /**
   * Writes the view the document is in to its ledger, as `view: clean`, `view: redlines` or
   * `view: simple` (format §5.6): for the host to call when it saves the file, so that a document
   * that has redlines opens in it. Plain leaves the view the file had. A view alone is no reason for a ledger, so a
   * file with none gets none, and a ledger that can't be read is left as it is. It is
   * no step of its own: it joins the newest step, which Undo then takes back with it, and steps to
   * redo, which that drops, are gone. With every step taken back there is none to join, and it waits
   * for the next save. It is made in no empty paragraph's place, so a save never loses a blank line.
   * Switching views never calls it: only a save does.
   */
  recordView(): void;
  /**
   * Makes the document the person reads and can't edit, or editable again (#1597). No change goes
   * into the text then, whoever makes it, and the commands that would make one are off, each with
   * the reason `READ_ONLY_DOCUMENT`. The commands that only read it (find, the outline, copy) work
   * as ever. The editor says nothing of a key that does nothing: the host, which chose to show the
   * document so, does. It belongs to this document: opening another (`setDoc`) is editable.
   */
  setReadOnly(on: boolean): void;
  /** Changes how typing helps, in this document and the ones opened later. */
  setTyping(typing: EditorTyping): void;
  /**
   * Shows or hides the marks of line breaks (see `EditorOptions.showLineBreakMarks`), at once, in
   * this document and the ones opened later.
   */
  setShowLineBreakMarks(show: boolean): void;
  /** Changes who makes the edits from now on, such as when the name in Preferences changes. */
  setAuthor(author: Author): void;
  /** Hands the editor a new record of the people met (see `EditorOptions.people`). */
  setPeople(people: readonly MetPerson[]): void;
  /**
   * Accepts a pending change by its mark id, in one step that Undo takes back. Given several ids,
   * such as the marks of one suggestion, it accepts them all in that one step, or none.
   *
   * When the change holds other people's pending changes the person is asked first (#2325), and
   * nothing is accepted until they answer Accept. `done` runs once the change is accepted: before
   * it returns, or at that answer; never after Cancel, nor when nothing was accepted.
   *
   * @throws EditError when there is no such change, when it is a comment, or when v0.1 doesn't
   *   decide its kind.
   */
  accept(id: string | readonly string[], done?: () => void): void;
  /**
   * Accepts every pending change the selection touches, or with only a caret every change of the
   * document, and turns Track Changes off, in one step that Undo takes back with the switch.
   * Comments and highlights stay. Returns false, and does nothing, when there is nothing to
   * accept (`EditorUiState.canAcceptAll`); `'asked'` when a change it would accept holds other
   * people's pending changes and the person is asked first (#2325), which accepts nothing yet;
   * `'done'` when it accepted. `done` runs once the changes are accepted: before it returns
   * `'done'`, or when the person answers Accept.
   *
   * @throws EditError when the format can't write the decision.
   */
  acceptAllAndStopTracking(done?: () => void): 'done' | 'asked' | false;
  /** Rejects a pending change by its mark id, as `accept` does; `done` runs once it is rejected. */
  reject(id: string | readonly string[], done?: () => void): void;
  /**
   * A decision as the person saw it, for a window that shows marks a while before a click lands on
   * newer text: `seen` is each mark's `seenOf`, taken when it was drawn. A mark that changed since,
   * or is gone, is left alone and says why ("Bo changed this suggestion. Review it again.", "Ada
   * accepted this a moment ago."), and nothing is thrown for it. With `bulk`, the marks are decided
   * each on its own and the ones that stand are decided (Accept All, with the ids of the click).
   *
   * @throws EditError when the format refuses a decision that stands.
   */
  decideSeen(
    decision: 'accept' | 'reject',
    ids: readonly string[],
    seen: readonly string[],
    options?: { bulk?: boolean },
  ): DecisionOutcome;
  /** What a person sees of each mark now, to carry in `decideSeen`; '' for a mark that isn't there. */
  seenOf(ids: readonly string[]): string[];
  /** Records that someone decided a mark, in another window, for the message a late decision gets. */
  noteDecided(id: string, by: string, kind: 'accept' | 'reject'): void;
  /**
   * Adds CodeMirror extensions after the editor was made, as a plugin such as @redlines/review
   * does. Like the extensions given in `EditorOptions`, they stay when another document is opened
   * (`setDoc`), with fresh state; extensions appended by a transaction belong to the document's
   * state and don't. Returns a function that takes them out again.
   */
  addExtension(extension: Extension): () => void;
  /**
   * Shows a line of the file, counted from 1, with the caret at its start, as a citation of it asks.
   * A line past either end of the document is that end. Nothing in the file changes.
   */
  scrollToLine(line: number): void;
  /**
   * Pastes `text`, the clipboard's plain text, at the selection, as Paste as Plain Text does: it
   * goes in through the same path as ⌘V, so it is the paster's own text in every view (see copy
   * and paste, design §5.10), and an insertion while Track Changes is on. The host reads the
   * clipboard, for which a page has no way that works from a menu.
   */
  pastePlain(text: string): void;
  /**
   * Opens an empty paragraph above or below the top-level block the caret is in (outside its quotes
   * and its list), with the caret in it, for the command palette to write a block on. On a blank
   * line it opens nothing. Returns whether the caret now stands on a line a block can be written
   * on; false where no paragraph may be opened (above front matter), or the editor can't be edited.
   */
  openBlock(where: 'above' | 'below'): boolean;
  /** Whether `openBlock` would open one (false above front matter): the palette grays its ⌥↩ where not. */
  canOpenBlock(where: 'above' | 'below'): boolean;
  /**
   * The spot an image added now would go, for a host that has the images by other means than a
   * paste or a drop in the page (the Insert Image command, a drop the app hands over): where the
   * client point `at` is nearest between blocks, when given and over some text (an image lands as a
   * block of its own, never inside another block), and otherwise the selection. Null
   * when the editor takes no image there, which `onNotice` then says.
   */
  imageSpot(at?: { x: number; y: number }): ImageSpot | null;
  /**
   * The word at a position of the document, as the host's spell checker is asked about it: letters
   * with an apostrophe inside, read from the text the page shows (a hidden marker inside the word
   * doesn't part it), with `before`, the block's text up to it. Null between words, for a word with
   * a digit in it, and where the Mac doesn't spell check: in code, a URL, front matter and Plain. The
   * formatting palette asks it for the word under a right-click.
   */
  wordAt(pos: number): { from: number; to: number; word: string; before: string } | null;
  /**
   * Makes a spelling suggestion the person picked: the text of `at`, which must read `replaced`, is
   * made `text`, as the Mac's own corrections are made (design §5.1): as typing, in a step of its
   * own that Undo takes back, with the caret after it. With Track Changes on, a word of the
   * person's own pending insertion changes the insertion's text, and other text becomes a tracked
   * change of the part that differs. Returns false, changing nothing, where the page shows other
   * text than `replaced`.
   */
  pickCorrection(at: Range, replaced: string, text: string): boolean;
  /**
   * What the spell checker flagged at a position: the misspelled word, or the grammar mistake, with
   * the checker's suggestions, which came with the verdict. Null where nothing is underlined, and
   * without a `spelling` checker. `learnable` says whether Learn Spelling can be offered.
   */
  spellingAt(pos: number): (SpellingFlag & Range & { learnable: boolean }) | null;
  /**
   * The suggestions of what is flagged at a position, asked for if they aren't known yet
   * (`spellingAt` has them once they are); null where nothing is flagged.
   */
  spellingSuggestions(pos: number): Promise<readonly string[]> | null;
  /**
   * Ignore Spelling, and Ignore Grammar with `kind` 'grammar': the word, or the grammar mistake's
   * text, is underlined no more in this editor.
   */
  ignoreSpelling(word: string, kind?: 'spelling' | 'grammar'): void;
  /**
   * A word learned in another window: underlined no more, and no answer that flagged it is kept.
   */
  forgetSpelling(word: string): void;
  /** Learn Spelling: the checker adds the word to the person's dictionary, and it is underlined no more. */
  learnSpelling(word: string): void;
  /**
   * Undo, as ⌘Z does it: the newest step of the history is taken back, and when there is none the
   * reason is said through `onNotice` (Plain read-only, or the history started over by a reload), or
   * else `onNothingToUndo` is called. Returns whether it did or said something.
   */
  undo(): boolean;
  /** Redo, likewise. */
  redo(): boolean;
  /** Draws the images again, for a host whose `resolveImage` would answer differently now. */
  refreshImages(): void;
  /**
   * The local images the document shows, as its text writes their paths (decoded), each once: what
   * a host asks the sizes of before it draws them (`imageSize`, #1367). With `inView`, those of the
   * lines drawn now and near them only, which costs nothing in a long document.
   */
  localImages(inView?: boolean): string[];
  focus(): void;
  /** Removes the editor from the page. */
  destroy(): void;
}
