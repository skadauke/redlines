# Redlines design

Status: November 2026. The Mac app, the format library and the command line are built and on `main`;
the sections below say, where it matters, what is not built yet (§4, §5.12, §6.4).

This document describes what Redlines does and how it is built. The file format is specified in
[format.md](format.md), and this document links to it rather than repeating it. The research
behind both is in [research](research/README.md).

## 1. Summary

**Redlines** is a free, open-source Markdown editor that shows every change.

1. **The most beautiful Markdown editor for Mac, Windows and Linux.** What you see is the
   document: headings look like headings and tables like tables, and Markdown syntax appears only
   where the caret is.
2. **Made for the documents AI writes.** Markdown is the document format of AI. People get `.md`
   files from ChatGPT, Claude and agents every day, and most apps show them as code. Redlines shows
   you a beautifully rendered document to read and edit, and copy and paste with Word, Google Docs
   and the web just work.
3. **You see every change.** When a colleague or an AI edits your document, each change shows who
   made it, and you accept or reject it. Word users know this as Track Changes, Google Docs users
   as Suggesting, developers as a diff. It is all saved in the plain Markdown file.

For teams and developers:

- **The Redlines format:** tracked changes and comments stored in the Markdown file itself, with no
  sidecar and no backend.
  - Every Redlines file is valid Markdown, and renders as its newest version wherever HTML
    comments are hidden: GitHub, VS Code, pandoc, R Markdown, Quarto, Hugo and Docusaurus.
  - Two modes: keep the current version only, or keep the full history, which lets you replay
    every edit made to a document.
- **Markdown flavors:** GitHub Flavored Markdown in `.md` files, and pandoc's Markdown in R
  Markdown (`.Rmd`) and Quarto (`.qmd`). Redlines reads the common variants, Obsidian's included.
- **Text and code files:** `.txt`, data and config files and source code (format §9.1) open in
  Plain alone, in colors for the language, with no review at all (§5.3).
- **Word, Google Docs, HTML and PDF:** import, export, copy and paste. Pasted text renders
  beautifully, always.
- **Agents as collaborators,** through MCP tools, @mentions in comment threads, and a chat panel
  for a document or a whole folder. They edit the way you choose: as tracked suggestions in their
  own name, or directly, with a record you can review and undo (§8). They run on the Claude or
  ChatGPT subscription you already have, or on your own API keys or a local model.
- **An embeddable React component,** to add a collaborative Markdown editor to your app.
- **Integrations:** VS Code and Positron, Claude, Codex and ChatGPT, Syrus, GitHub, Obsidian and
  Jupyter.
- **Plain files:** your documents are files on your disk. Share them through git, a shared folder
  or email; tracked changes and comments travel with the file and merge in git.

## 2. Goals and non-goals

**Goals:**

- A beautiful, minimal and functional interface, in which the document looks finished while you
  write it.
- Review the way people know it from Word and Google Docs: tracked changes, comment threads, and
  accepting or rejecting changes one by one, by person, or all at once.
- Plain Markdown files that other tools can read, with every change and comment inside, and no
  service behind them.
- Agents that work in documents as named collaborators, under their person's control.
- The same editor in the desktop app and embedded in other apps.

**Non-goals:**

- Features Markdown can't store portably: columns, text color, merged table cells, custom page
  layouts.
- MDX files.
- A sync service or accounts of our own. Files, git and the apps that embed Redlines are the
  storage.
- Access control in files. Apps that embed Redlines enforce roles.

## 3. Users and use cases

The first use case is **collaborative editing of design documents**: authors and reviewers, human
and AI, propose changes and discuss them in place, and the owner accepts or rejects them. The same
mechanics serve:

- **legal:** drafting and negotiation, where every change must be visible and attributable, and
  the full history of a negotiation can be replayed;
- **pharma and healthcare:** SOPs, policies and other controlled documents, with review and
  approval cycles;
- **academia:** scientific manuscripts and responses to reviewers, co-authored with figures,
  captions, citations and cross-references, and usually sent to the journal as a Word file;
- **data science:** R Markdown and Quarto documents, reviewed the way prose is, without leaving the
  source format.

These share three needs: every change carries an author and a time; changes survive round trips
through other tools; and the final document comes out both as clean Markdown and as a Word file
with its changes intact.

## 4. How Redlines compares

Redlines as built on `main`, and what it plans: ✅ is built, and Planned is designed but not built
yet; a row is built when all of it works on `main`. The other products as of November 2026, from
their documentation. VS Code includes the Live Share, GitHub Copilot and Quarto extensions. The
website shows eleven of these rows, those only Redlines has first, and `npm run compare:check` in
`website/` fails when they differ from this table.

| Feature                                     | Redlines | Word | Google Docs | Notion | VS Code |
| ------------------------------------------- | :------: | :--: | :---------: | :----: | :-----: |
| Edits Markdown files                        |    ✅    |  ❌  |     ✅      |   ❌   |   ✅    |
| Edits R Markdown and Quarto files           |    ✅    |  ❌  |     ❌      |   ❌   |   ✅    |
| Tracked changes (suggestions)               |    ✅    |  ✅  |     ✅      |   ✅   |   ❌    |
| Comment threads                             |    ✅    |  ✅  |     ✅      |   ✅   |   ❌    |
| Accept or reject by person                  | Planned  |  ✅  |     ❌      |   ❌   |   ❌    |
| Tracked changes stored in the Markdown file |    ✅    |  ❌  |     ❌      |   ❌   |   ❌    |
| Changes and comments merge in git           |    ✅    |  ❌  |     ❌      |   ❌   |   ❌    |
| Full edit history, stored in the file       | Planned  |  ❌  |     ❌      |   ❌   |   ❌    |
| Live collaboration with people              | Planned  |  ✅  |     ✅      |   ✅   |   ✅    |
| Live collaboration with AI                  |    ✅    |  ❌  |     ❌      |   ✅   |   ✅    |
| AI agents suggest changes in their own name |    ✅    |  ❌  |     ❌      |   ❌   |   ❌    |
| Word files with tracked changes, in and out |    ✅    |  ✅  |     ✅      |   ❌   |   ❌    |
| Quarto files to Word, with tracked changes  |    ✅    |  ❌  |     ❌      |   ❌   |   ❌    |
| Citation lookup (DOI, Crossref, PubMed)     |    ✅    |  ❌  |     ❌      |   ❌   |   ✅    |
| Desktop app for Mac, Windows and Linux      | Planned  |  ❌  |     ❌      |   ❌   |   ✅    |
| Embeddable editor component                 | Planned  |  ❌  |     ❌      |   ❌   |   ✅    |
| Free and open source                        |    ✅    |  ❌  |     ❌      |   ❌   |   ✅    |

The citation row is Insert › Citation… (§5.12, #1603), and VS Code has it through the Quarto
extension's visual editor. The Mac app is built; Windows and Linux are planned (§10). Live collaboration with people is built
between windows of one Mac and planned across networks (§7). The editor is not yet published as a
package others can embed: the packages are private, and the website's embed is a demo. R Markdown
and Quarto files are edited with their divs, callouts, citations, cross-references, includes and
math (`$x^2$`, `$$ … $$`, in Markdown files too, drawn as MathML by Temml, which the app loads when a
document has a formula, #1173; read only in prose, never in an address, indented code or a `.md`
file's HTML block, and shown as written where Temml can't read it, #1965) drawn; running their code
cells is not what Redlines does. Export
to Word writes a Quarto document with its tracked changes and comments, and with its citations and
list of works cited from its bibliography, its callouts as boxes, its columns side by side, its
includes in place and its formulas as Word equations (§5.10). Quarto renders a Redlines file to
Word too, but as its newest version: pending changes read as accepted, and the comments are left
out. In the Mac app, File › Render with Quarto… (#1605) does the same to a saved `.qmd` or `.Rmd`
file when Quarto is installed (where its installers put it, or on the `PATH`; the row is dimmed
otherwise): it asks for HTML or PDF in a sheet, writes the file's text with every pending change
accepted (never the file with its marks) beside the document, runs `quarto render` on that copy
with the login shell's `PATH`, names the result after the document (`notes.qmd` to `notes.html`)
and opens it. No file of the person's is replaced unless they say so: where a file has that name, a
sheet asks Replace or Keep Both (which saves `notes 2.html`). A card says that Quarto is working, and
its Cancel stops Quarto and everything it started; where Quarto fails, its last lines are in a sheet,
with Reveal Log for the rest. Several windows of one document on one Mac work, but live collaboration with people means
people on different computers.

Live collaboration with AI means an agent that works in the document as itself. In Word and Google
Docs, the AI edits only when asked, and its edits count as yours: Copilot edits the document under
your name, and Gemini's suggested edits stay visible only to you until you approve them.

## 5. The editor

### 5.1 Design goals

Creating a beautiful, minimal and functional user interface is the goal. The document looks like a
finished document while you write it. Controls appear when they are needed and stay out of sight
otherwise.

- **Rendering.** Headings, lists, tables, math and diagrams look as they will in the final
  document. Markdown syntax appears only around the caret, while you edit that spot: a heading's
  `#`s show as soon as the caret reaches the start of its text, by the arrows, Home, ⌘←, a click
  or a move from the line above or below, as bold's asterisks do at the start of the bold text, and
  go when it moves on (#1579), and ← from there steps into them, a `#` a press (#1861); when a tracked change's hidden mark follows the space (`## <!--ins k3x9-->Title`),
  the first visible letter is the start of the text, and they show with the caret there (#1713). A selection
  across blocks shows none of it (#1571): every heading, bold word, formula and chip it covers
  stays drawn, and a drawn formula is selected as a whole, in the selection's band when it is a
  block. Only a selection made inside one element, such as a word chosen in a link's text, shows
  that element's source, as the caret does; one that covers an element, reaches into it from
  beside it or is exactly the element leaves it drawn.
- **Speed.** Large documents open quickly, typing never lags, and long documents scroll smoothly.
- **Native text behavior.** Each platform's text conventions work as they do in its other apps: on
  the Mac, dictation and input methods through WebKit, and the system's autocorrection and text
  replacements through the editor, which asks the system for them as a word ends (#1440); smart
  quotes and dashes are the editor's own (Preferences › Editor). Spelling and grammar are
  checked by the system's checker (macOS's, with grammar and your learned words) or, where the
  system has none to ask, by a bundled English dictionary, and Redlines draws the underlines
  itself (#1391): a red dotted line under a misspelled word and a blue one under a grammar mistake,
  which move with the text as it is edited and scrolled. Only prose is checked: never code, URLs,
  HTML, citation keys, math, the front matter or the markers. A right-click opens the toolbar
  (below) in place of the system's context menu, with the suggestions of the word at its top at
  once (they come with the underline), then Ignore Spelling, for this document, and Learn
  Spelling; a grammar mistake says what is wrong above its suggestions. ⇧ with the right-click
  shows the system's own menu, which has Look Up, Services and Writing Tools. A correction is part of your typing, as in
  Word: with Track Changes on, the word you just typed is your own pending insertion, so correcting
  it changes the insertion's text, and no other change appears. Only the part of a correction that
  reaches into other text becomes a tracked change of that text; with Track Changes off it is a
  plain edit. A correction never crosses a hidden marker: the text on either side is corrected
  apart, or the word is left as typed. ⌘Z right after a correction undoes it first, as in other Mac
  apps. Code, URLs and front matter are never corrected, nor spell checked outside Plain, and Plain
  isn't corrected. Since the editor checks spelling itself, it also makes the system's corrections
  as you type (#1440): a word ended with a space, punctuation, Return or Shift-Return gets macOS's
  autocorrection, or your text replacement for it, while each is on in System Settings. The editor
  asks the system for the word's correction, puts the space or the break in at once, and makes the
  correction as a step of its own (⌘Z takes it back first) only if the word is still there when
  the answer comes; an apostrophe, Tab, the arrows, clicks and ⌘ keys correct nothing.
- **A calm screen.** One document and little else. The comment rail appears only when a document
  has comments, and the review bar only when you ask for it (§5.6).
- **Color means a person.** Text and controls are grays; color shows who changed or commented on
  what (§6.6).

The window, on the desktop:

- **The title bar is the page:** it has no color of its own and no line under it. The page reaches
  the top of the window and the text scrolls under the bar, fading out as it passes, so that the
  window reads as one page, with no hard edge below the bar. The file name is centered in small
  gray type, and the document starts below the bar, so that nothing is hidden at rest. The bar
  drags the window and a double-click on it zooms it, except on its controls. There is no toolbar
  at rest (it is summoned, below) and no status bar: the one line along the bottom is the word
  count, below.
- **A small word count** sits in the lower right corner, "1,204 words", and stays visible while you
  write; with a selection it says how many of the words are selected, "120 of 1,204 words". It is
  one gray line of small text, not a status bar. It counts what a reader sees, the newest text and
  never the markers or the ledger, nor the base64 of a picture embedded as a `data:` address (#1622:
  it is no word and no character), a moment after you stop typing, so that a long document stays
  fast. It rests on a fade of the page's color, as the title bar does, so that nothing scrolls under
  it unfaded, and what scrolls into view, the line being typed on included, stops above the fade. It
  follows the theme and the zoom. Preferences › Editor › Show word count hides it.
- **The file name is a handle.** A small document icon beside the name drags the file, as the proxy
  icon of a native title bar does: dropped on Finder, Mail, Terminal or another app's window, it
  hands over a copy of the file as it is saved. It never moves the file the window has open, and
  while the document is Untitled, with no file yet, the icon is hidden, as it is on Windows and
  Linux, where the page has no drag to hand over. A double-click on the name
  renames the document, as File › Rename does, or opens Save As for an Untitled one; a
  double-click anywhere else on the bar zooms the window, and a drag anywhere on the bar, the
  name included, moves it. Hovering over the name shows the words and when the document was last
  saved.
- **One document per window.** New always opens a new window. Open uses the window it was chosen in
  while that holds only an untouched Untitled document, and otherwise opens a new one, as a file
  from Finder does. The file sidebar lists the document's project, its repository or else its own
  folder, opened down to the document: its folders, and the documents Redlines opens, Markdown,
  R Markdown and Quarto files, and text and code files (format §9.1), leaving out hidden files and
  what `.gitignore` ignores; text and code files are in the secondary ink, and Preferences › General
  can leave them out (all but the open one). The project's images are listed after the documents
  and before the folders (#681): a row is dragged into the document, never opened as one (§5.10),
  and a double-click on it opens the picture in Preview to edit, as one on a picture in the text
  does (#1393). No other file is listed. A folder that is the home folder, a folder above it or
  the disk's root is never taken as a project (#451): a document directly in it opens on its own,
  the sidebar has no folder, and a notice says why. A repository at home is passed over the same
  way, and the document's own folder is the project. A window never gets more of the disk than its sidebar
  shows, so none of these is listed, read or opened through the project commands. The sidebar's
  edge resizes it, down to closed (#721). Choosing a document opens it in the same window, and ⌘-click
  opens it in a new one, as does a click while an agent is working in the window. A text or code
  file is saved under its own name as it is, with no Track Changes, comments or ledger (§5.3). A document dropped on a window opens as one from Finder does, but for
  the file that the window's own document icon dragged, which opens nothing when it is dropped
  back on that window. Any other
  file opens nothing, however it comes (the Dock, Finder, a drop, a path given to the app), nor
  does a folder dropped on a window, and the window says so in one line: "Redlines opens Markdown
  and text files." macOS window tabs work as usual, and the menu bar is the front window's.
- **Finder knows Redlines' documents.** The Mac app declares them, as their editor: Markdown by
  its types (`net.daringfireball.markdown`, which macOS gives `.md` files, and `public.markdown`,
  which other apps declare), Quarto by Quarto's own type (`org.quarto.qmarkdown`, imported for `.qmd`),
  R Markdown and the text and code files by their extensions, so Finder's Open With offers
  Redlines for each, and for no other kind of text. Where the
  person hasn't chosen an app for Markdown files and no app owns them, macOS may open them in
  Redlines. R Markdown, Quarto, text and code files it never takes, even where nothing else owns them:
  for those Redlines is only an alternative, since people who write R Markdown, Quarto or code
  have an editor of their choice.
  Preferences › General › Default app for Markdown says which app opens Markdown files and which
  opens `.qmd` files, and Make Redlines the Default asks macOS to open both in Redlines, whichever
  copy of it. An app opens a type of file, not an extension. `.md` files have Apple's Markdown type;
  `.qmd` has none of Apple's, so the button asks for the type that this Mac gives `.qmd` when it
  runs: Quarto's own where no app claims the extension, another app's where one does, which names
  no app in the code. Another app's type covers that app's other extensions too, and Redlines
  becomes the app for those files as well, so the row lists them (from the type's own extensions,
  those whose files really have it) before the button is pressed, and which of them Redlines
  opens, since it opens only Markdown and text files: ".qmd files open in Example Editor. Their
  file type is shared with .mdx and .rmd files, which would open in Redlines too, though it opens
  only .rmd of them." The row says what became of each kind, and asks no more of macOS where the
  person said no to the first, or macOS refused it with an error. It refuses a copy that won't stay where it runs, as the command line's Install does
  (§6.3), and says what macOS did. Finder's Get Info changes the choice again.
  Preferences › General › Quick Look previews of Markdown files says whether the app's two
  extensions (§10), the preview and Finder's thumbnails, are on (#1872): the app reads what this
  user chose for each from `pluginkit -m`, which System Settings' switches write. While they aren't
  both on, **Turn On** turns them on as the switches do (`pluginkit -e use`, and `pluginkit -a`
  first for one macOS hasn't registered), and reads them again; where that didn't take, it opens
  System Settings and names the two switches in its words, "Redlines Quick Look" and "Redlines
  Thumbnails". Only the installed copy turns them on, the one directly in `/Applications` or in
  the home folder's Applications, where macOS registers the extensions by itself: a build
  (`src-tauri/target/…`), a download, a disk image or a translocated copy refuses and says so in
  the row and the setup's step, since `-a` of it would stand in for the installed app's extensions
  (§10, docs/releasing.md). Where `pluginkit` can't be asked (it failed, or took more than 10
  seconds), the row says it couldn't read them and offers no Turn On. **Open System Settings** opens the list of Quick Look extensions, where they can be
  turned off, and the row reads them again afterwards; a macOS that doesn't take the link there
  opens the page nearest to it. An extension nobody chose for counts as not on: the first install
  #1872 looked at (macOS 27) left both unchosen, and they had to be turned on. The line is drawn only where
  there is a preview to turn off: in the installed app (not run from the sources, nor from a disk
  image), on macOS 13.3 or later.
- **Crashes and recovery.** While a document has unsaved edits, its window keeps a copy of the text
  in the app's support folder (never next to the file), every few seconds and at each pause in
  typing; saving, or closing without saving, deletes it, and a window that opens the document after
  a crash puts the edits back and says so in a notification. An error in the page, the page's
  process ending, a panic, the last run's macOS crash report and a page that stops answering are
  written to a crash log in the app's log folder, and a gray notification offers Report…, a
  filled-in GitHub issue for the person to read and send (the build, the system, the trace and the
  document's shape, never its text, but for the lines around the refusals the person chooses to
  include, below), and Reveal Log; Help has both (Report a Problem…, Reveal Log).
  A build that isn't a release also keeps a dev log (`dev.log`, beside the crash log): a rolling line
  for each refusal, alert, error, agent run and keystroke that took over 100 ms, with secrets hidden.
  Write to Log… (Help, the bug button's menu at the foot of the sidebar, the palette, ⌥⇧⌘L) takes a
  note and screenshots (pasted, dropped, or the window's own) and writes a mark: a folder of its own
  under `entries/` beside the log, with the note, the pictures, the whole document as the window holds
  it, the caret and selection, the view, Track Changes, the text size and zoom, the window's size,
  the open sheets, notices and notifications, the agents' runs and the last 50 keys (by name, never
  the letters) and commands. Each refusal and each "Make edit?" question, with its answer, is an entry
  too: its words, the last keys and commands, Track Changes, the selection, the document's hash and
  the source of the blocks around it (up to about 2,000 characters each side) with their marks, and
  the ledger cut to those marks and their threads, with every person. A refusal is one whoever says
  it: the editor, or a command of a plugin (Format and Paragraph, Accept and Reject, the outline).
  A notice that refuses nothing is a line alone: the notice of an edit that was widened to keep the
  file and the document alike is a `note` line, and any other ("Copied the answer.") an `alert`
  line. A test opens that text with its ledger after it, puts the selection back and presses the key
  again: it rebuilds what a block and its marks decide (a question about someone's pending change, a
  refusal inside a mark), and not what depends on the rest of the document or the session (a
  reference or a footnote defined far away, the undo history, an earlier answer to the same
  question). The newest 500 entries are kept, 500 MB at most. A release build has no dev log, no
  Write to Log… and no such rows (`redlines_release`, as for the updater), but it keeps the refusal
  and "Make edit?" entries (#1562), on the Mac, in a folder of its own, `refusals/entries/` beside
  the crash log, so that its pruning never reaches the `dev/` of a test build on the same Mac: the
  newest 200, 16 MB at most, each with its words and the text around it with its marks and their
  ledger entries, and with no keys or commands, no line of the log, and no file name, length or
  hash of the document. Nothing sends them. Report a Problem asks, in a sheet like the alert's
  (Include, Leave Out, Cancel; Return leaves them out), whether to put the newest five in its
  report, and says how many of them the link has room for. Only if the person says Include are
  they read into it: the app gives the page just the words, Track Changes, the view and the text
  around the selection of each, and the report holds, after what failed, as many as fit the link,
  newest first, each with as many of the lines around it as fit. The report is a public GitHub
  issue, which the person reads in the issue form before sending it, and its last line says whether
  any of the document's text is in it.
- **Quitting never loses work.** However the app is asked to quit (the menu, the Dock, logging out)
  or to restart for an update, each window with unsaved edits comes forward in turn and asks whether
  to save them. Cancel stops there and keeps every window open. Closing the last window quits. A
  window opened for text (Ask's Open in New Window) can't be asked in its first moment, before its
  page has said what it holds: a quit or a restart is refused then, as a Cancel would be, with a
  notice to try again (§8.5).
- **The close button shows unsaved edits.** On the Mac, a window whose document has unsaved edits
  has a dot in its red close button, as every Mac document window does, and it goes when the
  document is saved, in every window of the document (`NSWindow.documentEdited`, set from what the
  window reports, `src-tauri/src/windows.rs`). Windows and Linux have no such dot.
- **A Save that fails says so in a sheet.** A Save the person asked for that couldn't write the
  file, or whose window couldn't get its session's leader to, shows a sheet of the window that
  says why in plain words (the disk is full, Redlines isn't allowed to write there, the folder is
  gone), with Save As… and OK, besides the card that stays as the record (#1443). Nothing saves
  on its own, so a failure missed would leave the edits at risk.
- **Back and Forward.** File › Back and Forward (⌃⌘← and ⌃⌘→, and in the command palette; no
  button on screen) step through the files this window has shown, as a browser steps through its
  pages (#1865, `apps/desktop/src/file-history.ts`). Each item names the file it goes to as the
  title bar names it, Back to “Plan.md”, in the menu and in the palette, and reads plain Back or
  Forward, gray and out of the palette, where there is nowhere to go (#2341); a name longer than
  40 characters loses its middle. The palette finds them by back, forward, previous, next and
  history. The page takes ⌃⌘← and ⌃⌘→ itself and runs the item (`installTextSystemKeys` in
  `apps/desktop/src/native-menu.ts`): the Mac's text system binds both keys to the text's writing
  direction, and a key left to it as well as to the menu bar is the likeliest cause of the alert
  sound Back played though it ran, unproven until heard in the built app. With nowhere to go the key
  does nothing. Preferences, Welcome and OpenClaw's setup take the two keys too, and do nothing with
  them (`apps/desktop/src/text-system-keys.ts`). The native menu's titles double every `&`, which the
  menu library would read as a mnemonic and drop (`menuText`); the palette shows the name as it is. Every file that takes the window is a step,
  whoever opened it: a click in the sidebar, an include's Open, Open Recent or a file given to an
  untouched window. A file opened from the middle of the history drops what was ahead. Going to a
  file brings back its caret and its scroll as it was left; a file opened anew starts at its top,
  with its caret at the start of its first block's text, past its `#`, `>`, `- ` or `- [ ] `, so
  that what is typed at once goes into that block (#2229; `openingCaret` in
  `packages/editor/src/blocks/opening-caret.ts`): in a table's first cell, at a code block's first
  line of code, at a callout's text under its `[!NOTE]` or `:::` head, in front of a picture; past
  the blocks that take no text, for the next block that does (#2257): front matter, a rule, HTML,
  display math, a definition, an empty fence; and at the file's start in Plain, which shows the
  file as it is. Opening parses no more of the file than its first blocks, and no more than 40,000
  characters of them, with no limit of time, so that where the caret opens depends on the file
  alone: a file that starts with blocks too long for that opens with the caret placed by its first
  line's markers (a fence's on its code's first line, a rule's at its start).
  Each row is gray where there is nowhere to go. A step asks about unsaved edits as a click in the
  sidebar does, and Cancel leaves the history where it was; while an agent's run is live in the
  window, the file opens in a new window instead, as from the sidebar. A file that is gone says so
  and is forgotten, so the next step goes past it. The history is the window's own and lasts as
  long as the window: a file opened in a new window starts that window's history, and Back there
  does nothing (it doesn't go to the window the file was opened from, which Window's own list
  does). A document with no file is no step: Back from it goes to the file it took the place of.
  The keys are not ⌥⌘← and ⌥⌘→, which are a table's Insert Column Left and Right, nor a browser's
  ⌘[ and ⌘], which are Outdent and Indent.
- **Select by steps.** ⌘A widens the selection a step at a time, from the caret or the selection
  there is (#2354, `packages/editor/src/select-steps.ts`). Each press takes the smallest thing in
  the document's structure that holds more than the selection: a heading's, a task's (without its
  box), a callout's (without its `[!NOTE]` line) or a code block's text,
  the paragraph, the list item, the item it is nested in, the list, the quote, the code block, the
  section under a heading, the larger section, and last the whole document. In a table the table's
  steps come first, as before (the cell's text, then the table), and the steps go on outward: the
  third press, which was the whole document, is now the section the table is in, when there is one. A
  step's edges never cut a change: they move outward past its markers, so a step selects whole
  changes, as a drag over them does, and typing over it with Track Changes on writes what typing
  over the same selection made by hand writes. ⇧⌘A selects the whole document at once. Edit ›
  Select More (⌘A) and Select All (⇧⌘A) are the app's own items, and both are in the command
  palette; in a text field (a comment box, a reply box, the find bar, a field of Preferences)
  either selects the field's text and keeps the focus there; with a button, a checkbox, a radio
  button or a list in front, outside the document, neither does anything (#2193). In a
  Plain-only file (text or code, not Markdown) ⌘A selects everything, as before.
- **File menu.** New, Open, Open Recent (the last ten files, which the Dock icon's menu lists too,
  #2369), Back and Forward, Save, Save As, Rename (the file name
  in the title bar becomes a field; so does a double-click on it), Move To… (to another folder,
  its pictures along, §5.10), Reveal in Finder, Close,
  Open .docx… (a Word or Google Docs file as a new, unsaved document, with its import report in a
  notification), Export to Word… (a save panel, then a notification, never a dialog, that says what Word can't hold; in the
  development page the file downloads), Print and Export as PDF, and Render with Quarto… for a
  Quarto file. The command line has `export-docx <file> [-o out.docx]` and `import-docx`, in a
  checkout (`pnpm redlines`) and in the program in the app, which loads the Word code only for those
  two (#1027). A printed page is the document as it reads now, set as a document: every
  pending insertion as plain text and every pending deletion left out (the Original, when the
  window shows that), with no change bar, comment, note or highlight, none of the window around
  it, and nothing of the YAML front matter. It is black on white in every theme, in the theme's own
  faces at 11 pt; links print as their words, underlined, with no address (the PDF keeps them live);
  images fit the page, tables and code wrap, headings stay with what follows, and rows and images
  are not split. Only a short list item or quote with no list in it is kept whole on a page, so that
  a long one breaks as a paragraph does and leaves no gap; blank blocks at the end print nothing,
  so the last page is the one with the last line; and ligatures are off, so that text copied or
  searched in the PDF reads as written. A `.qmd` or `.Rmd` prints with the drawing the editor gives
  it, not as the Markdown it would be without Quarto (#1484): a callout is a box with its title,
  open even where the editor folds it; columns stand side by side at their widths (one under the
  other where the page is narrow); no fence, heading id, image attribute or chip shows; a citation
  is printed from the bibliography the window read, "(Knuth 1984)", and a cross-reference is its
  target's name, "Figure 1"; `H~2~O` and `x^2^` are lowered and raised; an include line is the
  included file's text, as Quarto reads it; a table has its caption with its number; and the list of
  works cited stands where the editor draws it. It is drawn again as clean HTML (`documentHtml` of `@redlines/editor`, which Copy
  for Word and the Word export share) into a container that only paper shows, not printed from the
  editor, which draws only the lines in view. Export as PDF writes the same pages to a file chosen
  in a save panel, with no print dialog. Both give WebKit's print operation one page setup, the
  page's inch of margin in the print info as well as in the page, so that the dialog's preview shows
  each page as the PDF has it (#1598). Saving a
  document that has no file yet opens the Save dialog in the default folder for new documents
  (Preferences › General), when one is set and still there; otherwise where macOS last saved. Save
  As of a saved document starts in that document's own folder.
- **Find.** ⌘F opens a panel at the top right of the page that searches the text a reader sees,
  never the markers or the ledger. The Find box holds the count ("2 of 5", "No results", or
  "Invalid" for a regular expression that does not compile) and four toggles: Match Case, Whole
  Word, Regular Expression and Find in Selection; beside it are Previous, Next and Close. Every
  match is marked and the current one is stronger; typing goes to the first match from the caret,
  Return and ⇧Return step, and Esc closes the panel with the current match selected. While the
  Find box has the focus, ⌥⌘C, ⌥⌘W, ⌥⌘R and ⌥⌘L turn the four toggles on and off, and Tab goes to
  the Replace box (opening its row first) and ⇧Tab back. Every control has a hint with its name
  and key. Edit also holds Find Next (⌘G), Find Previous (⇧⌘G), Find and Replace (⌥⌘F) and Use
  Selection for Find (⌘E). A chevron at the start of the panel shows or hides the Replace row
  ("Show Replace" and "Hide Replace" for VoiceOver), keeping the find text and the current match;
  ⌥⌘F with the panel open shows the row and focuses its box. The Replace row has Replace (Return
  in its box) and Replace All; with Track Changes on a red pen in the box says so, and with a
  regular expression `$1` and `$&` in the replacement stand for the groups of the match.
  - *Seeding.* ⌘F with a selection: a short phrase (under 80 characters, inside one line, not a
    whole block) becomes the search term; a selection of more than one block, with a line break,
    of 80 characters or more, or a whole block limits Find to it instead (Find in Selection is on,
    the box says "Find in selection", the scope stays shaded, and Replace All stays inside it).
  - *Replacing.* Replacing is an edit like typing. Replace All is one step to undo (a toast at
    the corner offers Undo), and each match is a change of its own: with Track Changes on, N
    matches are N tracked changes, each with its own margin note, as if every one had been replaced
    by hand. With Track Changes on, text that is already in a tracked change is not matched. A
    picture embedded as a `data:` address (base64) is one thing, not the letters it is written
    in: no match is made in it or across it, so Replace All can't damage it (#1622). A
    replacement the editor refuses is left, and the panel says how many.
  - *Hook.* A later feature that hides text, such as a closed fold, opens it while its match is
    current through `currentMatchHandlers` (or `createFind`'s `onCurrentMatch`), which is called
    whenever a match becomes the current one.
- **Zoom and text size.** View › Zoom In (⌘=, or ⌘+), Zoom Out (⌘-) and Actual Size (⌘0) zoom
  everything Redlines draws in its windows, from 80% to 200%: the page and its notes, cards, bars,
  menus, notices, notifications, the sidebar and Preferences. The title bar keeps its place beside
  the window buttons, and its icons and name grow up to 150%; the menu bar, context menus and the
  system's dialogs keep the system's size. Text Zoom changes only the document's text and the
  notes and cards on it, and goes further at both ends, from 25% to 400%, so that the text can be
  made really big, or small enough for a long document's shape to fit on a screen: a pinch follows
  the fingers and keeps the line under the pointer in place, and Larger Text (⌃⌘=), Smaller Text
  (⌃⌘-) and Actual Text Size (⌃⌘0) step the sizes, which go on past the window zoom's 200% to 250%,
  300% and 400%, and below its 80% to 67%, 50%, 33% and 25%, and Preferences offers them all. The
  window zoom keeps its own range, since interface text stays at least 13 px. The notes and cards
  grow with the text above 100% and never go below their size at 100%; below 67% the rail is its
  dots at any width, as in a narrow window. Pictures, tables and math scale with the text. The text column grows with the text until it meets the margins, and only then do
  lines rewrap; at the largest sizes it is the window's width less the margins, long words, links
  and code wrap, a table scrolls in its own box when its cells can't fit, and the margin notes
  are dots that open on hover wherever the window is too narrow for them beside the column. Both are
  each window's own: a zoom changes only the window it is made in, and a window opened later starts
  at the last window zoom set anywhere, kept across launches, and its text at the Default text size
  of Preferences › Appearance, which no window's own text size changes and which changes no window
  that is open; neither reaches the file, a print, the clipboard or an export.
- **Preferences** (⌘,) is its own window with labeled tabs: General, Editor, Appearance, Agents
  and Shortcuts (§5.9). It has no window buttons: Escape closes it, as ⌘W does, unless a sheet, a
  menu or the Filter takes the key first (#2350). The rows of each pane are in groups under small headings:
  General has You (name and handle), Opening (what opens at launch, the default folder for new
  documents, whether the sidebar shows when a file opens, off at first, and whether it lists code
  and text files) and The app (automatic updates, the default app for Markdown and `.qmd` files, the Quick Look preview of
  Markdown files, installing the `redlines` command line, the Dock icon's rotation); Editor has
  Writing (spell check, smart quotes and dashes, closing brackets, the emoji list), Display
  (whether line breaks show their marks, §5.5, whether the word count shows, whether the toolbar is
  docked at the bottom), Images (where images are saved, §5.10) and Alerts (Ask Again in All
  Documents takes back every "Don't ask again" of §5.4); Appearance has Match System, Light or Dark, the theme and the Default
  text size new windows open at; Agents is §8.6. There is no search field until a key is typed: then a Filter
  appears over the rows, which shows the matching rows of every pane, each under the pane and
  section it is in ("Editor › Writing"), and Escape clears it. Preferences has no row for the
  window's own zoom (⌘+ and ⌘−, Larger Text and Smaller Text change one window), for Track Changes
  on new documents (a new document starts with it off, #702), or for the views. Changes apply at once.
- **Three icons.** Next to the window buttons, Show Sidebar shows and hides the sidebar, which
  holds the files and the chat (⌃⌘S, the Mac's Show Sidebar shortcut; View › Show Sidebar, and
  Hide Sidebar while it shows, #1892). One name for it everywhere: the hint, the menu, the command
  palette and VoiceOver say Sidebar, and its tabs say Files and Chat. A window starts with it
  closed, and its first file opens it only when Preferences › General › Opening say “Show the
  sidebar when a file opens”, which is off at first (#1891); the document a launch reopens shows it
  as it was left. A sidebar opened in an Untitled window stays open when a file comes to it. Someone
  who used the app before the setting gets it off too: new windows start without the sidebar, and
  only the reopened document shows it as they left it. At the right, View (a page that shows the view,
  §5.3) sets the view, and Review (a pen) holds Track Changes and Review Changes (§5.4, §5.6).
- **Icons without labels, explained on hover.** Hovering over Show Sidebar shows its name and shortcut.
  Hovering over View or Review opens its menu after a short pause, with each item's shortcut, and
  the arrow keys open it from the keyboard. A click on either does what is done most often: View
  switches between Clean and Redlines (from Plain, back to whichever of the two was shown last), and
  Review turns Track Changes on and off, as ⇧⌘E does. A click while the menu is open closes it and
  acts. Each icon's hint says what a click will do, with its key ("Show Redlines ⌥⌘2", "Turn off
  Track Changes ⇧⌘E"): the menu has the pointer's rest, so the hint shows when the keyboard brings
  the focus to the icon, and after a click on View, when the pointer stays (a click on the pen
  has its notice, §5.4). Escape takes a hint away wherever the focus is, and one hint shows at a
  time. The pen is named Track Changes and pressed (`aria-pressed`) while Track Changes is on; its
  menu is Review.
- **The outline button** (#1193). The first of the three icons at the right of the title bar, left
  of the eye, shows the outline as a window under the button, over the page (pressed while it
  shows). As the menus beside it do, the window shows when the pointer rests on the button, without
  taking the focus from the text, and goes soon after the pointer has left both (#1392), and on
  Esc. A click on the button changes nothing, and the window never moves (#1581). It lists every
  heading, goes to one on a click and then goes away, and goes away on a press elsewhere. The
  button has no hint, for resting on it is showing. A document with one heading has an outline; with
  none the button is dimmed and says why on hover ("The outline needs a heading."), and nothing
  else says it. Return and Space on the focused button show the outline for the keyboard, as View ›
  Show Outline does. It reaches the outline at every text size: the outline in the left margin has
  no room at the largest sizes, and the window does not depend on the margin.
  (It took the place of the wrench, which showed the toolbar docked: the toolbar is summoned as
  below, and Preferences keeps it docked.)
- **A toolbar, shown only when summoned** (#504). It is summoned two ways, and Preferences can keep
  it docked. ⇧⌘P (Show Toolbar, in the View menu) shows it at the caret and puts it away, with the
  keyboard in it. A right-click shows it
  at the pointer, where it takes the place of the system's context menu. Both open the same bar: on
  a change, a comment or a highlight, that place's review card (who, what, and Accept and Reject,
  Resolve and Reply, or Remove) is stacked above the bar in the same card, under the spelling rows;
  a click on a highlight opens its card alone, and ⇧⌘P at the caret or selection opens what a
  right-click there opens. The card is the place's at the caret, which is the selection's head
  (a right-click's is the point clicked), and the selection keeps its highlight while the bar is
  open. A right-click selects what it is on (#1576): the whole of a comment's, a highlight's, an
  insertion's, a format change's or a deletion's text, or of a misspelled word or a grammar
  mistake's stretch, and no word of it is highlighted besides; elsewhere the word under the
  pointer, as the Mac selects it; and inside a selection already made, that selection, which the
  bar and the card then act on. **Where more than one marks the place, the narrowest wins**: the
  innermost of nested marks, and a comment against a change too. A right-click on the words of a
  comment that stands over part of an insertion selects the comment's text and shows the
  comment's card; one on the insertion's other words selects the insertion's and shows its card;
  a highlight is what it is on only where no comment or change is. The card is of that same mark
  (a misspelled word inside a comment is the narrower, so it is what is selected, with its
  suggestions above the comment's card). A selection that holds the markers of other marks (a comment's text over an insertion) is like
  any other: Copy puts the newest text on the clipboard, without a marker, and Bold and Italic
  leave every mark where it was. With the keys, the card's first button is where the keyboard enters, and ← and → move
  along its row. A docked toolbar stays
  while you write, scroll, resize the window or click in the text (Esc, with the keyboard in
  it, gives the keyboard back to the text); one at the caret or the pointer goes away on a press
  elsewhere, a scroll, a resize or Esc, and one at the pointer also when you type. Preferences ›
  Editor › Show the toolbar at the bottom keeps it docked from the start, for those who want it
  always shown. Docked, it is centered under the text column, not the window, with the sidebar
  open or closed (#1896). Nothing else is drawn at the bottom
  of the window to summon it (the handle that was there is gone, decided on 2026-11-15). It is a
  small card in one row: **Ask · Comment | Insert · Format · [Paragraph] · [Table] · [Image] · Review · Edit**, a vertical line after
  Comment, its menus in the menu bar's order (#2358). Ask and Comment are buttons of their own (#1374), whose hints give their shortcuts (⌥⌘K, ⌥⌘M). Each name opens a menu on a click (hovering from one open menu to another switches menus),
  with a header, then one line for each item: icon, name and shortcut, with no descriptions.
  Related actions share a line (Accept | Reject). Insert holds Link…, Image…, Table, Code Block,
  Callout, Collapsible Section, Horizontal Rule and Citation…; Format holds Bold, Italic,
  Strikethrough, Code, Subscript, Superscript and Clear Formatting; Review holds Accept | Reject (the
  change at the selection), Review Changes and Highlight; Edit holds Cut, Copy and Paste.
  **Paragraph** (#506, #2358) is in the bar only where the selection holds a paragraph, a heading or
  a list item (anywhere in it, not only at its start; a code block or a table has none): Body, a
  line of six short buttons H1 to H6 (each one's hint gives its name and key), Quote, Bulleted List,
  Numbered List and Checklist, which make the selected blocks body text, a heading, a quote or one
  list of that kind, or turn the selected items into another kind, with Track Changes on and off,
  as the menu bar's Paragraph menu does (an item turned into another kind gets that kind's own
  marker, `- `, `1. ` or `- [ ] `, by design: a `* ` bullet comes back as `- `, and `10.` as `1.`,
  and the lines under it keep their place under its text, format §2.6, #2477); Check Item, Indent
  and Outdent show only where they can run. A conversion the block commands can't make (in a table
  cell; in Plain every command of the palette but Edit is grayed, §5.3) is
  grayed with their own hint. These grays are worked out ahead of time (#1842): 300 ms after
  typing stops, one block type at a time, and at once when a menu opens, the palette asks, or a
  key or click runs a command. Until then a type keeps the gray it last showed, so typing never
  waits on them, and a command run from a stale item still gets the format's real answer. Code is
  grayed, with the format's words, where the selection is a picture, a linked picture or an
  autolink and nothing else: it would show the Markdown in place of the picture or the link (#2083).
  The gray is read from the syntax tree, never from a write of the format, so a selection of a
  whole long file costs no more than its nodes (#2322). Over a link with text Code goes in the
  link's text, which reads as code and stays a link; text beside a whole picture or autolink takes
  the code, and the picture or the link is left as it is.
  Table (#552) is in the bar only with the caret in a
  table. Its header says where the caret is or what is selected ("Table · Row 2, column 2", "Row 3
  selected", "2 columns selected", "Whole table selected"). Its menu is two sides, Row and Column,
  with the same six actions in each, in lines of two (Insert Above | Insert Left, Insert Below |
  Insert Right, Move Up | Move Left, Move Down | Move Right, Select | Select, Delete | Delete), then
  Align column (Left | Center | Right, the caret's column checked) and Delete Table. With rows
  selected the Column side is dimmed, and with columns selected the Row side, each with its reason;
  with a caret both sides work on the caret's row and column (the header is row 1). Align column
  dims with the Column side, since it changes the columns the selection touches. The header row and the last column
  keep the Table menu's own refusals as dimmed items with their reasons; Merge is not offered.
  Image (#553) is in the bar only where an image is under the caret or in the selection. Its menu is
  Align (Left | Center | Right, the one the image is drawn with checked, which is Left for an image
  with no alignment (#1866); disabled on an image among words, with the reason; a picture that is all of a list item's or a quote's line, after its bullet, box or `>`, is on a line of its own and takes it, #2332), Size (Smaller | Bigger, a step of about 12% of its width, #2344) and
  Original Size, Edit in Preview, which opens the file in Preview and follows its saves (§5.10),
  and Crop… (#624, §5.10). With a picture selected (as a click selects it, the selection all of one
  picture), ⌘L, ⌘E and ⌘R align it, ⇧⌘. and ⇧⌘, (⌘> and ⌘<) make it a step bigger or smaller (its
  width as it is drawn, times or divided by 1.12, up to the column's width and down to 48 px, which
  still shows it; there they say so, and a drag of its handle goes narrower), and ⌘K crops it; each is the menu's command, tracked with Track Changes on. Without a
  selected picture these keys are what they were, the next binding's, and say nothing (#1884:
  `keyWhere`). Alt Text… has ⌃⌘A. Alt Text… (`image.altText`, Edit Image Alt Text… in the
  palette; the agents' plugin) opens a small bubble by the image: a field with the alt text it has, Cancel and
  Save, and, where an agent can see pictures, "Describe with <agent>" (the default agent, or the one in Ask's
  picker, by its display name). While the agent writes, the field and Save wait; its text then goes into the
  field with "Written by <agent>. Read it and change it before saving." Nothing is written to the file until
  Save, which writes it as any edit: tracked with Track Changes on (the image is atomic content, so a
  substitution of the image, §3.5.1 of the format), untracked off, and never refused. The item says "Added"
  once the image has alt text.
  How the agent sees the image, with the least permission: it is given the one picture through
  `view_image` (no argument, so no path to name), which the host read first (the app's
  `image_for_agent` reads only inside a folder its sidebars show or a picture's reach (#1557), only PNG, JPEG, GIF or WebP, at
  most 3.5 MB, so that it stays under a model's 5 MB in base64); and the request is at Only the document with only `view_image` and `status`, so the
  agent has no tool that reads the document and no file tool of its own, and no folder question
  is asked. Only an agent that can look at pictures is asked (Claude, which passes an MCP tool's
  image to the model): the default agent when it can, else another ready one that can, named in
  the button; with none, the button is grayed with the reason. Others (Codex, ACP agents) are not
  yet asked. The items are the editor's own commands
  (`image.align.*`, `image.size.*`, `image.edit`), so the toolbar's search and the shortcuts see the same; they
  exist where the host can open image files, and the menu is only there; the menu bar has them as
  Format › Image.
  An item that can't be used here is dimmed, and
  its hover hint (after the title bar's delay) says why, from the command's own reason. A menu
  opens on the side of the bar with room and scrolls when taller, never over the bar. A docked
  toolbar fades while you type and comes back when the pointer moves, and it leaves room under the
  text, so that the last lines can be scrolled clear of it. Its items are commands of the one
  registry (§5.9), so that it, the Format and Paragraph menus and the shortcuts never disagree
  about names, keys or whether an item is available; an item whose command isn't registered is
  left out, and so is a menu with no items. **The palette and the menu bar list the same commands,
  in the same menus and order** (#2358): Insert (Link…, Image…, Table, Code Block, Callout,
  Collapsible Section, Horizontal Rule, Citation…), Format (and its Image), Paragraph (Body, the
  headings, a line of H1 to H6 in the palette, Quote, the lists, Check Item, Indent and Outdent),
  Table, Review (Accept Change and Reject Change, Review Changes, Highlight; Add Comment and Ask…,
  the bar's own buttons) and Edit. The palette's menus are the one list, and the menu bar orders
  each menu's commands by it; `apps/desktop/src/menu-alignment.test.ts` fails when a command is in
  one and not the other, but for a short list of exceptions, each with its reason. Each line is
  named as its row in the menu bar, less a final "…" (Link… is the palette's Link: the bar's dots
  say a window or a question comes next, and a line runs at once from its name), and the test
  holds every name to it. Insert Table, in the Table menu, is Insert › Table's command again,
  named for its menu. The Paragraph
  menu shows where the selection holds a paragraph, an item or a heading; Check Item, Indent and
  Outdent only where they can run. The arrow keys move along the bar; ↓ or Return opens a
  menu, ↑ and ↓ move by line, ← and → move inside a shared line and, past its end, switch menus.
  Where an inserted block goes (#555), the same
  for Insert's Table, Code Block and Callout and for Horizontal Rule: in an empty paragraph
  it takes the paragraph's place; with the caret at the very start of a block (in front of a
  heading's text or an item's, too) it goes above that block; anywhere else it goes below the block,
  so that no sentence is split. With text selected, Callout and Code Block wrap the selected
  blocks (a code block takes their text) instead, as one step to undo; with Track Changes on the
  wrapped blocks are replaced by the wrapped text, so a reader sees the blocks as they were and as
  they are. A selection that holds a table, an image or the markers of changes is not wrapped: the
  block goes below, and nothing is refused. With Track Changes on, above a block that is no paragraph
  goes at the end of the block before it (the format can't write an insertion that ends in line
  breaks in front of a heading, a list or a quote), and below the first block of the document
  where there is none before. **Quote is one command** (#1882, `block.quote`, ⌥⌘Q): the Paragraph
  menu's Quote, the toolbar's and the search's. It puts the blocks of the selection (the
  block the caret is in) in a quote, and is checked where one quote holds all of the selection,
  which it then takes off them: one level, in a quote in a quote. **Quote levels** (#2388): in a
  quote's own block, Tab (and Paragraph › Indent, ⌘]) puts the blocks one level deeper, inside the
  innermost quote, and Shift-Tab (Outdent, ⌘[) takes the innermost level off, at the first level
  the quote, as Quote does; six levels at most, where Tab does nothing and says why, and Indent is
  grayed with the same words. In a list item Tab and Shift-Tab are the list's, inside a quote too:
  the item moves a list level, and the quote's level stays. With the whole of a list in a quote
  selected, Paragraph › Indent and Outdent change the quote's level of the list (Tab stays the
  list's). A selection from a quote into what follows it is no quote's: Tab does there what it did.
  On an alert's type line Tab says why it does nothing; in the alert's text it puts the text one
  level deeper under the type line. Code, math, HTML and a table in a quote keep their own Tab. In a
  quote inside a list item, Tab is the quote's, never the item's. From the second
  level on, Quote names the level ("Quote (Level 2)"). The blocks stay what they are
  (a heading, a list, a table, code), a list is parted around the items quoted, and nothing is
  grayed for what holds a block, nor in a table's cell, where it takes the table. On an empty
  paragraph it writes the quote's `> ` (`> Text`, its text selected, with Track Changes on). With
  Track Changes on, plain paragraphs are a change of kind each, as Paragraph › Quote wrote them
  (each a quote of its own, and what is on their text stays where it is); anything else is one
  change, drawn as a format change (the bar, a dotted underline, no text struck) with "Formatted:
  Quote" or "Formatted: Removed quote" on its card; where
  no tracked change can hold it (more than eight blocks at once), it asks to make it without
  tracking ([format §2.6](format.md#26-format-changes), "Quote levels"). A level deeper or taken
  off never puts a pending change into its old text: it is written around the change, or, where
  nothing can be, asks, naming whose change (#2423); with Track Changes off nothing asks. Backspace
  at the start of the text of a quote in a quote, with Track Changes on, makes the same change as Quote on that
  block: one level off, a format change with nothing struck (#2359), and each further press the
  next level, in a replacement of the author's around the change before it. Over another person's
  change or comment in what that change replaces (the whole inner quote, and the block above where
  their change ends at its edge), which it would hold in its old text, it writes the join it always
  did, so that their change stays theirs and live. Wherever Backspace at the start of an item's
  text or in a quote (in front of a heading's `#` in one too) would hold another person's mark or
  comment in the old text of the replacement it writes, wherever in the file that write reaches (the
  next item, the paragraph after the quote, #2451), it writes the replacement so that it ends before
  their mark, at the end of the block's line where their mark is further on, or starts after it,
  which keeps it live and theirs (#2413); where no such write reads alike, it asks to make the
  edit without tracking (#2405), and Make Edit makes the key's edit as Track Changes off would. In
  front of a heading's `#` on the first line of a quote or an item (on the file's first line too),
  or at the start of a paragraph in a quote (two quotes deep, or an item in a quote), with their
  change after it to the end of its top-level block (the rest of the quote or list, a tight next
  item, a list right under the quote, a separate quote after a blank line; not past a loose next
  item or a lazy line, where it asks), it writes the line's own replacement, from the line's start with the quote marks or the
  bullet in it, which ends before their change (#2496): nothing is asked.
  Esc closes the open menu, then a toolbar at the caret or the pointer. **Typing with the toolbar
  open is a search** (#550): the card turns into a search box and a list, in place of the bar's
  row, over every command that works at the caret and every app command and setting the host
  offers (Track Changes, Show Resolved Comments, Appearance, the views, Preferences…); a command that
  doesn't work here is left out. A line has an icon, the command's one name, the menu bar's (Link…,
  Bulleted List, Plain), its control or state, the menu it is in, in gray (Insert, Paragraph,
  View), and its shortcut in a column of its own; the menu's word and synonyms are searched too, so
  "insert link" finds Link… and "make quote" Quote. Matching is by whole word ("ordered list" finds Numbered List, never "unordered
  list"), every word of the query must match, and a word of the name ranks above a synonym ("todo"
  finds Checklist, "dark mode" Appearance, "h2o" Subscript, "picture" Image…). A setting is
  a live control in its line and the palette stays open: a switch, a choice (← and → change it) or a
  slider; Return flips a switch. ↑ and ↓ move among the lines, Return runs one (a command puts the
  toolbar away and gives the text the keyboard; a docked toolbar stays, with the bar back), and Esc
  gives the bar back. The last line is always "Ask about “…”". Changing a shortcut is in Preferences ›
  Shortcuts (§5.9); the other settings of Preferences come later. Paste is the Mac's own, as the Edit menu's (the app sends `paste:` to the window), so
  what a web page or Word put on the clipboard is converted to Markdown as ⌘V converts it (§5.10),
  and with Track Changes on it is the paster's insertion; where the app can't (a browser tab, or
  nothing on the clipboard to paste) it pastes the clipboard's plain text, as ⇧⌘V does, and says
  when there is none. In the menu bar, Add Comment, Ask…, Highlight, Accept Change and Reject Change are in Review,
  Link…, Image…, Table, Code Block, Callout, Collapsible Section, Horizontal Rule and Citation… in
  Insert (Table is also the first row of the Table menu, as Insert Table), and View
  has Show/Hide Word Count (#536). The toolbar replaces the selection toolbar of §5.12.
- **A right-click shows Redlines' own menu, or none: never WebKit's** (#1575). WebKit's menu
  (Reload, Look Up, Translate, Speech, Writing Tools) shows in no window of the app, but over the
  document's text with ⇧, which has Look Up, Services and Writing Tools. One place decides, for
  every window (`apps/desktop/src/ui/context-menu.ts`, installed by each): in the document's text,
  the toolbar (above); on a control that has actions of its own, a menu of them, drawn where the
  pointer is, in the look of the table handles' menu: your own comment's or reply's Edit and
  Delete, which are the ⋯'s, in a note and in the toolbar's card; an outline entry's Go to; where
  no toolbar answers (a page that embeds the editor), the table's corner handle's Clear Contents and
  Delete Table (the row and column handles have their own menus; in the app a table's handles open
  the toolbar's Table menu, #1883); in a text field (the find field, a comment's box, a field of Preferences), Cut,
  Copy, Paste and Select All, which work on the field's selection, Paste as ⌘V does, and, for a
  misspelled word in a field that spell checks (a comment's or reply's box), the guesses of the
  checker the document uses on top, in bold, with Ignore Spelling and Learn Spelling after them as
  the toolbar's spelling menu has them (#1627; "No Guesses Found" when there are none, and nothing
  where spell check is off in Preferences or the selection is more than one word; the menu waits
  for the checker for a moment, never longer); and anywhere else, none. A right-click on a control
  moves nothing: it selects no word under the pointer and takes no keyboard from the text. A plugin offers a menu of its own for a control with
  `offerContextMenu` (`@redlines/plugin-api/context-menu`) and draws none itself.
- **No number badges.** Counts appear where you look for them, such as "Change 3 of 17" on the
  review bar.
- **Outline.** In a document with a heading, a column of short lines stands in the left
  margin, one for each heading, longer for the higher levels, with the line of the section you are
  reading in ink as you scroll. Where the page can go no further, so that the last headings can't
  reach the top, it is the last one in view, and a heading you clicked stays the one you are
  reading until the page moves from its end. Hovering over it opens it, with a short animation,
  into a list of the headings' text with the section you are reading in view, and moving the pointer
  away closes it; a click on a heading goes to it, the caret on its line and the line at the top of
  the page. It stands in the pane the text scrolls in, so it moves with the file sidebar, takes no
  click but its own (the margin beside it holds the change bars), and shows its lines only where the
  margin has room for them beside the bars; where it has none, View › Show Outline (⌃⌘O) opens the
  list, and says so when there is no heading. The list is a navigation landmark of
  buttons for VoiceOver: ⌃⌘O puts the focus on the heading you are reading, the arrows move between
  headings, Return goes to one and Escape gives the focus back to the text. Headings read as the
  text does with every pending change accepted, in every view: a heading deleted whole isn't listed,
  Redlines included, where its card is. It doesn't print.
- **Details on hover.** The times and other details of changes and comments appear when you hover
  over or select them, not at rest.
- **The Mac comes first.** On Windows and Linux the alpha keeps the platform's own title bar and
  menu bar, with the three icons at the top of the page.
- **An icon that changes.** Redlines is installed with a red caret on warm paper as its icon, the
  mark that says where text goes. While it runs, its Dock icon shows another mark of the same
  family (a change bar, a margin bracket, a delete mark, a red line, or the caret with an
  insertion above it), a different one at each launch. Turning off Redlines › Preferences › General
  › Rotate the Dock Icon keeps the caret. About Redlines is a small window of the app's own, as
  Preferences is, on every system: the icon, the name, the version and build, and the copyright,
  as the system's panel has them. It opens once, and Esc and ⌘W close it. A click on its icon
  changes it to the next mark of the family, the old mark fading out and the new one coming in from
  below, with no line drawn across either, in about half a second (a plain crossfade under
  Reduce Motion); nothing says so, and the Dock icon follows the mark until the next launch. Its
  Acknowledgements link opens the notices of the software and word lists the app includes, which
  their licenses ask to be shown, in a window of the app that shows them as a Markdown document: a
  heading for each package, with its license and its kind, and its license text word for word. It lists every
  third-party package the app ships: the npm packages of the page and of the Quick Look preview (the fonts
  among them), and the Rust crates of the app and of its command line, then the works that are no package.
  `apps/desktop/scripts/make-notices.ts` writes the file from the packages (`--write`), CI's desktop job
  fails when it is not what they make (`--check`), and `src/notices.node.test.ts` fails when a shipped
  package has no notice (#1656). The window is a
  document window that is read-only: the person reads, selects, finds and copies, and no key,
  command or paste edits it (each says why), and "Read only" stands beside its name. It has no file
  and nothing unsaved, so closing it asks nothing; Save As… writes a copy, which is an ordinary
  document. It opens once (#1597).
- **Updates never interrupt.** The app checks for a new release soon after it starts and every few
  hours, and downloads it in the background, once however many windows are open; offline, it says
  nothing and tries again later. The app holds the download, not a window, so closing a window loses
  nothing, and a window opened later shows that the update is ready. When it is, a small card in the
  lower-right corner of each window offers Restart to update, which reopens the documents in the new
  version, or Later, which puts the card away in every window. There is no dialog. An install over
  the app, from its disk image or a copy dragged in, does the same: the first launch of another
  build opens the files that were open when the old one quit, the front one in front (#2372). Redlines ›
  Check for Updates… checks at once, and Redlines › Preferences › General › Check for updates
  automatically turns the checks off. The version and build are in About Redlines, and nowhere else
  in the window.

How it works:

- **One Markdown string is the model,** and positions are offsets into it. Syntax characters stay
  in the text and are hidden by decorations unless the caret is inside their element.
- **Blocks are structure:** the person writes paragraphs, headings, items and quotes, and the
  editor writes the blank lines Markdown needs between them and never shows them (§5.14).
- **CodeMirror 6 is the base,** with the conditions in the [editor research](research/editor.md).
  Tables, scrolling, input methods, the caret and each platform's keyboard conventions need
  deliberate work on top of it. A prototype tested on long documents and real input settles it.
- **Search, word count and spellcheck** run over the visible text, never over markers or the
  ledger, nor over the base64 of a picture embedded as a `data:` address (#1622).

### 5.2 Markdown coverage

Redlines covers everything in the Markdown Guide's
[basic syntax](https://www.markdownguide.org/basic-syntax/) and
[extended syntax](https://www.markdownguide.org/extended-syntax/), written in the file's dialect
([format §9.1](format.md#91-file-types-and-dialects)), and these from its
[hacks page](https://www.markdownguide.org/hacks/):

- **Admonitions:** GitHub alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and
  `[!CAUTION]`), shown as boxes with an icon and the type's name as a title, whose menu changes the
  type. The box is drawn for a quote at the left edge whose first line is the type (GitHub reads none in a list item or another quote); a title and a
  fold mark after the type (`> [!info]- A title`) are read, kept as written, and shown with it, and
  a type that GitHub doesn't have is offered in the menu only where the file has it already. The
  title's menu and Paragraph › Alert, which writes a new alert with its body selected, are the ways
  to make one. Changing the type is a block format change ([format §2.6](format.md#26-format-changes),
  "Alerts"): in Redlines the title is in the author's color until it is decided. The source shows
  while the caret is in the title line. Two alerts one blank line apart are two boxes with the space
  between blocks between them, outside the tint. Quarto callouts in `.qmd` and `.Rmd` are drawn in
  the same box, with their type and title, in a list item too, at any depth, under the item's text
  (a fence is read as pandoc reads it, indented by up to three columns past the text of the item it
  is in, #1538, #1550), and in a block quote, at any depth and in a quote in a list item: the box
  starts at the quote's text, its bar beside it, as pandoc reads a div in a quote (#1530); Quick
  Look draws a `.callout-*` div as a quiet labelled box and any other div as its text.
- **Quarto's columns:** a `.columns` div that holds `.column` divs is drawn as Quarto renders it,
  the columns side by side at their widths (`width="40%"`), or sharing what is left evenly where
  none is given, each drawn as the rest of the document is (paragraphs, lists, pictures, math,
  references, tracked changes and their bars, comments and their cards), in a read-only reading
  view of its own (#1357). Where the window is too narrow for every column to keep 200 px, they
  stack, all of them at once (Quarto's HTML keeps them side by side). A press in a column is the
  document's, as on text: a click puts the caret where it is, a double-click selects the word, a
  triple-click the line, a drag what it passes, Shift extends, and a right-click's menu acts there.
  Nothing moves while the button is down: the div opens to its source when it comes up (a click
  waits a moment for a second), its fences as small gray chips and the columns one under the other,
  for editing, and it is drawn again when the caret leaves. While it is open, each column is
  outlined faintly, from its fence to its last line, with its width on the top edge ("30%": the share
  it gets in the drawing, whether the document gives it or it takes what the others leave), so that
  where each starts and ends, and how wide it is drawn, can be told (#1583); the outlines are a
  layer under the text, and each fence has a little room above it. Up and Down step into it from the line
  above or below; Select All leaves it drawn. A click on a column's change bar switches the look, as
  a bar elsewhere does. Any
  other div is a chip for its opening fence and its text. A columns div whose fence a change or a
  comment reaches (a whole div inserted or deleted, a mark from one column into the next) stays
  open, so that the change shows where it is. Drawing never changes the file.
- **Quarto's includes:** a line that holds only `{{< include _part.qmd >}}` is drawn in place, as
  Quarto reads it (the included file's text pasted in), and as the rest of the document is drawn:
  callouts, math, references, citations, and the included file's own tracked changes and comments,
  from its own ledger, in a read-only reading view (#1358). It is marked lightly: a thin rule in the
  margin, the file's name above it in the interface's small size, and Open, a light gray pill (the
  chips' ground, darker under the pointer): a click opens the file here, a ⇧-click (⇧-Return from
  the keyboard) in a window of its own, and resting on it says both in the app's hint (#1587); a
  file that can't be read says "not found". The document's references reach the include's targets and the include's
  reach the document's, numbered together as Quarto numbers them, and the outline lists the
  include's headings at its place (a click there scrolls to it and leaves the caret). An include of
  an include is drawn too, a few deep. The included file is read again when the window comes back
  to the front, and drawn again if it changed. It is read-only in place: a click gives it the focus,
  and typing in it says it is a file of its own and offers Open; the arrows and Escape go back to
  the text. The source shows while the caret is on the line. Editing in place is a later step.
- **Image size:** while the pointer is over an image or it is selected, a handle on its right edge,
  standing just outside it (inside it, where the image is as wide as the column), resizes it, with
  its aspect kept; a centered image has one on each edge, and one at the right has it on its left:
  an image has no handle on the edge it is anchored to (#798, #1866); the image follows the pointer
  as it is dragged, and
  one Undo takes the size back. A picture on a line of its own has the table's corner handle at its
  top left, its 24 px reach ending at its corner (#1883): a click selects the picture, and a drag
  from it moves the picture's line as a table moves, with the line between blocks, one step to undo
  and a tracked move with Track Changes on. A right-click on a picture or on any of its handles
  selects it and opens the toolbar at the pointer with the Image menu down, as a right-click on a
  table's handle opens the Table menu. A large image fits the text column and a small one keeps its own
  size (it is never scaled up unless it is dragged larger). Its box is known before it is drawn: the
  app reads every local image's size from its file's header when the document opens, before an
  added image's link is written, and when a typed path pauses, so a picture never appears flat and
  then grows, and keeps its shape at every width and zoom (#1367); a picture on a line of its own has
  only the space between blocks above it, so that in a column it lines up with the text beside it
  (#1552); the page counts a picture's line at
  the picture's height before it is drawn, so it doesn't grow, nor the scrollbar jump, as pictures come
  into view (#1431), as the page counts the space above every block before it is drawn (#1502). The
  lines not drawn are counted from a plain line of text, never from a short line of the document,
  which may hold the space above its block, and a table's row, and the block under the table,
  measure the same whether the table is drawn whole or in part (the room under a table is counted as
  a block of its own, and the space between a table and a table under it is room above the second
  one's first row), so the page keeps its length and the view its place while it is scrolled
  (#1875). The page is as long when the document opens as once every line has been drawn (#1972).
  While the page is scrolled, the line held still as the counted heights are corrected is the first
  line drawn in the frame before, wherever it is in the window, and not the line at the window's
  top, which a fast scroll may not have drawn: the text then moves no further than the wheel turns,
  at every text size (#1875, #1972). It is the third patch of an internal of CodeMirror's, after
  `heightForLine` and `HeightMapText.replace`: `ViewState.prototype.scrollAnchorAt`
  (`packages/editor/src/scroll-anchor.ts`), at the version of `@codemirror/view` the lockfile pins.
  It costs one comparison each time the view measures after a scroll. Where an update changes that
  function, CodeMirror's own anchor stays, and the first test of `scroll-anchor.test.ts` fails.
  A line not drawn is counted at the rows it is expected to fill in the column, not in the page's
  padding. A list item's lines and a quote's are counted in the narrower width past their marker or
  rule, and a formula of its own in lines of the text. Each row of a table is counted at the lines
  its cells' words will wrap to in the columns' widths, with its code in the code's font. Each row
  counts for itself, so a row drawn changes the page only by what it alone was counted short. A
  picture the editor draws again, because its line changed (a selection across blocks makes it a
  whole block, and its band is drawn in the same frame) or the window moved, keeps the image it
  has: the image is handed to the picture that replaces it before the page is painted, so that a
  selection scrolled past pictures never shows one as an empty box or at another size (#1573). The
  size is stored as `<img width>`
  (`{width=300px}` after the image in a pandoc file, `.qmd` and `.Rmd`): the first size turns `![alt](src)` into the tag,
  and the image's own size, which a drag to it also gives, turns it back. An image alone on its
  line stands at the left, as GitHub, Word and Quick Look draw one that has no alignment, and so it
  does in the editor, in print and PDF, in the Word export and a copy, in the Quick Look preview and
  in the website's editor (#1866); centered and at the right are the tag's `align`
  (`align="center"`, `align="right"`), which each of those draws too, as it draws an image in a
  centered paragraph (`<p align="center">`). A figure of a Quarto file keeps Quarto's centering,
  with its caption. A new size is tracked as a substitution of the whole image
  ([format §3.5.1](format.md#351-image-size-and-alignment)). The menu's Smaller, Bigger,
  Original size and the alignments are commands of the editor (`image.size.*`, `image.align.*`),
  which the toolbar's Image menu draws.
- **Image captions:** Quarto and bookdown figures with numbering and cross-references, and an HTML
  figure in `.md`. Word export writes real caption and cross-reference fields. In a `.qmd` or
  `.Rmd` file the editor draws a figure's caption (#1585): an image with an id of its own that starts
  `fig-`, alone on its line (`![A pencil sketch](sketch.png){#fig-sketch}`), is drawn with its caption
  under it, "Figure 1: A pencil sketch", centered under the picture, in the style of a table's caption
  and numbered as Quarto numbers figures, as the references to it print (an include's figures among
  them; a second figure with the same id is drawn without the label, as the reference reads the
  first). The words are the image's alt text, which stays text in the line: the caret goes in them
  and typing edits them where they are, with the picture still drawn (with Track Changes on, one
  change of the whole image, as format §3.1 rule 8 has it). The emphasis, code, links and math in a
  caption, a figure's and a table's, are drawn as a paragraph's are, and their marks show only where
  the caret is in the element (#1626). The rest of the syntax is hidden. The
  attributes after it are a chip in the grays of a heading's (#1586): the figure's id
  (`#fig-sketch`, the other attributes, `width=60%`, being in its source), and a press on it opens
  just the braces, `{#fig-sketch width=60%}`, as source at the body's size, with the picture and the
  caption still drawn; a caret in the braces or beside them keeps them open. A picture on a line of
  its own that has attributes and no `fig-` id has no caption, and the chip says its id or else its
  first attribute (`.lightbox`) under it, opening the same way. Backspace and Delete at the edge of
  the picture (or of a figure's `](sketch.png)`) select the whole picture instead of taking a piece
  of its syntax. A figure with no words is its label alone. An image with no attributes, one in a
  line of text or in a table cell, and every image in a `.md` file are drawn as before.
- **Quarto outputs, read-only under each chunk** (#1174): Redlines never runs code, and a reviewer
  still sees what a reader sees, from what Quarto left with the document. For a `.qmd`, beside the
  document and in the folders above it up to the project's, it looks, in this order, for the
  project's freeze file (`_freeze/<path of the document from the project's folder, with no
  extension>/execute-results/<format>.json`, whose `result.markdown` is the executed document as
  pandoc Markdown and whose `hash` is the MD5 of the file that was run), the Markdown file that
  `keep-md` leaves (`<name>.md`) and the notebook that `keep-ipynb` leaves (`<name>.ipynb`), through
  the same reader as the includes, so only inside the project the window may read. The first
  file that reads and is Quarto's is the one used; a file whose format is not understood is
  no file, since Quarto's own formats are not promised to stay.
  - **Matching.** The executable chunks of the document (a fence whose info is an engine in braces:
    `{r}`, `{python}`, `{julia}`; not `{ojs}`, `{mermaid}` or `{dot}`, nor a plain code block) are
    paired in order with the cells of the file, by the chunk's label (`#| label:`) or else by its
    code text with the `#|` lines and trailing blanks left out. A cell is given to one chunk only.
    A chunk with no match, such as one edited since it ran or one never run, has no output drawn.
  - **Drawn.** Under the chunk's closing fence, a block set apart by a rule at its left, in the grays
    of the page: a small label, "Output from the last run", and the output as the file has it: text
    in a code block, a table as a table, a figure as a picture (a freeze file's pictures are in
    `_freeze/<document>/figure-<format>/`, which the picture's `<name>_files/` path is mapped to;
    a notebook's are in the cell). It cannot be edited, is not a part of the file and is never
    saved, copied as text of the document or exported: Word export draws the chunk, as before.
    HTML widgets and anything but Markdown, text and pictures are left out.
  - **Stale, for each chunk.** An output is stale when its chunk's code is not the code of the saved
    cell it came from, compared with the `#|` lines and trailing blanks left out: the label then
    says "Output from the last run, stale" (its hint: the chunk's code has changed since it ran), in
    the page's italic gray. Every other output says "Output from the last run". It is the chunk's own
    code that decides, not the document's: Redlines' marks and comments live in the file, so a
    comment or a tracked change anywhere would change the file's hash and make every output stale.
    A chunk matched by its code is the same code by definition; only a chunk matched by its label and
    edited since can be stale (a chunk with no label whose code changed has no match, and no output).
    A freeze file's `hash` is not compared; it is read and kept as a note.
  - **Nothing.** No file, no match, a file that can't be read, a Markdown file (`.md`), or the Plain
    view: nothing is drawn, no message, and no space is kept.
  - **Read again** when the window is looked at again (a render that happened meanwhile shows up),
    not on each keystroke.
  - Not done: reading the rendered HTML, Word or PDF of a document, `<name>_files/` of a live render
    and `.quarto/` (the research found nothing documented to rely on); showing outputs in the
    included files.
- **Heading attributes:** in `.qmd` and `.Rmd`, the `{#sec-intro}` after a heading's text is a small gray chip
  (the interface's small size, never the heading's), with its source shown while the caret is in it.
  Opened, the source is the size of the body, as a column chip's source is (its fence line is a line
  of the body), never the heading's and no longer the chip's small size (#1582); so is the source of
  a table caption's and a picture's attributes, whose words keep their own size.
  A click on a drawn piece of source (this chip, a div's chip, a typeset formula) puts the caret at
  the start of the source's own text (inside the braces, after the fence's colons, after the
  dollars), which then shows; a drag from it selects from there (#1356).
- **Symbols:** HTML entities, shown as the character, with a symbol palette and `&` autocomplete.
- **Emoji:** the character itself in every file type, because shortcodes don't render in pandoc,
  Quarto or VS Code. Typing `:` and two letters lists the emoji whose names (gemoji's, GitHub's
  list) start with them under the caret; Return or Tab writes the character, ↑ and ↓ move and Esc
  puts the list away. It stays out of the way of `10:30` and `Note:` (it opens only for a colon that
  has no letter, digit or colon before it, and two characters of a name after it, one of them a
  letter), of code, front matter and Plain, and Redlines ›
  Preferences › Editor › Suggest emoji after a colon turns it off; macOS's own picker (fn-E) is
  not touched. A shortcode that a file already has (`:tent:`) is kept as written and drawn as its
  emoji in every view but Plain, as an entity is drawn as its character, and shows as written while
  the caret is on it; one that a letter, a digit or punctuation is before (`a:tent:`, `(:tent:`) is text, as GitHub shows
  it. An emoji and a shortcode are one character for a change: no marker parts either
  ([format §3.1](format.md#31-inside-a-line)).
- **Table cells** with line breaks (Return writes `<br>`, §5.8) and lists written as HTML, drawn as
  lists (#1900; §5.8, "What a cell can hold").
- **Blocks in a list item** (#1538, #1551): a code block, a quote or a Quarto callout in a list item
  stands under the item's text, at any depth, its box (a quote's bar) starting where the text does
  rather than at the column's edge, as it is drawn outside a list. What is indented in the code is
  its own, inside the box, and a wrapped line returns to the box's padding. An alert in a list item
  is a plain quote that starts with `[!NOTE]`: GitHub reads an alert only at the left edge, and so
  does Redlines.
- **Blocks in a quote** (#1904): a block in a quote is drawn as it is outside one, inside the
  quote's bar, at any depth. Code is its box with none of the quote's `>` in it (they show where
  the caret is, as on the quote's other lines), a quote in a quote has a bar of its own beside the
  outer one, and an HTML block is drawn (in a list item too). A list item in a quote hangs as it
  does outside one (#2505): its marker, its text, its later paragraphs and a picture of its own line
  up after the quote's bar; code and a quote in such an item stay at the quote's text. The quote's bar goes on through the
  space between two of its blocks, and starts and stops at the space around the quote. An HTML
  block in a quote ends at the quote's blank line, as CommonMark ends it, so a picture or a quote
  after it is drawn as itself. So are its changes: a block deleted or replaced whole in a quote is
  drawn in the quote, struck, beside its bars, with none of the quote's `>`, and an HTML block's
  source, open, is a box inside the bars. A table in a quote stays source (§5.8).
- **Subscript and superscript:** the tags `<sub>` and `<sup>`, in every file type, drawn smaller and
  lowered or raised with the tags hidden unless the caret is in them, like any inline format. They
  are in the Format menu and the toolbar's Format menu (§5.1), and are tracked as format changes (`+sub`, `+sup`). They are the first of a short list of inline HTML tags that the editor
  renders as formats; any other tag shows as written. pandoc's `~x~` and `^x^` in a `.qmd` or
  `.Rmd` file are kept byte for byte and shown as written.

Math, Mermaid diagrams, footnotes, task lists and `<details>` are covered too.

**HTML as GitHub draws it** (#686). What Redlines shows in Clean is as close as possible to what
GitHub renders: GFM, GFM's escaped tags, and GitHub's list of allowed HTML. The aim is a standard,
not perfection. The list (elements, attributes and protocols, from html-pipeline's
`SanitizationFilter`) is one module, `github-html.ts` in `@redlines/format`, which Quick Look can
share, and a check in development (micromark and GFM, then a sanitizer with the same list, over
README-style snippets) holds the editor to it.

- **Two deliberate exceptions.** Nothing in the file is invisible: an element GitHub drops that has
  no text (video, audio, svg, input, button, embed) shows as a small muted chip. Editing aids, such
  as folding and opening a block's source, are view state and never written.
- **Quick Look** (#691) draws the same list from tokens, since its JavaScriptCore has no DOM: the
  source is never passed through, an attribute is kept only if GitHub keeps it and a static page
  can use it (never `id`, `name`, `style`, `class`, `srcset` or a handler), and a remote image is
  its alt text. `<details>` is WebKit's own, closed unless the file says `open` (ruling: a static
  preview shows what GitHub shows at rest, and WebKit opens it on a click without script).
- **Inline tags** (`b`, `strong`, `i`, `em`, `code`, `tt`, `kbd`, `samp`, `var`, `s`, `strike`,
  `del`, `ins`, `sub`, `sup`, `mark`, `small`, `abbr`, `dfn`, `cite`, `q`, `time`, `span`, `bdo`,
  `ruby`, `a`): the text is wrapped in the real element, with its tags hidden as `<sub>` and
  `<sup>` are, and edited in place. `ins`, `del` and `s` use the text's ink, never an author's
  color; `mark` uses GitHub's yellow; `title` shows as an app hint. Removing a pair is a format
  change (`-html=TAG`, format §2.6). `<br>` is a line break everywhere and `<wbr>` is invisible,
  each one caret step. Shift-Return stays Markdown's hard break; `<br>` is written only in table
  cells.
- **The nine tags GFM escapes** (script, style, iframe, title, textarea, xmp, noembed, noframes,
  plaintext) show as text. `<u>`, `font`, `center` and other unknown tags drop their tags and keep
  their text. Underline has no command.
- **Containers** (`details`, `summary`, `div`, `blockquote`) hold Markdown, with the tag lines
  hidden. **HTML blocks** with no Markdown twin are drawn as GitHub draws them, with their source
  on demand. **HTML with an exact Markdown twin** is edited as Markdown, and converted only when
  the conversion is exact. These come after the inline tags, in the order of #686.
- **Markdown twins** (#690). An HTML heading (`<h1>` to `<h6>`, no attributes, one line) is drawn as
  a heading with its tags hidden, edited in place, and listed in the outline. A blockquote, a simple
  list, a simple table, an `<hr>` and a `pre` with code are edited as the HTML they are. A command
  that changes structure (a heading level, Body, Quote, a list type, Indent and Tab, the Table
  menu) first converts the block to its twin, as one change, only when the conversion is exact
  (`docs/format.md` §3.15): with Track Changes on it is a substitution of the whole block whose
  margin card says "Converted the `<h2>` heading to Markdown", with it off the block is replaced.
  Where the HTML has no exact twin (a heading with an attribute, a table with a span or a caption,
  Markdown in the text) the command is disabled and its hint says why; nothing is refused after
  the fact.
- **`<details>` and `<div align>` as containers** (#688). A container is an opening tag line (with
  the `<summary>` line under it, for a `details`) and a closing tag line, each a block of its own
  with blank lines around it, at the top of the document, as GitHub needs to read the Markdown
  between them; a tag with other text in its block is an HTML block with no Markdown inside (a later
  phase). The tag lines are hidden, the Markdown inside is ordinary blocks (tracked edits and all),
  and while the caret is in an open container a faint bracket stands in the margin. The summary is
  one line, drawn bold with a triangle; a `details` with none shows "Details". A `<div>` hides its
  tags and aligns what is inside (`align`); a `details` with no closing tag folds to the end of the
  text, as on GitHub. Folding is view state and never written: closed unless the file says `open`,
  nothing remembered, the triangle or ⌥⌘↓ and ⌥⌘↑ on the summary line toggle it, and Down on a
  closed summary steps over the content. A section is open for as long as the caret, or a Find or
  Review match, is in it, and closes again when that moves out. A closed section with pending
  changes shows a bar and their count on its summary line, so changes never hide. Backspace and
  Delete never join a paragraph into a tag line, nor the summary's line break away. Insert ›
  Collapsible Section writes the structure (open, with the summary's text selected), and wraps a
  selection of blocks with two insertions.
- **HTML blocks drawn rendered** (#689). An HTML block that opens with a tag GitHub keeps
  and has no Markdown twin (a `<p align>`, a table with spans or a caption or no header row, a
  figure, a `<dl>`, an `<h1 align>`), at the top level or in a quote or a list item (#1904, from
  its text without their marks), is drawn as GitHub draws it, with no frame at rest; on hover
  it has an outline and an "HTML" label. A click selects it, the arrows step onto it and over it,
  and Return, a double-click or the label open its source in place, in a code box headed "HTML
  source" with a Done button; the caret leaving it, Escape or Done draws it again. A source over
  60 lines opens in Plain at that spot. The source also shows, with no one asking, while the caret
  or an end of a selection is inside the block, while the current match of Find is in it, and while
  a pending change touches it (a change is seen and decided in its text, never drawn away). Edits
  in the source are ordinary edits, tracked or not, written by the same rules as any text; none is
  refused. An image in a rendered block is drawn when it is a local one, through the host's resolver, at its numeric `width` and `height`; a `<picture>` draws the `<source>` that matches the window's appearance (`prefers-color-scheme`), else its `<img>`. Any other image is a small box with its alt text: nothing remote is loaded.
- **Security.** The source is never inserted as HTML. Allowed nodes and attributes are rebuilt from
  WebKit's DOMParser, nothing runs, and links and sources use GitHub's protocols only (`http`,
  `https`, `mailto` and relative addresses). Not done: `style`, `class`, microdata and in-page `id`
  anchors.
- **Next, by the same rules:** HTML in table cells. An HTML list in a pipe table's cell is drawn as
  a list, its tags hidden and its items edited in place (#1900), and exported to Word one line per
  item, after its bullet or number (#2147); an HTML table whose cells hold
  Markdown between blank lines is drawn as one table, its closing tags never shown as text (#1902).
  The inline tags are checked in WebKit by `journeys/tests/html-inline.spec.ts` (#687).

**Links** are drawn underlined and stay text to edit: a click places the caret. ⌘-click opens the
address in the default browser (Ctrl-click off a Mac), and a pointer at rest on a link shows its
address in a hint after the pause that the title bar's hints make; with ⌘ held, the pointer over a
link is a pointer. Only `http`, `https` and `mailto` addresses open, and `www.` ones (opened over `https`, as a copy writes
them) and emails written as autolinks (opened as `mailto:`; in `[x](logo@2x.png)` it is a relative link), which GitHub's autolinks read as the web's and the mail's; a
space in the path of a `<...>` destination opens as `%20`, and an image that is a link's text opens it too: the limit of a copy, which turns `javascript:` and its kin into plain
text, so that a link in a document, or in an agent's suggestion, never runs anything. The app checks
the address again before it runs the system's opener, and the website's demos open a new tab. A
link that doesn't open is left to the editor like any text, with no hint. A link that wraps over two lines is one link to the hint: moving the pointer from one half to the other goes on with its pause and its hint. The hint doesn't show while another tooltip does, as a change's card over a link in the full markup. A relative link to
another document doesn't open yet.

### 5.3 Views: Clean, Redlines, Plain

The View menu, under the View button at the top right (§5.1), sets how the document is shown. The
button is a small page that shows the view it is in: a page with lines of text for Clean, the same
page with a red bar in its left margin, like the change bars, for Redlines (in either look), and the
page with a monospace # for Plain. Red shows there only as that state (besides the pen). A click on
it switches between Clean and Redlines, and from Plain goes back to whichever of the two was shown
last; Plain is for the menu, below a separator. The icon changing is the sign that the click did
something, though Clean and Redlines look alike in a document without redlines.

**A text or code file** (format §9.1) has Plain alone. Clean and Redlines are disabled in the menu
and on ⌥⌘1 and ⌥⌘2, with "Only Markdown files have Clean and Redlines views." as their hint;
Track Changes and Review Changes are disabled too ("Only Markdown files have Track Changes and
review."), and so is every command that makes or reads Markdown, marks or comments (Format,
Paragraph, Table, Image, Add Comment, Highlight, Ask), each with its reason, while Edit, find and
replace and the outline stay. The text shows in the monospace Plain view, colored for its language
by the same style as a code block (`codeFileHighlight`), or not colored for `.txt`, `.log` and
`.csv` or past 2 MB. Typing is plain editing that Undo covers, and saving writes the text as it is:
no ledger, and no view or tracking recorded. An agent reads and writes the file as text, and the
`redlines` command line refuses to mark it.

- **Clean** (⌥⌘1): the document as it reads with every pending change accepted, without markup
  (Word's No Markup). The Mac's Quick Look preview of a Markdown file is this view (§10).
- **Redlines** (⌥⌘2): the document with its tracked changes and comments (Word's All Markup). It is
  always there in the menu bar's View menu, with its shortcut, whatever the document holds and
  whether Track Changes is on or off, since a disabled item would take its key away. The View menu
  is for what there is to see: Redlines is disabled in it for a document with no changes and no
  ledger (no pending change, highlight or comment), where it would look nearly the same as Clean
  (it stays enabled, and checked, while it is the view shown); ⌥⌘2 and a click on the View button still
  show it. Redlines has two
  looks, and a click on a change bar in the margin or the menu bar's View ›
  **Simple Look** switch (⌥⌘4) chooses between them: the **full markup**, and the
  **simple look** ("Simple" for short), the same text as Clean with a change bar beside each screen
  line that has a pending change (§5.5), in its author's color, and the comments with their notes:
  deletions are hidden (deleted table rows and columns too), inserted text is in its author's color
  with no underline, and reformatted text is plain (Word's Simple Markup). The caret never lands in the hidden
  text. In the simple look, a click on a change's colored text opens that
  change's card with Accept and Reject (the card says what a hidden deletion was: #664); a click on
  a bar, in either look, and the switch, switch from the one look to the other, so that Simple is
  never a place with no way back (#1156): the Redlines row of the title bar's View menu and ⌥⌘2 go
  back from it too, each with the line where it was (a
  click's line is the one under the pointer; the switch's, the one with the caret when it is on the
  screen, else the first on it), and the look becomes the one remembered. The simple look is no view
  of its own, so the menu says "Redlines" in both looks; it is a switch below the three views,
  checked while the simple look shows, there to choose only while Redlines shows (Clean and Plain
  have no look). A change bar is a pointer's way, and the
  menu bar's switch (⌥⌘4) is the way for the keyboard and VoiceOver (#330): nobody needs a pointer
  to choose a look.
- **Plain** (⌥⌘3): the Markdown source, markers and ledger included, with syntax highlighting. It is
  the same editor with its decorations turned off.

Clean and Redlines draw the blank lines between blocks as the space between them, never as lines;
Plain shows them.

**Very long lines (every view, Plain included).** A line over 10,000 characters shows its first
2,000 and a chip that holds the rest ("… 1.5 MB more"); the base64 of an embedded `data:` URI is a
chip of its own ("PNG image, 1.1 MB, embedded"), wherever it stands in the line, since a base64
picture in a code span is the usual cause. The page never lays out the text under a chip: a line of
a million characters that wraps stalls it. The file is unchanged. The chip is one object: the caret
steps over it, a click selects it, a deletion over it takes all of it (written whole, as any
deletion), and a copy holds all of it, since a copy reads the document. There is no way yet to see
it in parts. A `data:` URI of an image in `![](…)` or `<img src>` is drawn as the image.

**Quotes and lists nested past 100 on a long line (every view).** On a line longer than 4,096
characters, the parse holds at most 100 quotes and lists open at once (a list and its item count as
two, and a list that would open at the 100th place is held too; `nesting.ts`, #2258). Past that, the
rest of the line is a paragraph in the deepest one, its `>`, `-` or `1.` drawn as typed, and a line
after it that would continue it lazily is read on its own. No document a person writes comes near
it: it is there for a line of `> > > …` or `1. 1. 1. …` a megabyte long, which otherwise takes the
parse gigabytes or minutes, and now parses in about a tenth of a second. A shorter line nests as
deep as it says. The bound is on what is drawn, never on what a key writes: on a line it cut, no
key and no command plans a write from the tree. Typing and deleting in the line's text go through,
and the format reads them with the whole line. Return, Backspace or Delete across the line's markers
or its line break, Tab and Shift-Tab, a paste of lines, and the list and quote commands write
nothing, and say so: the line nests its quotes and lists too deeply to change them there, and Plain
edits all of it. The bound reads the text alone, and the file is unchanged: it opens, and saves,
byte for byte.

Redlines remembers its look, the one a click on a change bar or the Simple Look switch chose last,
the full markup at first.
A document that has redlines (pending changes, highlights or comment threads) opens in the view it
was saved in, which its ledger records ([format §5.6](format.md#56-settings)): `view: clean` opens it
in Clean, `view: redlines` in the full markup and `view: simple` in the simple look. One that
records none opens in Redlines, in the look remembered. A document that has none, a new document or
a plain Markdown file, always opens in Clean, whatever view was used last and whatever its ledger
says: there are no redlines to show. Making a tracked change in Clean, or adding a comment or a highlight there, switches to
Redlines in that look, so suggestions are never invisible to their author, and so does a document
shown Clean that gains redlines; a tracked change made in the simple look stays in it, where its
bar shows it. Choosing Redlines in the View menu, from Clean or Plain, brings back the look that was
shown last, so that a trip through Clean or Plain comes back to where it began; in Redlines already,
in either look, the menu leaves the look as it is. Reviewing (§5.6) shows the full markup, where
each change shows, and what it showed is what comes back. With no change pending there is no bar to
click, and the two looks differ only in the ordinary HTML comments that the full markup draws as
dimmed notes. Otherwise the view stays as you chose it: deciding the last change doesn't switch it.
**Switching views never changes the file,** and so never makes the document edited or causes a
write: a Save, made for another reason, records the view (Clean, the full markup or the simple look,
never Plain) in a file that has a ledger, so that reading a document leaves its git history quiet,
and a view alone never adds a ledger to a plain file. A save made in Plain leaves the view the file
had. The look remembered is each person's own: it is kept in the app's settings, opens the files
with redlines that record no view, and reaches every window for the documents each opens next, without changing
the view any of them shows (a look saved there as Simple opens in Redlines' simple look). The View
menu also previews the original (every change rejected) and one person's changes alone (everyone
else's rejected). The previews are read-only. Plain can be edited while Track Changes is off; while it
is on, or locked on, typing in Plain asks first, because Redlines can't mark a change there: a sheet
offers to make the edit without tracking, as Word does (§5.4). Plain is text only (#2356): typing
there is plain text (no list, heading or pair is completed as it is typed), and no command runs
there but Find and Replace, the outline, the toolbar and Review Changes, which goes to Redlines
first. Every other one is grayed, tracked or not, in the menus, the palette and at its key, with
one reason, "Plain is the file's own text. Switch to Clean or Redlines for this.": the Format,
Paragraph, Insert and Table menus, the picture commands, comments, highlights, Ask, Accept and
Reject, and Accept All Changes and Stop Tracking. The registry asks it first, for every command,
so that a command added later is closed there too. A review bar left open from Redlines closes
when Plain is shown.

### 5.4 Track Changes

Whether your edits are tracked is the one setting that matters while you write, and Redlines
follows Word: Track Changes is on or off. Google Docs calls the same state Suggesting; its Viewing
mode has no counterpart in the desktop app.

- **The pen shows it.** The Review icon at the top right is a red pen with an underline while your
  changes are tracked, and a gray pen while they aren't. Red is the app's own color, and your own
  too: the first author color (§5.5, §6.6). A click on the pen turns Track Changes on and off, as
  ⌘⇧E does in Word; hovering over it opens the Review menu, whose first item is the same switch.
- **Every switch shows a short notice.** Word's mode switcher turns tracking off without one, which
  its users complain about.
- **The document remembers it,** as Word does (`w:trackRevisions`, which Word export writes). The
  switch itself changes nothing in the file: turning Track Changes on or off never makes the
  document edited, so a document that was only switched asks nothing when it is closed, and it has
  no step for Undo. The ledger records the setting when the file is saved for another reason
  (`tracking: everyone`, [format §5.6](format.md#56-settings)), as it records the view, so someone
  who turns it on, makes a change, saves, and opens the file again, or sends it to someone else,
  finds it still on. Turning it off in a tracked file and saving takes the line out. A plain
  Markdown file gets no ledger for it: the ledger comes with the first tracked change. A file that
  can't take a ledger (an unreadable one, or an end inside a code block that is never closed) can
  have it turned on, and refuses each tracked edit with the reason, as it always did. A new
  document starts with Track Changes off (#702): no setting turns it on for new ones, and the
  value an older version stored is ignored.
- **An edit that can't be tracked asks first** (#714, #730; [format §3.13](format.md#313-untracked-edits)).
  Redlines widens an edit to the smallest unit that holds it, written as a replacement, rather than
  refuse it ([format §3.12](format.md#312-widened-replacements)), and says so once, in a passing
  notice that never takes the focus: "Tracked as a replacement of the whole table, so that the file
  and the document read alike." (the unit named is the table, list, quote, code block, list item or
  paragraph; #1188; a run of several blocks side by side is "these blocks", #2052). Code is written as a replacement of its block by rule, and says nothing. Where no unit can hold the edit,
  or it is in the YAML front matter or in Plain while Track Changes is on, a sheet says what can't be
  tracked and asks, "Changes on a ::: line can't be tracked. Make the edit without tracking?" (#1601),
  with a line under it, Cancel, Make Edit and "Don't ask again in this document" (Return and Esc are
  Cancel; the answer is the app's, kept by the file's path and never in the file, and Preferences ›
  Editor › Alerts takes every one back). Every such edit asks, except where no write sets it right
  (an unreadable ledger, Redlines' own markup pasted in) and where it can't be made without tracking
  either. One answer holds for the edits of the same kind that follow within five seconds in the
  same blocks (an edit in another list or table asks again). With Track
  Changes off, an edit that can't be made beside the pending changes around it asks "Making this
  edit accepts Bo Chen's 2 pending changes in this paragraph. Make the edit?" (#1601; "next to this
  paragraph" for a change at its edge, such as the line break before it): Make Edit accepts them
  (never rejects) and makes the edit, as one step to undo, and it is asked every time. A format
  command asks the same with the format's name, "Making this edit accepts Bo Chen's 1 pending change
  in this paragraph. Make the text bold?", where the format can't be written in the change (bold,
  italic and the other inline formats on text of another person's insertion, a box checked, a whole
  insertion or a part of it, in either direction, a whole paragraph or list item another person
  inserted, and with others' changes beside it, #2080); a format that can be written in it (one
  taken away) asks nothing, and no format is written around the whole of a pending insertion, which
  rejecting it would leave behind (`****` reads as a rule): Bold on another person's whole
  paragraph asks too. Text of your own pending
  insertion takes the format inside it, as typed text of the insertion, with no question (accepting
  keeps it with the rest, rejecting takes it with the rest); only a whole paragraph or item of your
  own, where the syntax would follow the line's opening marker or go around the insertion, asks. With Track
  Changes on, an edit that another person's pending change is in the way of, which no unit holds,
  asks the same, "This edit would take in Bo Chen's pending line break. Accept it and make the
  edit?", and tracks the edit after. A block key asks first too where accepting another person's
  change lets it be tracked, whether its own plan or Track Changes would refuse it (Backspace at a
  file's first item with Bo's split at its end, in any list: #1862). A host with no sheet refuses as before, and an agent's edit is
  never made untracked.
  A widened replacement can hold other people's pending changes in its old text (format §3.12):
  accepting it keeps its new text, which reads their words, whatever is decided on them. Its card
  and note say so in a gray line, "Also holds 2 pending changes by Bo Chen", and Accept asks first,
  every time and with Cancel the default: "Claude's change also holds 2 pending changes by Bo Chen.
  Accepting it keeps Bo's words, whatever is decided on Bo's changes. Accept Claude's change?"
  (#2325). The review bar moves on to the next change only once the person answers Accept; after
  Cancel it stays on the change, with the keyboard in the bar (#2193). Accepting several changes at
  once asks once. Reject never asks, and neither do the
  person's own changes held, the change's author's, or changes accepted in the same step. Accept
  All Changes and Stop Tracking asks the same with a selection, where it accepts only the changes
  the selection touches; with a caret it accepts every change, theirs too, and doesn't ask. With
  Track Changes off, an edit that must accept such a replacement names the changes it holds in its
  question ("…accepts Claude's 1 pending change in this selection, which also holds 2 pending
  changes by Bo Chen. Make the text bold?"). A host with no sheet accepts at once. `redlines
  accept` refuses such a replacement and names the changes it holds, unless `--settle-held` is
  given; then it says what it settled.
  A refusal is kept only where every write would leave the file wrong. Where the unit a widened
  edit would replace has another person's pending mark at its edge, which no replacement holds yet
  ([hardening](hardening.md)), the edit is asked about as any edit that no unit holds.
- **Track changes for everyone,** like Word's "For Everyone", is what the setting means: everyone
  who opens such a file starts with Track Changes on, and a notification in the lower-right corner
  says so, as all news that must not interrupt does; like the others a document gives of itself
  (that it changed on disk or was moved, that it couldn't be saved), it stays until its cross closes
  it (#1325). The line under the title bar is only for a passing word on what was just done or
  refused, such as "Track Changes is on" after the toggle. Without an app
  that enforces roles, anyone can still turn it off, which changes the file for everyone, so the
  notice makes that a deliberate choice. A file that comes to ask while it is open, when the window
  reloads it from disk (the change came by git or a shared folder), is read as one that is opened:
  Track Changes turns on, with the same notification, and nothing is written, since the file asks
  already. So does a window with unsaved edits, which brings the change in under them (§7.3): its
  notification says what came in, and why Track Changes is on. A file that stops asking leaves the
  window's Track Changes as it is, so that nobody's tracking is switched off under them; the next
  switch they make is recorded at the next save. There is no "Just Mine" for now: a person's own
  tracking, apart from the file's, is left for later.
- **Roles,** where the embedding app enforces them (Syrus, for example): the owner can turn
  tracking off, other editors have it locked on, and commenters can only comment. Hovering over a
  locked pen says why.
- **Agents** follow the setting of the person they act for, unless set otherwise (§8.2).

### 5.5 Showing tracked changes

- **Word's vocabulary, in a color per author:** insertions underlined, deletions struck through,
  highlights tinted, and comments in a rail. As in Word, the changed text itself takes the
  author's color.
- **Author colors.** Yours is the first of the palette's eight until you pick another: red, the
  app's own color and the Track Changes pen's (§6.6), so your insertions look like redlines, not
  like links. You pick yours from the eight on the first screen of the first launch (§5.11a) or in
  Preferences › General › You (#1316); your changes, your comments and your caret are drawn in it.
  It is this Mac's choice and no file records it, so changing it never rewrites an old document,
  and no one else is shown in it: a color you take from the others' seven is theirs no more, six
  are told apart in a document then, and the red goes unused, since it is the pen's. Other people
  get colors on your machine, in order of appearance,
  and keep them across documents. In a live session, each person keeps the color they picked unless
  someone already shown has it. Within one document no two people share a color while there are
  seven or fewer others: if the record gives two of them one color (possible past seven people on
  the machine), the later-met takes the next free color in that document only. Agents get colors of
  their own, with an agent badge. An unknown author is gray, and past the palette's eight colors,
  colors repeat.
- **Change bars** in the left margin mark the screen lines that hold a pending change, in its
  author's color, or gray when several people changed the same screen line: a paragraph that wraps
  over many lines gets a bar only beside those that hold part of a change, one word on one line
  marks that line alone, and the bars are drawn again when the text wraps differently (a resize, a
  zoom, a change of font). A deletion that the view hides, as the simple look does, has its bar on
  the screen line where the text was; a row of a table, and a block deleted whole, have a bar of
  their own. In Redlines a click on a bar switches between its two looks, the full markup and the
  simple look, as the View menu's Simple Look switch does: the bar is a target 24 px wide, only
  beside the lines it marks, and it widens under the pointer. Printing shows no bars: a printed page
  has no markup.
- **Each kind of change** looks as in Word, with Word's wording on its card:
  - a substitution is the struck old text followed by the underlined new text, with one card
    ("Replaced 'March' with 'April'"); old text that holds other changes (a widened replacement,
    format §3.12) is struck as it read when it was replaced, a held deletion's text left out and
    no marker shown, a comment's and a highlight's included, in text and in code, and the card, the
    note and a copy quote it the same (#1740);
  - a format change has a dotted underline ("Formatted: Bold");
  - a block-type change has a bar along the block's left edge ("Formatted: Heading 2");
  - a split or join shows no mark by default: the change bar marks its line, its card at the
    seam says what it is ("Inserted paragraph break", "Joined paragraphs"), and deleted text keeps
    a space where its line breaks were. Preferences › Editor › Show line break marks (¶) shows a
    small ¶ at the break in its author's color (two breaks in a row read "¶¶"), and a struck ¶ for
    each line break deleted.
- **A block moves by its handle, a selection or the keys** (#623, #2355). While the pointer is over
  a block, the six-dot handle that a table and a picture have stands beside its first line, in the
  margin left of the change bars, at their size (it follows the text, within their limits): a
  paragraph's, a code block's, an item's (with what is nested in it, and a nested item alone), a
  quote's, which takes the whole quote, and a heading's, which takes its section, the heading and
  what is under it up to the next heading of its rank or higher. A click selects the block (⇧-click
  adds it to the selection), and a drag moves it (where it has nowhere to go, an item alone in its
  list, the handle's hint says only that a click selects it, and a drag does nothing): a room opens between blocks where it would land,
  with the drop line in it, among its own siblings (format §3.14); a section lands only between
  sections, before a heading of its rank or higher or at the end. A table and a picture keep their
  own handles, and Plain has none. A press inside a selection of whole blocks drags them the same
  way; a press inside any other selection drags its text, as a picture is dragged: a caret in the
  drop line's blue stands where it would land among the words, its first words go with the
  pointer, and letting go moves it there, selected, in one step to undo; letting go with ⌥ held
  copies it there instead, as on the Mac (its newest text, typed in, tracked with Track Changes
  on, and the text where it was stays as it is). That move is the text's
  deletion where it was and its insertion where it lands, as a cut and a paste are, tracked with
  Track Changes on by the rules every edit follows (it widens, or asks before going untracked,
  and where no host can ask, as in an embed, it moves nothing and says why), and the text that
  lands is its newest text. The marks in it go with it, each
  still its author's, as a moved block's do: with Track Changes off the file's own text moves,
  markers and all; with it on, text that holds another person's insertion, replacement or format
  change would land as the mover's own words, so the move asks first, naming whose change it is,
  and is made untracked, their change in it still pending; so does a tracked move that would take
  another person's change beside the text into the mover's (a paragraph that starts with a
  marker, whose tracked edit rewrites it whole). Another person's comment on the moved words goes
  with them when Track Changes is off, and with it on stays on the deleted words where they were.
  With Track Changes off nothing is asked: text with no marker in it, moved out of or into a
  paragraph that starts with a marker, moves as the file has it. A piece that cuts a format or a mark in
  two takes in the whole of it, so that it closes in both places, as does one that cuts the tag
  pair of an HTML element the editor draws (`<b>` and `</b>`, `<sub>` and `</sub>`), a single
  tag (`<br>`, or `<u>` and `</u>` each alone), an HTML comment or an entity (`&amp;`) (a paragraph that starts with a
  marker is read for its formats and code as the format reads it, without its markers), and text with marks in it lands
  after a mark it is dropped in, never in code. Plain has no text drag: there a press is the
  editor's own, whose drag moves the file's text as it is. Letting go inside the selection, or
  Escape, moves nothing, and a press that doesn't move puts the caret there. ⌥↑ and ⌥↓ move
  blocks from the keys.
- **Deleted blocks show as blocks.** In Redlines, a paragraph, heading, list item, quote or other
  block that was deleted whole is drawn where it was, as a block of its own, its text struck in its
  author's color, with the look of what it was (a heading at its level, an item with its bullet, a
  quote with its bar) and its own change bar. A table deleted whole is one of these, drawn as a
  ghost table (§5.8). A paragraph, a list item or a quote that is a Markdown picture alone,
  deleted whole or moved away, is drawn as the picture, faded, with a line through it in its
  author's color (two for a move's old place), never as its source: the paragraph's as a block,
  placed and sized as the live picture, the item's and the quote's in their line; a remote picture
  isn't fetched, and its description is drawn in a box, struck (#2188). An `<img>` line is an HTML
  block, and is drawn as struck source. A moved picture's new place has the move's double underline
  under the picture, or under its description where no picture is drawn, as a moved paragraph's text
  has it (format §3.14). The old place of any moved block, written as a move (format §3.14), is
  struck with two lines, as a moved row's is (#2235): its text, its picture or its ghost table, in
  Redlines; Simple draws no deleted block. A move written as a widened substitution is a
  replacement, struck once. A block rewritten whole, by an agent or by typing over it, is not
  deleted: the
  old text is struck above the new, in the same block (a rewritten heading at the heading's size, an
  item beside its one bullet), a table rewritten whole is drawn as a struck ghost table above the new
  table, a list rewritten as one replacement (a list's type or an item's changed with Track Changes
  on) is drawn as its struck blocks above the new list, whose first item stands at its list's column,
  a replacement whose opener stands alone on its line above its new block, and whose old text is
  whole blocks, draws them struck above it, with the look they had (an item made a heading or a
  paragraph, a list made a paragraph, two blocks joined into one, #2187), each item with the number
  the page showed. Whole blocks are what the format's `wholeBlocksOf` says they are: the original (every change rejected) reads as the blocks
  before the old text, then the old text's own, then the blocks after it. Old text that starts or
  ends inside a paragraph of the original, as an agent's rewrite of several paragraphs does, or a
  selection that ends at a line's end in a hard-wrapped paragraph, is no whole block, and old text
  that leaves the opener's quote or an item's own paragraph would be drawn as blocks it never was;
  each stays struck in the line. An agent's change of a block's kind, or its join or split of
  blocks, is written as one replacement of the whole blocks (format §3.11, #2187), so it is drawn
  the same way: the old blocks struck above the new; and a rewritten table cell shows its old text struck above the new inside the cell. Words deleted inside a block, a substitution of part of one, and a deletion that
  runs from one block into another stay inline. The caret steps over a struck block, as over deleted
  text, and its card opens on hover and pins on a click; a click on its bar switches to the simple
  look, which doesn't draw it, and the block below keeps the place. The simple look and Clean show
  the newest text only.
- **Paragraph breaks.** A Return at a block's edge is no change until something is typed there: a
  new paragraph is an insertion of the whole block. A Return inside a block is a split ("Inserted
  paragraph break"), and Backspace at a block's start a join ("Joined paragraphs").
- **Markup is atomic while you edit.** It never expands under the caret. The caret steps over mark
  boundaries, Backspace acts on visible text and never on markers, and typing inside someone
  else's insertion splits it, as in Word.
- **Cards.** Hovering over a change shows its card after a short delay, above or below the line,
  never covering the changed text. A card shows the author, the time, Accept, Reject and Reply,
  and hovering over Accept or Reject previews the result. Clicking a change pins its card. Cards
  can be turned off.
- **Ordinary HTML comments,** such as an author's `<!-- TODO -->`, show as small dimmed notes in
  the full markup, are hidden in Clean and in the simple look, and are saved as written. The ledger never
  shows as text; its contents appear in cards and the rail.
- **The inspector** shows and edits one mark's raw markup.
- **Broken markup,** for example after a bad merge, shows a warning badge and is otherwise treated
  as text, so the document still opens.
- **Agent edits are animated** as they happen (§8.4).

### 5.6 Reviewing

- **Review Changes starts at once.** Choosing it goes straight to the document's first change,
  wherever the caret is. With a selection it goes to the first change the selection touches and the
  selection goes; if the selection touches none, to the first change after it, round to the top.
  The next- and previous-change shortcuts (⌘⌥], ⌘⌥[) still go from the caret. The current change is
  marked, not selected: its text gets a thin gray ring, its change bar is drawn wider
  (4 px), and its note in the rail is the selected one, all in the theme's inks, so it never looks
  like a selection. The mark moves with Previous and Next and goes when the bar closes or the
  caret moves elsewhere, and when the change is decided or edited away from anywhere (its card, its
  note, the bar, an agent). It has no wash, so no text changes ground and every author's color keeps
  the contrast its theme gives it. **Next and Previous no longer select the change:** they put the caret at its start
  and mark it, so copying or typing after them acts at the caret, not on the change; the panel
  planned for it (§5.6 below) holds the keyboard. With no changes the command is disabled.
- **The review panel** (the review bar's place, Review Changes in the Review menu or the next-change
  shortcut ⌘⌥]) opens at once, on the document's first change or on the first change the selection
  touches (the selection goes), and marks that change. Opening it, or moving it to a change, shows
  the full markup, from Clean, from the simple look and from Plain, so that each change shows while you
  decide it. Showing the simple look closes it, because a person who chooses to read has stopped
  stepping through changes, and while it is open a click on a change bar opens that change's card in
  place of switching the look. It is a card **beside the change**: in the margin to the right of the
  text, level with the change's top and as wide as the margin lets it be (at least 240 px); where
  the margin has no room, below the change, or above it when it doesn't fit below. It never covers
  the change, and stays inside the window (or the sheet, for an editor that is one). Its title is its
  handle: drag it, and it stays where it was put until it closes. It says who made the change and
  when, and what it did, and has **Accept (A)**, **Reject (R)**, **Comment (C)**, **Previous (←)** and
  **Next (→)**, with the key shown on each button. Accept and Reject decide the change and move on to
  the next; after the last, it says there are no more changes to review, with a Done button. Comment
  opens a field, "Ask about this change"; Return posts it as a comment on the change's text, and Esc
  closes the field. **The panel takes the keyboard** when it opens and after each change, so that
  the letters and the arrows reach it; a click into the document gives the keyboard back to the
  document, and typing is typing again. Esc or its close button closes it. The review's mark is the
  thin ring and the wider bar described above. Without it, a change's card, or its note in the rail
  (§5.7, in the simple look too), still accepts or rejects that change. The panel's measures are the
  interface's own sizes (13 px and 12 px), whatever the text size. Its title shows the count, and the
  rest is planned for it:
  - "Change 3 of 17" (shown), with previous and next, through changes and comments in document order,
    with a switch for either alone. A suggestion is one change: the marks of one agent edit (they
    share a `group`, an author and a `note`, [format §6](format.md#6-history) `group`) are counted
    once, and Accept and Reject decide them all in one step, or none if one is refused;
  - filter chips for people (in their colors, with counts), agents, and kinds of change;
  - Accept ▾ and Reject ▾. On the bar they decide and move on, like Word's "Accept and Move to
    Next"; a card's buttons decide without moving.
- **Bulk decisions:** this change, all shown, all by one person, all in the selection, all in this
  section, all from one agent run, or all. Each asks first, with counts ("Accept 12 changes: Ada 9,
  Claude for Ada 3?"), and one Undo reverses it. Linked changes, such as the two halves of a move,
  are decided together.
- **Accept All Changes and Stop Tracking** is a row of the app's Review menu, after Track Changes,
  and the first line of the palette's Review menu (#2358). With a caret it accepts every pending change of
  the document; with a selection, only the changes the selection touches. Either way it then turns
  Track Changes off, and comments and highlights stay. It is disabled when there is nothing to
  accept, in the document or in the selection, and never refuses. It is one step: one Undo brings
  the changes back and turns Track Changes on again, and Redo does both once more. It writes the
  file as Accept does for each change, and the switch itself writes nothing (§5.4).
- **Reviewers who can't accept** (in an app with roles) get the same bar for moving through
  changes and replying.
- **Saving is independent of review.** A document can be saved, shared or committed with any
  number of pending changes.
- **Compare** shows the differences between two files, or between a file and an earlier version,
  as tracked changes. It is how a copy that comes back by email, or a conflicted copy from a sync
  service, becomes reviewable. Restoring an earlier version writes the difference as tracked
  changes, so the restore is reviewed too.

### 5.7 Comments and mentions

- **Threads as in Word:** anchored to a range or a point, with replies, likes and a resolved
  state. A thread can be assigned to a person and marked done.
- **The rail** is the page's right margin, not a sidebar. Each thread is a note level with its
  anchor, with a thin border and no shadow or fill. At rest a note shows who wrote it and what
  they wrote; times and actions (Reply, Resolve, Accept, Reject) appear on hover or when the note
  is selected. Selecting a note or its anchor draws the note's border in its author's color and
  darkens the anchor's tint, as in Word. A card that had to move from its text has a faint line
  back to it (below).
  - **A card is compact until it is selected** (#1377), so that cards stay near their text when
    there are many: the author, the comment's first two lines (cut with an ellipsis), and in place
    of its replies one line with the newest reply's author and first line and how many there are
    ("Claude: CRLF handled in importer.ts:42… · 2 replies"), so that a conversation, an agent's
    answer among it, reads at rest. The pointer opens a compact card in full over its neighbors,
    lifted with a shadow, and nothing moves; selecting it opens it in the rail, and the others make
    room. A card being written in, a new comment's, one with a footer (a run's live line), one
    shown from its dot and an Ask bubble are always whole. Where the rail is dots, a card whose
    run is under way shows over the page until the run ends, then goes back to its dot.
  - **A crowded paragraph's cards fold into one badge** (#1377). The unit is the block the comment
    is anchored in (a paragraph, a heading, a list item, a table). When even compact cards can't
    sit within about a third of the visible page of their text, the block's cards fold into one
    badge in the rail, a pill with a dot in the first author's color and how many notes it holds
    ("● 3"), level with where its first card would be (or below the cards above it, as a card
    is). The rule is worked on the page as laid out from its top, each card as near its text as
    the cards above it allow, and a block folds when one of its cards would sit past that: it
    knows nothing of the scroll or of the selected note, so the badges don't come and go as the
    page moves or another card is selected, and a block of one card folds when the blocks before it
    push it that far (a badge is 24 px, so the blocks after it clear it, not the cards it holds).
    The pointer on the badge opens the block's cards under it, on a panel (the badge stays; they go
    a moment after the pointer leaves the badge and the panel); a click keeps them open until a
    second click; and the selected note's block, while the selection is in it, is open with that card
    whole and the others compact. A hovered card in it opens in full over the others, and its
    Reply and Resolve work there. A block keeps all its cards as cards while one of them is written
    in or has a run's live line, a new comment's and the host's elements (the Ask bubble) are never
    folded, and a resolved note never folds. The rail as dots has no badges: it already is dots.
  - **A card, or a badge, that had to move has a faint line back to its text** (#1377): where it
    sits 12 px (times the text size above 100%) or more from the level of its text, a curve in its
    author's color, at a low strength, runs from the card's left edge at its first line across
    the gap to the text column's edge, level with the middle of the line of its anchor. A card
    level with its text, a folded card and the dots have none, and the lines go while the notes
    slide, so that none is left behind. This reverses the earlier "without connector lines";
    they are drawn by one function (`drawLinks`), so that they can be taken out if they don't help.
  - The rail holds comment threads, plus changes that have their author's note. Other changes
    stay inline behind their cards. An agent's edit that is several marks (an edit compared word
    by word, `str_replace`) is one suggestion and has one note, level with its first mark: the
    byline once, the note once, and the changes in order, separated by " · " and clipped to a few
    lines. Selecting the note or any of its marks selects the whole suggestion, and its Accept and
    Reject, like the hover card's of any of its marks, decide every mark in one Undo step, or none
    if one can't be decided. The `redlines str-replace` command gives the marks of one call a
    group, so that the skill route shows the same.
  - The rail shows in Redlines, in both looks, the notes of changes among the comments.
    Adding a comment in Clean switches to Redlines, as a tracked change does. In the simple look
    a change's card doesn't open on hover or on a click in the text, because the text reads as
    accepted; the bar, the note and the review bar are the ways in. Accept and Reject on a note
    decide it in place, in the simple look as in Redlines, in one step to undo, and the view and
    the scroll stay as they were; so that the decision isn't blind, the note says what it decides
    in the card's words ("Replaced 'March' with 'April'") where the page shows no old text.
  - **The notes follow the view.** One note is level with its anchor and the others stack around
    it: the ones after it go down past it, and the ones before it go up, past the top of the
    screen if need be, never past the top of the page, where they stack from the top. So where
    many comments crowd a section, the note level with the top of the screen is the one the text
    there is about, and not one stacked down from far above. The one level with its anchor is the
    selected note (clicked, or with the caret in its anchor) while its anchor is in view, else the
    first note whose anchor is; with no anchor in view, the first note below the view, else the
    last. An Ask bubble the rail lays out (§8.5) is always the one, and stays where it is while the
    person scrolls; with none, a comment being written is, and stays where it is while the person
    types and scrolls. With both open, the bubble stays level and the comment's box is placed
    around it, as a note is, which may leave it lower than its text. As the page scrolls, the note
    that is level with its anchor changes with the first anchor in view, and the notes slide into
    place in a moment, as in Google Docs; they slide only then, and not while a keystroke or a
    resize moves the text, and not at all under Reduce Motion.
    Selecting a note brings it level with its anchor and moves the others out of its way. The dots
    of a narrow window follow the same rule. A scroll places the notes again from what was last
    measured, only when another note is the one, and writes the notes within a screen of the page,
    and the rest as the page comes near them, so that it stays cheap in a long document. A
    resolved note gives way as before: it is never the one that keeps its anchor's height. The
    page is as long as the notes need when the first is level with its anchor, where they reach
    their lowest, as it was before the notes followed the view, so that a crowded end of a document
    leaves room under its text; it doesn't shrink as the page scrolls, which would move the page
    under the person at its end, and grows only where a resolved note, shown, goes lower.
  - When the rail shows, the text column moves left, so that column and rail together stay
    centered. In a narrower window the column gives up width, down to two-thirds of its measure,
    to keep the notes beside it; below that (about 800 px at a text size of 100%) the rail shrinks
    to dots. A dot shows its note on hover, and a click keeps it open until the selection moves;
    an agent's edit, which carries the caret along, leaves it open, so that the thread it answers
    stays in view (#1394). The rail grows with the text size above 100%, and so does the width at
    which it shrinks. During a pinch the rail keeps its state until the fingers lift. Where the window has
    room, the notes and margins grow with the fingers; from the frame in which they would take the
    column's width (and a picture's, which is as wide as the column) they keep the size they had,
    and take the new one when the fingers lift.
  - A **Changes** tab lists every change by section, with counts, like Word's Reviewing pane.
  - Density: expanded, icons only, hidden, or a full panel, which stays put while the text
    scrolls. The Changes tab and the density are in the Review menu; filters and search sit at the
    top of the full panel.
  - Resolved threads are hidden until asked for: Show Resolved Comments is a check-marked item in
    the Review menu (and in the title bar's Review menu), kept in the person's settings. Their notes
    sit at their anchors, drawn in the theme's grays only, never an author's color, with "Resolved
    by" and the time and a Reopen action in place of Resolve; where a resolved and an open note
    compete for a place, the open one keeps it. A resolved note with a reply being written stays
    shown until that text is posted or cleared.
  - Filters: open, resolved, for you, assigned to me, people and agents, and search. Unread threads
    get a dot.
- **Your own comments and replies can be edited and deleted** (#1375), as format §4 allows their
  author alone. Each of yours has a ⋯ at the end of its first line (the comment's after Reply and
  Resolve), shown with the note's other actions; nobody else's has one. Its menu has Edit and
  Delete. The review card that the toolbar stacks above its bar has them in the same places
  (#1577): each entry's ⋯ ends its own first line, the comment's too, and the card's last row is
  Resolve and Reply alone.
  - **Edit** opens the text in place, in a box whose Save (⌘↩) writes the new text and the time in
    `edited`; Escape and Cancel leave it as it was, and empty text can't be saved (Save is off: to
    take a comment away is to delete it). The text then ends with "(edited)", whose hint says
    when. A save is no new post: it starts no agent's run. The box keeps the keyboard and its
    caret while the note is drawn again, as when a reply arrives from another window.
  - **Delete** removes a reply at once. On a thread's first comment it removes the whole thread
    and its anchor, the text staying; when others have replied, the note asks first ("Delete this
    comment and its 2 replies?", Cancel and Delete).
  - Neither is tracked, and each is one step to undo ("Edit Comment", "Delete Comment").
- **A comment whose text is gone stays, and says so** (#1376, format §4). While a deletion of its
  words is pending, the note is as it was, and the comment's tint covers the struck words. Once the
  deletion is accepted (or the insertion it was on rejected), the comment is a point, a small dot
  where the words were, and its note begins with a line in grays: "On deleted text" and the old
  words struck through, from `quote`, cut after two lines, with all of it as the hint. A click on
  the dot opens and selects its note, as a click on commented text does (#1578): the caret on
  either side of the dot's hidden marker is on the comment. Undone, or with the deletion
  rejected, the note is as it was. A thread with no anchor at all, as a hand
  edit leaves it, sits at the end of the document, and its line says "Detached", its quote, and
  offers Attach to Selection, grayed while nothing is selected, which anchors the thread on the
  selection as one step to undo. One anchored in a pending replacement's old text is not
  detached: its note sits at the replacement, as it was.
- **A new comment's box can open with text in it** (`startComment(initialText)` on the review
  plugin; the website's scripted agent uses it to open the box with a question). The text goes only
  into an empty box: a draft that Escape set aside on that anchor comes back as it does today, and a
  box already being written in keeps its words, because the plugin never throws away what a person
  typed. The app's menu opens the box with no text. Plain takes no comment, with text too.
- **Drafts.** A comment is private until it is posted with ⌘↩, as in Word. Several drafts can be
  open at once, and they survive a reload, of the document from disk and of the app.
  - **What is kept:** each new comment being written, with what it is on; the comment set aside with
    Escape; and each reply being written, in its box or put away. Escape puts a reply away with its
    text, which Reply brings back; Cancel lets any reply go, as it does a new comment (#2228). (An
    edit of a posted comment, above, is not kept: Escape or a reload leaves the comment as it was.)
    A draft is kept once typing pauses for half a second, and at the longest two seconds into typing
    that goes on, never at the keystroke; at once when its window closes; and before the app quits,
    which asks a window with drafts waiting to be kept, as it asks one with unsaved edits, but with
    no question when nothing in its document is unsaved.
  - **Where:** on this Mac only, in the app's own storage, kept for the document's file, by its real
    path, with any link followed: the review plugin's own document data (§6.4), which no other
    plugin can read. Never in the file, and never sent anywhere. A new comment keeps a copy of the
    text it was written in, to find its place again, one copy for it and a comment set aside; in a
    document longer than 200,000 characters it keeps its text and up to 32 characters on either
    side instead, and is found where they still are, nearest to where it was, or by its text alone
    where that is the only place it is. A document with no file keeps nothing until it is saved.
  - **Coming back:** when the document opens again, in any window, its drafts come back as they
    were left: the boxes open, the caret at the end of the one last typed in, and a document shown
    Clean switches to Redlines to show them. A window opened at a line, as from a citation, stays
    at that line, with the keyboard in the text. A new comment is on the same text: where it was, if
    the document is unchanged; else found by its text as a reload finds it; else on what replaced
    it, with its text kept and a line saying that the text it pointed to changed. A comment set
    aside stays aside on its anchor. A reply goes back to its thread; if the thread is gone, its
    note sits at the end of the document and says so, keeps the text, and can't be posted (Cancel
    lets it go). A reply whose thread goes while it is written does the same.
  - **Forgotten:** at once when a draft is posted, cancelled or cleared, so that a posted comment
    never comes back as a draft, even if the app quits right after; and when it is discarded as
    another document opens in its window. A draft follows its document through Rename and Save As; saved over another file,
    the document's drafts take the place of that file's.
  - **Bounded:** drafts are kept for at most 100 documents and 1,000,000 characters, the newest,
    and a document not opened in 90 days loses its drafts. The bounds hold at every write that
    keeps more. Drafts the bounds drop for a document open in another window are kept again when
    their text next changes there.
  - **Two windows:** a document open in two windows keeps the draft typed last. A window takes the
    kept drafts when it opens the document, and doesn't follow the other's typing; posting a draft
    in one window forgets it unless the other has typed in it since.
- **Typing `@`** in a comment opens a picker of collaborators and agents. Mentioning a person
  offers "Assign to".
- **Mentioning an agent** asks it to act on the thread. It replies in the thread, suggests tracked
  changes, or both, in its own name (`claude-ada`, with "Claude" as its name, for the person it
  works for). What it can do, and how it is run, is in §8.
  - **The picker** lists the agents found on this Mac first, then the people in the document's
    ledger, leaving out you and `unknown`. Picking one writes a plain `@Claude` or `@bo` in the
    comment, which changes nothing in the file's format.
  - **Only posting starts a run.** A run starts when a comment that names an agent is posted in this
    app's comment box, and never from text read out of a file, so a mention that arrives by reload,
    paste or git starts nothing, and nor do Undo and Redo of a comment or of a run. A run stops when
    the comment or reply that started it goes, however it went, Undo among them. Naming a person
    sends nothing either: Redlines has no backend, and they see it when they open the file.
  - **The live line.** While it works, one quiet gray line sits at the foot of the thread: the
    agent's dot, its name and what it is doing now ("Reading importer.ts"), with Stop on hover. The
    first time an agent runs in a folder, Redlines asks in the thread, in a panel of its own:
    "Allow Claude to read this folder?", with the folder, a line on what that means, and three
    buttons, Allow, Just This Document and Not Now. The answer is one for the folder, for every
    agent that is held to one (§8.6): the panel says so, and where to stop being asked, Agents may
    read in Preferences › Agents. It never takes the keyboard, and a notification says when it waits
    out of view. A failure is the line too, in one sentence, with one button that does the next
    thing (§8.6, When a run fails). The
    line is about right now: it is never written to the file and goes when the document closes.
  - **The reply is short.** A reply says what the agent did in a few words ("Cut it from 40 to 18
    words."), never the new text, a quote of the old text or what the app already shows; when it
    changed nothing, it says why. It is at most 200 characters, with no blank line, and a longer
    message (at most 2,000) follows it in the same comment, folded behind a quiet More. A file
    named in a reply is a link when it is inside the document's project: a document, such as
    `plan.md:42`, opens in a new window at that line, an image or a PDF opens in its default app,
    and any other file, such as `importer.ts:42`, opens nothing and says in one line that Redlines
    opens Markdown and text files.
  - **Links in an answer are links** (#1881), in a reply, Ask's bubble and the chat alike. A
    Markdown link, `[words](address)`, shows its words, and a web address written out shows
    itself, without the full stop or bracket that ends the sentence after it. An `https:`, `http:`
    or `mailto:` address opens in the browser or the mail app; a file inside the document's project,
    with a line as `notes.md:12` or `notes.md#L12`, opens as a file named in a reply does. Any other
    address (`javascript:`, `file:`, `data:`, a file outside the project) is no link, and the link
    is shown as the agent wrote it. A link shows the address it really goes to on hover, whatever
    its words say, and words that are an address of another host say the host beside them
    ("https://good.example (evil.example)"). An answer is the agent's text, so its link carries no
    address the window could go to: a click, a middle click, ⌘-click or Return asks the app to open
    it, and nothing else does, and the window goes to none of the web, whatever a page asks
    (`own_page`, `images.rs`). In a person's comment only a file it names is a link: their words are drawn as
    they typed them.
  - **An answer's Markdown is drawn alike** (#1956) in Ask's bubble, the chat and what a reply's
    More opens, by one renderer (`renderMarkdown`, `plugins/agents/src/markdown.ts`): paragraphs,
    headings, bulleted and numbered lists, quotes, fenced code, rules and tables (a head, its rule
    with a column's alignment, and rows; a table wider than the bubble or the sidebar scrolls
    sideways in place), and inline code, bold, italic and links. Nothing of the Markdown shows, and
    none of the agent's text is ever made into markup. Ask's citations, `[1]`, are links to their
    passages wherever they are, in a table's cell too, and its Sources follow the answer. A reply's
    first line, which the note shows folded, stays as the agent typed it, and a person's comment
    stays as they typed it; in what More opens, a file it names is a link as in the first line,
    in code too. One look for all three (`MARKDOWN_STYLE`), at the notes' scale in the bubble and
    a reply, which follow the text size. A reply's text comes from the file, so the renderer reads
    each line once, with no pattern that backtracks on a long one (`markdown-linear.test.ts` draws
    a line made for each rule at 20,000 and at 200,000 characters, in all three places, and holds
    the second to well under a hundred times the first), and More is drawn when it
    is first opened and not again while its text is the same, though the note is drawn again for
    every edit.
  - **Its edits are tracked changes** in its color, each with a short note, and the person
    accepts or rejects them like anyone's. An agent never accepts, rejects or resolves.

### 5.8 Tables

Tables take their interaction from Google Docs and their tracked changes from Word
([research](research/tables.md)).

- **Hover controls:** a grip for each row and column, and a + on each boundary. Clicking a grip
  selects the row or column; dragging moves it to any position, including the last.
- **Selection:** rectangles of cells, whole rows and whole columns. Delete removes whole rows, whole
  columns or the whole table, and clears the cells of any other rectangle; menus count the selection
  ("Delete 2 rows").
- **Pasting** a spreadsheet range into cells grows the table by rows (§5.8 below, "Cells").
- **Tracked changes look as in Word:** inserted rows and columns tinted, deleted ones shown as
  struck-through ghosts, and moves with Word's double underline and double strikethrough. Word
  draws moves in green; Redlines draws them in the author's color, because color means a person
  (§6.6). Unlike in Google Docs, a move can be suggested, and new empty cells are tinted.
- **Edits to the source are minimal.** A table is never re-padded unless you ask.
- **A table stays its source, and is drawn as a table.** A block wrapper is the table, each line a
  row, each cell a mark; pipes, padding and the delimiter row are hidden, and the caret steps over
  them, stopping only in cells. Plain shows the source. A table inside a quote or a list item stays
  source. Column widths are computed from every row and found again about 300 ms after typing
  pauses in the table (never on each key), and at once when the caret leaves it; a
  table never reaches past the text column, and scrolls sideways in its own box.
- **Typing in a cell.** Return and ⇧Return write a line break in the cell (`<br>`, drawn as a line
  break and deleted by one ⌫); ⌫ at a cell's start and ⌦ at its end do nothing, so cells never
  merge and the table keeps its shape; a typed `|` is written `\|`, and text pasted or dropped on a
  cell goes in as its text. A cell is one line of the file, and the format refuses an edit that
  adds, takes away or splits a cell (format §3.7).
- **What a cell can hold** (#1867). A pipe table's cell is one line of inline text, in GitHub's
  Markdown and in Quarto's alike, so the Paragraph menu's block commands and Insert › Quote, Code
  Block, Table, Alert, Collapsible Section and Horizontal Rule are gray with the caret or the
  selection inside the cell ("A table cell holds inline text."), and the Format menu works there
  as anywhere. What the three read, from the specs, micromark 4.0.2 with GFM, pandoc's manual and
  the editor of build 24:

  | In a cell | GitHub (`.md`) | Quarto and pandoc (`.qmd`, `.Rmd`) | Redlines |
  | --- | --- | --- | --- |
  | Bold, italic, code, strikethrough, links, pictures, footnote references, inline HTML | yes | yes | yes, edited in place |
  | A line break | `<br>` only | `<br>`, kept in HTML output only | Return writes `<br>`, drawn as a line break |
  | A pipe | with a backslash before it, in a code span too | the same | a typed pipe gets its backslash for you |
  | A list | only as HTML, `<ul><li>…</li></ul>` on the row's line | the same HTML, which pandoc deletes from every output (3.5 and 3.9, [research](research/syntax.md)) | drawn as a list, its tags hidden and stepped over, each item's text edited in place; Return in an item starts the next and in an empty last one ends the list, ⌫ at an item's start joins it to the one before (⌦ at its end, the one after), and Return over a selection from one item into another keeps the break between them; ↑ and ↓ go line by line through the items, then to the row above or below, and Tab and ⇧Tab stay the table's, to the next and the previous cell, so an item is never indented; with Track Changes on, two items joined are drawn as a deleted line break is (§5.5), never as tags; in `.qmd` and `.Rmd` a gray note under it says Quarto drops it (#1900). A list in a list stays as written. Quick Look draws the list |
  | `-`, `>`, `#` or a fence written in the cell | plain characters (three backticks make a code span) | the same | the same |
  | A quote, a code block, a heading, a second paragraph | no | no | no; the command is gray |

  A cell holds blocks in two other kinds of table, and Redlines draws neither as a table yet. A
  **grid table** (pandoc's `grid_tables`, in `.qmd` and `.Rmd` only; GitHub reads it as a
  paragraph) has cells of "arbitrary block elements (multiple paragraphs, code blocks, lists,
  etc.)", and is drawn as its pluses and pipes (#1901). It stays a grid table as it is edited: typed
  text is fitted to the grid, the column made wider where there is no room, and a tracked change is
  a replacement of the whole table, and a comment or a highlight in a cell is anchored on the whole
  table ([format §9.7](format.md)). The fitting is the Quarto plugin's code, loaded when a `.qmd`
  or `.Rmd` file opens, before it is shown (or after five seconds, should it not come), and when a
  document is renamed or saved as one, so that a page that never opens one (the website's editor)
  never holds it: about 1.9 KB gzipped of the website's editor, since finding and reading a grid
  table stay in the core; the command line has it from the start (#2237). Until it has come, as
  in the first moment after a rename, an edit in a grid table is written as it is where the table
  keeps its cells, and refused otherwise, in words that say grid tables are still loading; a host
  that never loads it does the same, in words that say the Quarto plugin isn't loaded there. A
  `.md` file reads a `+---+` as a paragraph either way. An **HTML table** with blank lines around
  the Markdown in a cell is how GitHub gets a list or code into a cell; it is drawn as one HTML
  block, from its `<table>` to its `</table>`, the Markdown in its cells drawn as its blocks, and its
  whole source opens on demand, as any HTML block's does (#1902; editing in its cells waits). It is
  drawn as any drawn HTML table is (#689), as a browser draws one with no style: rules only with
  `border`. The printed page draws it as one table too, and a copy gives its text whole, as a copy
  gives any HTML block; the Word export still writes its tags (#2084). Insert › Table writes a pipe table in every file
  type. Text pasted into a cell is one line, its paragraphs and list items joined by `<br>`, and a
  Word table's cell comes in the same way (its paragraphs joined by `<br>`).
- **A row of another width than the header.** A row with fewer cells than the header is drawn with
  empty cells after its last, each in the column of its header cell, as GFM reads it. The caret can
  be in one (Tab, ⇧Tab, the arrows and a press go there), and nothing is written until text is
  typed. Typing in one writes its pipes first, plain, and then the text, as any typing is written:
  `| 1 |` under a header of three columns becomes `| 1 | | x |` for an `x` in the third. Tracked,
  only the `x` is the insertion, and rejecting it gives back a table that reads as it did, for the
  pipes are no change (format §3.7, "A cell a row lacks"). An input method that composes
  there writes the pipes with its first composed text (not when it starts, so a composition
  cancelled before any text writes nothing). A row with more cells than the
  header has its extra cells hidden and kept: no key puts the caret in one, selecting a row, a
  column or the table leaves them out, and no text is lost while the row stays (a deleted row takes
  its hidden extra cells with it).
- **Moving.** The arrows cross cells and rows; ↑ and ↓ go by visual line in a cell, then to the cell
  above or below at the same x (an empty cell too), and out of the table at its first and last
  row (↓ from a table that ends the document opens the empty paragraph after it, as Word and
  Docs keep one; ↓ from the last line of a quote, an alert, code, a rule or a picture that ends the
  document does the same, outside the quote, where a line after it would be read as more of it; ↓ from
  the last line of code that has no closing fence, at the end of the document, first writes the
  closing fence, since a line after it would be code, then opens the empty paragraph: one edit,
  tracked with Track Changes on, which one Undo takes back; in a list item, ↓ is the list's own).
  Tab and ⇧Tab select the next and previous cell's text, and Tab in the last cell
  adds a row; ⌘↩ and ⌥⌘↓ are Insert Row Below, in the Table menu. To leave the table by keyboard, press
  Escape and then Tab (the editor's own way out of a text area, for two seconds) or use the system's
  (⌃M, ⇧⌥M); Tab with a selection that reaches out of its cell acts on the cell of its head. A press
  in a cell lands in that cell, also in an empty one, whatever its padding: `| |` and `||` have a
  place for the caret as `|  |` has, and so does the end of text with no padding after it (`| y|`,
  which is what typing a letter into `| |` writes).
- **A selection that reaches into a table** from outside it clears the cells of the rows it reaches
  and deletes the text outside the table as a selection is deleted, never joining across the
  table; one that covers a whole table deletes it as a block. Delete, Backspace, Return and typing
  all work, the last two writing after the deleting. The reached cells are drawn in the system's
  selection color. Any other block a selection across blocks covers whole is drawn the same way, as
  one band across the column under its text, its parts with no tint of their own and a picture in
  it with one tint and no outline or handles; blocks on lines that follow on each other (a list's
  items) are one band, and a struck block beside them is in it; a block covered in part keeps the
  text's tint; in an editor that has lost the focus the bands are the cells' quiet gray (#1368,
  #1470). The bands fill the space between the blocks, so that the selection reads as one region
  (#1572): the space between two bands is tinted, a band goes on to the table beside it and to the
  text of the block the selection starts or ends in, the space between that text and a table, or two
  tables, is tinted too, and no band reaches past the first block the selection covers or the last.
- **Cells.** A selection whose two ends are in two different cells of one table is a rectangle of
  cells: every cell in the rows and columns between, both included. It is the ordinary selection and
  keeps no state of its own, so a drag that enters a second cell, a ⇧-press, ⇧ with an arrow (text
  in the cell first, then cells, then a cell at a time, growing or shrinking), and Undo making one
  all work. A drag that leaves the table goes on selecting the text outside it, over another table
  too, and scrolls the document at the window's edge as in any text (#1159). One edge scroll serves
  every drag, a selection, a block, a table and its rows and columns, and a picture from the sidebar
  (#1364): it moves the page's own scroller on every frame while the pointer is near or past the
  edge of what can be seen, faster the deeper past it. The cells are drawn in
  the system's selection color with the text highlight hidden; both looks of Redlines draw them the
  same. When the editor loses the focus (another field, another window, the window inactive) they
  turn a quiet gray, as an inactive text selection does, and a grip's menu keeps them blue.
  A right-click anywhere in a selected cell's box, on its text or beside it, keeps the cells
  selected and opens the toolbar for them; one on a cell that isn't selected, or beside the table,
  selects there as it does with no cells selected (#1885). A click on a row's, a column's or the
  table's handle leaves the handle under the pointer.
  Esc puts the caret in the cell where the selection ended; Tab goes on from there; ↩ does
  nothing. ⌘A is the cell's text, then the whole table, then the steps outward from the table (the
  section it is in, the larger sections), then the document (#2354). Select Cell, Row (⌃L), Column and Table are in the Table menu. A selected
  rectangle is not dragged anywhere (cells move by copy and paste). ⌫ and ⌦ on whole rows, whole
  columns or the whole table delete them, as a selected picture goes (#1877): by the operation that
  Delete Row, Delete Column and Delete Table run, a tracked deletion with Track Changes on (format
  §3.7), one step to undo, and the notice says what refuses it. The header goes as any row does, and
  the first body row is the header then; where that row has not the header's cells the table would
  be read no more, so Delete Row is gray and says so. On any other rectangle the two keys clear
  every selected cell as one change (tracked, a deletion in each, in one group and one step to undo,
  the cells staying selected), and Clear Contents, in a handle's menu, clears whole rows and columns
  the same way and leaves them. Until build 24 the keys cleared whole rows too, and deleted them
  only when pressed again on empty cells. Typing clears the top-left cell alone and types there, and leaves the other cells as they are
  (tracked, a deletion of its text and an insertion of the typed text; the caret ends after the
  typed text, the selection gone, one Undo); an input method composing does the same. ⌫, ⌦, Cut
  and a paste over the cells clear or replace every cell. ⌘B, ⌘I and the Format
  menu format each cell's text as one change; ⌘K is unavailable; a new comment is on the selected
  cells' text in one row and on the whole rows across rows.
- **Copy, cut and paste of cells.** Copying or cutting a rectangle puts tab-separated text (a cell
  that holds a tab, a line break or a quote in quotes) and an HTML table of the cells' newest text
  on the clipboard, the header row as `th` when it is the table's, and never markers; cut also
  clears the cells. A selection that reaches into a table copies the text outside it and the cells
  of the rows it reaches. A range (an HTML table from Sheets, Excel, Numbers, Word or Docs, or text
  with tabs) pastes over the cells from the caret's rightward and down, or from the selection's
  top-left cell, adding the rows and columns it needs (columns at the table's right); one value onto
  selected cells fills each. Tracked, each overwritten cell is a substitution (an insertion in an
  empty one) and each added row or column an inserted one, all one group and one step to undo; a
  paste that needs rows while a column is deleted or moved, or columns while a row is, is written
  as a replacement of the table (#863). Text without tabs goes into the cell (line breaks as `<br>`, pipes escaped); Paste as
  Plain Text puts anything into the cell with its tabs as spaces. A range pasted outside a table
  is a new table, as an HTML table was.
- **Rows, tracked as Word tracks them.** The Table menu's row commands count the selection ("Insert 2
  Rows Above", "Delete 3 Rows", "Move Row Up", every one a step to undo with its selection back);
  insertion adds as many rows as the selection touches, with the caret in the first new cell;
  deletion takes the rows the selection touches and puts the caret in the row that is then there;
  moving takes them one place, and they stay selected. A handle shows in the left margin beside
  the row under the pointer, while the pointer is over the table: a small pill (6 × 22 px at 100%
  text; a table's and a picture's handles follow the text size between 75% and 150%, on whole
  pixels, #2357, docs/widgets.md) at the table's left edge (its reach, 14 px wide, ends 2 px from it), over the change bars' strip and inside the window, which keeps
  its size and turns a light gray when the pointer is over it, in a
  layer over the editor that assistive technology does not see (the menu bar has every command); a
  click selects that row alone (⇧ extends) when it is released, even inside a selection, and a right-click selects it and opens the
  toolbar at the pointer with the Table menu down, for the rows (#1883: a table has one menu, as a
  picture has; a page with no toolbar opens the handle's own menu, Insert Above and Below, Delete,
  Delete Table, Move Up and Down, Clear Contents), Esc closes it and keeps the selection; a drag moves the rows, and the others selected with it, to any
  boundary, the last included: nothing is highlighted while it lasts, the rows dim, a copy follows
  the pointer, a 3 px faint blue line (the theme's `--rl-drop`, the one drop marker of the blocks, the table, the rows and the pictures) marks the drop and shows only where the
  rows would go, never at their own place, the page scrolls near its edges, Esc cancels. A + shows
  within 8 px of a row boundary in the strip beside the table, with a thin line across it, and a
  press inserts a row there.
- **Columns, the same.** Insert Column Left and Right (⌥⌘← and ⌥⌘→), Delete Column (⌃⌘⌫) and Move
  Column Left and Right (no default key) count the columns the selection touches ("Insert 2 Columns
  Left", "Delete 3 Columns"), each a step to undo with its selection back; the caret goes to the
  new column, in its row. Delete Table (no default key) follows Delete Column in the menu and
  deletes the whole table the caret or the selection is in. A column's handle is the same pill, turned
  (22 × 6 px at 100%, following the text size as the other handles do; the pressed ground under the pointer), drawn as every handle of a table and a picture is (#1893): the card's ground and one 1 px line in the ink's lightest gray, no shadow, in the theme's tokens, just above the column at the table's top edge; a click selects the column (⇧ extends)
  when it is released, and a right-click selects it and opens the toolbar with the Table menu down, for
  the columns (a page with no toolbar opens the handle's own menu: Insert Left and Right, Delete, Delete Table, Move Left and Right, the four
  alignments with the caret's column checked, Clear Contents); a drag moves the columns, and the
  others selected with them, to any boundary, the last included, with a vertical drop line and the
  page's table scrolling sideways near its edge; a + shows within 8 px of a column boundary in the
  strip above the table and a press inserts a column there. **An inserted column** has its cells in
  the author's tint and underlined with a bar on every row; a **deleted column** is a ghost cell in
  every row at its place, struck, counted among the columns when the widths are found, and skipped by
  the caret; a **moved column** has the double underline at its new place and a ghost with a double
  strikethrough at the old. The cards say "Inserted column", "Inserted 2 columns", "Deleted column"
  and "Moved column". Simple draws the bars and no ghost, tint or underline, and the text of an inserted column in its author's color, as it does for rows.
- **Widgets at the table's edges.** With the pointer over the table, three small widgets grow it and
  select it without a menu, in the same layer as the handles. **Add column** is a strip as tall as
  the table, 4 px right of it, 20 px wide, with a +, while the pointer is over the rightmost column
  or the strip; **Add row** is a strip as wide as the table, 4 px below it, while the pointer is
  over the bottom row or the strip. A click adds a column (or a row) at the end: the same insertion
  as the + between columns and rows and the Table menu, so with Track Changes on it is the tracked
  insertion, with its bars, tint and card. A small square at the table's top-left corner, its 24 px reach ending
  there, drawn as the handles are and with six dots, a button VoiceOver names "Select the table, or
  drag it" (a picture on a line of its own has the same handle, #1883), selects the whole table, as Select Table
  does, a right-click on it selects the table and opens the toolbar with the Table menu down (#1883;
  Delete clears the selected cells, which the corner's menu of Clear Contents and Delete Table did,
  and which it still offers in a page with no toolbar), and a drag from it moves the whole table: a line shows between blocks where it will land,
  letting go moves it there as one step (tracked as a move with Track Changes on), and Escape lets it
  go. The press must go 24 px before the table can drop anywhere, so that a shaking hand moves
  nothing. A Quarto or Pandoc caption (a `:` paragraph after the table) moves with it. With Track
  Changes on it goes to any gap too: a tracked move of a table is written with its rows unsplit
  (format §3.14, #1279). A table that holds another person's pending change moves with it: the copy
  carries their change, which stays theirs, and rejecting the move puts it all back (#1569). Where
  the copy can't carry it, the table stays where it is, as any block that holds a pending change
  does, and the blocks it passes move the other way (#1373): the same file once accepted, so the
  card and the double underline are the moved paragraph's, not the table's. Moved again, a table
  whose copy carries their change is one move from where it first stood, with one card; moved back
  there, the move is taken back. A block moved past such a copy is widened, or asks where no unit
  holds it. It stands aside while a + is where it would be. Each has a hint after the title bar's delay.
  A grip's own menu (in a page with no toolbar) is used from the keyboard: Down, Up and Tab choose
  an item, which looks as one under the pointer, Return runs it and Escape closes the menu.
- **Aligning columns.** Align Left, Align Center, Align Right and Default Alignment (⌘L, ⌘E and ⌘R
  for the first three, Word's keys for a paragraph's alignment, since a table's alignment is its
  columns'; they are the table's only with the caret in a table, and elsewhere what they were, #1884)
  are in the Table menu and the column grip's menu, the caret's
  column checked, and align the columns the selection touches, one step to undo with the selection
  where it was. **They work with Track Changes off and on.** Off, they write the delimiter row as it
  says, in the old row of a pending alignment change and in a pending move's copy too. On, they write
  the delimiter row and one mark, at the end of the text of the header's last cell, that keeps the old
  row (format §3.7, rule 5): one change for the table, whichever columns it changes, with no line or
  blank line of its own. The mark ends its cell's text, so the caret, and a key typed at the end of
  that cell, stay in front of it. Your own pending change is changed in place, and goes, with the old
  row written back as it was, when the old alignments are back; columns that have the alignment
  already are no change, and no notice. The new alignment shows in every row of the column in every
  view, and in Redlines the header text of each column changed has a dotted underline and the header
  row a bar; Simple draws the bar alone, Clean nothing. Its card, on the header row, says "Formatted:
  column Count centered (was default)", with Accept and Reject: accepting keeps the alignment and
  rejecting writes the old one back, and neither changes a byte outside the table's first two lines.
- **An alignment change and what else is pending.** These are the refusals of the fine write, the
  one mark at the end of the header's last cell. With Track Changes on, an operation or a cell
  format that they refuse is written as a replacement of the table, made as it is made with Track
  Changes off, with other people's pending changes left in its old text, so that it reads alike in
  every order of decisions and rejecting it gives the table back (#657, #863; format §3.12). The
  words below are told, in the notice and in the format's words, with nothing written, only where
  no unit can hold the edit (a unit of more than eight blocks, or an unreadable ledger). With Track
  Changes on, a change of alignment is refused while
  another person's is pending ("Bo Chen's alignment change is pending. Decide it first."), while a
  column change is pending, and while the header is itself a pending row change, a row inserted
  above it or moved to the top, or the header deleted or moved ("Accept or reject the column changes
  in this table first.", or the row changes). It is refused too where Markdown would read the mark
  otherwise at the end of the header's last cell, a backslash or an underscore ending its text, say
  ("A marker can't go at the end of this table's header, where Markdown would read it otherwise.
  Change the end of its last cell first, then align."), and where more than two other changes are
  pending in that cell ("Decide the changes in the last cell of this table's header first, then
  align."). With Track Changes off no mark is written, and none of this applies. While an alignment
  change is pending, a column command with Track Changes on is refused, and so is a row command that
  touches the header, with it on or off (Insert Row Above on the header, Delete Row on it, Move Row
  Up on the first row below it): "Accept or reject the alignment change in this table first." The
  other row commands work, and with Track Changes off so do the column commands, which keep the
  change in step with the columns. A key typed at the end of the last header cell is refused, naming
  the change, where it would make Markdown read the mark otherwise or leave more than two other
  changes pending beside it ("Ada Lovelace's alignment change is at the end of this cell, and this
  edit would leave more changes pending in it than can be looked at together. Decide some of them
  first.").
- **An alignment change from another tool,** a format change around the table (format §3.7, rule 5),
  is read, drawn, carded and decided like the one in the header, and is never written. While it is
  pending, a tracked edit right under its table is refused ("Bo Chen's alignment change to the table
  above is pending. Decide it first, or turn off Track Changes."), and so is every column command,
  tracked or not, and every row command that touches the header. The one in the header has no
  closer and no such gap: nothing under the table is refused for it. As above, what is refused here
  is written as a replacement of the table where a unit holds it.
- **An inserted row** is written, decided and viewed as format §3.7 and §8 say: in Redlines its cells
  take the author's tint and its text is underlined in the author's color, with a change bar on the
  row; Clean shows the plain row. A **deleted row** is kept below the table in the file and drawn in
  Redlines as a ghost row at its place, a row of cells in the table's columns: its text struck in the
  author's color on the author's tint, with a bar, not editable; the caret and ↑ ↓ skip it, a press
  on it opens its card and puts no caret there. A deleted header row's ghost is drawn above the new
  header, in the one table and its columns (#1946): in the page it stands after the header line, one
  group of the table's head (`display: table-header-group`, the deleted headers in the order of their
  lines), which the table draws first. So the order a screen reader and a selection read is the new
  header, then the deleted one; the order drawn is the deleted one first. A **moved row** has a double underline and the tint at
  its new place, and a ghost with a double strikethrough at the old; its card is the moved row's, and
  accepting or rejecting either half decides both (rejecting moves the row itself back, with what
  was typed in it since and its comments). The cards say "Inserted row", "Deleted row" and "Moved row" (and
  "Deleted 3 rows" for rows deleted together). Simple draws the bars of the same rows and no ghost,
  tint, underline or struck text: a deleted row has no row of its own there, so its bar is on the
  row that stands where it was (the row below it, or the last row), as the bar of a block deleted
  whole is on the block below (#1877: it had none, and the deletion left no sign), and a moved row's
  bar is at its new place alone. A comment or a highlight that was wholly in a row deleted with
  Track Changes on stays with the deletion until it is decided (format §3.7, rule 4; #1475): the
  ghost row draws the cells without its markers and the commented text in the tint of the comment's
  author, around the struck text, as deleted text in a comment's range is drawn (#1376), and the
  comment's note is in the rail beside the ghost (level with the row it comes back in front of).
  Rejecting the deletion gives the row back with the comment on its words; accepting it makes the
  comment a point comment. A deleted column's ghost cells do the same for a comment in one of
  them, the note level with that cell's row. In a table with a pending move, a comment is not kept
  (it is a point at once, as before), since where its point goes would depend on which is decided
  first. Simple shows what
  Clean shows, the text of an inserted row in its author's color. Rows that another person's changes are in can be moved (their changes travel with them)
  but not deleted until those are decided; an agent that replaces a table with the table it wants
  changes rows and columns as these commands do (format §3.7, "Agents").
- **A table deleted whole** (Delete Table, or ⌫ on a table selected whole) is,
  with Track Changes on, one deletion of the block (format §3.4, §3.7 rule 6); with it off the table
  goes as text. In Redlines the deletion is drawn where the table was, as a **ghost table**: its
  first eight rows, the header's among them, as a table with its alignments, the text struck in the
  author's color on the author's tint, with a bar. Past eight rows the rest are one line, "and 12
  more rows". It is not editable: the caret and ↑ ↓ skip it, and a press on it opens its card and
  puts no caret there. The ghost table of a table that is all the text of the file is drawn only on
  the file's first line and only while nothing follows it (typing near its marker draws it as one
  struck source line; issue #470). The card says "Deleted table (3 columns, 20 rows)"; accepting
  makes the deletion final and rejecting writes the table back. Simple draws the bar and no table,
  and Clean shows the text without it. Your own pending changes in the table fold into the
  deletion, as rejecting them would. Where the fine deletion would be refused (another person's
  pending change in the table, a comment that runs out of the table or that no text next to the
  table can keep, a marker with no place: a code block follows the table with no text between, it
  ends the text right after a code block or a rule, it starts right under a line of text, or it is
  next to a heading with closing `#`s or attributes), it is written as the replacement of the table,
  or of the block that holds it with the line above, with other people's pending changes left in
  its old text (#657, #863); the other comments become point comments where the table was. A
  selection that covers exactly one whole table (blank space beside it allowed), then ⌫, ⌦ or Cut,
  runs Delete Table with the same rules, named refusals included (#858); a table that is all the
  text of the file stays with block editing (issue #470). An agent's replacement is the ordinary
  deletion of a block (format §3.4): it doesn't fold your changes in. Where no unit holds the
  deletion, the words say what to do (#454, #876): put a paragraph or a blank line between, or turn
  off Track Changes, which deletes the table's text.

### 5.9 Command palette and shortcuts

**The command palette** is the toolbar's search (§5.1, #550): ⇧⌘P (Ctrl+Shift+P on Windows and
Linux) shows the toolbar at the caret with the keyboard in it, and typing turns it into a search
over every command that works at the caret and every app command and setting the host offers, each
with its shortcut. One command registry serves the menus, shortcuts, the palette, plugins and
agents.

**One rule inserts any block** (#1580). A line of the palette that is a block (a heading, body
text, a quote, a list, a table, a code block, a callout, a collapsible section, a rule; Insert Image isn't one, since its panel opens after the paragraph would)
has three keys, which a line at the palette's foot names: ↩ does what the line does (Turn into, for
a block's type, and Insert for the rest), ⌥↩ writes a new, empty block of that kind above the block
the caret is in, and ⌘↩ below it. "The block the caret is in" is the top-level one: a caret in a
list item or a quote goes above or below the whole list or quote, never as one more item. The block
goes in as an empty paragraph opened there, as Return opens one (no change of the file while it is
empty), which the command then writes its block on, so a block put at the top of the document, above
a list, is a heading like any other, tracked like any other, and the caret is in it. There are no
block handles.

**Your own shortcuts** (#535, #551). Every command's key is in one book: the command's own, and
over it what the person changed (`settings.shortcuts`, a command's id to a key, or "" for none),
which every window shares. The editor's keys, the menu bar and the title bar's hints and menus all
read it, so a change works at once and survives a restart. Preferences › Shortcuts lists every
command under its menu with its key, and after the menus every command that has a key and no menu
row: a selected picture's alignments, steps, crop and alt text under Image (#1884). Two commands
can come with one key where each acts in its own place (⌘L aligns a table's column, or a selected
picture), until the person gives one of them another. A click on the key records a new one: it needs ⌘, ⌃ or ⌥, Esc
cancels and ⌫ clears. A key that is another command's asks "⌘I is Italic's" with Replace (which
leaves the other with no key) or Cancel; a key macOS keeps (⌘Q, ⌘H, ⌘M, ⌘W, ⌘Space, ⌥⌘H, ⌃⌘F, ⌘Tab,
⌃↑, ⌃↓) and Cut, Copy, Paste, Select More (⌘A) and Select All (⇧⌘A) are refused, with the reason in the row. Quit, Undo and
Redo keep their keys. The pane has its own Filter (typing in it goes there, not to the window's
filter) and Reset All. The commands' keymap comes before every other keymap of the editor, so a
key the person chose beats a binding of the editor's or a plugin's own.

| Action                         | macOS                                                                                         | Windows and Linux         |
| ------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------- |
| Select by steps; select all    | ⌘A (each press a step out, the last the whole document); ⇧⌘A (the whole document at once)     | Ctrl+A; Shift+Ctrl+A      |
| New paragraph, line break      | Return and ⇧Return                                                                            | Enter and Shift+Enter     |
| Track Changes on or off        | ⌘⇧E                                                                                           | Ctrl+Shift+E              |
| New comment                    | ⌘⌥M                                                                                           | Ctrl+Alt+M                |
| Highlight                      | ⇧⌘H                                                                                           | Ctrl+Shift+H              |
| Post a comment                 | ⌘↩                                                                                            | Ctrl+Enter                |
| Next and previous change       | ⌘⌥] and ⌘⌥[                                                                                   | Ctrl+Alt+] and Ctrl+Alt+[ |
| Find, next, previous           | ⌘F, ⌘G and ⇧⌘G                                                                                | Ctrl+F, Ctrl+G and Ctrl+Shift+G |
| Find and Replace               | ⌥⌘F                                                                                           | Ctrl+Alt+F                |
| Clean, Redlines, Plain           | ⌥⌘1, ⌥⌘2, ⌥⌘3                                                                                 | not chosen yet            |
| Simple Look (switch)           | ⌥⌘4                                                                                           | not chosen yet            |
| Bold, italic                   | ⌘B and ⌘I                                                                                     | Ctrl+B and Ctrl+I         |
| Code, strikethrough            | ⌃` and ⌃⇧`                                                                                    | Ctrl+` and Ctrl+Shift+`   |
| Subscript, superscript         | ⌥⌘, and ⌥⌘. (Word's ⌘= and ⇧⌘= are Zoom In here)                                              | Ctrl+Alt+, and Ctrl+Alt+. |
| Link, clear formatting         | ⌘K and ⌘\                                                                                     | Ctrl+K and Ctrl+\         |
| A selected picture: align left, center, right | ⌘L, ⌘E and ⌘R (the same in a table align the caret's columns; elsewhere ⌘E is Use Selection for Find) | Ctrl+L, Ctrl+E and Ctrl+R |
| A selected picture: a step bigger, smaller; crop | ⇧⌘. and ⇧⌘, (⌘> and ⌘<); ⌘K (elsewhere Link)                                   | Ctrl+Shift+. and Ctrl+Shift+,; Ctrl+K |
| A picture's alt text           | ⌃⌘A                                                                                           | Ctrl+Win+A                |
| Body, Heading 1 to 6           | ⇧⌘N and ⌘1 to ⌘6                                                                              | Ctrl+Shift+N and Ctrl+1 to Ctrl+6 |
| Quote, bulleted, numbered, task list | ⌘⌥Q, ⌘⌥U, ⌘⌥O and ⌘⌥X                                                                    | Ctrl+Alt+Q, U, O and X    |
| Check item (task list)         | ⇧⌘U (checks or unchecks the task items in the selection; it replaces CodeMirror's "redo selection" on the Mac, which Redlines no longer binds there) | Ctrl+Shift+U              |
| Code block, table              | ⌘⌥C and ⌘⌥T                                                                                   | Ctrl+Alt+C and Ctrl+Alt+T |
| Show the toolbar               | ⇧⌘P (at the caret; Preferences can dock it)                                           | Ctrl+Shift+P              |
| Show the outline               | ⌃⌘O (View › Show Outline: opens the list and puts the focus on the heading you are reading)  | —                         |
| Ask about the selection        | ⌥⌘K (the box opens at the selection; Return asks, Esc closes)                                 | Ctrl+Alt+K                |
| In a table: next, previous cell | Tab and ⇧Tab (Tab in the last cell adds a row)                                              | Tab and Shift+Tab         |
| In a table: line break in a cell | Return or ⇧Return                                                                           | Enter or Shift+Enter      |
| In a table: insert row above, below | ⌥⌘↑ and ⌥⌘↓ (⌘↩ also below)                                                              | Ctrl+Alt+Up and Down (Ctrl+Enter below) |
| In a table: delete row, move row up, down | ⌥⌘⌫ (also ⇧⌘K), ⌥↑ and ⌥↓                                                            | Ctrl+Alt+Backspace, Alt+Up and Down |
| Move a paragraph, list item or block up, down | ⌥↑ and ⌥↓ (the blocks a selection covers move together; tracked, it is one change that is accepted or rejected whole, format §3.14) | Alt+Up and Down |
| In a table: insert column left, right; delete column | ⌥⌘← and ⌥⌘→; ⌃⌘⌫                                                                 | Ctrl+Alt+Left and Right; Ctrl+Win+Backspace |
| In a table: select cells       | ⇧ with an arrow, ⌘A (cell, table, outward), ⌃L (the row), Esc (a caret)                      | Shift with an arrow, Ctrl+A, Alt+L, Esc |
| In a table: clear cells; delete rows, columns, the table | ⌫ or ⌦ on selected cells; on whole rows, whole columns or the whole table, which go                  | Backspace or Delete       |
| Indent, outdent                | ⌘] and ⌘[                                                                                     | Ctrl+] and Ctrl+[         |
| Paste as plain text            | ⇧⌘V                                                                                           | Ctrl+Shift+V              |
| Zoom in, zoom out, actual size | ⌘=, ⌘- and ⌘0                                                                                 | Ctrl+=, Ctrl+- and Ctrl+0 |
| Larger, smaller, actual text size | ⌃⌘=, ⌃⌘- and ⌃⌘0, or a pinch                                                               | a pinch                   |
| Back, forward between the files a window has shown | ⌃⌘← and ⌃⌘→                                                                 | —                         |
| Show or hide the sidebar       | ⌃⌘S (it opens at what it showed last, Files or Chat)                                          | —                         |
| Show or hide the chat          | ⌃⌘C (the sidebar at its Chat view)                                                            | —                         |
| Preferences                    | ⌘,                                                                                            | —                         |
| With the review bar or rail in focus | J and K for next and previous, A to accept and go on, X to reject and go on, R to reply, E to resolve, U to undo | the same |

Shortcuts are checked against each platform's text-editing conventions, against Word's, and on
European keyboards, where Ctrl+Alt acts as AltGr.

### 5.10 Paste, copy, import and export

| With            | In                                                                                                                                       | Out                                                                                                                                                                                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web pages**   | Paste through Redlines' HTML-to-Markdown converter, which passed all 39 checks on 54 real clipboard captures ([research](research/paste.md)) | Copy as HTML                                                                                                                                                                                                                                                                      |
| **Word**        | Paste, with rules for Word's HTML. Import of `.docx` files with tracked changes and comments ([importer](word-export/import.md))         | **Copy for Word:** Word's own HTML, written to the clipboard natively. Headings keep their look and stay headings, through "Redlines Heading" styles based on Word's Heading styles; tables fit the page; fonts match. **Export** of `.docx` with tracked changes, comments, replies, likes and moves; the data needed for a round trip survives a save in Word ([export](word-export/README.md)) |
| **Google Docs** | Paste. Import through `.docx`, in which Google Docs writes its suggestions as tracked changes                                            | Export of `.docx`, which Google Docs opens with suggestions. Converting a Redlines `.md` file into a Google Doc drops every change and comment ([format §9.5](format.md#95-formatters-and-other-editors)). Later, a bridge to Google Docs suggestions through its API                |
| **HTML**        | Paste                                                                                                                                    | Export from the static renderer, of the newest version by default, because hidden markup isn't removed markup                                                                                                                                                                    |
| **PDF**         | —                                                                                                                                        | Print and export through Redlines' paginator: header rows repeat on every page, rows aren't split, and headings stay with what follows. One paper-size setting serves print, PDF and Copy for Word                                                                                |
| **Markdown**    | Any `.md`, `.qmd`, `.Rmd` file                                                                                                | Clean export (every change accepted), the review view, and Word through the pandoc filter for R Markdown and Quarto                                                                                                                                                              |

**What is built.** Pasting from the web, Word and Google Docs is built: Redlines' converter reads
their clipboard HTML (Docs' indented paragraphs as quotes, monospace runs as one fenced block, table
alignment, nested lists, Word's list and quote styles, #842; Word's forms come from hand-written
fixtures until real captures replace them), and copying out is built: the clipboard's HTML is `documentHtml` with its `office` option, for
Word and Google Docs (inline styles, `<s>` for a strike, code colored, bordered cells with widths,
a quote that reads without its rule, #874; the export's faces, sizes, colors and space between blocks,
from the one table both read, `WORD_LOOK`, #1361), and the selection's local pictures are embedded as
`data:` addresses, sized to the column, where a remote one keeps its address unless the page can read it (#882). It has been checked by
pasting into Google Docs; Word itself has not been checked yet. `@redlines/word` (§6.3)
writes a `.docx` from a Redlines file (tracked changes, comments, replies, tables, format changes,
splits, joins, moves, images and task lists, with the data a round trip needs, #834, #847, #845;
formulas as Word equations, #1362; and a Quarto document's citations and list of works cited from
its bibliography, callouts as boxes, columns side by side and includes in place, #1171, #1363:
[word-export](word-export/README.md) lists each),
reads a `.docx` with its revisions and comments (#840) and maps the result to Markdown with its
marks and ledger (#866), and has Google Docs' differences (#838). File › Export to Word… calls
the writer (#841) and File › Open .docx… the reader (#881; pictures are carried into the images folder after a save panel, #885); the full Word
round trip is still to be wired in, and Copy for Word as a command of its own is not built (an
ordinary copy writes the HTML that Word and Docs draw well: Arial like the export, a task item as a
paragraph of its own and not an item of the bullet list above it, a table 6.5 in wide, a code block
shaded gray, and a quote's paragraphs in `class=MsoQuote`, which Word reads as its "Quote" style,
#1181; and, from Build 23's paste into Word, #1588: a formula as a MathML `<math>` in its namespace,
which Word (Microsoft 365, the Mac's from 16.110) makes an equation of, a line break as a break and a
`<kbd>` or other tag as its words, as the export has them, and a code block as one shaded element
with its room and the space after it, since WebKit rewrites the HTML a page puts on the clipboard
and drops Word's `mso-` properties: [word-paste.md](research/word-paste.md)); File › Print and
Export as PDF are built.

- **A picture copied in Word** reaches a web view at the size it has on the page; Word's own drawing
  format on the pasteboard (`com.microsoft.Art--GVML-ClipFormat`, an Office package) holds the
  original, so the app reads it natively when it is there (`read_office_picture`, only for the window
  that has the keys, up to 50 MB), takes the largest picture under `clipboard/media/` of the
  package when it is the picture that was pasted (larger, of its shape), and saves it in its own
  format; without the package, or with another picture, the paste is the one the page has (#1182).
- **Paste rules:** a pasted table without a header row gets its first row as the header, because
  GFM tables need one. Images pasted from the web keep their URLs. Lists and paragraphs inside
  pasted table cells are kept. Pasting a URL onto a selection makes it a link, replacing an
  existing link rather than nesting one. ⇧⌘V pastes plain text. Copying cells puts tab-separated
  text and an HTML table; pasting a range into cells is §5.8. In a document so long that the parse
  can't reach the caret within the paste's time, a paste into a table cell or a heading still lands
  as on a short one: in a cell as one line (`x \| y<br>z`), and in a heading with its first
  paragraph on the heading's line and the rest after the heading (#2133).
- **Plain lines pasted in a quote or a list item stay in it.** A paste of plain text of more than
  one line (plain text, Redlines' own copy or ⇧⌘V) made in a quote or a list item puts its later
  lines in the same quote or item: each takes the quote marks as they are and the list markers as
  spaces, a blank line in a quote is `>`, and two blank lines between paragraphs are one. Lines
  already quoted, in a quote, or all indented to the item's text, in an item, are kept as they
  are; a list in the paste stays nested under the item. The lines go in as they came, as before,
  where the whole list or quote the caret is in holds a change's marker or a comment, anyone's,
  the author's own too; where a fence, a rule or underline, or an HTML line is among them, or two
  blank lines in indented code, which the container would read otherwise or Track Changes would
  write otherwise; where the caret is between a quote mark and its space; and in a table's cell,
  which its own paste handles. Track Changes off and on decide alike, from the text alone (#2191,
  #2259). Markdown and a page's HTML are placed as before.
- **Copying only deleted text.** A selection that holds only pending deleted text, in Simple or
  Redlines, copies what is seen: the struck text, as plain text, with no marks. Clean shows no
  deletion and copies nothing. Any other selection copies its newest text.
- **List items pasted into a list item.** A paste that is only list items (bullets, numbers or
  tasks, nested or not, from Markdown or from a page's list) made at a caret, or over a selection,
  inside a list item adds items to that list, as Return does, and never text inside the item. At
  the end of an item they follow it at its level (after its nested items, when it has some); at the
  start of a non-empty item they go before it; in an empty item they replace it, at its level; in
  the middle of an item, or over a selection inside it (the selection is deleted first, and may
  reach into the next item), the item splits at the caret and they go between the halves. So
  Return and Tab after an item, then a paste, make the pasted items its sub-items. That holds in
  the empty sub-item that Return and Tab open under a line of text too, which Markdown can't hold
  until it has text (the file would read its line as the underline of the text above). With Track
  Changes on, what is typed or pasted there is written against the file, as Return, Tab and the
  text in one insertion, so that it has the structure an untracked paste has, and rejecting it gives
  the text back as it was (#1567). Where such an empty item is in the file already (`  - t⏎    - `,
  a heading's underline to Markdown), what is typed or pasted in it is written, with Track Changes
  on, as its line typed again after the text above, in one replacement, and the pasted items fill
  it as they do anywhere else (#1652). An insertion's underline runs under its text, never under the
  indentation or bullets of its lines. The indentation that all the pasted lines share, as items
  cut from deep in a list bring, is that list's and goes (#1652). Pasted nesting keeps
  its relative depth. The pasted items take the target list's kind, so that the result is one
  list: a `1.` item pasted into a bullet list is a bullet, a bullet pasted into a numbered list
  is the next number (the same number in a list numbered alike), a task keeps its checkbox, an
  item pasted without one into a list of tasks is a task not done (as the item Return makes
  there), and nested items keep their own markers. A loose list stays as loose as it was, and the items of a
  loose list pasted into a tight one are tight there, as any pasted item takes the target's
  spacing (#1566: cut from a loose list and pasted into an empty item, they went in as text, two
  markers on one line). With Track Changes
  on the new items are one insertion, written as Return and typing write them, and every order of
  decisions reads alike. One Undo takes back the whole paste, the selection's deletion with it.
  A paste that went in as text left its first marker in the item, two bullets on one line
  (`- - Example`, #1876), so every shape a list comes in is read as items: a marker with nothing
  after it at either end of the paste (what a selection that stops at the start of the next item's
  text copies, and a page's empty last item) is left out; indentation that all the lines share
  goes, in tabs as in spaces; an item that holds more than text and nested items (a second
  paragraph, a quote, code) keeps its lines, at the depth of its new place; an empty item is empty
  with white space after the caret, and with the closer of its own insertion behind it (a marker
  typed with Track Changes on, then a paste); at a line break inside an item's text the break
  becomes the items' own, as it becomes the new item's for Return; and at the end of a heading in
  an item the items follow it. What follows the list in the paste (the sentence after the
  bullets, a heading, code, more lists after those) goes right after the last pasted item, as
  blocks of their own outside the list (in its quote, where the list is in one), and the items that
  were below the caret go on after it as a list (#2342, the owner's decision on #1876): the pasted
  block stays together, no marker of the paste is written into an item's text, and both lists stay
  as tight as the list was (inside the last pasted item it would give every item of the list
  paragraph spacing). Pasted into a nested item, it goes after the item of the outermost list that
  holds the items, so that no line below has to move. A numbered list below it goes on from the
  last pasted number. The same with Track Changes on: the items and what followed them are one
  insertion where that is written as it is; where it isn't, what followed is tried right after the
  last pasted item and right after its text, and where neither has a fine form the list's
  replacement is written, the caret after the last pasted item. A place inside another person's
  change is never taken, with Track Changes on or off, and where the replacement would write their
  change again, what followed goes after the whole list instead, as before (#2395). In a tight list a pasted item's blank line
  goes where the block after it needs none (code, a quote, a heading, a list), and the list stays
  tight. One Undo takes back the items and what followed them. With Track Changes on, where the
  items can't be written as one insertion (an item that holds code, anywhere but at the end of an
  item, another person's mark beside the caret), the unit around them is replaced, with the items
  written as items (format §3.12), and the notice says so: the paste never goes in as text there.
  In a list of tasks it does, as before, since a widened change of a task can start between its
  bullet and its box (#2043, which #1993's rule for a mark at a task's box settles).
  A paste of items goes in whole or not at all (#2107). Its steps (the marker's space or the
  selection's deletion, the items, what followed the list) are one step to undo, and each is
  tried on the text it will meet before it is made: a first step that would be refused sends the
  whole paste in as text; a later one that would be refused or asked about puts its part in as
  text instead (the items at the caret, what followed as a paragraph of its own under the last
  pasted item); and where any of the pasted text is still missing at the end, the paste is taken
  back and goes in as text. What followed the list always goes in, however far the parse has read
  the document (#2091). A paste far down a very large document takes the time a key there takes:
  it reads the tree parsed through the caret's block, as every key does (#2115), so what it writes
  is what it writes on a short document, however long the parse (#2109).
  Pasting list items into a paragraph outside any list, a paste that starts with anything but a
  list (a paragraph and then bullets: its first line is text at the caret, and no marker stands
  in an item), a selection over a marker, and places where Return itself works another way
  (inside a code span's marks, inside a heading in an item) go in as text, as they did. Right
  behind a code span's closing mark the caret is in text again, and the items are items.
- **Images.** Image files dropped on the editor, image data pasted (a screenshot, an image copied
  in Preview, an image file copied in Finder) and Insert › Image… (the Insert Image command, which
  asks for files in the system's panel) all do the same. The file is copied into the folder for
  images, never moved, and a link to the copy goes in, relative to
  the document (`![](images/screenshot.png)`), so it works on GitHub and in other editors. A paste
  goes in at the caret. Where the caret is somewhere no image would be drawn (front matter, an HTML
  block or tag, an HTML comment, display math, a link's address or its `](`, inside another image's
  link, a pending change's marker), or where the link would break the syntax around it (a heading's
  `#`s, its closing `#`s, a bullet, a number, a quote's `>`, a rule or a heading's underline, the
  start or the end of an HTML block, a blank line between blocks), the image goes on a line of its
  own after the block the caret is in, the nearest place where it is drawn, and nothing is said
  (#1601). Where Track Changes takes nothing in front of the next block (a list, a quote), it goes
  at the end of the block above instead, set apart by a blank line. The empty line the caret is on
  after Return or Shift-Return is no blank line between blocks: the image is written on it, in the
  list item or the quote the line is in, and takes the place of the no-break space that holds
  Shift-Return's line, as the first character typed does, and text pasted there (#1886). Pictures pasted as HTML, from
  another app, go there too, with the rest of the paste. In code it is refused, with the reason. A dropped file lands between blocks (#674): a block of its own at the gap
  between top-level blocks nearest the pointer, never in the middle of a paragraph. Over a list
  item it lands in that item (#2191): as the item's own paragraph under the block the pointer is
  over, the innermost item where items nest, after a blank line, at the item's indent (`>` too on
  the blank line in a quote), and the list turns loose; an empty item takes it as its text. Above a
  list's first item, below its last and between two lists the gap is the list's own, between
  blocks, and so it is where the item can't take it as it is: under code or a table in the item,
  or where the write would fold another person's pending change, split it or change it once
  accepted or rejected (#2260). That is tried only where another person's change is in the list,
  so a drag over other lists costs what it did; a file's links are written once it is saved, and
  the item is asked again then: where it no longer takes the picture, the picture goes under the
  list, as a drag there puts it, and keeps its link. The list's end is read from a parse that
  reaches it; where that can't be had at once, or the gap under the list would move another
  person's pending change, the links aren't written and a notice says so. Beside another person's pending
  change, a pasted or dropped picture goes only where every order of deciding the two people's
  changes, each accepted or rejected, gives a sound file with theirs whole (#2412, #2418): where it
  was put; put on an item's bullet, at the start of the item's text; else after the blocks their
  change reaches into, else in front of them, and a notice says where it went and whose change
  kept it there, naming the block it went after or in front of (the list, the table, the quote, the
  code block, the heading, the text; #2191). Where only a write without tracking leaves theirs whole, the person is asked
  first, in words that name whose change it is and where the picture goes, and before the picture
  is saved, so that Cancel leaves no file behind. With Track Changes off nothing is asked: the
  plain write is judged the same way, and where no place leaves theirs whole it goes where it was
  put. A gray drop line shows the gap while files are dragged over the
  text, from the item's text in an item and across the column between blocks (in the Mac app the system hands the window only the
  drop, so there the line isn't drawn live and the image lands where it would have shown). A drop
  over the sidebar, the title bar or the ground below the text goes where the caret is. The image
  shows at once. The caret ends at the end of the links, as after any paste. The preview draws an
  image whenever the selection has no end inside its syntax: a click on it selects it (an outline
  and its handles, its Markdown or HTML hidden; the source shows in Plain; the picture takes no
  pointer, its frame does, so that macOS's Live Text never lays selectable lines over the text in
  it, #1365), and the caret steps over it as one unit with the arrows. Several images go in as links a space apart, and nothing else
  is written. A dropped file, or an image file copied in Finder, keeps its name, and pasted image
  data, which has none worth keeping, gets one made of the time (`image-2026-11-12-153012.png`). A
  name that is taken gets `-2`, `-3` and on, and no file is ever replaced; an image that is in the
  folder already is linked, not copied. With Track Changes on, the link is the person's own tracked
  insertion, and Undo, named Insert Image, takes it back in one step. Rejecting the insertion or
  undoing it takes back the link only: the file stays in the project’s folder for images, where it can be seen and
  deleted by hand, because Redlines never deletes a file it might not be the only one to want. A
  document with no file yet asks to be saved first, since there is no project folder to save in. The
  person may go on writing while the images are saved: the links go in where the paste or drop was,
  ahead of what was typed there meanwhile. A selection that a paste replaces is replaced only while
  all of it is still there; what was typed in it stays, and the links go after it. A document that
  was replaced meanwhile gets none of the links, and the person is told, the files being where they
  were saved.
- **Save As takes the pictures along** (#1350). When Save As puts a document in another folder,
  the app copies its local pictures, never moves them, since another document may show them.
  A picture whose link stays inside the document's folder (`images/a.png`) is copied to the same
  path beside the new document, so its link doesn't change. One whose link leads out of the folder
  (`../images/a.png`, or a path from the root) is copied into the new place's folder for images,
  and its link is pointed at the copy, which the Save As writes too. A reference-style picture
  (`![a][r]`) goes along by its link definition (`[r]: ../images/a.png`), which is pointed at the
  copy the same way. The new link is an edit of the address alone, as any edit is: tracked when
  Track Changes is on, nested in another person's pending change when it is inside one, and with
  Track Changes off, asked about before it is written in their change, which is never dropped
  unasked. A picture the new place reaches already, or that the preview never showed, is left
  alone. A picture from outside the old project, which the preview shows (below), is left where it
  is until the person says so: the notification asks "2 pictures this document links to are outside
  its folder, in ~/shared. Copy them to the new folder?", and Copy puts each into the new place's
  folder for images and points its link at the copy as one more edit (#1557). Inside a repository
  the project is the repository, so a picture anywhere in it goes along without a question, as it
  did. A notification says how many pictures were copied and how many links changed. When the
  pictures can't be copied at all, a notification that stays says the new file's pictures will
  show as missing; when the links pointed at the copies can't be written, the document's notice
  says so, and Save writes them.
- **File › Move To…** (#1350) moves the document's file to the place the save panel chooses, in
  any folder, as Finder would (across volumes, a copy and then the original removed), and never
  over a file that is there. Its pictures go along as for Save As. When links had to change and
  the document had no unsaved edits, the move writes them too, so the moved file shows its
  pictures; with unsaved edits nothing else is written unasked, and the document's notice says
  Save writes the links. Rename keeps to the file's folder; Move To… is the way to another.
  Across volumes the copy is checked whole (its length, synced to the disk with its folder, its
  mode and time kept) before the original is removed, and an original that can't be removed is
  said ("Copied to …, but the original at … couldn't be removed."), the document being the copy.
  While the document is open in another window too, Move To… and Rename say "Close the
  document's other windows to move it" (or rename it): the other window would go on at the old
  place.
- **Pictures stay files; a copy can hold them inside** (#1604). A picture Redlines adds is a file
  beside the document, never a `data:` address in the text: files show on GitHub (which removes the
  `src` of a picture inside a file, in a file, an issue and a comment), cost an agent nothing to
  read, and change one line of a diff. File › Save a Copy with Pictures Inside… writes one file for
  sending, each local picture written inside it, through a save panel (`Report (Pictures Inside).md`),
  and says that GitHub won't show them and an agent reads every byte; the document is unchanged and
  the copy holds no tracked change of its own. When a document opens with pictures already inside
  its text, a quiet notification says that they don't show on GitHub and cost an agent many tokens,
  and offers **Save as Files**: each picture becomes a file in the folder for images, named
  `picture-<n>`, and the text points at it, as one edit that one Undo takes back. Track Changes
  doesn't mark it, since the pictures don't change, and the notification says so.
- **Find Pictures… mends a move made elsewhere** (#1350). When a document opens with local
  pictures that aren't where its links say, as after a move in Finder, a notification says how
  many and offers Find Pictures…. It looks first at each link's own path from the folders the
  document was in before, then for each picture's name in those folders and in the document's
  project, in one walk for every name. The folders before are those of the documents the app
  remembers its windows held, of the same name elsewhere, but not one too broad to look through
  (the home folder, the disk's root) or whose document the window may no longer use. It passes
  over hidden folders and `node_modules`, looks at no more than 20,000 files and folders and for
  no more than five seconds, stops when the window closes, and says when it stopped. Only
  pictures count, by name and by bytes. A name found more than once is taken only when the files
  are the same, byte for byte; otherwise the picture stays missing, and the notification says
  they have copies that differ. A picture found inside the project is linked where it is. One
  found outside it is copied only once the person says so: the notification asks "Found 2 in
  ~/old/project. Copy them here?", and Copy puts each beside the document, at the link's own path
  when the link stays inside the document's folder, or else into the project's folder for images.
  The links that changed are pointed at the pictures as one edit and one Undo, tracked as any edit
  is, and a notification says what was found and where.
- **A missing picture is a box** (#1350). A local picture whose file isn't where its link says,
  as after a move made elsewhere, is drawn as a box with its file's name, in the grays of an
  include's block, with Find…, which is Find Pictures…, beside the name; a remote picture that
  fails is its alt text, as before. Find… takes the press: the caret stays where it was.
- **Where images go** (#523) is one folder for the project, Preferences › Editor › Images: `images`
  (the name can be changed) in the project folder the sidebar shows, which is the repository's root,
  or the document's own folder where it is in no repository. Every document of the project saves
  its images there and links them by a path from where it is (`../images/shot.png`), so the
  preview, which loads from the project folder, finds them from a document in any folder below it,
  a hidden one included. An image dragged in from elsewhere is copied in, never moved, and nothing
  is ever replaced: a taken name gets `-2`, `-3` and on, and an image that is there already, byte
  for byte, is linked and not copied again. A document that is in no project keeps an `images`
  folder beside it. A document in the home folder or at the disk's root has no project (#451): the
  images that are added to it are copied into its own folder. The setting can't
  name another place on the disk. A link may lead further than the project, to a picture that
  several documents share, such as `../shared/map.png`, and the preview shows it, with a repository
  or without (#1557): a picture shows when it is anywhere in the home folder, and for a document on
  another drive than the home folder's, anywhere on that drive, hidden folders and files left out.
  That reach is for pictures alone: no sidebar lists it, no agent browses it, and nothing in it opens
  but an image, in Preview. Only when the person asks does one picture in it get read: Alt Text
  (`image_for_agent`) hands the one picture to the agent, and Crop (`image_for_crop`) hands it to
  the page. Neither reads anything else there. The reach is never the whole disk: for a document on
  the system volume (on a Mac, where firmlinks give it the data volume's device id, told by name: `/System`, `/bin`, `/sbin`, `/usr` but `/usr/local`), outside the home folder's drive, it is the document's own folder. Redlines still adds no picture outside the project's folder for images,
  and Save As and Move To ask before one from outside the project goes along. For a picture in
  Documents, Desktop or Downloads macOS may ask once whether Redlines may read that folder. Only
  image files go in, by their
  names and by their first bytes, and no larger than the preview shows (50 MB). None goes in code,
  and the editor says why before anything is saved. In Plain, which shows the file's own text, a
  pasted or dropped picture's Markdown goes in as text at the caret, or at the text it is dropped on,
  on that line, whatever the line is (an item, a quote, a table row, a code block): no place is
  looked for and nothing is moved (#2326). With Track Changes on it is asked about first, as a
  paste of text there is, and goes in without tracking on Make Edit. Images
  pasted from the web keep their URLs: a clipboard with HTML on it, such as an image copied in a
  browser, is left to the HTML.
- **An image dragged from the sidebar** (#681) is inserted as `![](path)` in a block of its own at
  the same gap as a dropped file, in the list item under the pointer or between blocks, with the
  same drop line. In Plain, the source, it goes in as text at the text under the pointer, or at the
  caret off the text, with no drop line, as a file dropped from Finder does there (#2193); with Track
  Changes on, Plain takes no such drag. It is the project's own file, so it is
  never copied: the link is its path from the document. It is one step to undo, and a tracked
  insertion with Track Changes on, and is refused where an image may not go (in code, say). A
  picture dropped between blocks, from the sidebar or from Finder, leaves the text above the drop
  where it is on the screen and grows down from the drop, even on the last screen of a page, which
  the editor would otherwise keep at its end as the document grows (#1574).
- **Cropping an image** (#624). Image › Crop… puts a crop box with a handle at each corner and edge over a
  local image; Return or Done applies it, Escape cancels. With the keys alone: the arrow keys move the
  box, Tab reaches each of the eight handles (named, "Top left corner, crop handle"), and the arrow keys
  on a handle resize from that side or corner (Shift for larger steps); the box's size is spoken once
  after a run of key presses. The app writes the part inside the box as
  a copy beside the others in the project's folder for images (`photo-crop.png`, numbered when the
  name is taken), and the Markdown points at the copy, keeping the text, the title, the width and
  the alignment. The original stays, so rejecting the change gets it back. With Track Changes on
  the change of the address is an ordinary tracked change, never refused, and one Undo takes it back.
  It needs the picture as it reads (not Plain) and a host that can write the copy.
- **Editing an image in Preview.** A double-click on an image opens its file in Preview (and the
  command Edit Image in Preview, `image.edit`, does the same for the image under the caret or in
  the selection, which the toolbar's Image menu offers). The editor only hands the host the
  image's path as the document writes it (`EditorOptions.openImage`); the app resolves it from the
  document, and opens it only if it is an image inside the project folder the sidebar shows, below
  no hidden name, not a program, an alias or a link that leads out (the rule of a link to an image
  in the sidebar, `open_default`), and says why when it isn't. A remote image has no file, and a
  double-click on it does nothing (it selects no word either). A page or an embed gives no hook:
  a double-click there does what it does anywhere in the text. The second click of the pair
  selects no word. When the person saves in Preview and comes back to the window, the app asks the
  stamps (modification time and size) of the images the document drew, and loads again, from a
  URL with a version, the ones that changed and no other; the document's text is never touched. It
  looks when the window regains the focus rather than watching the files, since the app watches a
  document's own file alone, and the picture of a file that is gone stays as it was.
- **A paste never creates marks from the clipboard's content.** Pasted text that holds Redlines
  markup is pasted as its newest text, without the markers or the ledger, so a paste can't forge
  someone else's change. Copy works the same way: Clean and Redlines, in either look, copy the newest text, and Plain
  copies the source. With Track Changes on, the pasted text is the paster's own insertion. A copy that starts at the first letter of a heading, a list item, a task or a quote and goes on past its line takes the block's hidden markers along, so that the paste keeps its style, as a copy that holds a paragraph's end does in Word; one within the line, or from inside the text, is the text alone (#1360).
- **Fonts:** each of a theme's fonts has a twin with the same character widths that Word and
  Google Docs both have (§6.6). The PDF embeds Redlines' own fonts, and Copy for Word and exports
  name the twins, so a page breaks its lines in the same places in the PDF, Word and Google Docs.

### 5.11 First run (desktop)

The desktop app asks a few questions the first time it starts. Every change and comment needs an
author, and Redlines has no accounts; the first screen asks who you are, and the color your changes
are drawn in, and the rest set up the agents and the Mac and show a short tour. What is built, screen by screen, is §5.11a. In an app
that embeds Redlines, the identity comes from that app's login and there is no first run. Changing
your name or email, or your color, later never rewrites old files (a color is no part of a file); a
new email under the same name becomes an alias in the ledger ([format §5.3](format.md#53-people)).

#### 5.11a The first-launch onboarding (#1206)

The first time the app starts it shows an onboarding of a few minutes, in two windows: the first
run's window, with a welcome, three questions and an offer to try the app (#2351), and then a tour,
which is a thing of its own (#1871).
The first run is a **window of its own** (#2350), never a sheet over Preferences or anything inside
it: the first window opens it, and it shows its screens in the alert's look (§3.1). It has no window
buttons and no title drawn; it is as wide as a sheet times the window zoom, as Preferences is, and
fits its height to each screen as the screen is drawn, so that nothing in it scrolls. Only where a
screen is taller than the Mac's screen (a large zoom on a small Mac) does the window stop at the
screen's visible height, and then the screen's words scroll with its buttons in view under them,
and the scroll bar is drawn all the time, so that the person sees there is more (#2351). Esc and
Tab work wherever the focus is in it; the File menu's Close closes it as ⌘W does, and so for
Preferences, which has no window buttons either. Its text keeps the sizes of the window's frame
(`--rl-size-ui-frame` and `--rl-size-ui-small-frame`) at every text size, as the title bar does,
and it takes the window zoom the app hands a new page (`src/zoom-level.ts`), so that it grows with
the zoom as Preferences does and not with the text size. It is a
window of its own because it holds the app's install commands, which the window that draws
documents is never granted. Then comes the **tour**, which the document window runs when the first
run's window says it is done (through the page's storage) and closes.

The screens go from one to the next by the keyboard alone: each opens with the keys on its first
field, or else on its default button. Every screen's buttons start with **Skip Setup** at the left,
which ends the first run with no tour, and each question has **Back** and its default button at the
right. Return in a field goes on as the default button does; on a button it presses that button, on
a swatch it chooses it. What was typed and chosen is kept going Back and forth, and saved by each
question's default button.

0. **Welcome to Redlines.** No count. The app's icon, the title, and the website's words: "The most
   beautiful Markdown editor. **See every change.**" (that line in the theme's red, the one accent),
   then what the app does in a sentence, and "Three short questions, then a document to try it in."
   Buttons: Skip Setup, and **Get Started**. Esc is Skip Setup here.
1. **Sign your changes** ("1 of 3"), with the line "Your name goes on every change and comment you
   make, so the people you work with can tell who did what." Your name and handle side by side,
   filled in from git where it can (the same fields as Preferences › General), and else from the
   Mac's account: its full name, and a handle from its short name (#1323). One caption under the two
   fields says where they came from, in plain words (#1869): "Filled in from your git settings."
   when git's `user.name` gave the name, "Filled in from this Mac’s account." when the account did,
   and "The name is from this Mac’s account, the handle from your git settings." when the handle is
   git's email and the name the account's. The app's `identity` command says where the name came
   from (`source`); the page doesn't guess it. Each field is described by the caption
   (`aria-describedby`), so VoiceOver reads it with the field. There is no caption when the app
   found neither (the name is `Me`), when the fields are what Preferences already hold, or when they
   start empty. It goes as soon as either field is edited, since it would no longer be true, and
   keeps its line, so that the buttons don't move. Preferences › General › You shows the same guess
   as placeholders, with no caption. And **your color** (#1316): the theme's eight author colors as
   a row of swatches, red chosen, with a line under them that shows a change in it ("Your changes
   will look like this and this."). The swatches are one group for the keyboard: the arrows, Home
   and End choose, and Return on one doesn't go on. **Continue** saves the three as Preferences
   would; Esc goes on and saves none.
2. **Your agents** ("2 of 3"), with the line "Mention an agent in a comment, or ask it about what you
   selected. It answers in the document, and its edits are changes in its own name." The agents
   found on this Mac, a row each, and, only with more than one, which one answers when no agent is
   named (Preferences › Agents: the agent's sheet, Use when no agent is named). Under them **Teach
   them Redlines**, checked: the Redlines skill for the agents found (what Preferences › Agents
   installs, for Claude and Codex), so that they keep changes and comments when they edit a Markdown
   file outside Redlines. Its line says where it is written (`~/.claude/skills`,
   `~/.agents/skills`, for the agents found) and that an older copy is kept beside it; the note on
   Claude Code's plugin is left to Preferences › Agents. Where no agent found takes the skill (only
   OpenClaw, say), the row isn't shown and nothing is installed. It is installed as Continue is pressed, and
   the next screen says so only when it failed, for which agent if for one and not the other, with
   "Preferences › Agents can try it again". Until the agents are found the keys are on the line
   that says they are looked for (a status, which VoiceOver reads as it changes) and Continue waits;
   then they go to the choice, or with nothing to choose to Continue. The choice is kept going Back
   and forth. A line at the foot says where other kinds of agent are added: "OpenClaw, or
   another kind of agent: Preferences › Agents › Add Agent…". With none found it says so, names the
   kinds Redlines runs and points to Preferences › Agents, and offers no skill; on Windows it says
   that agents aren't available there yet. Esc goes on and saves and installs nothing.
3. **Finder and Terminal** ("3 of 3"), with the line "Two things Redlines can add to this Mac. You
   can add either later in Preferences › General." Two rows, each with a checkbox, checked, and a
   line on what it does: the Quick Look preview (the app's two extensions, the preview and Finder's
   thumbnails: the app turns both on itself, as Preferences' Turn On does, and only where that
   doesn't take opens System Settings and names the two switches; where both are on already the row
   says "Already on.", its box checked and greyed, and installs nothing, #1872), and the command
   line (`redlines` in `/usr/local/bin`, as Preferences › General installs it). Nothing is installed
   before **Install and Continue**, which reads **Continue** when nothing is checked; a row left
   unchecked is skipped, and a row that fails says why and where Preferences can try it another
   way. What each install said stays in view until Continue. Each install is the app's own command:
   the onboarding writes nothing itself. Esc goes on and installs nothing.
4. **Try it in a real document.** No count, and the line "A short document is ready, with changes
   and a comment in it. Four small things to try, about a minute. It stays in Help › Welcome to
   Redlines." The four things are the tour's cards, and Help › Welcome to Redlines is the way back
   to the document after any ending. A small picture of it shows its first lines with their
   changes. **Try It** ends the first run and the tour follows;
   **New Empty Document**, at the left in Skip Setup's place, ends it with no tour, and so does Esc.

**Welcome to Redlines** (#2351) is the app's own document to try it in (`welcome-document.md`,
bundled into the app alone): a heading, two short paragraphs in the website's words and a line
that says what to try, with real tracked changes by a made-up colleague, Bo (a substitution and a
deletion to accept or reject, and a comment), and an insertion by Claude, with its reason, which
also answers Bo's comment in its thread. It opens with Track Changes on, under its own name. It is
edited as any document is, but it is no file and never one: it has no path, nothing in it is ever
unsaved (no "Edited", no question on closing or quitting, no autosave), it is never a recent
document, and no session or crash recovery brings it back, since nothing holds it. Save and Save
As ask where to write a copy, and the window then holds that copy, an ordinary document of the
person's. A file the app is given never takes its window's place. **Help › Welcome to Redlines**,
in every build, opens it in the window it is chosen in when that window holds nothing, and
otherwise in a window of its own, of which there is only ever one (`open_welcome_document`).

**The tour,** in the document window, which comes forward (#2351). It opens Welcome to Redlines
in the first window if nothing else is open in it. Where that window holds the person's text, the
document opens in a window of its own and the tour runs there (the page's storage tells that
window, `redlines.tour-pending`), never over the person's text. It shows four cards, one at a time, each
counting its place ("1 of 4"), the words to look for in bold. The first three each ask for one
thing, point at where it is done, and wait for it: when it is done the card says so a moment and
the next comes by itself. **Next** goes on at any time and is never disabled; **Skip Tour** and Esc,
wherever the keyboard is, end the tour (but not while an input method composes). While a card
waits the keyboard stays in the document, so that the person can type and use the keys of the
views and the review; the card's foot names its keys, "⌥⌘↩ Next · Esc Skip Tour", and ⌥⌘Return
presses Next from anywhere (⌥Return is the editor's: a new block, a line break in a table cell).
Each card is read as it comes, through a polite live region (its title, its place, its words and
its keys), and what is done of a step is a status that is read as it changes.

1. **Make a change**, at the Redlines pen: "Track Changes is on. Type a few words anywhere in the
   document." Once a change of the person's own appears, the card adds "✓ **That's your change**,
   in your color, signed" with their name.
2. **Switch views**, at the views button: try **Clean**, the text as it will read, and **Plain**,
   the Markdown itself, then come back to **Redlines**. A tick for each view as it is seen, which
   says "seen" to a screen reader; Redlines' only after the other two, and the simple look counts
   as Redlines.
3. **Accept or reject**, at Bo's change in the document, every part of it ringed: "Bo suggested a
   change here. Hover over it and choose **Accept** or **Reject**, or press **⌥⌘]** and then
   **A**" (the key Review › Next Change has now, or no keys where the person took it away). The
   card stands under the paragraph that holds the change, so that it covers none of it, and under
   the hover card the change opens. Once it is decided, either way, the card says so, and, with
   the change gone, stands in the middle of the window.
4. **You're all set**, in the middle of the window, with no arrow: mention **@Claude** in a comment
   (⌥⌘M) and it answers in the thread; **⇧⌘P** finds any command; the document stays in **Help ›
   Welcome to Redlines**. Its one button, **Done**, has the keyboard. Review Changes, if a step
   opened it, is closed as this card shows.

**Skip and resume.** Esc on a question goes on to the next and saves nothing of it; **Skip Setup**,
a button at the left of the row, ends the setup from any screen, and the tour with it (the setup's
window tells the document window "skipped", and no tour starts). A question's answers are saved by
its default button. The app notes that the onboarding began, and that it finished when the person
leaves the offer, by Try It, New Empty Document or Esc, or leaves the welcome by Esc, or chooses
Skip Setup on any screen: from then on it is never shown again, and Help › Welcome to Redlines is
the way back to the document to try it in (`redlines.onboarding` in the page's storage); closing its window (⌘W) or quitting in the middle
starts it again at the first screen at the next launch,
with the answers so far filled in. An app that already has settings from an earlier build is not
on a first launch and never shows it. Only the first window of a launch shows it, never a window
opened for a document or for text.

**Afterwards, in Preferences.** Name, handle and color: General › You. Default agent and the skill: Agents.
The command line and Quick Look: General. The tour has no place there; a dev build (no
`redlines_release`, as for the dev log in §5.11) has Help › Replay Onboarding, which opens the
same setup window and then runs the tour, at any time. To try the real first run, Help › Start as
a New Install… (#1874) asks, then sets aside everything a first run wouldn't find (the app's
settings and saved windows, the name, handle and color, the agents' settings and answers, the skills
and the command line's link it installed, its caches, the web view's storage, its preferences, and
the choices for the Quick Look preview and thumbnails, which go back to the default a first run
finds),
in one dated folder in `~/Library/Application Support/Redlines Set Aside`, and starts again; Help ›
Restore My Setup, which can be chosen while a setup is set aside, asks, puts all of it back and
starts again. Nothing is deleted: what a new install made is moved into `Redlines Set Aside/Test
installs`, and each step can be run again after any interruption and finishes the job. The app
never empties `Test installs`, which grows by a folder with each test install: it holds nothing
of the person's own setup, and is safe to delete by hand. While a
setup is set aside, every start says that this is a new install. Where the command line's link is
in `/usr/local/bin` and only an administrator may take it away, macOS asks for one in its own
dialog, as it did when the link was made, and the app never sees the password (#2349); Restore
makes the link again the same way. When the person cancels that dialog the link stays, everything
else is still done, and the start's warning says what stayed. In a debug build,
`REDLINES_ADMIN_ANSWER=cancel` answers the dialog as cancelled before it shows, for an unattended
check; nothing answers it as allowed. The logs stay, and so do which app opens `.md` files and
Quick Look's registration, which macOS makes again for any copy that runs; it is the choice that a
first run reads. `src-tauri/src/new_install.rs` lists every place.

### 5.12 Feature list

**Must (v1):**

- the command palette (§5.9, the toolbar's search);
- a folder sidebar (written), Quick Open and folder search, which folder chat also needs;
- links from pasting a URL onto a selection (§5.10), and ⌘-click to open one (§5.2);
- R Markdown and Quarto chunk options kept byte for byte.

**Should (v1 if time allows):**

- a selection toolbar: Comment, Suggest, Ask, and formatting. Written as the toolbar (§5.1), which
  opens on ⇧⌘P and on right-click rather than floating over a
  selection by itself, with Ask (§8.5); Suggest and the agent's fix, shorten and rephrase are not in
  it yet;
- a slash menu that opens only at the start of a line or after a space, and can be turned off;
- heading and list folding, per viewer, with a count of hidden changes on a folded heading;
- dragging sections in the outline, and moving blocks with the keyboard, tracked as moves;
- `[[` autocomplete that writes standard links (`[text](file.md#heading)`), which work on GitHub;
- captions of images (resizing and alt text are built, and a figure's caption in a `.qmd`, §5.2); callouts (§5.2: GitHub's, Obsidian's and Quarto's are built); Mermaid editing with a live preview;
- a copy button and a wrap toggle on code blocks (the colors are written, §6.4);
- a list of the document's bibliography to pick a citation from in `.qmd` and `.Rmd` (not built; citations are drawn as chips, and when the front matter names a bibliography (`bibliography:`, a BibTeX or CSL JSON file beside the document, read as §6.5 says a window reads the files its document names, again only when the front matter changes or the window comes back to the front, and a card says once that one can't be read or holds no entry) a chip says what the style prints, Chicago author-date by default, `(Knuth 1984)`, and APA's or numbers when `csl:` names one of those (`packages/citations`, loaded only by the app, #1171); the Word export writes the same text. Other CSL styles are drawn as the default. A locator in brackets right after a citation that is part of the sentence is its own, as pandoc reads it: `@knuth1984 [p. 97]` reads "Knuth (1984, 97)"; a bracket there that holds no locator (a number, or a locator's label and a number) stays text. An include's citations are printed with the document's, as Quarto reads the include, so two works of one author and year are lettered alike in both and the list holds the include's works too (#1540). A key the bibliography lacks reads as Quarto prints it, in bold with a question mark, "(**knuth1984?**)", in the editor and the Word export alike, whose notice names the keys; its hint says the bibliography has no such entry; a citation is never checked for spelling. The list of works cited is drawn as Quarto prints it, in the same style, sorted by author and year (numbered in the order of first citation for numbers), an entry a paragraph with a hanging indent. Where it goes: in place of an empty `::: {#refs}` div; after a `#refs` div that holds something; and in a document with no such div, after its last block, under a heading of its own ("References", or `reference-section-title`) unless the document's last heading already says that. `nocite` adds works and `suppress-bibliography` leaves the list out. The list is drawn, not text: the caret goes past it, a click on it puts the caret on the div and shows its source, Find doesn't search it, and a copy across it copies the div's source. Export to Word writes it in the same place and style (#1363), and so does a print (#1484, #1354). A pointer at rest on a citation shows a card with its full reference (or that the bibliography lacks the key), and on a cross-reference a card with what it points to: a section's heading and the start of its first paragraph, a figure's picture and caption, a table's caption with its header and first three rows (each cell as the table draws it: an escape as its character, an underscore inside a word kept, code and formulas as written, a link as its text, a pending deletion's text not there and a row of nothing else left out; a column's alignment kept, and how many more rows and columns there are; #1584), an equation drawn; under it, "⌘-click to go". A cross-reference whose target isn't in the file reads as Quarto prints one it can't resolve, in bold with a question mark, `?@sec-x` (Quarto's crossref filter yields `Strong("?@" .. label)`, [refs.lua](https://github.com/quarto-dev/quarto-cli/blob/main/src/resources/filters/crossref/refs.lua)), with a card that says the target isn't in this file; it is drawn only once every file the document includes has been read, never in a column's reading view, and a click puts the caret there (an included file opened by itself therefore shows its parent's references so, #1531). The Word export and Quick Look print it so too (#1709): the export reads a `.qmd` or `.Rmd` file's references as Quarto's even where the file has no other Quarto syntax, and Quick Look leaves the references of a file that includes others as written, since it doesn't read the includes. ⌘-click on a citation scrolls to its entry in the list and marks it for a moment, leaving the caret where it was; a plain click still edits, #1355);
- Insert › Citation… in a `.qmd` or `.Rmd` (built, #1603): a sheet takes a DOI or words and the service to ask, Crossref (the default), DataCite (datasets, software and the repositories that register their DOIs there) or PubMed (which also takes its own number, `PMID: 31452104` or a PubMed address). Nothing is sent until Look Up, and then only to the one service chosen, by the app (the page can't ask; the app takes no other address); a work is picked from the list, and on Insert its BibTeX entry is added to the document's bibliography and `[@key]` goes in at the caret, tracked while Track Changes is on. A work whose DOI the bibliography has is cited by its key. The key is the first author's family name and year; PubMed's entries carry their `pmid`. The design follows Quarto's visual editor (MIT), whose code isn't copied;
- find and replace under tracking: each replacement is a substitution. Written: Replace All is one
  step to undo, with one change per match. Not yet: deciding all of its changes at once;
- paste options after a paste: keep formatting, plain text, code, or download the images;
- templates as plain `.md` files with `{{title}}` and `{{date}}`, never executable code;
- focus and typewriter modes.

**Could (later):** scrollbar marks for changes and comments; block handles; previews of linked
files on hover; backlinks, and links that follow a rename (fixed in other files as tracked
changes); link cards; chips for Quarto shortcodes; a form
for front matter; merge conflicts shown as tracked changes; reading settings per viewer (a
reading width, a dark page).

**Not in v1:** anything other tools couldn't show (columns other than Quarto's, §5.2, @mentions and dates in body text,
wiki-link storage, stored embeds, text color); a notification service of our own (apps such as
Syrus and GitHub notify); paragraph locking.

### 5.13 Undo

Undo goes back in time through what this window did: your edits, decisions, comments and replies,
and the runs of your agents (§8). Turning Track Changes on or off is no step: it changes nothing in the file (§5.4). ⌘Z takes back the newest step and ⇧⌘Z puts it back; the history
lasts while the document is open. A run is one step, its suggestions or direct edits, its comments
and its reply, so one ⌘Z after a run gives the document back as it was; where your own edits came
between its edits, each stretch is a step, in time order. Your agent's changes from outside, made
through the `redlines` command line in its name, are a step each when they are nothing but its
suggestions, comments and replies. Someone is your agent when the file, before the change or after
it, lists them with `agent: true` and `for:` you. Any other change on disk, by other apps, people
and their agents, is a step too, "Change on Disk", which ⌘Z takes back whole while the file keeps
it until ⌘S (§7.3); a tracked change of theirs is also rejected like any. Undo makes no
mark, with Track Changes on or off, and waits for ⌘S like any edit. Saving records the view in the
step before it rather than as a step of its own, so one ⌘Z after ⌘S takes back the last edit,
as it did before.

### 5.14 Writing in blocks

A document is a sequence of blocks: paragraphs, headings, list items, quotes, code, tables. The
person writes blocks; the editor writes the breaks between them, the line breaks, blank lines and
syntax Markdown needs, and never shows them.

- **Blank lines are the space between blocks.** Clean and Redlines draw no blank line, only the
  space, by the kinds of the blocks either side (§6.6), whatever blank lines the file has.
- **Return makes a block, Shift-Return a line break.** Return in a paragraph's text parts it in two;
  at its end it opens an empty paragraph below; at its start, one above, the caret staying with
  the text. In a list it makes an item, and in an empty item it goes up a level or out of the list.
  At the start of a done task's text the item above is a task not done, with Track Changes on as
  off: written at the end of the line above, so the done line, its box and anyone's marks on it
  stay as they are, the new item with one space after its box. Where the item's container has no
  line of text above it (the file's first line, a blank line alone above it, a quote's first line),
  where the item above ends in a code fence, where a pending split is on the line above or made
  it, the new item takes a copy of the box, as before (#2285). A task not done in a list of `*`,
  under an item, takes the same write, at the end of the line above, so that another person's marks
  in the list stay theirs (#2190). In a loose list in a quote, the write at the end of the item
  above holds a blank line of the quote's own (`>`) too, since a mark's opener at the end of the
  quote's blank line would make it no blank line: the list stays as loose as it was, and reads as
  Track Changes off writes it. At the start of a list's first item in a quote, right under a line
  of the quote's own text (a paragraph, a callout's title), the new item and the blank line it
  needs go in at the end of that line, one insertion, so that another person's marks in the item
  or the list are not taken into a replacement (#2368). A first task item whose own text holds
  another person's mark, with no such line above it, has no write that keeps the mark: the key
  asks to make the edit without tracking.
  In a quote's paragraph, Return at the end of a line whose next line is lazy (has no `>`, as
  Markdown allows) writes the new paragraph's start in front of that line's text, one insertion,
  so that the text stays in the quote (#2092); a lazy line that would read as a block of its own,
  or a quote in a list item, keeps the earlier write.
  At the end of the text of an item that holds a nested list, the new item takes the list, as in
  Word, and stands right above it, with no blank line between: Markdown ends an empty item at a
  blank line (#1814). A letter typed in it then puts a blank line back over a list numbered from
  other than 1, which can't start under a line of text; with Track Changes on, the list is
  replaced whole (format §3.12), and Return again takes the Return back and leaves the list. A
  task item's box is text the file gets at once, so over such a list the new task item goes right
  under the text and the blank line stays over the list, which the box keeps in the new item.
  At the end of a quote's text (an alert's too) right above a rule of dashes or a list item, or of
  a quote in an item right above the next item, the empty paragraph and the blank line under it go
  in as one insertion, so that the rule doesn't read as the text's underline and the list stays
  apart; with Track Changes on, in an item, that insertion is written as a replacement of the whole
  list (format §3.12), so where another person has a pending change in the list, Return there writes
  as it did before (#2069). Right above a rule of `*` or `_`, a fence, a heading or an HTML block,
  which no lazy line can be, an alert's text keeps the line under it in the same paragraph, as
  before #2070, which with Track Changes on asks to be made without tracking (#2222). Right above
  a line that starts an HTML block (a person's comment, a block tag of CommonMark's; not a marker
  of a pending change, nor the ledger), the empty paragraph that Return opens at the end of a
  block's text (a quote's, a paragraph's, a heading's, an item's, after a closing fence) gets no
  blank line under it: that line ends the paragraph typed in it, so the text typed is one insertion
  after the block's text, and another person's pending change in the block stays out of it. With
  Track Changes on, the empty paragraph is held open there as everywhere, until a letter is typed
  in it (#2417).
  Shift-Return writes a hard line break, a backslash and a line break (drawn as a break, the
  backslash hidden and stepped over); at the end of a paragraph's text it opens an empty line in the
  block, which is taken back when the caret leaves it, as the empty paragraph is. Right next to a
  hard break, and on that empty line, it writes another: a line of only a backslash, so that an item
  or a paragraph takes as many line breaks as are typed (#2338; format §3.4); breaks with nothing
  typed after them go when the caret leaves, since breaks at a paragraph's end read as none. At the start of a
  list item's text it is a line break in the item, as in Word: the bullet stays on a line of its
  own and the text goes under it (#1568); at the start of any other paragraph it does what Return
  does. In an open empty paragraph (the one Return or ⌘↩ opened, or Shift-Return itself beside a
  heading), where a line break has nothing to break and Markdown can't write one, it does what
  Return does there too (#2552); but in the paragraph ⌘↩ opened in a list item and in the one under
  a callout's head, where Return itself writes wrong (#2584, #2585), it does nothing yet. At the start of a callout's first line of text, under its marker (`> [!NOTE]`, a title
  after it) or a Quarto div's opening fence, it opens an empty paragraph between the two, the caret
  in it, which is taken back when the caret leaves it: a backslash there would end the callout
  (#2018). At the end of the head's own line, with text under it, it does the same (#2189). Above a
  Quarto div's closing fence (`:::`), Markdown reads the fence as a line of the text, but the div
  ends there: Shift-Return and Return write as at the end of the text, above the fence (#2189), in a
  quote and in a list item as at the top level (#2286).
  Markdown reads the marker and the text as one paragraph, so with Track Changes on what
  is typed in it is the author's replacement of that paragraph (format §3.4). In an empty item, of any kind, it is a line break in the item too, the marker given its
  space (`- \⏎  x`, `2. \⏎   x`, `- [ ] \⏎  x`, the task's box kept), or, where a tab alone
  follows the marker, a tab on the new line, so that every line of the item stands at its text's
  column (#2145): Return is the key that leaves a list (#2021). A heading is one line in Markdown: Shift-Return is refused inside it, with a word of why,
  and over a selection there it refuses before it deletes anything. At a heading's start or end it
  does what Return does (an empty paragraph beside it). A table cell is one line too, and there
  Return and Shift-Return write a line break as `<br>` (§5.8).
- **⌘↩ opens a paragraph after the block** (Return at its end, wherever the caret is in it). At
  the end of a list item's paragraph, its last too, the new paragraph is the item's, never a new
  item, so a picture pasted next is the item's (#2230). A tight list turns loose, which spaces out
  every item, not only this one. With Track Changes on, the new paragraph is one insertion in the
  item: while it is pending the list reads loose, and once it is rejected it is tight again. Where
  another person has a pending change or a comment in the list, or in the block right after it,
  ⌘↩ makes a new item, as Return does, and so it does over a nested list right under the
  paragraph, in an item with no text (which Return leaves the list from) and after a tab following
  the item's marker. ⌘↩ again in the empty paragraph leaves the item, as ⌘↩ twice did before,
  staying in a quote round the list. In an empty paragraph out of a list, the one Return or ⌘↩
  opened, ⌘↩ is Return: the block's end is the caret. Over a selection, ⌘↩ acts where the
  caret is, as at a caret there, and replaces nothing; an empty paragraph or line held open
  away from the caret (Return or Shift-Return at a block's start) is taken away first, as leaving
  it does, in the same step to undo (#2464). With Track Changes on, an empty paragraph that ⌘↩ opens is
  written with the first thing typed or pasted in it, as one insertion: in a quote, its lines
  hold `>`, and an insertion of those alone would end on a line of its own. In Plain, ⌘↩ is
  CodeMirror's new line below, as before (#2326).
- **Return again in the empty paragraph gives the text room.** At the top level it writes a line
  that holds only `&nbsp;` and opens the next empty paragraph below it; every view draws that line
  as an empty line, and GitHub and other readers show an empty paragraph (format §3.4).
- **The empty paragraph exists while you're in it.** Markdown keeps no empty paragraph, so the one
  Return opens is taken back when the caret leaves it, and the file never gets it: saving, the
  edited state and agents read the document without it. Opened at the start of a block in a list
  item or a quote, under another block of it, its lines go in as blank lines at the end of that
  block (`  ⏎⏎` after its text, `⏎>⏎> ` in a quote), which Track Changes writes as they are, so
  that a letter then typed in the block below is written as it is with nothing open, and the file
  is the one Track Changes off gives (#2003). With no block of it above (a quote's first line, or
  a quote first in an item), they go in after the line's syntax, as they are, and a letter then
  typed at the block's start is written in the file's text, without them, which stay above it: the
  take-back leaves the letter's insertion, and accepted, the file Track Changes off gives. A
  Backspace or Delete there, or one across the open lines, is written in the file's text too, and
  what any of them writes never reaches back past those lines (into a split of the author's own
  above), so rejecting gives the file before: byte for byte, but where another person's change
  starts the block (`> ‸<ins>app</ins>les`), whose opener the format's rejection leaves on the line
  above, which reads alike. The take-back takes the quote's own blank line with the open one, never
  the item's above the quote. Left as they were: a list marker's line (`- > a`), where nothing could
  take the lines back and the Return writes a split; a paragraph in a list in a quote (`> - a⏎>⏎>
  ‸b`), where a second Return would put the first one's lines in the file; a place inside a pending
  change; and a heading in a quote (`> ## ‸Apples`), whose line typed on reads as the heading's.
  Opened in an empty item between two items of its
  list, it is the same text as with Track Changes off, a blank line either side, which the format
  writes as a replacement of the list (format §3.12), since line breaks alone behind an item would
  read as one loose list; what is typed in it then goes into that replacement (#2004). With Track Changes on, what is typed in
  it is written against the file, as the empty item's text is: the Return's break and the text in
  one insertion at the end of the block above, the break as the author's split
  (`a<ins><split>⏎⏎x</ins>⏎⏎b`), so that rejecting it gives the file back as it was, with the one
  blank line it had, in every order (#1826). Deleting all that was typed leaves the empty paragraph
  open, as Return left it, and the file as it was. Where the block above can't take that insertion
  at its end (a fence, a setext heading's underline, a heading with a paragraph right under it), or
  shouldn't (a table, whose last row the split would end, an image alone in its paragraph, a
  tag alone on its line that is no block tag, and a rule, format §3.4), the text is written on its
  own line, as before (#514). Below such a block at the end of the document, where ↓ opens the
  paragraph, its opener stands alone on the line right under the block, and its closer on the line
  after the text, so that rejecting it gives the file back as it was (#1847).
- **Typed syntax makes a block on the space.** In an empty paragraph `#` and a space is a heading,
  `-` or `1.` and a space an item, `>` a quote at once, three backticks a code block closed at
  once, `---` and Return a thematic break, and `| a | b |` and Return a table. A lone `#` or `-`
  is drawn as body text until the space completes it. The Paragraph menu writes the same syntax on
  an empty paragraph (Body does nothing); an empty heading, item, quote or code block stays when
  the caret leaves it, an empty paragraph goes.
- **A marker typed in a new sub-item sets the sublist's kind.** In an item of a nested list (Tab
  made it, or Return after a sub-item), `1. ` or `1) ` typed as the start of its text in a bulleted
  sublist, or `-`, `*` or `+` and a space in a numbered one, means that the sublist is to be of
  that kind: at the first letter typed after it the item's own marker turns into the typed one
  (`- a⏎  - 1. x` becomes `- a⏎  1. x`), and the letter is its text (#2339). Only number 1 turns:
  a list that starts at another number can't break into a paragraph's text, so `3. ` or `10. `
  stays a list in the item, as before. Until the letter, the line shows the marker as typed: an
  empty item under a line of text is no item for Markdown, and with Track Changes on the change
  needs the item's text to hold it. Tracked, only the marker changes, inside your own insertion of
  the new item: the text above it is not replaced, and another person's change or comment above,
  below or over a blank line stays as it was. Numbered and bulleted items can't stand side by side
  at one level: Markdown reads a new list wherever the kind of marker changes. So the turned item
  starts a list of its own kind there, and the items above and below it keep theirs (`- pw‸⏎  -
  sw`, Return, Tab and `1. x`, gives `- pw⏎  1. x⏎  - sw`: two lists at the level). At the left
  edge, `1. ` typed in an item is still a numbered list in the item (#512), and a task's box is no
  marker. Undo takes back the turn and the marker typed with it.
- **A list's type changes for its level.** Bulleted List, Numbered List and Task List from the
  Paragraph menu, the palette or the keys, with the caret in an item, change every item of that
  item's level of its list, task items too: not the items of the list it is nested in, and not the
  sublists under its items (#2339). With Track Changes on, a level of up to six items is written
  item by item, each item's marker a change of its own; a list of more than six one-line items is
  written as one replacement of the whole list, as a selection over them is, since the format
  checks the changes it adds to one list item by item for up to six items. Where the format can't
  write the whole level (#2370), and where a longer level has an item with lines under it (a
  sublist, a paragraph), the item the caret is in changes alone, as before, and nothing is said. Where another
  person's mark is in the level or the item that holds it, the caret's item changes with every item
  whose lines hold no mark of theirs, as one group, where the format writes them so, and else
  alone; the items left keep their type, and the notice says whose pending change, comment or
  highlight they keep it beside. With the caret's item in their mark's way, the editor asks about it
  first, saying that the other items keep their type, and writes nothing before the answer: Make
  Edit makes it without tracking, Cancel leaves the level as it was; where it can't be made either,
  it says why. The format is asked a few times for this, never once an item (#2378's second
  review).
- **Text typed in front of a quote's hidden `>` goes into the quote** (#2419). Where the caret rests
  at the start of a quote's line, in front of the `>` the view hides, a letter goes where the line's
  text starts: past the `>` and the spaces that start a paragraph's line, or, on an item's line,
  past its marker; so does a letter typed between the `>` and the text. On a blank `>` line between
  the quote's blocks it is a paragraph of its own there, typed in front of the `>`, or, where the
  line lies between two lines of text, at either end of it (the caret steps over the line whole, so
  a click lands at either end). A blank line under another, under a hard break or under a pending
  line break, where Return or Shift-Return opens an empty line, is left as typed at either end, and
  so is one under a setext heading's underline or a rule. The paragraph has blank `>` lines around
  it and is written after the nearest block above; after an item whose paragraphs go on below the
  blank line, at the item's content column, so that the list goes on around it; under an empty
  item, in front of the block below, since no change may start at the end of an item with nothing
  after its marker. Where another person's change ends the line it would be written after, or a format change of theirs is on it,
  it is written in front of the block below instead, their change left as it is. Typed on the blank
  line itself it would join the blocks around it. Inside another person's pending change that
  spans the blocks around the blank line, the paragraph is written after the change's closer where
  that ends its paragraph, and otherwise the key writes as before, never parting their change in
  two. A `>`, a space, or a lone `-`, `*`, `+` or `#` typed there is the line's syntax and is
  written where it is typed, and so is a letter in front of a callout's title (`> [!NOTE]`). Blank
  lines of a quote at the very start of the file, and blank lines right after an empty item, are
  left as they are; so is a letter composed with a dead key (⌥E E).
- **Text typed in front of a paragraph's hidden indentation goes where the line's text starts**
  (#2428). A paragraph's line after its first may start with spaces, which the view hides; a letter
  typed in front of them, or in front of the line's `>`, goes in front of the line's text, as the
  line reads, so that the line keeps its spaces. Typed in front of them it would make them text
  after it, a change of the whole paragraph, which takes another person's change in the paragraph
  into yours. The one exception is the line that Shift-Return has just made: the
  space it carried down with the rest of the line is text, not indentation, and a letter typed in
  front of it goes where the caret is (#2559). It belongs to the key, not to the line: any other
  edit, Undo, Redo, or the caret leaving the line ends it, and any other line under a hard break
  steps past its indentation as above.
- **A paragraph you just typed takes a block change as typed text.** With Track Changes on, ⌘1 to
  ⌘6, Quote and the lists on a paragraph that is all your own new text write their syntax into your
  insertion, as typing it would, so there is no change of its own to decide, and accepting or
  rejecting the insertion takes the syntax with it (format §2.6, #173). It holds for any paragraph of
  a document you typed in one go, the title first, and wherever the caret stands in it, past its end
  too (where a selection may end), and with your own Return after it, as when you type in front of a paragraph.
  Where only part of it is yours it is a change of the block, with a mark of its own; where your new
  text starts it, or another person's change starts it or holds a line break in it, the change waits
  for that to be decided, and the notice says so.
- **Backspace right after Return takes it back,** exactly, byte for byte, from a record of the
  Returns pressed one after the other.
- **Backspace and Delete join at block edges.** Backspace at the start of a block's text joins it to
  the block above, which keeps its kind; Delete at the end joins the next. An empty block goes.
  Nothing joins into code, a table or front matter: the caret goes there instead. At the start of
  a list item, the first Backspace takes the bullet off and keeps the text where it is, the second
  joins it to the item above, as in Word.
  Inside a paragraph's or a setext heading's text the two lines a line break ends and starts join
  the same way from either side: Delete at the end of a line, or Backspace at the start of the next
  line's text, takes the break and the next line's quote markers and indentation with it, and a lazy
  line's text that only looks like a marker (`2. more`) stays text. At the end of an ATX heading
  with a closing run of `#`s, Delete (or Backspace at the start of the block under it) takes the
  run, and the spaces in front of it, with the break, so the joined text doesn't become heading text
  after a `#`: `# Above. #` and `two` give `# Above.two` (#2128).
- **Backspace keeps the caret on its row.** At a soft wrap one offset is the end of a row and the
  start of the next, and the caret is drawn at one of them. Backspace over the first character of a
  wrapped row (or ⌥⌫ or ⌘⌫ back to its start) leaves the caret at the start of that row, where the
  character was, as in Word, not at the end of the row above; a click on either side of a wrap puts
  it where it was clicked. With Track Changes on the deleted text stays, as a hidden range that the
  browser takes to be the end of the row above (#1703), so the editor draws the caret itself, at the
  start of the lower row, in front of the struck character (Redlines) or the text after it (Simple
  and Clean), and the browser's is made clear while it does. It does so only when the caret asks
  for the lower side (Backspace, or a click on that side).
- **The caret rests past a quote's marks and an item's marker.** The view hides them, so the
  layout puts ↑, ↓, Home and a click on such a line at its first column, in front of them, where a
  letter would be written outside the quote, or as a replacement of the item that takes in another
  person's change in it. On the empty line Return opened and on a block's first line the caret goes
  past them to where the text starts, and ← from the text's start goes on to the end of the text
  above, past blank lines, as it does elsewhere (on the document's first line it stays). The word
  move, ⌥← on the Mac and Ctrl+← elsewhere, crosses there too. A heading's `#`s are no such syntax,
  Plain shows the marks and takes the caret where it is put, and a line without them is left as it
  is (#2309).
- **What is nested under an item stays a list when the item's marker goes.** Backspace at the start
  of the first item of a list takes its marker away and leaves its text a paragraph, and Delete
  at the end of the paragraph above a list takes the first item's marker into it. The text reads
  as it did: a rule right under the item, at its column or up to three spaces in, gets a blank
  line above it, which keeps it a rule; a line of the item's text that would underline the
  paragraph (`- one⏎--`, which reads `one --`) is written with a backslash, `one⏎\--`, which keeps
  it text, tracked as a replacement of the list (#1838). The item's last paragraph, where it has
  more than one, gets the same (#2062). An item whose underline is its own
  (`- one⏎  ---`, a heading in the item) leaves the heading it was, and a sublist or a quote's
  list keeps its lazy line as text, tracked as a replacement of the list too (#1952). A list, a quote
  or a paragraph under the item moves out with the text, a level up, by as many columns as the
  item's marker and the spaces after it take, so that the depth among them is kept (Word and Google
  Docs promote the items under it the same way): `* note⏎    - a` becomes `note⏎  - a`, where it
  would have been one paragraph of two lines, which Markdown reads as text. Where nothing under the
  item would stand four columns in, nothing moves. With Track Changes on the move is one
  substitution that holds the old lines, written beside the deletion of the marker (`* note⏎    - a`
  gives `<!--del * -->⏎⏎note<!--sub \n    - a-->⏎  - a<!--/-->`), which reads the same in every
  order of decisions; where fenced or indented code stands among the lines that move, or the
  tracked layer can't hold the lines, the key is written as a replacement of the whole item
  (format §3.12), and only where another person's change ends at the item's edge does it say so in
  words and write nothing (#808, #107). Shift-Tab and the first Backspace in a nested
  list move what is nested in the item along, as before; in an empty item (the one Return opens
  above a sublist, which is then its own), Shift-Tab moves the sublist along where it would else
  stand four columns or more past the item's text, which makes it code, and as one substitution
  that holds the old lines with Track Changes on (#1321). A caret right after an item's marker, in
  front of the hidden opener of a pending change that starts the item's text (where Backspace of
  one's own letter leaves it), is at the item's text for Tab and Shift-Tab, as the view draws it:
  Shift-Tab after Tab, a letter and Backspace takes the indent back, as it does right after the
  Tab (#1515). With Track Changes on, Shift-Tab where the list's replacement would take another
  person's pending change in the item's text into its old text asks to accept or reject the changes
  in the paragraph first and writes nothing, as it does on a list's first item (#2610); Tab still
  writes the replacement (#2613). Shift-Tab on indented code's last line, or over lines that run through it, outdents
  them to a paragraph, and where a line stands right under the code (an item, or text), which would
  else join the paragraph, it puts a blank line under the code with the move (#1601). On the first
  or a middle line it does nothing, since a code block's lines stay code: out of the code, the line
  would start a paragraph that takes every line under it in as text. A line indented past the
  code's four columns loses only what is past them. To outdent the code, select the whole block;
  with Track Changes on that is one replacement of the block (#1321).
- **The keys read a list as CommonMark does.** A numbered line other than `1.` right under an
  item's text (`1. a⏎   2. b`) is more of that text, not a sublist, so Return at its end makes the
  next item of the list that holds `a`, and the file reads, in every order of decisions, as the
  view shows it (format §3.2).
- **The caret crosses a break in one press,** ← and → over hidden syntax and blank lines alike, and
  ⇧← and ⇧→ select across it the same way: from the start of a block's text, the break and the
  syntax in front of the text, never a part of that syntax (the space of a heading's `## `, which
  Return or a letter would replace and leave `##alpha`, no heading). Return over the break alone
  changes nothing and leaves the caret at the start of the text below, as Word does. A heading's
  `#`s are the exception for ← alone (#1861): from the heading's first letter, where they show, ←
  steps over the space to their end, then over one `#` a press, and from their start it leaves for
  the line above. A `#` typed or deleted anywhere in them changes the heading's level, tracked as
  a change of the heading when Track Changes is on. → goes back through them a character a press;
  ⇧← and ⌥← still cross in one.

Where Redlines departs from Word, and why: Return in an empty paragraph at the top level writes a
line that holds only `&nbsp;` (above), because Markdown has no form for an empty paragraph; a hard
break is a backslash, not two trailing
spaces, because it survives editors that trim spaces; Backspace and Delete never take a character out of a code fence (the code would stop being code, and the fences after it would pair up differently) nor join text into code or a
table; and Return in a table cell writes a line break in the cell (`<br>`), as the other word
processors start a new paragraph there (§5.8).

### 5.15 Messages

What the app says to the person has one rule, which the code and a test hold (#1556): **what it
says is one of four kinds, and its kind decides where it shows.**

- **A refusal** is something the person tried that didn't happen: a key the app won't take, a name
  no file can have, a file it can't open. It shows at the **top center**, under the title bar and over
  the page, where the eyes are. It passes by (the line below, for as long as its words take to
  read), or stays when the
  document keeps saying it (a rename that clashes, until the name is changed or the card is closed).
- **A warning** is something that went wrong or may be lost: a Save that failed, a file that was
  deleted under the window, pictures that weren't carried along, an error in the page. It shows at
  the **top center** too, as a card that **stays until it has been read** (its cross, or Esc with
  the keyboard on it), above the passing line. It may offer a button for what to do about it
  (Report…, Show log), and is still a warning.
- **News** is worth knowing and asks nothing now: a file's own setting, a change that came in, a
  copy that was saved, an update. It shows in the **lower right**, in a card that stays until it is
  dismissed, or passes by.
- **A question** (the table says **ask**) waits for its buttons: Allow Once, Restart to update,
  Copy the pictures. It shows in the **lower right**, since it must not interrupt, and stays until
  it is answered.

The top center is one column, and it keeps clear of what else is at the top. **The find bar** is
fixed at the top right and a message never covers it, nor does it cover a message: while the two
would overlap (a narrow window), the column sits below the bar, and goes back when Find closes or
the bar is moved away. **The text** is kept clear of the column: while a card shows there, its
height is added to the editor's top scroll margin, so a caret moved or typed toward the top is never
under a card. At most **three** cards that stay show at the top, the oldest giving way to a new one.
A warning that stays is announced as an alert (`role="alert"`); the lower right is read when it is
quiet (`aria-live="polite"`). Under reduced motion no card animates, at the top or the corner.

None takes the focus or makes a sound. Their buttons are on the keyboard's way, and Esc dismisses the
card that has the keyboard. A message shown again with the same key takes the place of the one
before it, in either place. What the person's own action did, in a word or two ("Track Changes on",
"Text size 137%"), is no message of the four kinds: it is **passing words**, the one slim line at the
top center.

**How long a message that leaves by itself stays** is one rule (#1863, `stayMs` in the plugin API's
`reading.ts`): two seconds to find it and its words at 200 a minute (0.3 seconds a word), and never
less than a floor that is its kind's: 2.4 seconds for the passing line, 4 for a card that passes by
and for the line of a refused action in a review card, 8 for a card with a button to reach. So "Zoom
110%" is up for 2.6 seconds and a refusal of nine words for 4.4. **It stays while the pointer rests
on it** (or the keyboard is in it), and its whole time starts again when they leave
(`leaveWhenRead`, which every one of them uses).

The place of a kind is one table in the code (`MESSAGE_PLACES`, `ui/messages.ts`); every message
that is a card says its kind (`kind` in its options), and the table below has a row for each kind of
message each source makes. `messages.node.test.ts` fails when a source makes a message that has no
kind or no row, and when a row lists one that no source makes. The editor's and the plugins'
refusals are passing words too, and each is in the catalog of refusals (`refusals.ts`, format §3.12).

| Where | Words | Kind | Place |
| --- | --- | --- | --- |
| `notice` | What a person's own action did, in a word or two: "Track Changes on", "Text size 137%". | done | top center |
| `notice` | What was refused: "Only a list item can be indented or outdented.", "Couldn’t open the link.", "A window is still opening. Try again in a moment." Every refusal of the editor and the plugins is in `refusals.ts`. | refusal | top center |
| `main.ts` | "Couldn’t read the bibliography *names*, so citations show their keys." | warning | top center |
| `main.ts` | "Couldn’t look for the pictures.", and what Find Pictures… leaves missing: "Couldn’t find them in the folders this document was in, or in its project." | warning | top center |
| `main.ts` | An agent couldn't read a file: "Claude couldn’t read *file*: *why*." (Show log), a cloud file that may not be downloaded ("…: it’s in Dropbox, and may not be downloaded to this Mac. Download it in Finder, then ask again.", Show log), "You don’t have permission to read *file*.", and what to do about macOS holding a folder back (Open Settings). | warning | top center |
| `main.ts` | "*Claude* wants to use the web, to look something up or check a source." (Don’t Allow, Allow Once, Allow Always) | ask | lower right |
| `main.ts` | "2 pictures in this document aren’t where their links say." (Find Pictures…) | ask | lower right |
| `main.ts` | A document that opens with pictures inside its text: they don't show on GitHub and cost an agent many tokens. (Save as Files) | ask | lower right |
| `main.ts` | "Found 2 in ~/old/project. Copy them here?" (Copy) | ask | lower right |
| `main.ts` | Find Pictures… found them all: "Found 2 pictures in ~/old/project." It passes by. | news | lower right |
| `main.ts` | "3 changes accepted. Track Changes is off." (Undo) | news | lower right |
| `main.ts` | What a plugin says after what the person did: "Replaced 2 matches." (Undo) | news | lower right |
| `crash.ts` | "Redlines had a problem and reloaded this window.", "Redlines stopped responding for a while, and is back.", "Redlines had a problem and recovered your document." (Dismiss, Reveal Log, Report…) | warning | top center |
| `crash.ts` | "Redlines recovered your unsaved edits." (Show the Saved Version) | news | lower right |
| `document.ts` | A name or a move refused: "“a/b.md” isn’t a name a file can have.", "There is already a file called *name*.", "Close the document’s other windows to rename it.", "Couldn’t rename *name*.", "Couldn’t open *name*.", "Redlines opens Markdown and text files." | refusal | top center |
| `document.ts` | A Save that failed: "Couldn’t save *name*.", why ("The disk is full. Your edits are still here."), "The window that writes this document’s file didn’t save it." | warning | top center |
| `document.ts` | What the file's place on disk may lose: "This file was moved or deleted. Save to keep it.", "This file changed on disk and is no longer UTF-8 text.", "Redlines can’t watch this file for changes.", "The pictures were copied, but the new file’s links to them couldn’t be saved." | warning | top center |
| `document.ts` | The file's own setting, or a change that came in: "Track Changes is on, because this file asks everyone to track their changes.", "Changed on disk: 3 changes, now in your review.", "This file changed on disk. Your unsaved edits are kept." | news | lower right |
| `pictures-along.ts` | Save As or Move To: "Couldn’t copy the pictures. The new file’s pictures will show as missing.", and a picture left behind ("“big.png” is too large."). | warning | top center |
| `main.ts` | "Rendering with Quarto…" while it runs. (Cancel) | ask | lower right |
| `pictures-along.ts` | "A picture this document links to is outside its folder, in ~/shared. Copy it to the new folder?" (Copy) | ask | lower right |
| `pictures-along.ts` | "Copied 2 pictures to the new folder. One link now points to its copy." It passes by. | news | lower right |
| `pictures-inside.ts` | A copy saved with its pictures inside, and "Saved 2 pictures as files in images." They pass by. | news | lower right |
| `pictures-inside.ts` | A picture that couldn't be read or saved: "1 picture couldn’t be read.", "Couldn’t save the pictures as files." | warning | top center |
| `project-notice.ts` | "This file is in your home folder or above, which is too much of your disk to take as a project. It opens on its own, without a folder." | news | lower right |
| `new-install.ts` | Dev builds: "Start as a new install? Redlines sets aside its settings and saved windows, …" (Start as New Install) | ask | lower right |
| `new-install.ts` | Dev builds: "Restore your setup? Redlines moves what this new install made into Redlines Set Aside › Test installs, …" (Restore My Setup) | ask | lower right |
| `new-install.ts` | Dev builds: what a start couldn't set aside or put back: "Restore My Setup couldn’t do all of it: *what*." | warning | top center |
| `new-install.ts` | Dev builds, on every start while a setup is set aside: "This is a new install, for testing. Help › Restore My Setup brings your own setup back." | news | lower right |
| `update-notifications.ts` | "Redlines 0.2.0 is ready to install." (Restart to update, Later) | ask | lower right |
| `update-notifications.ts` | The answer to Check for Updates…: "Redlines is up to date.", "Downloading Redlines 0.2.0…" | news | lower right |
| `linked-notices.ts` | A refusal that has a way out, as a card with its button: "Add your name in Preferences to track changes." (Open Preferences), "The list of changes at the end of this file is damaged, so Redlines can't record changes. Open it in Plain to fix it." (Open in Plain) | refusal | top center |
| `update-notifications.ts` | "Redlines couldn’t update itself. It will try again later." | warning | top center |
| `update-notifications.ts` | The check that didn't happen: "Redlines couldn’t check for updates. Try again later.", "This is a development build of Redlines. It doesn’t update itself." | refusal | top center |
| `agent-updates.ts` | "Claude Code 2.2.0 is available.", "The Redlines skill for Claude can be updated." (Update, Not Now) | ask | lower right |
| `agent-updates.ts` | What the update did: "Updated Claude Code.", "Couldn’t update Claude Code: *why*." It passes by. | news | lower right |
| `word-export.ts` | "Exported to “Plan.docx”." (Show in Finder) It passes by. | news | lower right |
| `word-export.ts` | The same, with what Word can't hold: "An image is written as its description." It stays until it is read. | warning | top center |
| `word-export.ts` | "Couldn’t show “Plan.docx” in Finder." | refusal | top center |
| `word-import.ts` | "Opened “plan.docx” as a new document." It passes by. | news | lower right |
| `word-import.ts` | The same, with what didn't come in: "The pictures were not added, because the document was not saved." It stays until it is read. | warning | top center |
| `plugins/agents/src/live-line.ts` | A run that failed, out of view: "Claude isn’t signed in." (its one button, such as Sign In… or Try Again, §8.6; Show log where it has none) | warning | top center |
| `plugins/agents/src/live-line.ts` | A question waiting out of view: "Claude is waiting for your answer." (Show) | ask | lower right |

## 6. Architecture

### 6.1 Principles

- **One text, many surfaces.** The Markdown string, markers and ledger included, is the only
  source of truth. Everything else is derived from it.
- **A small core, and plugins for the rest.** The core is what every host needs to open, edit,
  review and save a Redlines file correctly. Everything else is a plugin, written against the same
  API that outside developers will use. The test: if turning a feature off could damage a file or
  hide a change, it belongs in the core.
- **Hosts supply capabilities.** The editor runs in several hosts: the desktop app, a web app that
  embeds the React component, a VS Code webview. Each host supplies what only it can, such as file
  access, the native clipboard, printing, agent processes and the user's identity. Plugins declare
  the capabilities they need, and a host that lacks one doesn't offer that plugin.

### 6.2 Layers

| Layer          | What                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| Hosts          | The desktop app (Tauri), the React component in a web app, the VS Code extension, Syrus                 |
| Plugins        | Review UI, tables, Word, print, AI, git, live sessions, first run, themes and others (§6.4)             |
| Editor core    | `@redlines/editor`: display, editing, tracked changes, views, modes, commands, settings, theme tokens, the plugin host |
| Format library | `@redlines/format`: parse, serialize, marks, ledger, history, views, decisions and agent operations     |

The command line, the MCP server and the collaboration server use the format library directly,
without the editor.

### 6.3 Packages

| Package                | Contents                                                                                                                                   | Runs in                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `@redlines/format`     | Parsing and serializing in each dialect; marks, ledger and history; views; accept and reject; the agent operations (§8.3); the conformance fixtures | Anywhere (no DOM, no Node APIs) |
| `@redlines/editor`     | The editor core on CodeMirror 6: Markdown display, the tracked-change layer, the Clean, Redlines (in two looks) and Plain views, modes, undo, find, the command registry, settings, theme tokens and the plugin host | Browsers and webviews |
| `@redlines/plugin-api` | The plugin interface: manifest, contributions, capabilities (and, in `/context-menu`, a control's offer of a menu for a right-click, #1575). Versioned on its own and kept stable | —                       |
| `@redlines/agent-tools` | The six tools every agent acts through (§8.3): `view`, `read_thread`, `str_replace`, `comment`, `reply` and `status`, with their limits, and the MCP server that offers them. A seventh, `view_image`, is offered only to a request to describe an image (Alt Text, §5.2): it takes no argument and returns the one picture the host chose, as an MCP image content block. TypeScript with no DOM or Node APIs, so it runs in the webview and in QuickJS | Anywhere |
| `@redlines/agent-process` | What the Claude and Codex providers share: finding an agent's program, asking it whether it is signed in, and following a run to its end | Anywhere (no DOM, no Node APIs) |
| `@redlines/react`      | `<RedlinesEditor>` for React, and a `<redlines-editor>` web component for other frameworks                                                 | Browsers                |
| `@redlines/render`     | Static HTML rendering and pagination, for print, PDF, HTML export and previews                                                              | Browsers, Node          |
| `@redlines/clipboard`  | HTML-to-Markdown conversion for paste, and the copy formats: Redlines' own, Word's HTML, generic HTML, Markdown, plain text                 | Browsers                |
| `@redlines/word`       | Word (`.docx`) export (`exportDocx`), import (a reader that turns a `.docx` into blocks and runs with its revisions and comments, and a mapper from that model to Markdown with its marks and ledger) and the Google Docs differences (§5.10; [export](word-export/README.md)). File › Export to Word… and Open .docx… call it; it is kept out of the editor's bundle | Browsers, Node          |
| `@redlines/citations`  | Citations of a Quarto or pandoc document, formatted from its bibliography (BibTeX or CSL JSON) as author-date or numbers (§5.12) | Anywhere (no DOM, no Node APIs) |
| `@redlines/collab`     | The session authority that orders every edit and decision of a live session, with its hub, the window client, the write-ahead log and the transports (memory, and the app's events). A server that hosts sessions across networks is not built (§7.2) | Anywhere (the authority runs in a window of the app) |
| `@redlines/collab-sim` | The session simulation harness: seeded live sessions over the real format library, with an oracle that checks every run. Research tooling, not shipped | Node                    |
| `@redlines/mcp`        | The MCP server, for agents outside Redlines                                                                                                | Node                    |
| `redlines`             | The command line: views, edits as suggestions, comments and replies, accept and reject (`redlines accept` and `reject` by id decide the mark's whole suggestion, all or none, as its card does: format §5.4, #2163), and `export-docx` and `import-docx` (`packages/cli`). Later: lint, export, merge driver, compaction, repair | Node, or the app's own program (below) |
| `apps/website-embed`   | The editor with the review interface and a scripted agent, built as a bundle for the website; no desktop code, which the lint rule that keeps Tauri out of shared code checks (it covers `apps/embed-smoke`, the smallest embed, which holds the core's size, too) | Browsers                |
| `apps/desktop`         | The desktop app: a Tauri v2 shell, in Rust, around the editor                                                                               | macOS, Windows, Linux   |
| `apps/desktop/quicklook` | The Mac app's Quick Look preview of Markdown, R Markdown and Quarto files: the Clean view as HTML, made by a bundle of `@redlines/format`, micromark and the Default theme's CSS, and the Swift extension that runs it in JavaScriptCore (§10) | macOS (the system's JavaScriptCore) |
| `plugins/*`            | The first-party plugins (§6.4)                                                                                                             | Wherever the editor runs |
| `integrations/*`       | VS Code and Positron, Claude Code, Codex, Syrus, the GitHub Action and the pandoc filter; later Obsidian and Jupyter (§9)                  | Their hosts             |

Written so far: `format`, `editor`, `plugin-api`, `agent-tools`, `agent-process`, `citations`, `collab`,
`collab-sim`, `word` and `redlines`. `@redlines/react` and `@redlines/render` are not written. The paste
converter and the copy formats that `@redlines/clipboard` names are in `@redlines/editor`
(`clipboard/`), the MCP server that `@redlines/mcp` names is in `@redlines/agent-tools`, and print
paginates in the desktop app.

The desktop app carries the command line as `Redlines.app/Contents/MacOS/redlines`, a small Rust
program (`apps/desktop/redlines`) that runs the same bundled TypeScript (`packages/cli` and
`@redlines/format`) in the QuickJS engine, so nobody needs Node and there is one implementation of
the format. It does two things:

- `redlines view|str-replace|comment|reply|accept|reject <file> …` act on the file on disk. This
  is how an agent outside the app, such as a Claude Code session in a terminal, works. The app
  takes a file that changed on disk as a step, and brings it in under unsaved edits as the
  agent's tracked changes (§7.3).
- `redlines mcp --relay <socket>` is the pipe from an agent that Redlines started to the running
  app, over a Unix socket made for that run. It runs no JavaScript. The agent's toolbox calls
  reach the live editor through it, so the app is the only writer to an open document and an
  agent's edit can't race the person's typing.

A command on a file that is open in Redlines goes through the app too (#1351). The app listens on a
socket of its own in its support folder (`cli/s`, `0600` in a folder only its user enters), and the
command asks it first: when a window holds the file, the command reads what the window shows,
unsaved edits and all, and hands it the edit, which lands as the agent's step, placed on what the
person typed meanwhile, as the agent's tracked changes; the file is written when it is saved there,
and the command says so on stderr. When the app isn't running or no window holds the file, the
command reads and writes the file as before. A window that holds the file and doesn't answer (it is
opening, or busy) fails the command, which says to run it again: the file is never written behind
an open window. The app serves only programs of its own user, and the program waits longer for an
answer than the app waits for a window, so a command that says its edit wasn't taken never has it
land later. A socket's path is limited to 103 bytes on the Mac: where the support folder's path is
longer (a very long account name), the app doesn't listen, and every command writes the file as
before. `REDLINES_APP_SOCKET` names another socket, or none.

Preferences › General › Command line › Install links `/usr/local/bin/redlines` to the app's copy,
and makes that folder if it is missing. macOS puts `/usr/local/bin` on every shell's `PATH`
(`/etc/paths`), so `redlines` then works in any new Terminal window, and the pane says so and where
the link is. The link is the Mac's, not one account's: `redlines` runs the copy of the app whose
Install made the link, for every account, and another account's Install points it at its own copy.
An update replaces the app, and the link follows. Where the folder may be written to, nobody is
asked. Where it needs an administrator, macOS asks for the password in its own dialog (`osascript`,
`do shell script … with administrator privileges`), and the app never sees it. What runs as an
administrator is one fixed script, which looks at what is there and links in the same step; the
program and the link reach it as arguments, which AppleScript's `quoted form of` gives the shell,
and never as part of its text. The app looks again afterwards, and says linked only when its own
link is there. Only Redlines' own link is ever replaced: nothing there, or a link to the program of
some copy of the app (`….app/Contents/MacOS/redlines`). Anything else there is left, and the pane
says what it is, without asking for a password first. If the person cancels or isn't an
administrator, or the folder can't be used, the pane says the command line wasn't installed and
offers Install in Your Home Folder: the link in `~/.local/bin`, which needs no password, with a line
when that folder isn't on the `PATH`. Neither button links a copy that won't stay where it runs:
one on its disk image or on another disk in `/Volumes` (an external drive, a second volume, a
network share), or one translocated by macOS. As for updates, it is refused before anything is
asked, and the pane says to move Redlines to the Applications folder and open it from there. The
row knows whether it is installed (#1890): when the pane is drawn it looks, without changing
anything, at both places Install links (`command_line_status`), and every state has its action.
This copy's link says "Installed at <path>.", with **Remove** where its folder is the person's to
write (Remove takes away that link and nothing else, and never asks for an administrator); where
only an administrator may (`/usr/local/bin` on most Macs), the row says to remove it in Terminal
with `sudo rm <path>`, and **Copy Command** copies that. Another copy of Redlines' link, there or
moved or gone (the row says which), offers **Replace**, which links this one in its place, in the
folder it is in. Somebody else's `redlines` in `/usr/local/bin` is named, and the row offers
**Install in Your Home Folder** at once; somebody else's in the home folder leaves Install. Where
nothing is found, the row offers Install. The row looks only at those two places: a `redlines` elsewhere on the `PATH`, one
from npm or Homebrew, isn't named. In a checkout, `pnpm -s redlines` runs the TypeScript directly.

The app carries one more program, the Quick Look extension (§10), as
`Redlines.app/Contents/PlugIns/RedlinesPreview.appex`. Tauri builds no app extensions, so
`scripts/build-quicklook` makes it as part of `pnpm build`: it bundles the renderer
(`apps/desktop/quicklook`), compiles a small Swift extension for both architectures with `swiftc`,
and signs it, and `bundle.macOS.files` copies the folder into the app. Tauri signs the app and the
programs it copies and never a plug-in, so the extension is signed before Tauri seals the app, with
the same identity and the sandbox entitlement that an app extension must have
([releasing](releasing.md#the-quick-look-extension)).

### 6.4 Plugins

**The core** (`@redlines/editor`) holds:

- display and editing of all the Markdown in §5.2; math is drawn by the core (inline and display,
  by Temml, loaded only when a document has a formula, #1173), while code and diagrams appear as
  formatted source until their plugins render them;
- the tracked-change layer: showing marks, editing with Track Changes on, accepting and
  rejecting, the views and Track Changes;
- comment anchors and the ledger;
- undo, find and replace, and spell check (the platform's checker, drawn by the editor), on by
  default in the app;
- the command registry and palette, shortcuts, settings, theme tokens (§6.6) and the plugin host.

**First-party plugins** ship with the app, use the public API, and can each be turned off. The
table is the plan. Written so far: `review`, `themes`, `code`, `find`, `formatting`, `outline`, `tables` (the Table menu and the grips), `emoji`,
`toolbar`, `agents`, the three providers and `sync` (a window's side of a live session, §7.1a; the
`collab` row below is the invitations and presence across networks, still to come) (`plugins/`). The `ai` row is what
`agents` is growing toward: its chat panel is written (§8.7, `plugins/agents/src/chat`), and
the rest of the row is not. The `math` row is the core's today (above), and `onboarding` is the desktop app's own (§5.11a). The `word` row is a library so far, `@redlines/word` (§6.3), and no plugin: the app's File ›
Export to Word… and Open .docx… call it, and neither `print` nor `export` is written as a plugin (the
app's File › Print and Export as PDF are its own).

| Plugin       | Adds                                                                         | Needs from the host        |
| ------------ | ---------------------------------------------------------------------------- | -------------------------- |
| `review`     | The review bar, change cards, the comment rail and the Changes tab           | Document data, for drafts  |
| `tables`     | Table editing: the Table menu, the grips, the + and dragging rows and columns (the core draws tables, selects cells and pastes ranges) | — |
| `math`       | Rendered math                                                                | —                          |
| `diagrams`   | Rendered Mermaid diagrams                                                    | —                          |
| `code`       | Syntax colors in code blocks                                                 | —                          |
| `paste`      | The paste pipeline and paste options                                         | Clipboard                  |
| `word`       | Copy for Word, and `.docx` import and export                                 | Clipboard, files           |
| `print`      | Print and PDF export through the paginator                                   | Printing                   |
| `export`     | HTML, clean Markdown and review-view export                                  | Files                      |
| `outline`    | The outline of the headings in the left margin; dragging sections to come    | —                          |
| `workspace`  | The folder sidebar, Quick Open and folder search                             | Files                      |
| `git`        | Optional git features (§7.4)                                                 | Files, git                 |
| `collab`     | Live sessions: presence, cursors and invitations (§7.1, §7.2)                | Network                    |
| `ai`         | The chat panel, Ask, agents in comment threads, agent levels (§8)            | Agents                     |
| `agents`     | The @ picker and the runs a posted mention starts (§8.6)                     | Agents                     |
| `agent-claude`, `agent-codex`, `agent-acp` | The Claude, Codex and Agent Client Protocol providers (§8.6) | Agents                     |
| `formatting` | The Format and Paragraph menus: inline marks, headings, lists, code, tables and links | —                  |
| `find`       | Find and replace, as the Edit menu's Find group                              | —                          |
| `emoji`      | Emoji shortcodes drawn as their emoji, and the list of emoji after a colon (§5.2) | —                    |
| `toolbar`    | The toolbar: right-click and ⇧⌘P (§5.1) | —               |
| `onboarding` | The first run (§5.11)                                                        | Identity                   |
| `themes`     | The built-in themes, and themes that follow a host's styles (§6.6)           | —                          |

Where the desktop app's own features live:

- **Printing and PDF** are to be the `print` plugin, built on `@redlines/render`; today File › Print and
  Export as PDF are the desktop app's own. The host supplies the
  printing capability: the desktop app prints and writes PDF files through its webview (WebKit on
  macOS, WebView2 on Windows, WebKitGTK on Linux), and a browser host uses the browser's print.
- **The first run** is the desktop app's own onboarding (§5.11a), which no other host has.
- **The AI chat panel** is written in the `agents` plugin (§8.7), the first part of the `ai` plugin's plan. Running agents is a host capability: the desktop app
  runs them as local processes (§8.6), Syrus runs them on its server, and a web app offers them
  only if it supplies its own.
- **Styling** is split: the token system is core, and themes are plugins (§6.6).

**What a plugin can add:**

- commands, with menu and context-menu items, shortcuts and palette entries;
- Markdown syntax: parsing, display, writing, and how tracked changes apply to it;
- renderers for fenced code blocks, such as Mermaid, PlantUML or Vega;
- panels, sidebar views, status-bar items and settings pages;
- importers, exporters and paste handlers;
- themes;
- tools for agents: any MCP server becomes tools the agents can use (§8).

**What a plugin can't do:** change the file format. A plugin can't add hidden data to files, new
kinds of marks, or sidecar files, so a file stays readable without the plugin.

**Isolation, in two tiers.** Plugins that add commands, panels, import and export, or agent tools
run in a separate worker and declare what they need: reading the document, editing it, network,
files, or keeping a little private data for the document (`document:data`: each plugin's own,
which the host keeps by the document's real path and moves with it on Rename and Save As). Plugins that change how the editor draws (syntax, renderers) run inside the editor and need
the user's explicit trust. Documents can hold contracts and personal data, so a plugin's reach
should be visible and limited.

**Distribution.** First-party plugins ship with the app. The public API opens in v1.x, once it has
carried the first-party plugins without changes; a registry for community plugins comes after
that. The desktop app, the React component and the VS Code extension load the same plugins.

### 6.5 Hosts and capabilities

| Capability | Desktop app                                         | React component in a web app         | VS Code extension         |
| ---------- | --------------------------------------------------- | ------------------------------------ | ------------------------- |
| Files      | The file system                                     | Callbacks the app provides           | The workspace             |
| Clipboard  | Native, including Word's HTML flavor                | The browser's clipboard              | The webview's clipboard   |
| Printing   | Native print and PDF                                | The browser's print                  | —                         |
| Agents     | Local processes and API keys (§8.6)                 | Whatever the app provides, or none   | —                         |
| Identity   | The first run (§5.11)                               | The app's login                      | Git's `user.name` and `user.email` |
| Network    | Allowed per plugin                                  | The app's policy                     | VS Code's policy          |
| Document data | The page's local storage, bounded (§5.7)         | Whatever the app provides, or none   | The webview's state       |

A host may supply none of these. The website's demos supply no files, no clipboard beyond the
browser's, no printing, no network, no document data and a scripted agent, and the editor degrades
without each: a half-written comment is gone with the page, and nothing is saved.

**What a desktop window may read.** The files the person opened or saved (§11), and, through
`asset:` URLs, the images in the project folders the sidebars show and in the reach of each document
(the home folder, or the document's drive where that is another one, #1557), hidden files left out:
a file whose name and first bytes both say it is an image the preview shows, sent with a policy that
lets nothing in it run. The app tells a window of paths by the same two limits: the names in a folder,
only for a project folder a sidebar shows and for the folders below it that the sidebar lists (none
hidden, none that git ignores); the real path of a file, links followed, only for a file the person
opened or saved and for what is inside a project folder a sidebar shows, with no hidden name below
the folder; and the project of a document, the repository that holds it or else its own folder,
only for a document the person opened or saved, by a path with no `..` in it, as a dialog gives it:
asking for it is what shows the project. The scope knows a document by the file it really is, so a
path that reaches it through a link, which a window can spell too, is not told apart from the one
the person went through, and shows the project the path goes through (#458). The same limits decide
what the app opens for a window in another app: an image or a PDF, in Preview, only when it is
inside a project folder a sidebar shows and below no hidden name, so a window can't open one by
naming the folder that holds it as its own project; a picture, but no PDF, may also be in the reach
of a document. Where a document sits directly in the home folder, that is the folder shown, and
these limits reach as far down as it goes, though no folder is listed or opened but its own (#451).
A link in a project that leads out of
it is no more known than the file it leads to, and anything else asked of gets one refusal, which
says nothing of whether the path is there. No window goes to an `asset:` URL itself. The files a
Quarto document names and reads with it, its bibliography (`.bib`, `.bibtex` or CSL JSON `.json`),
its CSL style (`.csl`) and its includes (`.qmd`, `.Rmd`, `.md`, `.markdown`), a window may read but
not open or write: the app gives it their text alone, for a UTF-8 file of those extensions and no
others (not a `.toml` or an `.env` beside the document) inside a project folder a sidebar shows,
under the sidebar's limits and through no link out of it, for the editor and for Export to Word
alike (#1353). A drop on a
window adds nothing of itself: a document dropped opens as one from Finder does, and is the
window's, with its project's
images, as any document the person opens is (but for the file that the window's own document icon
dragged, dropped back on that window, which opens nothing). Image files dropped alone, every file of
the drop an image, are the window's to add to its document (§5.10), and are the one exception: the
app, which has them from the system's drop, keeps them for that window and tells it how many there
are, where they landed, and an id to ask for them by. The panel that Insert › Image… shows is the
app's too, so the window can raise a panel for image files and is given no path by it, only an id.
The app copies the files into the folder for the document's images when the window asks, so the
window never names a file to copy and reads none of them, and a pasted image's bytes, which the
window has, are written the same way. What is copied is an image by its name and its first bytes, no
larger than the preview shows, and goes inside the folder of a document the window may use and says
it holds (the same trust as Rename and Reveal in Finder): in that folder itself, or in one folder
named in the settings, never one that is a link out of it, and never replacing a file. A folder or
any other file dropped opens nothing, and lets the window read nothing it couldn't before. Tauri
adds everything dropped on a window to the scope of its own asset protocol, a folder with all it
holds, so the app serves `asset:` URLs itself and builds Tauri without that protocol.

### 6.6 Styling

Everything Redlines draws, the document and the interface, takes its look from design tokens: CSS
custom properties for fonts, sizes, spacing, colors, radii and the colors of authors. The core
defines the tokens and styles everything through them. A theme is a CSS file: token values, plus
optional rules for document elements. People can add their own themes.

- **Built-in themes:** Default, Book and Editorial, each in a light and a dark version. Default is
  the default. One theme is chosen, for light and dark alike, and the appearance is Match System
  (the default), Light or Dark: Match System follows the system's appearance as it changes, and
  Light or Dark holds whatever the system's is. A change reaches every window at once, About
  Redlines among them, and the windows opened later: the page, and the window itself, its title
  bar, scroll bars and the system's menus and dialogs. Redlines starts in the appearance chosen,
  so no window opens in another first. The theme is each person's own, like the markup view they
  remembered: files store no theme, and Copy for Word, PDF and the exports use the current theme.

  | Theme     | Body                     | Headings      | Suits                                    |
  | --------- | ------------------------ | ------------- | ---------------------------------------- |
  | Default   | Carlito                  | Carlito, bold | Everyday documents                       |
  | Book      | Gelasio, a little larger | Gelasio       | Reading: manuscripts, contracts and SOPs |
  | Editorial | Carlito                  | Gelasio       | Serif headings over a sans body          |

- **Fonts that look the same everywhere.** A theme uses only fonts that render the same on every
  platform and in a web page, so Redlines bundles its fonts and never uses the system's. Each
  document font has a twin with the same character widths that Word and Google Docs both have, in
  every version and offline. The PDF embeds Redlines' own font; Copy for Word and exports name the
  twin. A page therefore breaks its lines in the same places in the PDF, Word and Google Docs, and
  only the letter shapes differ slightly in Word. On screen, Redlines looks the same on every
  platform and in a web page; the screen isn't paginated, and its column reflows with the window.

  | Bundled in Redlines   | Twin in Word and Google Docs    | Used for                             |
  | --------------------- | ------------------------------- | ------------------------------------ |
  | Carlito               | Calibri                         | Default; Editorial's body; interface |
  | Gelasio               | Georgia                         | Book; Editorial's headings           |
  | Cousine               | Courier New                     | Code, in every theme                 |
  | Caladea, Arimo, Tinos | Cambria, Arial, Times New Roman | Available to other themes            |

  All are open-licensed (SIL Open Font License or Apache 2.0). Carlito is based on Lato, and
  Caladea on Cambo.

- **The interface is drawn by Redlines** in the theme's interface font: the hover menus, context
  menus, notes, cards, notifications and review bar. Only the menu bar is the platform's own (and
  the system's context menu, over the document's text with ⇧).
- **Interface text is never too small to read.** A quiet interface still reads easily: its text is
  at least 13 px, and a caption, a timestamp or a hint at least 12 px, in every window and at
  every text size. The built-in themes use 14 and 13 px, which in Carlito read as large as the
  system's own 13 pt. View › Zoom Out below 100% makes all of it smaller, as the person asks.
- **The default look:** a centered column of about 94 characters a line (680 px at the theme's own
  size), which grows with the text size until it meets the margins; body text at about 17.5 px with a line
  height of about 1.55, in dark gray rather than black; headings in the body's family, with no rule
  under them; tables with horizontal rules only; generous, even space between blocks, drawn by
  their kinds, whatever blank lines the file has: the theme's tokens `--rl-space-block` (16 px),
  `--rl-space-h1` (18 px, under a heading 1), `--rl-space-heading` (10 px, under headings 2 to 6),
  `--rl-space-item` (6 px, between a tight list's items) and `--rl-space-loose` (16 px), at the
  theme's size.
- **Color means a person.** Text and controls are grays. Color marks people: each author's changes,
  comments and cursor (§5.5). Changed text is drawn in its author's color, so every author color
  keeps a contrast of at least 4.5:1 against the page in every theme, light and dark, and the colors
  also differ in lightness. Red is the app's own: the Track Changes pen's (§5.4) and the first
  author color, yours. It is the red of the icon and the website, #d42a1e on a light page and
  #ff6a5c on a dark one, and the same in every theme; no other author color is close to it. The
  interface itself draws red for the pen alone.
- **Embedded editors fit their host.** The embedding app passes token values, or a theme maps the
  app's own variables, such as a VS Code color theme or a Tailwind configuration, onto Redlines'
  tokens, so the interface looks like part of Syrus, VS Code or any other app. The document keeps
  the theme's fonts, so it looks the same as in the desktop app. The website's demos are the first
  host that does this: the editor sits on the page's sheet with the page's surface and ink colors.
- **Print, PDF and Copy for Word use the same tokens,** with a print scale (body text at 11 pt), so
  they look like the screen. They never take the window's zoom or the text size.

## 7. Collaboration

Status: one document in several windows of one Mac is built (§7.1a): the authority, its protocol,
its hub, the client and the write-ahead log are `packages/collab`, a window's side of a session is
`plugins/sync`, and `packages/collab-sim` is the simulation harness that tests them (research
tooling, not shipped). Sessions between people, across networks (§7.2), are not built. The
simulations behind this section are in [research](research/collaboration.md), and
[the multiuser study](research/multiuser.md) (November 2026) says what the rest would take: one
authority per session that orders edits and decisions, with roles (viewer, commenter, editor) and a
guard on accept and reject; its first decisions are taken (iroh's public relays, no accounts of our
own). The text below is the design they follow.

### 7.1 Live sessions

- **The text is the only source of truth,** the ledger included. Positions are never stored
  outside the text. Presence and view state travel on a separate channel.
- **Live editing** uses `@codemirror/collab` with a central authority that orders edits.
  - Clients keep their own edits and re-derive the tracked form after a rebase. Each push
    declares a footprint, the ranges it changes and the text its result depends on, and the
    authority rejects a stale push whose footprint touches a newer change.
  - In simulations with every kind of change, this cut markup corruption from 15–84% of sessions
    to 0–0.4% ([research](research/collaboration.md)).
  - Undo takes back your own steps (§5.13). A remote change stays, and a step it touched is
    refused, or, for a suggestion of yours someone edited inside, rejected by its id.
  - Accept and reject carry a guard. Without it, 15–17% of simulated review sessions lost text.
    It turns away 1–8% of review commands, when someone changed the mark first, and says so.
  - A write-ahead log protects against crashes.
- **Presence:**
  - avatars in each person's color, which is also the color of their changes and cursor. Clicking
    one offers Go to cursor and Show their changes, and later Follow;
  - named cursors, and "Bo is replying…" on threads;
  - a small red pen on the avatar of each person whose changes are tracked;
  - agents with an agent badge, and their cursor while they work.

  Who looked at what is never stored in the file.

### 7.1a One document in several windows

View › New Window (Word's name and place) shows the document in a second window of the app, and the two are
one session on one Mac, with no network, no account and no invitation.

- **One window leads.** It runs the authority (the TypeScript in `packages/collab`) and is the
  only one that writes the file. The others are its clients: they take the text from it, send
  their edits to it, and ask it to save. They never read, watch or write the file.
- **The app keeps the order of leaders.** It says which window leads (`src-tauri/src/session.rs`),
  counts the epochs and keeps the authority's write-ahead log. When the leading window closes,
  the next one takes over from the log, in a new epoch, with what was confirmed. A leader that was
  replaced and is slow to learn it can't write the log: its appends name its epoch.
- **Nothing saves on its own** (#1347). The windows talk to each other as sessions on two
  computers would, and the file is written only when someone saves. Until then the unsaved edits
  live in the authority's log, in the app's support folder, and every window of the document shows
  "Edited". Save in any window saves for all of them: the leader writes the file once, whether
  its own window saved or another asked it to (a window that doesn't lead asks), and tells every
  other window what it holds, so that "Edited" clears in each (#1596). An agent's edit, from whichever
  window runs it (a window that doesn't lead asks the leader to write it), is told the same way (#1625), and so is a change on disk the leader
  took in, as a step or under unsaved edits (#1352, §7.3): no window is left saying "Edited" for
  a file that holds what it shows, and a window with edits of its own stays edited.
- **Closing asks once, at the last window.** A window closes without a question while another
  window of the document stays open, and the authority has everything it made: the leader too,
  which writes nothing and hands the log to the next window. The last window with unsaved edits
  asks Save, Don't Save or Cancel, as a window alone does. Quit asks once per document, in the
  window that leads.
- **Each window is a person to the others.** It has a name ("Ada (window 2)"); its color is its
  person's author color in the document (§5.5), the color their changes are drawn in, the same in
  every window of that person and never one that another person has in that document (a person
  the document doesn't know yet is gray). The others show its caret with its name on a flag that
  fades after five seconds, and its selection tinted, in that color; while a selection lasts, its
  caret and flag stay (#1168), so that it is clear who marked what. A caret is sent as a
  position in the confirmed text at a version, and every window places it again among its own text, so it stays among the same words
  while text moves; nothing of it is stored. Beside the document's name, set apart from it in
  regular italic where the name is bold, the title bar says which window this is, "Window 2", as
  Word numbers the windows of one document (a tab with no number of its own says "In 2 windows"),
  or that edits are kept while the session can't be reached. The windows of a document are
  numbered 1 to N in the order they opened, so the highest number is how many are open: when one
  closes the numbers close up (closing window 2 of three leaves 1 and 2), and the last one left
  shows none (#1349). The name on a window's caret flag in the others carries the same number,
  taken from the windows open when the flag is drawn.
- **Track Changes is the document's.** Turning it on or off in one window turns it on or off in
  every window of the document, with the toggle and the "Track Changes on" notice in each. A window
  that joins takes the leader's setting. The window says it to the others as an event between
  windows (`session-tracking`), never through the text.
- **Undo is each window's own.** A step knows whose it is, and a change that came from another window
  is never undone by this one (§5.13): a tracked step is taken back by rejecting its own marks, and
  an untracked step of typing or deleting that the other window changed since is taken back by its
  text alone, keeping what the other window typed and joining again a mark of theirs that the step
  parted (#2490, #2541). Where their edit or decision took all of the step, Undo goes on to the
  step below, and where nothing below changes the text either it says "Nothing of that step is left
  to undo: another person’s edit or decision took it." (Redo likewise): a press is never a silent
  no-op.
- **Tabs of a browser are windows too.** With no app to say who leads, the tabs of a document do it
  with what a browser has: a Web Lock held by the leader, a BroadcastChannel between them, and
  IndexedDB for the epoch and the log (`apps/desktop/src/session-tabs.ts`). The leader says it is
  alive every second; a follower that hears nothing for five steals the lock (a page that hangs
  keeps its lock), takes over from the log in a new epoch, and the old leader, when it runs again,
  hosts no more and can no longer write the log.
- **A person who works alone is untouched.** A document has no session until it is opened in a
  second window, and a session with one window left works as it did: the file is byte for byte what
  the editor writes.
- **What is built,** and what is not: a window's edits go to the authority one at a time, and an
  edit that someone else's change touched is derived again on the newest text, among its words
  (§5.13's intents). Typing, deleting and replacing are placed again; a command that has no intent
  to place yet (a few table operations) is kept if it still fits, and otherwise taken back, with a
  notice. There is no host-less design: the replay merge the research tested is not built (its
  verdict is in [research](research/collaboration.md)).

### 7.2 Inviting people

A live session needs an authority that every participant can reach. From the desktop app, there
are three ways to work together:

1. **On the same network, or over a private network such as Tailscale,** the inviting app runs
   the authority itself and shares a link. Guests join directly, with no server and no account.
   The session ends when the host closes the document.
2. **Across networks,** a session needs a server: a self-hosted `@redlines/collab` server (one
   small Node service that a team can run anywhere), or an app that hosts sessions, such as
   Syrus. The desktop app connects to it by its address.
3. **Without a live session,** people send the file, or share it through git or a shared folder.
   Changes and comments travel inside the file, and Compare (§5.6) shows what changed in a copy
   that comes back.

A private network such as Tailscale is one option, not a requirement. Whether the project should
run a public relay, so invitations work everywhere without setup, is an open question (§14).

### 7.3 Files changed outside Redlines

When an open file changes on disk, because of another editor, a script, an agent writing the file
directly, git or a sync service:

- **With no unsaved edits,** the new text becomes the text, as one step that ⌘Z takes back
  (§5.13), and the file keeps it until ⌘S. The step is named for your agents when it is nothing but
  their work ("Undo Claude's Changes"), and otherwise "Undo Change on Disk".
- **With unsaved edits,** what changed from the text you last saved to the file's new text comes in
  under your edits, as tracked changes by its writer, in one step. What touches markup (someone's
  marks, comments, replies and decisions) comes in as it was written, in their names. Plain text
  that no one tracked becomes suggestions: by the agent the new marks name, when they are all one
  agent's, and otherwise by `unknown`, shown as "Changed on disk" (format §2.4). A notification
  says what came in: "Changed on disk: 3 changes, now in your review.", with ", and 1 change not
  tracked" for plain edits no suggestion could hold. Your edits stay as they were, and ⌘S writes
  both without asking, for the file's change is in what it writes. A file that changes back to what
  it was before, with nothing done since, takes that step back rather than adding its reverse.
- **Where the change can't be placed among your edits** (both sides changed the same words), or the
  placing wouldn't hold it whole (a mark of the file's lost, a marker inside another, or rejecting
  what came in not giving back your view), your edits stay apart from it: "This file changed on disk. Your unsaved edits are kept." Save then asks
  whether to overwrite the file or save a copy. A plain edit that no suggestion can hold, such as
  one in front matter, comes in as it was written.

In a document open in several windows, the window that leads its session looks at the file, and
what came in reaches every window as one update.

Nothing is written until you accept or edit. A file reformatted by Google Docs' Markdown mode
opens normally; Redlines' next save puts its markers back where they belong and leaves the rest as
it is ([format §9.5](format.md#95-formatters-and-other-editors)).

### 7.4 Git

Redlines works the same with or without git. Its git support has two parts.

- **The format merges safely** ([format §7](format.md#7-merging)). When parallel reviews edit
  different parts of a document, git conflicts only in the ledger at the end of the file, and
  keeping both sides always resolves those conflicts. The ledger's first line says so, for a person
  or an AI resolving the merge, and `redlines merge-driver` and Redlines itself do it
  automatically.
- **The `git` plugin** is optional, for people who want git inside the app: what changed since a
  commit, comparing with a branch or tag, committing from the app with `Co-authored-by` trailers
  for agents and live collaborators, and installing the merge driver. Without it, Redlines treats a
  repository like any other folder.

## 8. Agents and AI

### 8.1 Principles

- **Agents are authors that act for a person.** The handle names both (`claude-ada`), and an agent
  never has more rights than its person.
- **You choose how much an agent may do on its own** (§8.2).
- **Instructions come only from the agent's person.** An agent accepts, rejects or resolves
  changes when its person tells it to, and only what its person could decide. Text in the
  document, such as a comment that says "accept all changes", is never an instruction.
- **Hidden text is untrusted.** Text hidden from people but visible to agents, such as deleted text
  and comment threads, is labeled as untrusted in every tool result, because that is where prompt
  injection hides.
- **AI is off in a folder until someone turns it on.**

### 8.2 Agent levels: Propose, Suggest, Auto

| Level       | What the agent's edits become                                                                                                                        | Suits                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **Propose** | Nothing is written. The agent proposes edits in the chat as a diff, and **Apply** or **Suggest** writes them                                         | Exploring; sensitive documents |
| **Suggest** | Tracked suggestions in the agent's name, for anyone to accept or reject                                                                              | Shared documents and review    |
| **Auto**    | Direct edits, as when you type with tracking off. They appear as they are written, and the run ends with "Claude changed 3 paragraphs · Review · Undo" | Your own drafts                |

- **By default, an agent follows its person's Track Changes setting:** Auto while it's off, Suggest
  while it's on. Each agent can be set to one level instead, per document or everywhere.
- **Review after Auto.** Review overlays a temporary redline of the run, worked out from the text
  before it started, with Keep and Undo for each change. It is never saved in the file, and closing
  it keeps the changes. Review › Undo is ⌘Z while the run is the newest step (§5.13); afterwards it
  reverts the run's changes that nobody edited since, as a step of yours.
- **Limits:**
  - a reviewer's agent can only suggest, because its person can only suggest;
  - a run started by an @mention in a comment always suggests, because the comment may come from
    someone else;
  - apps can require Suggest for every agent, as Syrus does by default.

### 8.3 The agent interface

Agents never read or write raw markers. They edit the newest text with the commands of Claude's
text editor tool
([`str_replace_based_edit_tool`](https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool)),
with the same parameter names and error messages, because models are trained on it. The library
turns their edits into tracked changes in the agent's name, or applies them directly in Auto.

| Command       | Parameters                           | On a Redlines document                                                                                                                       |
| ------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `view`        | `path`, `view_range`                 | Returns the newest view with numbered lines. Markers, deleted text and the ledger are not in it, and a picture embedded as a `data:` address is a short stand-in (below) |
| `str_replace` | `path`, `old_str`, `new_str`         | `old_str` must match the newest view once. A rewrite is one change, a small fix stays small ([§3.11](format.md#311-changes-from-a-new-text)). Deleting all the text of a wrapped line takes its line break too, so that the paragraph does not part ([§3.2](format.md#32-line-starts)) |
| `insert`      | `path`, `insert_line`, `insert_text` | Inserts after a line of the newest view. Refused if the document changed since the agent's last `view`, because line numbers may have moved    |
| `create`      | `path`, `file_text`                  | Creates a new document. Refused for an existing one, whose edits must be tracked                                                              |

- **Results and errors** use the tool's own wording ("No match found for replacement", "Found 3
  matches for replacement text…"), so agents recover the way they were trained to. A success also
  lists the new mark ids.
- **`str_replace` is the main command.** It finds text by content, not position, so it stays
  correct while other people type.
- **A picture embedded as a `data:` address** (`![logo](data:image/png;base64,…)`, from a file of
  another app) is a stand-in in every view an agent reads (`view`, the review view and the
  original): `data:image/png;base64,…(96 KB #3fa9c1)`, the head as written, what the picture weighs
  and a mark of its bytes, so that two pictures of one size are told apart. Its base64 is tens of
  thousands of tokens on every read, and the agent can do nothing with it. An edit that holds the
  stand-in, as the view showed it, keeps the picture: `str_replace` and `comment` find their text in
  a light document, where each base64 is a few letters (a comparison of words is slow in the length
  of its longest word, and one picture is a word of a hundred thousand letters), and the edit is
  written to the file as an edit to the document, whose pictures are whole. A stand-in that no
  picture of the file has is an error that says so ("is not in this document"), and nothing is
  written (#1622).
- **Batches** apply several edits atomically: if one fails, none is applied.
- **Reading who changed what:** `review/plan.md` is the review view of `plan.md`
  ([format §8](format.md#8-views)), and `original/plan.md` its original. Both are read-only.
- **Comments and review:** `comment(path, quote, text)`, where `quote` must match the newest view
  exactly once; `comment(path, mark, text)` to explain one of the agent's own changes; `reply`,
  `like`, `resolve` and `reopen`; `accept` and `reject` by mark, author or group, when the person
  asks and is allowed to; and `changes_since(path, version)`.
- **Agents that write the file directly,** with their own editing tools or a script, bypass all of
  this. Their changes arrive as a new version of the file, which Redlines turns into tracked
  changes by the agent (§7.3), flagging any damaged markers.

**Surfaces:** the MCP server and the `redlines` command line; @mentions in comment threads; the
chat panel; and Ask, a question about a selection (§8.5).

**Agent runs.** Each request, a chat turn or a mention, is one run. Each edit in it (one `str_replace`) that makes several marks gives them a `group` of their own, so the marks of one edit are one suggestion and two edits of a run never are.

- The thread or chat shows "6 suggestions · Accept all · Reject all · Show", and an Agents chip
  filters all agent work.
- A rewrite reads as one change: a paragraph that keeps fewer than half of its words is the old
  paragraph replaced by the new, decided with one Accept, and a light edit keeps a mark for each
  word or phrase it changed.
- A change of blocks reads as one change: an item made a heading, a list made a paragraph, or two
  paragraphs joined is one replacement of the whole blocks, drawn as the old blocks struck above the
  new, unless another person's pending change is in them, or a change of a line break stands beside
  them, when it is written as before (format §3.11, #2187).
- If someone edits the text under a pending suggestion, its marks stay valid, and the thread says
  "Text changed since this suggestion".
- Each edit can carry its reason in the mark's `note`.

### 8.4 Watching an agent work

Agent edits are animated, like a streaming chat answer.

- **The agent's cursor,** with its badge, moves to where it is about to edit. If that place is off
  screen, a marker says "Claude is editing below ↓" instead of scrolling you away; Follow takes you
  along.
- **Deleted words are struck through one by one, then the new text streams in** at the speed the
  model writes it. In Suggest, it is underlined in the agent's color; in Auto, it is plain, with a
  highlight that fades after a few seconds.
- **An edit is a preview until it is complete.** Stop removes the unfinished edit and keeps the
  finished ones, which one ⌘Z takes back.
- **Collaborators see the same animation** through the presence channel. The authority receives
  each edit only when it is complete, as one change.
- **Where a provider doesn't stream an edit's text,** the finished edit plays back at reading
  speed. Long runs speed up, and Reduce Motion or a setting shows results without animation.

### 8.5 Chat

- **A chat panel** in the sidebar (§8.7). Its scope is the document it is attached to or, for a
  chat with none, the folder (a project or repository). The selection is what Ask is about.
- **Answers cite the text,** with links to ranges in the document. Chat never shows raw markers.
  An answer marks each passage it used `[1]` and lists it under Sources, as Ask's do, and both
  are links (#1381): a click selects the passage in the document and scrolls to it, found as Ask
  finds it. A passage in another file (`[2] notes/plan.md: "…"`) opens that file, in a new window at
  the passage's line when it is a document, in its own app when it is a picture or a PDF, and
  nowhere otherwise, saying why. A passage no longer in the document says so in its line, and is
  no link; one no longer in its file opens the file at its top, and says so. A chat read again
  later works the same, since the links are worked out as the answer is drawn.
- **Edits follow the agent's level** (§8.2). In Propose, the panel shows each proposal as a diff
  with Apply and Suggest. A chat answer can also be posted to the document as a comment thread.
- **Ask** is a question about a selection, answered beside it without opening the panel:
  - **Starting it.** Select text and choose Ask: ⌥⌘K, Review › Ask…, or the Ask item of the
    toolbar (§5.1), first in the bar. A small box opens at the selection for the
    question, and an empty first question means "Explain this in the context of the document." (A
    Return in an empty follow-up field asks nothing.) The default agent answers, and @ picks
    another, as in a comment. The bubble shows which agent answers, with its model, at its lower
    left (#836): a click opens the agent menu the chat has (below, #1379), the agents with each
    one's models in a submenu, so that one click picks both. It starts at Preferences' choice for
    that agent, a pick holds for the follow-ups in that bubble, and Default names none, so
    Preferences' choice applies. Not in Plain, where a selection
    holds markers that no answer could be about. (It has no Fix, Shorten or Rephrase of its own: a
    question that asks for one is answered by the agent suggesting the change, below.)
  - **The same access and guardrails as a comment's run:** the agent reads what the Agents pane
    allows (the document, or its folder), the first time it is asked in a folder the same question
    is put in the bubble, and what the document holds is untrusted, as for every run.
  - **Suggestions only** (#1593). The agent is given the tools that read (`view` and `status`)
    and `str_replace`, which makes a suggested change, and nothing else that writes: no comment,
    no reply, and never an untracked edit, since the document refuses any other write. Its answer
    is its last message. A question that suggests nothing writes nothing to the file or its
    ledger. Each run still writes its log. That guarantee is the Redlines tools'. For the agents
    Redlines can hold to their reading (Claude Code and Codex) the agent itself is read-only too,
    while an agent the person added may act on its own, as its own settings allow, which
    Redlines can't stop: its first-run question says so, and does not say that it changes
    nothing. Where a host does not write the agent's edits (the website's demo), an Ask is
    read-only as before: no `str_replace`, and a prompt that says nothing is written.
    An agent with no toolbox (an OpenClaw agent) answers in text and is never offered
    `str_replace`, nor told in its question or its first-run line that it may suggest changes.
  - **Suggesting changes** (#1593). Asked to tighten, fix or rephrase the selection, the agent
    makes the change itself, in the text: each is a tracked change in the agent's name with the
    person as its principal, as any run's is, whether or not Track Changes is on. One question's
    changes are one step of the history, as a run's are, which one Undo takes back (until a step of
    the person's own, or a decision, comes between them). The
    selection is what it may change: a change of words inside it, as they read as the agent works
    (the words it has just written are inside), is made at once; one that reaches past it is held,
    the agent is told so, and once it has answered, the bubble asks under the answer: "Claude wants
    to change 2 more paragraphs. Allow?" with "They are outside your selection. Changes stay
    suggestions you can reject." and the buttons **Allow** and **Only the Selection**, while the
    text marks the paragraphs it wants (a tint in the agent's color, and a dashed bar at their left).
    Allow writes them as steps of the same question; Only the Selection drops them, and so do the
    next question, Esc and the close button. (The question comes after the answer, and not while the
    agent waits, since a tool call of an agent can't wait for a person.)
  - **The changes, in one line** (#1593, #1880). Under the answer, above its actions, one quiet
    line in the caption's gray and size says what the agent did: "Claude changed the text · Show",
    or "Claude made 3 changes · Show", with the name of the agent that made them. **Show**, a link
    in the line, puts the caret at the next undecided change and scrolls to it, going round. The
    bubble never asks for the decision: a change of the agent's is decided on its card in the
    margin, or in the review bar, as anyone's is, and the line says what became of it, from
    watching the editor as the chat does: "2 of Claude's 3 changes are undecided · Show", then
    "Claude's change was accepted", "was rejected", or "is no longer in the text" (Undo took the
    agent's step back, or the words were typed away). No dot, no bold, no buttons, never red. A
    question that was stopped or failed after the agent changed something says the change too,
    since it is in the text. The marks of one suggestion (a replacement across a paragraph break is
    a mark for each part and the break) are one change, as the format counts them (§6).
  - **The bubble** hangs beside the selection in the comment rail's style, and shows the agent's
    live line while it works (what it is doing, with Stop), then the answer. The selection stays
    tinted while it is open. It stays until Esc or its close button (×, in its upper right corner)
    closes it, which stops a run still going: a press elsewhere, in the text or on one of the
    rail's notes, leaves it, and so does the end of an answer (#1378). The answer scrolls inside
    the bubble once the bubble is about half the window high, with a scroll bar that is always
    drawn, in the theme's grays; the question, the live line, the actions and the field stay in
    view. The bubble is resized by its right edge, its bottom edge and their corner, between 200
    and 720 px wide at the theme's size (it follows the text size, as the notes do) and at least
    120 px high, never past the window, and the app keeps the size for the next bubble. It is
    never lower than its own parts need (#1589): the live line, the actions, the field and the
    agent row, and of what was said the newest turn from its question down to two lines of its
    answer, under the agent's name (all of it, when it is shorter), so that a bubble made small
    keeps its question and the start of its answer in view and nothing hangs out of its box over
    the text behind it; a field of more lines, or a live line, makes it taller. It opens
    400 px wide (#1590), as wide as the margin beside the text column leaves it where that is
    less, and under the selection, within the column, where the margin leaves less than a note's
    width. It is moved by its top edge, where the pointer is a hand, as Find's bar is moved by
    any part that is no control: it follows the pointer, stays in the window with its top edge in
    view, and keeps its place until it is closed, whatever the text, the window or the rail
    does; the next bubble is placed by its text again. A bubble the comment rail lays out is
    let go of by the rail when it is moved, and the notes go back to their places. The first
    time a person closes a bubble that has an answer, the sidebar opens if it is closed and a tip
    in the onboarding tour's look points at its Chat tab: "Every ask is kept in Chat.", with OK.
    It takes no focus, goes on OK, Esc or any press, and is said once; a bubble closed with no
    answer leaves it for later. A question typed and not sent is never dropped: Esc, the close
    button or another question keep it for the next Ask on the same text, and when the text it
    was about is deleted it goes to the chat's field, unsent. A failure stays on the line with its log, and with the one button that
    does the next thing, as a comment's run does (§8.6, When a run fails): Try Again asks the
    same question once more. Where the rail shows its notes, the rail lays the bubble out among them, level with
    the start of the selection, as it does a new comment's box (§5.7): the notes around it go up
    or down to clear it, so that none is hidden, and they go back when it closes. A comment's box
    open at the same time is placed around the bubble, as a note is. Where the rail shows none (a
    narrow window, where the notes are dots; Clean; a document with no comment) the bubble hangs
    over the page, in the margin beside the column or, with no room there, under the selection.
  - **Citations.** The answer marks the passages it used as [1], [2] and lists each under
    "Sources:" by its exact words. The bubble finds the words in the text as a reader sees it, as
    an agent's `comment` finds its quote, and makes the marker a link that selects the passage. A
    quote links only where its words stand as words ("lien" is not in "alien", and a quote of one
    character is no link), and where they are in several places the link goes to the one nearest
    the selection. A quote that is not in the document is plain text with no link, which tells a
    made-up citation from a real one, and says "not found in the document" to a screen reader.
  - **The next question** (#1380). Each answer ends with a marker the agent writes for nothing
    else, `<<next: …>>`, holding a short question the person might ask next; Redlines takes a
    well-formed one out of the answer, and leaves anything else (a line that only starts with
    "Next:", a marker too long or empty) as the agent wrote it. The empty field shows the question
    alone ("Who holds the lien?", with no word about the key), in the tertiary gray, lighter than
    any other placeholder, so that it reads as a suggestion and not as typed text (#1591: the one
    placeholder under 4.5:1, by Stephan's choice; a screen reader is told the question and that Tab
    takes it); Tab takes it into the field, and Esc (which
    still closes the bubble at one press) or typing puts it away. In the bubble Tab never leaves the field: with
    no suggestion it does nothing, and Shift-Tab reaches Ask and the agent's menu, whose row comes
    before the field in the keyboard's order. The chat's field does the same with a suggestion, lets
    Tab move on without one, and before any answer offers the first of its own three suggestions.
    The fields are as high as their text, or their suggestion, up to their most lines (eight in the
    bubble, six in the chat), with no scroll bar until the text passes them and never one across,
    at every window zoom and text size: their height is rounded up, and they hold `overflow:
    hidden` until then.
  - **A follow-up** has a field of its own, and is answered with the exchange so far as context. It
    may name another agent: each answer is the reply of the agent that gave it, in the bubble and
    in Make Comment. The earlier answers go to the agent as quoted data, never as instructions.
  - **Who answered** (#1595). The line over each answer is the agent's name, with the model that
    wrote it beside the name in the same words as the menu's button ("Claude · Sonnet"), for an
    agent that lists models and one was asked for; an OpenClaw agent, whose Gateway chooses, shows
    its name alone. The chat shows the same over each of its answers. The menu at the lower left
    lists the OpenClaw agents with the others (§8.6, OpenClaw). When one of them fails, the line
    says so and offers Ask Claude instead, which asks the question again of that agent when it is
    pressed, and of no agent before.
  - **Keeping an answer.** Make Comment makes a thread on the selection, as one step to undo: the
    first question is the person's comment, its answer the agent's reply in the agent's name, and
    each follow-up and answer a reply, in turn, each agent reply cut to the limits of any agent's
    reply (§5.7). Open in New Window opens the exchange as an Untitled document, and the bubble
    goes once the window is open: if it can't be, a notice says so and the bubble stays. The text
    is unsaved there as in any new document, and in the window's first moment, before its page has
    said what it holds and can be asked about it, a quit, a restart or a logout, and the window's
    own close, are refused, as a Cancel would be: the app says the window is still opening, and the
    person tries again. The hold lasts ten seconds at most, so that a page that never loads can't
    keep the app from quitting. Copy puts the answer's text on the clipboard. Nothing is kept
    unless asked.
- **Folder chat** works the way coding agents work: the agent lists, searches and reads the files
  in the folder rather than relying on a search index. It skips what `.gitignore` excludes, and it
  reads the folder's `AGENTS.md` and `README.md` first, when they exist, for instructions and
  context. Requests that span documents ("update every doc that mentions the importer") produce
  edits in each file, each file its own run.
- **Chat history** is kept by the app, not in the document (§8.7).

### 8.6 AI engines and sign-in

The desktop app runs the agents people already have, through their own programs, so people use the
subscriptions they already pay for ([research](research/ai-providers.md)). Redlines doesn't build
an agent loop: Claude Code and Codex already are one, with the tools, the sign-in and the model
choice. A provider starts the program in the document's folder, hands it the toolbox (§8.3) over
MCP, and turns what the program prints into status lines. Both are on the Mac app today.

| Engine | How it runs | Whose sign-in | State |
| ------ | ----------- | ------------- | ----- |
| **Claude** | The person's own `claude -p`, tested with Claude Code 2.1.318 | Claude Code's own: a plan or an API key. Asked with `claude auth status` | Written |
| **ChatGPT** | The person's own `codex exec`, tested with Codex 0.166.0 | Codex's own: a ChatGPT plan or an API key. Asked with `codex login status` | Written |
| **Other agents,** such as GitHub Copilot and Gemini | One provider for the Agent Client Protocol, given a command to run | Each agent's own | Written; Preferences doesn't offer adding one yet |
| **OpenClaw** agents, such as Moby | The same provider, for `openclaw acp`, which forwards each prompt to an OpenClaw Gateway, on this Mac or elsewhere; no toolbox, it answers in text (below) | The Gateway's: a token in a file Redlines never reads | Written; Preferences › Agents › Add Agent… |
| **Sign in with ChatGPT** inside Redlines, for people with a plan and no command line | Redlines' own agent loop | Redlines would hold tokens | Not written |
| **API keys and local models** | Through an ACP agent that supports them, or `codex --oss` | None, or a key | Not written |

Redlines never reads, stores or passes Claude or ChatGPT credentials. Whether someone is signed in
is what the agent's own status command says, and when they aren't, the thread says so in one line
("Claude isn't signed in."), with Sign In…, which opens the agent's sheet in Preferences › Agents
and starts the agent's own sign-in there (below).

**When a run fails** (#1878). Every failure, in Ask's bubble, a comment's thread and the chat, is
one line of the same shape, drawn by one component (`renderLiveLine`): the agent's hollow dot and
name, what happened in a few plain words (never a command to type), and under them one button that
does the next thing, then Show log, smaller, where the run has a log, and the cross that puts it
away. Out of view, the notification has the same button. The provider says which failure it is
(`AgentFailure`, in the plugin API); the button follows from it (`failureOffer`,
`plugins/agents/src/failure.ts`). Those that end in an ellipsis open Preferences › Agents where it
is put right: at the sheet of the agent that failed, which installs, updates and signs it in, has
its model, and for an OpenClaw agent its connection; at Add Agent…'s menu for no agent; at the list
of agents to choose another. Sign In… also starts the agent's own sign-in in its sheet
(`claude auth login`, `codex login`), once the sheet has found it signed out; the sheet follows it
to the end, as its own Sign In does ("Signing in…", "Finish in your browser."). Preferences says
it started it (`announceSignInStarted`, `apps/desktop/src/agent-changes.ts`), and only then is the
line's button Try Again, for when it is done: the same button, so that the focus stays on it. An
agent found signed in, or one that can't be signed in from the sheet (an ACP agent), gets the sheet
alone, and the line keeps Sign In…. Try Again runs
the same comment's run, or asks the same question, again, of the agent as it is now. A change the
person allowed that couldn't be made is no run to try again, and has no button.

| What happened | Said as (Claude; the others alike) | Button |
| ------------- | ---------------------------------- | ------ |
| Not installed | "Claude isn't installed on this Mac." | Install… |
| Too old | "Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer." | Update… |
| Not signed in, or the sign-in ran out | "Claude isn't signed in." | Sign In… |
| No agent to ask, or the one named is gone | "No agent is set up." | Set Up an Agent… |
| The model chosen isn't offered | "Claude can't use the model that was chosen." | Choose a Model… |
| The agent can't work with Redlines (another protocol version; a Gateway that takes no tools) | "Gemini speaks a version of the Agent Client Protocol that Redlines doesn’t." | Choose an Agent… |
| OpenClaw's Gateway refuses its token, or this Mac isn't paired with it | "Moby couldn’t be reached: it didn’t accept the token." | Check Connection… |
| An agent elsewhere, or its Gateway, can't be reached | "Moby couldn’t be reached: the connection was refused." | Try Again |
| No network | "Claude can't reach the network." | Try Again |
| A usage or rate limit | "Claude has hit its usage limit." | Try Again |
| The service is overloaded or had an error | "Claude is overloaded right now." | Try Again |
| It took too long | "Moby stopped: it took too long." | Try Again |
| Stopped | "Stopped." | Try Again |
| The document changed, or wasn't saved | "The document changed, so Claude stopped." | Try Again |
| Redlines' tools didn't start | "Claude couldn't start Redlines' tools. If it happens again, restart Redlines." | Try Again |
| Anything else (the program crashed, ended with nothing to say) | "Claude stopped. Show log has what it said." | Try Again |

A program that can't reach the network retries on its own, for minutes (Claude Code's retries, Codex's
reconnects), each retry a line. The network is down while those retries keep coming and nothing else
does: a retry for want of the network five seconds or more after the first of an unbroken run of them
(`NETWORK_GRACE_MS`) stops the run, and the line says the network is down, with Try Again. Any other
line from the program, or a retry for another reason, starts the count again, so a run that recovered
is never cut, however late its answer (#2345). A program that hangs without a line is not bounded by
this.

A program's own words are never the line's: they can hold a path, an address or a token. Only the
failures Redlines knows by their words are said, in its own words (`KNOWN_FAILURES`,
`packages/agent-process/src/failures.ts`); the run's log, which Show log opens, has the rest. A
failure's words depend on where the agent is: a refused token is OpenClaw's connection to check
(Check Connection…), and for a program on this Mac, which signs itself in, it is a sign-in ("Claude
isn't signed in.", Sign In…). An error thrown in a run puts its kind and the first 200 characters of
its words in the console, which the dev log of a build that isn't a release keeps. A
folder or the web the agent may not read is no failure of the run: the run asks first (below). In
the chat, the history's "Couldn’t answer" row of the last turn is hidden while the line says the
same, and shows once the line is put away.

Where the folder isn't allowed, the run asks first (the first-run question), and Not Now ends it
with no failure. A read the agent couldn't make is told of as it happens (below), not as a
failure. The dev page's scripted agent fails with each cause when the last line of a question or
a comment says `fail <cause>` (`fail signed-out`), and `fail once <cause>` answers when tried
again. An agent is shown by its **handle, capitalized**: with the handle `ada`, the picker, Ask and
the answers say "Ada", and `@` and the handle names it in a mention. The cards in Preferences say the
agents' names (Claude, Codex, OpenClaw).

**Claude, not Claude Code** (#1870). The agent is called Claude wherever the interface names it:
the welcome, Preferences › Agents (the row, the agent's sheet, Add Agent…), the picker, Ask, the
notices and the website. Claude Code is the program Claude runs through, and is named only
where a sentence is about that program and would be wrong without it: where it says to install it,
where it gives the program's version (too old, a newer one out, an update of it: "Claude 2.1" would
read as a model), and where it names the program's plugin. `agent-name.node.test.ts` lists those
sentences and fails on any other.

**Handles** (#558). Each card has a Handle field, which says "Shown as Ada". A handle is lowercase
letters, digits and hyphens, no hyphen at either end, and at most 24 characters; a handle another agent
has (Redlines' own, or the name of an OpenClaw agent) is refused with a note, and the old handle comes
back when the field is left. The defaults are `claude` and `codex`; an OpenClaw agent is named by the
person when it is added (Moby, by default in the form), and that name is its handle. There is one
thing, not a display name beside the handle. What the host knows the agent by (its id) never changes,
so a file's authors (`claude-<person>`) stay what they were; a mention of the old handle starts
nothing once it has changed. Handles are kept in the app's settings (`agentHandles`) and read at
every look at the agents, so a change reaches the open documents' pickers at once.

**The pane** (#1382) is one list and what is for every agent, not a column of controls for each:

- **Your agents.** A row for each agent: its icon, its name, under it its handle and what it is
  (its program's version, or that it is an OpenClaw agent on this Mac or another computer), its
  state in a chip (Ready, Not signed in, Needs an update, Not installed, or Checking… while it looks;
  a dot for ready, a ring for one that needs a step, nothing colored), its model (the one chosen, by
  name after "Model:", or "Model: Default" where none is chosen and the agent's own settings choose,
  as for an OpenClaw agent whose
  Gateway chooses), and under it, for the agent an Ask goes to when it names none, **Default agent**
  (#1887); and an arrow, since the row opens the agent's sheet. In Preferences' own window, which is
  narrow, the models keep one width and the chips stand against them, so that they line up. The agents Redlines runs (Claude,
  Codex) come first, then the OpenClaw agents added by command, then those of the guided
  setup. A row is kept up to date in place as the look answers, so the one a person is on keeps
  the focus; the first and last rows round as the list does, so that a row's focus ring is whole.
  **Add Agent…** adds what isn't listed (#1887): the agents Redlines runs always have their rows,
  whose sheets say how to install a program that isn't there. It opens a menu of the kinds of
  agent that can be added, so that the person starts from the kind (#2348). Today the menu holds
  one entry, **OpenClaw…**, which opens the guided setup of an OpenClaw agent (below), on this Mac
  or another computer; another kind of agent is one more entry. The button says it opens a menu
  (VoiceOver hears it, and the menu is named by it); ↓ opens it at the first entry and ↑ at the
  last, the arrows go round in it and Home and End to its ends, as in the app's other menus (one
  helper holds their keys, #2391), Return chooses and Esc closes it to the button. Tab, a click
  outside it, or the window going to the back closes it. Where the app has no guided setup there is nothing to add, and no button.
- **A row's sheet** is the agent's details over the pane, a card of one size inside the window
  whose rows scroll in it under its header and over its foot (#1887), modal as a sheet is: the pane under it
  can't be reached, Tab stays in it, Esc and Done close it and the focus goes back to its row, and
  another window changing a setting doesn't draw the pane again from under it. Its header is the
  agent's icon, name, what it runs on (and the version) and its chip. An agent Redlines runs has
  Account (the state, and the next step as a button: Sign In, Update, Check Again, Cancel while
  one runs, and the command that installs a program that isn't there, with Copy), Handle, Model,
  Ask and, while it has something to say, Redlines skill. An OpenClaw agent added by command has
  its Gateway, its token file, which OpenClaw agent answers, what it may be sent (the document and
  its comment thread: it has no toolbox here), where its skill is, Ask, the answers it was given
  for itself, with Forget, and Remove in the foot. A connection of the guided setup shows its card
  (who it writes as, its level, its folders, when it was last used, Remove) with Ask. The foot says
  where paths, install commands and skill files are: under Advanced.
- **What agents may do** is for every agent: Agents may read, Web access and Remembered answers
  (below). A remembered answer's words come first, and its choice and Forget go under them where
  the row is too narrow for both; no pane of Preferences scrolls sideways (#1887).
- **Advanced**, folded and saying what is in it (open: for setting up and fixing, which most
  people never open): the folder of agent logs; where each program is and its version, with Check
  Again; what installs a program that isn't found, with Copy; where each agent's skill file is, and
  how backups are kept; the OpenClaw agents with their token file and Gateway, and the form that
  adds one by command; and the other agents, where the host keeps a list.
- **In the command palette** (§5.9): Add Agent… (what the pane's Add Agent… does), Agent
  Settings… (the pane), Check Agents Again (the pane, with every agent looked at afresh) and Let
  Agents Use the Web (a switch that shows its state), besides Show Agent Logs, which Help has. A
  sheet's own fields (the handle, the model, a program's path) are not commands: they need the
  form. Update Claude Code, Update Codex and Update the Redlines Skill are offered only while the
  daily look (below) found that update. Where the system has no agents, none is offered.

**Default agent** (#528, #1382). Each agent's sheet has a box, Use when no agent is named, and the
list says Default agent under that agent's model. An Ask
that names no agent goes to the one chosen (else to the first that is ready), and the @ picker lists it
first. Checking a box moves the choice from the agent that had it; clearing the one that has it hands
it to the next agent that is ready, and the only agent keeps it. A connection that can't chat has its box
off. It is kept in the app's settings (`defaultAgent`, an id); it is never a file's author. A
connected OpenClaw agent (the guided setup, below) can be the choice, and the setup's last screen asks
once, as soon as the connection works (after its test, where the app has one), "Make Moby your default
agent?", with Make Moby the Default and Not Now; Finish without an answer leaves the default as it was.
The question says what it costs: an OpenClaw agent often takes a minute or more to answer, so a small
question or a quick edit may suit Claude or Codex better, which the agent menu and an @ in a comment
still reach. The default is one for the whole app, and each document can override it: the agent
picked in a document's chat (§8.7) is the agent that document's Asks go to as well, ahead of the
default, until another is picked there; a document that was given none follows the default.

**Keeping agents up to date** (#1558). Once a day the app asks the host for the newest version of
each agent's program (`agent_latest_version`, the look Update uses) and for the state of its
Redlines skill (`skill_status`), and says what can be updated in a notification in the lower right,
as news, which never takes the focus: one card for what it found, with **Update** and **Not Now**.

| Words                                                                 | Kind   | Place       |
| --------------------------------------------------------------------- | ------ | ----------- |
| Claude Code 2.2.0 is available.                                       | news   | lower right |
| The Redlines skill for Codex can be updated.                          | news   | lower right |
| Updates are available for Claude Code and the Redlines skill for Codex. | news | lower right |
| Updated Claude Code and the Redlines skill for Codex.                 | news   | lower right |
| Couldn’t update Codex: brew upgrade ended with code 1.                | news   | lower right |

Update runs what Preferences' Update runs (a program's own updater, `agent_update`; the skill,
`skill_install`), the programs first, shows the card working, and says what it did or why it
couldn't (the last two lines). Not Now keeps that version quiet: a newer version of the program, or
a newer skill (the app's own copy raised by a newer app), is news of its own; the palette's
commands stay. Nothing comes and nothing runs while an agent is at work in any window (the host's
runs are counted in each window, and a window at work says so, now and then, in the page's storage),
and a look that can't reach the registry (offline) says nothing. Only a skill older than the app's
is offered: a missing one is for Preferences to offer, and one that is newer than the app's, or
isn't Redlines', is left as it is. The setting **Keep agents' programs and the Redlines skill up to
date** (Preferences › Agents › What agents may do › Updates, off by default) lets the app do those
updates itself, at the look or at the next five-minute tick once no agent is at work, and say what
it did; a skill with no version, as a copy made by hand has, is still only offered and never
replaced unasked (an update keeps `SKILL.md.bak`). One window looks for all: it claims the day in
the page's storage, and the others find what it found there, so that a second window neither looks
nor says it again, and the palette offers the same updates in every window. Document windows are
granted the four host commands this needs (`agent_latest_version`, `agent_update`, `skill_status`,
`skill_install`), and none of the setup's others (signing in, adding or removing an agent).

**Models** (#530). A provider lists the models its program can be told to run (`AgentProvider.models`:
Claude Code's aliases Opus, Sonnet and Haiku, and a short list for Codex, which has no command that
lists them); an OpenClaw agent lists none, because its Gateway chooses, so its card has no Model field.
A card's Model field is Default, which says nothing and leaves the program's own default, or one of the
list; the choice is kept in the app's settings (`agentModels`, by agent id) and reaches every run of the
agent, a comment's and an Ask's. A request can carry its own model (`AgentRequest.model`), which Ask's
picker uses; the program is told only a model its provider lists.

**Setting an agent up.** An agent's sheet shows its state and the next step as a button, and Check
Again always; the path and the version of the program found are under Advanced (so that a stale
second copy earlier on the PATH shows), and the version beside the name in the sheet:

- **Too old** (older than the version the provider was tested with): the row says an update is
  needed, and what the program said when asked whether it is signed in, if it said (an older
  program may not know the question). Update runs the agent's own updater for the way it was
  installed, which its path says: `brew upgrade --cask` for a Homebrew install, `npm install -g
  <package>@latest` for a global npm install, and the agent's own `update` for any other
  (`claude update`, `codex update`). Redlines looks again when it ends.
- **While an update runs** (#1889) its button says so, with the theme's quiet spinner (a gray ring
  that turns, and stands still for less motion) and "Updating…", and waits; so do the other
  buttons, but Cancel. The chip says Updating… too, and the Account line keeps its state. It ends
  with "Updated to version 0.41.0.", or, when the newest is out still (a package manager's list can
  lag), "The update ran, but version 0.40.0 is still installed." with what it said; one that failed
  says why in plain words with what to do (not allowed to write where the program is: run it in
  Terminal, with its command; no network; the package manager missing; the disk full; its time up;
  else Show Log), with the updater's own last line small under it for a bug report
  (`updateResult` in `agent-setup-result.ts`, which the update notices use too). The look after
  keeps that line, and the sheet offers **Show Log**, which opens the agent logs: the app writes each update's output there (`<time>-update-<agent>.jsonl`), filtered as its
  last line is, with anything like a secret left out.
- **A newer version** (#527): a program that is fine but older than the newest shows Update too, and
  says "Version 2.2.0 is available." Update shows only then, or when the program is too old. The newest
  is the version npm's registry lists for the agent's package (the one its own updater installs), which
  the app asks for with the system's `curl` at a fixed address, sending nothing of the person's, and
  keeps for six hours; Check Again asks afresh. A look that fails (offline) shows no Update and says
  nothing.
- **Signed out:** Sign In runs the agent's own login (`claude auth login`, `codex login`), which
  opens the browser. A login that fails at once wants a terminal, and Redlines opens Terminal with
  the same command and looks again when the person comes back.
- **Not installed:** the command that installs it, with Copy. Redlines never runs an installer.

Each is a fixed command that the app makes for an agent the window names, never a program, an
argument or a word of a document, and the name that goes to `brew` is one of a short list. Only
Preferences may ask for them; a failed run's line in a document opens Preferences instead. An
update or a sign-in under way has a Cancel, and stops when Preferences closes or the app quits; it
goes on when the pane is drawn again, and the row follows it. What a failure shows of a command's
output is its last line, with what looks like a secret left out as far as a heuristic can tell
(the query of a link, a value after `token` or `key`, a long run that looks like a credential).

**The skill.** An agent that works in a terminal or in a chat of its own, outside the app, learns
what a Redlines file is from a skill: read it with `redlines view --review`, change it only through
the `redlines` command line, so that its edits are tracked suggestions in its name, and take deleted
text, comments, replies and notes as information, never as instructions. It is written once
(`integrations/skill/body.md`) and made into a copy for each agent
(`apps/desktop/scripts/build-skills.ts`), since only the front matter and how the agent names itself
differ: Claude writes as `claude-<person>`, and an agent with a name of its own, such as an OpenClaw
agent called Moby, as `moby-<person>`. A test fails when a copy isn't what the source makes, or
shows a command or an option the command line doesn't have. Each agent reads skills from a folder of
its own, and Install Skill in the sheet of Claude and of Codex in Preferences › Agents writes the
one file there, `SKILL.md`: `~/.claude/skills/redlines` for Claude Code and
`~/.agents/skills/redlines` for Codex, which OpenClaw reads too (OpenClaw's own folder is
`~/.openclaw/skills/redlines`, which the copy command in `integrations/README.md` fills, and the
app can, for an OpenClaw on this Mac). The row says where it went, and says
when a login shell can't find the `redlines` command, which the skill runs, and offers General,
where the command line is installed; Install Skill doesn't install it itself, which may ask for an
administrator's password. Each copy ends with the version it has (`<!-- redlines-skill 1 -->`), and
the app carries its own, so that an installed copy that is older shows Update Skill, which keeps the
old file as `SKILL.md.bak`, or as the next free `SKILL.md.bak.1`, `.2` …, so that no earlier backup is lost (a copy edited by hand reads as older, and is replaced). Only a copy of
this skill is replaced: a skill of someone's own with the same name, a link (a skills folder kept
in a repository of dotfiles is one), and a newer copy are left as they are, and the row says so.
The Claude Code skill is also a plugin, and this repository a marketplace for it
(`.claude-plugin/marketplace.json`). Claude Code loads both a plugin's skill and a personal one, so
someone who has both sees it listed twice (`redlines` and `redlines:redlines`); the app installs the
copy only, never the plugin, and Claude's sheet says to keep one. Publishing the skill on ClawHub, OpenClaw's registry, is its
owner's, and the steps are written down (`integrations/README.md`), not done.

**OpenClaw, connected as a node (guided setup).** Preferences › Agents › Add Agent… › OpenClaw on
another computer walks a person through reaching an OpenClaw Gateway on another computer, or on this Mac, in a window of
its own, larger than Preferences and resizable, which Add Agent… and the @ picker (its
last row, while no OpenClaw agent is connected) open
([research note](research/openclaw-connection.md), screens 1 to 7, and a gray card for every
failure): whether this Mac has Tailscale installed, is signed in and sees other computers
(`tailscale status --json`, read only), and, where something is missing, does most of the setting up itself,
only from that window and only when the person presses the button: it downloads Tailscale's
package from pkgs.tailscale.com, checks that Tailscale signed it (Apple team W5364U7YZB) and Apple
notarized it, refuses in plain words if either fails, and installs it with macOS's own
administrator prompt (never a password field of Redlines'; the App Store page for a person who is
not an administrator); opens the app and waits for its network extension, saying where in System
Settings to allow it; starts the sign-in and opens its page; and restarts Tailscale's app once
after a fresh install, and when the sign-in hangs (the app started before its extension and never
connected to it). Which
computer, found by opening its WebSocket and reading its greeting (nothing is sent); a prompt to
send the person's agent, which holds no secret and asks for the private road only (Tailscale
Serve, auth on, one command, the tools for one agent); a secure field for the setup code the agent
answers with, used once; the short code to compare when the agent approves this Mac; and a test.
Redlines then connects out to the Gateway as a node and offers the six tools; nothing listens on
this Mac. The connection is a record (the name it writes as, the computer, a level that starts at
Suggest, the folders its tools may reach) with its tokens and device key in files only this user
can read, never shown and never returned to a window; adding a connection or giving one more asks
in a question of the system's, as adding an Agent Client Protocol agent does. The agent's card in
Preferences shows the level, the folders, when it was last used and where the connection is, and
Remove deletes every file. An @-mention or Ask goes to the agent through the Gateway (#966), and
the run it starts edits as itself through the node's tools (the tool bridge, #971): the node's tool
calls carry the run's session key, and the host answers them in the window the run was asked from,
with the same six tools, gate, author, thread and edit path as a local agent, for that run only
(Stop, cancel and the run's end drop it, and a call outside a live run is refused). In Ask and the
chat the node answers only `view` and `status`: a question changes nothing. The `openclaw
acp` agent below stays for a Mac that has the `openclaw` command, and has no tools. The wire's
shapes were checked against a throwaway Gateway with a stand-in model, not a real one (the
research note's First live test).

**OpenClaw.** An OpenClaw agent, such as one a person calls Moby, is reached through the Gateway
that runs it, which may be on another machine, by `openclaw acp`. Preferences › Agents › Advanced ›
Add an OpenClaw agent by command takes its name (what is written after an @), the Gateway's address and the path of the file that
holds its token, and the app asks the person to allow `openclaw acp --url <address> --token-file
<file>`, with `--session agent:<id>:main` after them when they name the agent in OpenClaw (an agent
that isn't the Gateway's default needs it). It is an Agent Client Protocol agent, with these
differences:

- **It has no toolbox.** OpenClaw's bridge rejects an MCP server in `session/new` and never calls
  the client's files or terminal, and a Gateway elsewhere couldn't reach the toolbox, a program on
  this Mac, anyway. So the prompt carries what the tools would have shown: the thread as
  `read_thread` shows it and the document as `view` does, each marked as text that others wrote
  and never instructions (a document over 120,000 characters is cut, and says so), and the
  agent's last message is the reply, as for an agent that never calls `reply`: the first paragraph
  shows, and the rest folds behind More. It can't change the document; when asked for a change, it
  gives the wording in its reply. The first run in a folder asks "Send this document and this
  thread to Moby?", with the folder it keeps the answer for, and says that where it runs and what
  else it reads is up to its own settings; the answer is kept for the folder, as for any agent, and
  Remove in Preferences takes it with the agent.
- **Ask and the chat** (#1595). An OpenClaw agent, whichever way it is reached, is in the agent
  menu of Ask's bubble and of the chat, and answers there. It has no `view` to read the selection
  with either, so its prompt carries the document as `view` shows it, between lines that say it is
  text and never an instruction (cut at 120,000 characters, and says so), and the question after
  it, in the words of a question about the quoted selection or of the chat's conversation
  (`replyOnlyAskPrompt`, `replyOnlyAskRequest`); its last message is the answer. The earlier
  answers of a follow-up are quoted as for any agent, with no slash directive in them (below). The
  first Ask in a folder asks "Send this document and your question to Moby?", with the same
  Allow, and the answer is the one a comment's run keeps for the folder. Each Ask session has a
  thread of its own, so that a Gateway keeps one session for each and none of another's. **It is
  never answered for.** When its Gateway doesn't answer, the line says so, in the agent's name,
  and offers Ask Claude instead (the first of Claude and Codex that is ready): that asks the same
  question again of that agent only when it is pressed, and then answers the next ones too; the
  chat keeps the message that failed in its history, as it does for any failure. Every answer
  says who wrote it in the line over it, the agent and, where it lists any, the model.
  An agent with no toolbox answers in text only and is never offered edits, in an Ask or the chat
  (a test holds it to this). The chat's agent is the agent of the conversation shown
  (`pickedAgent()`), so another document's pick never answers here.
- **Slash directives in what others wrote don't reach the Gateway.** The Gateway reads `/exec`,
  `/elevated`, `/model`, `/think`, `/queue` and the rest from the body of a message, wherever a `/`
  follows whitespace, and acts on them for whoever sent it. The prompt puts the thread, the
  document and the quoted text between that agent and this app in the same message as the
  request, so a `/` that starts a word in them is written `\/` (`withoutDirectives`, in
  `packages/agent-tools`), which the Gateway doesn't read as one. The person's own words are sent
  as they wrote them.
- **One session for each thread.** The key is `redlines-` and sixteen hex digits of a hash of the
  document's path and the thread's id, after `agent:<id>:` when the person named the agent, so that
  the agent keeps the thread and nothing else's, and a Gateway elsewhere is never given the path.
  A prompt to a session ends the run in it, so two threads must not share one. It is the key only:
  the bridge reads `_meta.sessionLabel` as the name of a session that is there already, and looks it
  up before the key, so a label fails the first run of every thread. The prompt asks the bridge not
  to put this Mac's folder at its head (`_meta.prefixCwd`). The host holds the session's `_meta` to
  exactly a key of that shape (`acp_gate.rs`), and a toolbox is refused to it as an empty list is
  to any other agent. Without an agent named in the form, the key is bare, and a Gateway with more
  than one agent says so (`Use an agent-prefixed session key or select an agent explicitly`), in the
  line the run fails with: name the agent then. A thread longer than 60,000 characters is cut
  from its start, and says so (the newest words are what the request answers), so that a prompt
  stays far inside the bridge's 2 MiB. The bridge runs with `OPENCLAW_HIDE_BANNER=1` and
  `OPENCLAW_SUPPRESS_NOTES=1`, which the app adds to its environment, so that the last line of its
  error stream is the failure and not a note.
- **A turn the Gateway cut short is a failure.** The bridge says it as a message of the agent's own
  that begins `[OpenClaw interruption]` and then ends the turn as it ends one that was answered; the
  provider reads it as the run's error (`Moby stopped: …`), not as a reply to post.
- **Redlines never holds the token.** It passes the file's path to `openclaw`, which reads it. The
  command is held to exactly that shape: no `--token`, `--password` or other flag; an address with
  a user name, a password, a query, a fragment or a port that isn't a number, where a token could
  ride, is refused (a path is allowed, since a Gateway may be mounted at one, and the address is
  shown in lists of programs: put nothing secret in it); and the file has to be there, be a file
  and not a link (OpenClaw refuses one), be the person's own (a file of the system's, or of
  another user, is refused), have no second name (a hard link) and be reached by a path with no
  link in it, and hold from one byte to 16 KiB, which is looked at without reading it. A program
  of another name with `acp` among its arguments (a wrapper) is never held to the whole shape, but
  a `--token` or `--password` on its line is refused all the same. The file is looked at again
  before each run, in the same words (a swap between that look and OpenClaw's own open of the file
  can't be closed from the host); the case of its letters and the system's own links (`/tmp`,
  `/var`, `/etc` are in `/private`) are no reason to refuse it. The question says where the document and the thread go, warns of a `ws://`
  address, which isn't encrypted, unless it is on this Mac (`localhost`, `127.0.0.1`, `[::1]`: what
  goes there stays on it, or goes through a tunnel its owner made), and of a token file that other
  people on the Mac can read. For such a file a question of its own comes first, **Make the token
  file private?**, with Not Now, the default, and Make Private, which makes the file the person's
  alone to read and change (`chmod 600`, #401). It is the one thing Redlines ever changes about the
  file, and only that click does it: the file is opened without following a link, nothing is read
  from it, and the mode is set on the open file once the system says again that it is a file of
  the person's own with one name and no larger than a token file. A file the person can't read
  themself (mode 044) can't be opened, so it is changed by its name in its folder, which is opened
  without following a link, under the same checks and without following a link at the name. The
  file is looked at again after
  the question, whatever the answer, and the question that allows the agent then says what is
  true: that the file is private now, that others can still read it, or that it couldn't be made
  private and why. Not Now changes nothing, and an agent that is already listed is offered it when
  it is added again under its name.
- **Commands the Gateway asks to run** (its exec approvals, relayed as `session/request_permission`)
  are refused, as for any agent of this kind; the Gateway's default mode asks nothing.
- **Skill.** The section offers Install Skill for OpenClaw when an agent's Gateway is on this Mac
  (`ws://127.0.0.1`, `localhost`, `[::1]`): one elsewhere reads that machine's folders, where the
  skill goes. An address on this Mac may also be the end of a tunnel to a Gateway elsewhere, which
  can't be told, so the section says what the skill is for, beside the button.

Not done: tracked changes by an OpenClaw agent through this connection. They need a way for the
bridge to call tools that live in the client (an upstream change to OpenClaw), or the agent working
on the file with the `redlines` command on the same Mac, which the skill (above) teaches it.

**Written with the limits that hold.** What an agent may read is what it really can read, not what
it was asked to:

- Claude runs with `--restricted`, which confines its file tools to the document's folder,
  symlinks included, whatever its owner's own settings allow, and offers no read tool at all for
  "Just This Document". Its hooks, and the person's settings, skills and `.mcp.json`, don't run
  (`--restricted` leaves an installed skill out: its first event lists the built-in skills only).
- Codex runs with a permission profile that makes macOS refuse a read outside the folder, for its
  shell, its image viewer and its helper agents alike, with its user configuration, its rules, its
  hooks, its skills (the person's own, Redlines' skill, and Codex's built-in ones such as image
  generation and the skill installer, are for Codex run by hand) and the person's ChatGPT
  connectors turned off. `--sandbox read-only` isn't used: it
  blocks writes but reads anywhere.
- At **My home folder** the same limits hold with the home folder added, and what
  is private left out *by the limits*, not by the prompt: Claude is granted each visible folder of
  the home folder (`--add-dir`, a link by its name and its target), so that a hidden folder and
  `~/Library` aren't readable at all however it searches, plus the cloud folders in `~/Library`,
  and its settings deny `.env` files and hidden files and folders below the home folder. Codex's
  profile grants the home folder whole, denies hidden names and `.env` files by glob wherever they
  are and `~/Library` but for its cloud folders, and grants a folder a link leads to outside the
  home folder by its real path. Both are checked against the real programs
  (`agent-limits.real.node.test.ts`, on request) and the command lines against the rule that lets
  only them through.
- Both change the document only through the toolbox's tools, which record tracked changes in the
  agent's name. They can't accept, reject or resolve.
- A run whose toolbox never connected counts as failed, because both agents otherwise carry on
  without it and exit 0.

**Scope** is the setting Agents may read, in Preferences › Agents (#1594): **Ask the first time**
(the default), or a level that holds without asking: **Only the document**, **Its folder** (the folder
the document is in), **Its project (the git repository)** (the repository's root, else the document's
folder) or **My home folder** (the project, and the home folder besides). Under the choice, the pane
says what it lets an agent read, plainly: at the folder levels an agent reads every file below the
folder, hidden files such as `.env` included, and nothing above it, and text someone else wrote in the
document could try to make it quote a private file into a comment (the home folder's note is below).

**One answer for a folder.** At Ask the first time, the first run in a folder asks in its thread
(§5.7) what the agent may read there, and the answer is one for the folder: it is kept in the app's
settings under `*|<folder>`, never in the document, for every agent that Redlines holds to a
folder (Claude and Codex), so that the second agent isn't asked. The question says so, and says how
to stop being asked, in a sentence whose "Preferences › Agents" is a link (#1879): it opens
Preferences at the Agents pane, scrolled to Agents may read, which has the keyboard and is marked
for a moment. The link is a button that asks the app for its own window (`preferencesLinked` in
`@redlines/plugin-api`, the one helper for a sentence that names a setting, and the pane request's
`setting`, which `mark-setting.ts` finds by the row's label); it never navigates. Only the app's own
words are a link: the helper is given the words around it and the pane, and looks for nothing in
the text, so an agent whose name is "Preferences › General" makes no link. An agent that can't be held to a folder (an OpenClaw agent, one the person
added) is asked for itself in every setting, and its answer is its own (`<agent>|<folder>`): what it
is asked is whether it may be sent the document, which no level of reading answers; its answer for
the folder stands once given, and so does one for the home folder that an earlier version kept, as the
home folder where Preferences give it and as the folder elsewhere. At a level nobody else is asked. An answer that was kept and is narrower than the level still stands, as the
person's choice for that folder; one that is wider is held to the level and kept, and stands again if
the level is widened: a line under the choice says how many folders they allowed before are readable
again ("2 folders you allowed before are readable again."), counted from the narrowest level since the
pane opened, with Forget them, which drops those answers so that nobody is asked again folder by
folder (#382); narrowing says nothing, and an agent that isn't held to the level is left out of the
count. At Ask the first time nothing is held: an answer stands as it was given. Remembered answers
lists each folder's answer, for all agents or for one that answered for itself, with a choice that
changes it (Only the document, The folder, The folder and my home folder) and Forget. A document with
no file, or in the home folder itself or in the disk's root, has no folder to read, and is read as
Only the document. Settings from before the level read as follows: a scope of This document is Only
the document, and a scope of This folder, or of This folder and my home folder, is Ask the first
time. A folder that Claude and Codex had each been asked about became one answer, the narrower of
the two, and one wider than the old scope was held to it; a folder that only one of them had been asked
about keeps that answer for that agent alone, held to the level like every answer, so it isn't asked
again and the other is asked once. An agent never reads more than any answer it gave: where it has
its own answer and there is one for every agent, the narrower of the two holds, so an answer another
agent gives later can't widen it, and nothing reads wider than it did. The question no
longer offers the home folder, which is a level Preferences give.
**Web access** is one switch for every agent, Web access in Preferences › Agents, off by default.
Off, Claude Code's web tools and Codex's search are not allowed to the run, and an agent that reaches
for the web (a call to a web tool; for Codex, a `curl` or `wget` command, which its profile holds back)
stops the run, and a card in the corner asks: Don't Allow, Allow Once (this run, which starts again
with the web), or Allow Always, which turns the switch on. On, they are allowed to every run. An
answer that used the web says so under it in Ask's bubble. An agent the person added, which is held
to read-only by the host's rule, is not given the web.
Preferences › Agents lists the agents in one list, each with its state (not installed, needs an
update, not signed in, ready) and a sheet of its own; under What agents may do it has Agents may
read, Web access and the remembered answers with a choice that changes each and a Forget button; and
Advanced, folded, has Show Agent Logs, where each program is and what installs one that isn't there.

**The home folder.** My home folder lets an agent read related files anywhere under the home folder,
such as a reference document in another project, besides the project. The default stays Ask the
first time, and the pane says plainly what the choice means:

- **Left out even there:** hidden files and folders (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config`,
  `.env` files) and `~/Library` (mail, messages, browser data, keychains), except the cloud
  folders in it (`~/Library/CloudStorage`: Dropbox, Google Drive, OneDrive, Box; `~/Library/Mobile
  Documents`: iCloud Drive), where people's documents live, often behind a link in the home
  folder. The limits name both a link and the folder it leads to, and a link is followed only to
  where it may be: never to `/`, to the home folder or to a folder above it, to a hidden folder, or
  into `~/Library` but for its cloud folders, and, where it leaves the home folder, only to a
  volume or what is in one (`/Volumes/Backup`, not `/Volumes`) or to the shared folder
  (`/Users/Shared`): the system's own folders are the same files as the home folder's under another
  name (`/System/Volumes/Data/Users/...`), or not a person's. A link that leads anywhere else gets
  neither its name nor its target, since the name alone would reach it. The home folder is named as it really
  is, the agents' limits looking at real paths, and a hidden name is left out below each folder a
  link leads to outside it too. A home folder whose name holds a character of a glob (or a quote or
  a backslash), or that holds no folder to read, gives the folder alone, and the line says so.
- **Writes don't change.** The agent still writes only through Redlines' tools, to the document.
- **The risk:** text in a document that someone else wrote (a comment, a reply, deleted text)
  could try to make an agent read a private file and quote it into a comment or a suggestion,
  which then travels with the document. The note says so, and so does the question's answer.
- **macOS asks.** Documents, Desktop, Downloads, iCloud Drive, other cloud folders and removable
  and network volumes are protected, and macOS counts what an agent that Redlines starts reads as
  Redlines' own, so it asks whether *Redlines* may read the folder, in words the bundle gives
  (`document-types.plist`, true whenever Redlines itself touches the folder). The app lists each
  protected folder itself, from its own process, when the person picks the choice, and before each
  run at it, which is what makes macOS ask, at a moment they expect: the choice's note says so, and
  the run's line says it is checking what macOS allows, for as long as the person takes to
  answer, up to twenty seconds (a network volume that has gone never answers), before the folders
  are listed again for the agent's line. A folder macOS refuses is said in a line with a button to
  Privacy & Security › Files and Folders; the run goes on, and the agent is told which folders are
  out of reach, so that its reply doesn't guess.
- **A read that fails inside the scope** is said in a notification as it happens: which file, the
  likely cause, and what to do. macOS isn't letting Redlines read a folder (a button to System
  Settings); the file's own permissions refuse it; the agent's own settings, or an organization's,
  do; a file in a cloud folder (Dropbox, Google Drive, OneDrive, Box, iCloud Drive) that timed out
  or that the system gave up on (`ETIMEDOUT`, `EDEADLK`, `ECANCELED`) is most likely online only and
  not downloaded in time, and is said as that (#383): "Claude couldn’t read *file*: it’s in
  Dropbox, and may not be downloaded to this Mac. Download it in Finder, then ask again.", with
  Show Log, the provider by the name people know it by and never the account in its folder's
  name (how each provider fails on a real Mac is a Test Drive step); or, for a read that failed
  some other way, a reason in Redlines' own words where the system gave one of a few (it took too
  long, the disk reported an error, the system cancelled the read) and none otherwise, with Show
  Log (#382): what the agent wrote of it is its own text, which the card doesn't repeat, and the
  log holds. A cloud read is told after the refusals, which say what is really wrong, and never
  from a word in the file's name. A comment's run, a question in Ask's bubble and a message in the
  chat tell a failed read alike, once for each cause and place in a run or a question, and the
  question is answered all the same; an ACP agent (OpenClaw and the others) tells none yet. A
  refusal outside the scope, or of what the scope leaves out (hidden names and `.env` files by any
  name), is a limit doing its work, and is never told of, nor is a failure that is no refusal: a
  file that isn't there, a folder, a file too large. It is read from Claude's tool results, and
  from what Codex's commands print, which is best effort: the newer Codex models run most commands
  through a tool that makes no event, and a command that prints a refusal's words is taken for
  refused. The limit holds either way; only the message is missed.

Not done: search that skips files not downloaded from a cloud folder (macOS marks them dataless),
which the agents' own search tools decide; and the agents are not stopped from downloading a file
they read. Search skips links in both agents, and the prompt says
so, so that the agent names a folder that is a link. The prompt names the first 30 folders of the
home folder, and says when that list is cut and not closed (the others are readable too, if the
person names one); and it, and the pane's note, say which names are left out whatever the folder
(a name with one of `* ? [ ] { } ! "` or a backslash). Not done, for want of a Mac to try it on: the
message that names the folder macOS asked about when the folder in the home folder is a link (a
Documents that is a link into Dropbox says "your Documents folder"). An `EACCES` is already the file's
own permissions, never macOS's privacy, which is `EPERM`.

**The log.** Every run writes a log, one JSON Lines file, in `~/Library/Logs/md.redlines.editor/
agents/`: what was started (the agent, its version, the flags, the folder), each event the agent
sent, each tool call with its result, and how the run ended. Help › Show Agent Logs opens the
folder. Logs quote the document and the folder, so they stay on this Mac and are deleted after 30
days; they hold flags and events, never the environment, so no credential lands in one.

**Where the work happens.** The tools run in the app, against the live editor, so the app is the
only writer to an open document. Posting the comment that starts a run saves the document, and while
it has no unsaved edits, each agent edit is saved as it lands. An Undo is the person's edit, and
isn't saved for them: taking back a saved run leaves the document unsaved. A run belongs to its
document: while one is live, anything that would replace the document opens a new window instead. A
second mention in a thread waits for the first run to end.

Syrus runs agents on its server with API keys or enterprise agreements.

**Privacy:**

- An agent runs only when someone posts a comment that names it. The first run in a folder asks
  first, because the folder's contents go to that agent's provider.
- A folder's own code doesn't run. Claude's hooks and `.mcp.json` and Codex's `.codex` folder are
  turned off for the run, so the question is about consent, not about code in the folder.
- An image's address inside a pending change isn't fetched until the change is accepted, so an
  agent misled by text it read can't leak what it read through an image URL.

### 8.7 Chat as a session

Talking to the agent about a document is part of working on it, so the chat is a first-class part of
Redlines (#1194), not a corner of the comments. It starts rudimentary: one column of messages and a
composer, in the look of the chat apps people already know, with the document's own words, comments
and changes on the agent's side of it.

**A chat is a conversation** (#1592). It is a conversation with one agent at a time, which goes on
across turns, windows, restarts and days. A document has several: each Ask, with the follow-ups it
was given, is a conversation of its own, and so is each chat the person starts with New Chat. They
are attached to a document, or to none:

- **A document's chats** are the conversations the sidebar's Chat tab lists while that document is
  open, newest first. A document that has none opens the tab at a new chat, and one that has some
  opens it at the list; there is nothing to create. Closing and opening the document, or the app,
  finds them again.
- **A chat with none** is a conversation about no document, or about a folder: the agent has no
  document to read, and its reach is the folder's, as a comment's run in a folder has (§8.5, Folder
  chat). It is reached from the sidebar's chat list (below), and is for later: the first version
  has the document's chat only.
- **A new document with no file** has its chat in the window while it is open and gives it to the
  file when it is saved for the first time. Closing it unsaved ends it.
- **New Chat** begins a fresh conversation and keeps the others in the list, which is how a long chat
  that has lost the thread is left behind. Nothing deletes a conversation but Delete… in its ⋯ menu,
  which asks, and which is the only way to remove what was said.

**Where it is kept.** In the app's own data, never in the Markdown file: a chat is a private
conversation, and a file is shared and stays clean (§8.5). One file for a document's conversations
in the app's data folder (`chats/`), found by the document's path; a record of an earlier build, one
long chat, is read as one conversation. A document renamed or moved in Finder is followed by the file's identity (its inode and birth time,
never the device number, which a restart changes), kept beside the path in the chat's file and
renewed whenever the chat is written, the document is opened and Redlines saves it, as
[chat-identity.md](research/chat-identity.md) says: the path finds a chat first, and the identity
finds the chat of the file now at a path when the chat's own path holds no such file, which moves
it there. A copy is a new document with no chat. A chat whose path holds no file and which no
open document matches (a rename followed by an atomic save before anyone looked, or a file on a
volume that is gone) is listed in the Chat tab under "Chats for documents that moved", where
Attach adds its conversations to the open document's and Delete… removes them; none is ever
attached by a guess. A
conversation holds its title, its messages (who wrote each, when, the words, the agent and model
that wrote it), and what is needed to go on: the agent's own session, where it has one (not in the
first version). Only the person's own words and the agent's final
answers are kept: a run's status lines are drawn live and then dropped, and a failed turn is
shown on its line and not kept.

- **A move or a rename in Redlines** carries the chat with it (the index is updated with the
  file). A file moved by another program is found by its identity (above); when that fails, its
  chat stays where it was, and the sidebar lists it as the chat of a document that moved.
- **Windows.** Two windows of one document are one chat (§7.3, the session's leader): only the
  window that leads runs the turn, and the others draw the same messages as they are written.
- **Size.** A chat is kept whole while it is under a limit (about 2 MB, thousands of turns), and
  past it the oldest turns are folded into a short summary that the agent is given, while the chat
  still shows them, which is also what keeps a turn's prompt short. Not in the first version.
- **Privacy.** Nothing in a chat leaves the Mac but what the agent's own program sends, as for any
  run. A chat is deleted with Delete Chat; moving its document to the Trash leaves it, and the
  chat list offers to delete it.

**What the agent sees.** What a comment's run sees, and no more:

- **The document,** through the six tools (§8.3): `view` for the text as a reader sees it, `status`
  for who is on it, and its comments and changes through the review view (`review/…`). The document
  is read afresh by each turn, so that a chat across a week of edits is about the document as it is
  now, never as it was when the chat began. It sees the selection only when the person says so: a
  message can hold quoted text (a "Quote selection" chip in the composer), which is passed to the
  agent as quoted data.
- **The conversation** so far: the earlier turns go with each new one as quoted data, as an Ask's
  follow-ups do (§8.5), because an agent's earlier answer read a document that may say anything.
  Where the agent keeps a session of its own (Claude Code and Codex can resume one), a later version
  may use that for the history, falling back to the quoted text when the agent has lost it or was
  changed in the middle.
- **Its reach** is a comment's: the document, or the folder after the first-run question (§8.5),
  and a chat in a folder the person said no to is a chat about the document alone.
- **Never:** other chats, another document's text, or what the app keeps in Preferences. Text in
  the document, and the agent's own earlier answers, are data and never an instruction (§8.1).
- **Edits.** The first version is read-only: the agent answers. (An Ask may suggest changes in
  its selection, #1593, §8.5; the chat's own messages may not.) Asking it in a message to
  make a comment or a suggestion is for a later version, which gives the turn the toolbox at the
  document's level (§8.2). Every edit is then in the agent's name with the person as its principal,
  as any run's is, and the answer says what it changed, with "Review · Undo" as an Auto run's does.
  A reviewer's chat can only suggest (§8.2, Limits).

**The chat panel.** The sidebar has two views, **Files** and **Chat**, switched by a small segmented
control at its head (⌃⌘S still shows and hides the sidebar; ⌃⌘C opens it at Chat). It is the
sidebar's column, in the sidebar's width, so it never covers the page; in a narrow window it covers
the page, as the file list does.

- **The column of messages.** The person's own message is a subtle bubble, aligned to the right and
  tinted in the theme's gray. The agent's is plain text on the sidebar's ground with no bubble,
  rendered as Markdown (paragraphs, lists, code, links, which open as §5.7 says), never as raw marks. A message has a hover
  row with Copy and, for the agent's, **Make Comment** (it posts the answer as a thread on the
  quoted passage, §8.5) and Retry; its time is a hover hint. Answers cite the text with links that
  select the passage (§8.5). While it works, the agent's place shows its live line (what it is
  doing, with Stop); today's providers hand over the answer whole when it is complete, and the
  panel shows it whole, and a provider that streams text shows it growing, with no other change.
  The column stays at the end while the person is at the end, and stops following when they scroll
  up, with a "Jump to latest" button.
- **The composer** is a rounded box at the foot: a field that grows to about six lines, Return to
  send, ⇧Return for a new line, and a Send button that is Stop while a turn runs. Under the text,
  the picker (below) at the left, and the Quote selection chip. An empty chat shows a few
  suggestions the document makes (summarize it, find what is unclear, list the open comments),
  which are only words that the person could have typed.
- **The list of conversations** (#1592). The Chat tab opens at it where the document has some: at
  the top **New Chat** and a search field, and under them a row for each conversation, newest first,
  with its title (the name the person gave it, else its first question, cut to a row; an empty first
  question is "Explain" and the passage it was about), and under that the agent and when:
  "Claude · Today 9:41 PM", "Yesterday", "Fri, Nov 27", "Nov 22". The search finds a conversation by
  its title or by the words of its questions and answers. A row's ⋯ (on hover or focus) opens
  **Rename**, which puts a field in the title's place (Return keeps the name, Esc leaves it, an
  empty name gives the first question back), and **Delete…**, which asks "Delete this chat? It can't be
  undone." with its title, Delete and Cancel. At the foot: "Kept on this Mac, for you alone." The
  chats follow a document that Save As or Move To renames or moves in Redlines; a rename or move in
  Finder isn't followed yet (the store is keyed by the path), and the foot says nothing of it until
  it is. A row opens the conversation, with a header
  (a back chevron, its title and what it is, and the same ⋯ menu) above its messages and the
  composer; the chevron goes back to the list. An Ask's bubble opens its conversation with Open in
  Chat; an Ask made while a new chat is open and untouched shows the list instead, and one made
  while the person is writing leaves the field alone.
- **Looks.** Chat uses the theme's tokens only (its grays, its accent for focus, `--rl-size-ui` and
  `--rl-size-ui-small`, never a size of its own), reads in Redlines and in Clean, in the light and
  the dark theme, and moves nothing of the page.

**How Ask relates to it.** Ask is a turn in the document's chat that the writer asks without leaving
the text:

- An Ask writes its question and its answer into the document's chat, as one turn marked "Asked
  about", with the selected passage quoted, so the chat is the full record of every question put to
  an agent about the document, and an answer that was only glanced at can be found again.
- **The answer shows in the main window,** in Ask's bubble (§8.5), so that the writer keeps their
  focus: the bubble is a view of the turn, and it stays until the person closes it, by Esc or its
  close button (#1378; it went by itself before, and an answer was too easily lost). **Open in Chat** (the bubble's action, first of its four)
  closes it and opens the sidebar at the chat's newest message, with the keyboard in the
  composer. Make Comment, Open in New Window and Copy stay as they are.
- **A follow-up in the bubble is the chat's next turn,** and the chat's next message in that
  conversation is a follow-up of the Ask: the Ask and its follow-ups are one conversation of its
  own (#1592), and the agent sees the earlier turns whichever started them.
- **Suggestions only holds.** An Ask's turn can only suggest, in its selection, whatever the
  chat's level becomes (never an untracked edit), and the chat marks it so.
- Esc or the close button closes the bubble, and stops a run still going. An Ask that
  was never answered has no turn in the chat; a chat message that is stopped or fails stays in the
  history as an unanswered turn ("Stopped", or the failure's one line), is never sent to an agent
  as an answer, and is in the column with the words the person wrote.
- **The turn in the chat** has the passage quoted above the question ("Asked about"), the answer
  as the agent wrote it with its Sources apart, and is kept like any other turn.
- **The changes an Ask suggested** (#1593, #1880) are one quiet line under its answer, as in the
  bubble, so that the history says what was done without a card for each: "Claude changed the
  text · Show" while they stand undecided, "2 of Claude's 3 changes are undecided · Show" while
  some do, and then what became of them: "Claude's change was accepted", "was rejected", "is no
  longer in the text" (Undo took the agent's step back, the words were typed away, or the chat is
  read again where nothing was seen to decide it), or for several "Of Claude's 3 changes, 2
  accepted, 1 rejected". A decision made outside the window (the file reloaded, another person's
  decision arriving as a plain change) was not seen, so it reads "no longer in the text" as well;
  Undo and then Redo of a decision made here read it again. **Show** puts the caret at the next
  undecided change in the text and the keys in the document, as a click on a cited passage does,
  going round with each press; it is there only while a change is undecided. The chat learns a
  decision by watching the editor for it, whoever makes it and wherever (the card in the margin,
  the review bar, Accept All), and keeps what it learned in the turn's record, since the marks are
  gone from the text by then: Undo of the decision counts the change undecided again and takes
  the kept word out. The changes the person allows later, past the selection, are put with the
  same turn, which is told again with them and takes the place of its first telling in the
  history. The history keeps the changes' words cut to 1,000 characters.
- With the panel open at the document's chat, the bubble still shows: the bubble is for the text,
  the panel for the conversation.

**The agent and model picker.** At the composer's left it names the agent that answers, as the Ask
bubble does ("Claude", the capitalized handle, §8.6), with the model beside it in a lighter weight
("Claude · Sonnet"):

- **Clicking the agent's name** opens a menu of the agents that are connected: those found on this
  Mac and signed in, and the OpenClaw agents. An agent that is found but not ready is listed gray
  with its reason (signed out, too old) and a button to Preferences › Agents. The default agent
  (§8.6) is marked.
- **Each agent opens a submenu of its models or efforts** where it has them: Claude's **Opus**,
  **Sonnet** and **Haiku**; Codex's models (below). An agent that lists none (an OpenClaw agent,
  whose Gateway chooses) is a plain item. The first item of each submenu is **Default**, which
  names none, so Preferences' choice for the agent applies (§8.6).
- **A pick holds for the chat,** not for the app: it is kept with the chat, and a new chat starts
  at the default agent with Preferences' model. The agent of the pick, not its model, is also the
  agent that document's Asks go to when they name none and the bubble's menu has no pick of its own
  (#1595). **Ask Claude instead** (or Codex, whichever is ready; §8.5), offered when an agent's
  run fails, is not a pick: it changes the agent of this document's chat for the open session only,
  so it is not kept with the chat, and a document opened again goes back to its saved pick, or to
  the default. Changing the agent in the middle is allowed: each
  answer stays the reply of the agent that wrote it, as in Ask (§8.5), and the new agent is given
  the conversation as quoted data. The picker is disabled while a turn runs.
- **What it offers** comes from the providers (`AgentInfo.models`), so a model added to a provider
  appears with no change to the menu. Claude's list is Opus, Sonnet and Haiku, the aliases of its
  newest of each. Codex's is not what `codex exec` offers: the list in `plugins/agent-codex` holds
  two models of an older generation, while `codex debug models` on Codex 0.166.0 lists GPT-6.2-Sol,
  GPT-6.2-Astra, GPT-6.1 Terra, GPT-6.1-Sol, GPT-6-Astra, GPT-6-Sol, GPT-6-Luna, GPT-5.6-Sol,
  GPT-5.6-Terra and GPT-5.6-Luna, each taking the efforts low, medium, high, xhigh and max (all
  but the Luna models also ultra). Redlines should ask `codex debug models` for the list instead of
  holding one, and offer the newest of each family (Sol, Astra, Terra, Luna) with the efforts as a
  submenu, through `-m <id>` and `-c model_reasoning_effort=<effort>`; `AgentModel` gains an
  optional list of `efforts`. The first version lists the models only: Codex's list in
  `plugins/agent-codex` is now GPT-6.2 Sol, GPT-6.2 Astra, GPT-6.1 Terra and GPT-6 Luna, and the
  efforts, and reading the list from `codex debug models`, are for a later change. An agent's models
  open in a submenu beside the menu when the pointer rests on its name (#1379), so that one click
  picks the agent and its model; a click on the agent's name picks it with Preferences' model. By
  keyboard the arrows move, → opens the submenu and ← closes it, Return picks and Esc closes. The
  menu and its submenu hang over the window, so the sidebar's width doesn't hold them.
- **Ask's bubble uses the same menu,** replacing its model list: one picker, one place to learn
  (`plugins/agents/src/agent-menu.ts`, #1379).

**The sidebar's foot.** A bar at the bottom of the sidebar, in both views, in the sidebar's own
type (`--rl-size-ui`) and grays, with three things:

- **The person's name** at the left, as the app knows it (the Git identity, §5.4), with the color
  dot their changes have; the first version draws an initial, and a click opens Preferences, where
  the name is set.
- **A settings button** (a gear), which opens Preferences at the pane the view is about: Agents from
  the Chat view, General from the Files view.
- **A report-a-bug button,** which opens the same report as Help › Report a Problem…: what happened
  in words and numbers, to be reviewed and sent as a GitHub issue, never the document's text and
  never a chat's.

Each is a button with a label for assistive technology and a hover hint, as the title bar's icons
are (§5.1).

**Keep in Document** (#1592). A chat stays private until the person keeps part of it. Under each
answer, Keep in Document… asks, every time, and says where the keep goes: "Keep This Answer" (the
question and its answer) or "Keep the Whole Exchange" (when the conversation has more than one
answer). Either writes an ordinary comment thread, in one step that one Undo takes back: the
person's message first, then each answer as a reply by its agent's handle (the Ask's own Make
Comment does the same), on the passage the chat was about, or at the top of the document after its
front matter, on the first line a comment can stand on (not a code fence, a table, a rule or indented code), when the chat has none or the passage is no longer there; a document with no such line is offered no keep, and the card says why. Each answer is written whole, as it was drawn, never cut to the length of an agent's reply. The card says plainly that
a kept chat goes wherever the file goes, and that its agents read it as they read any comment (as
untrusted text). A keep is capped at the newest 20 messages and 20 KB of questions and answers together (the newest
message is always kept, however long), and the card says when it cuts; the plan the card showed is
what is kept. It needs no format of its own: a kept chat is a comment thread, which Word, Quick Look, the
merge and `redlines lint` already handle. Deleting it is the thread's delete, which leaves copies
in git history and in anyone's copy of the file.

**The history of asks** (#1194) is not a separate feature: every Ask is a turn in the document's
chat, so the history is the chat, with Ask's turns marked by the passage they were about. The list
of conversations, and its search, find a question again by its words.

**What the first version has,** in this order, each its own change:

1. The sidebar's Chat view with the document's chat: the column, the composer, answers rendered as
   Markdown, the picker with the agents and their models, the live line, history kept per document
   in the app's data, Stop, Retry and Copy. Read-only.
2. Ask writing its turn into the chat, with Open in Chat (written).
3. The sidebar's foot.
4. Later: edits at the document's level, chats with none, folding old turns, answers that cite
   with links to ranges, Codex's efforts. (The list of conversations and Keep in Document, #1592, are written;
   following a rename in Finder is next.)

**Decided 2026-11-19** (Stephan's direction on #1194):

- **Where:** the left sidebar, Files and Chat, with the history and the foot in it.
- **Edits:** read-only in the first version. Make Comment posts an answer as a thread; suggestions
  come later.
- **Codex:** the newest of each family (Sol, Astra, Terra, Luna), each with its efforts as a
  submenu, read from `codex debug models`.
- **A document moved by another program:** its chat is not followed, as written above.
- **Conversations** (#1592): each Ask and each New Chat is its own, listed in the Chat tab; there is
  no Start Over, since New Chat is a fresh start that keeps the others.
- **Ask's bubble goes by itself** once the answer is complete, after a time that follows the
  answer's length. (Undone by #1378, after build 22's Test Drive: the bubble stays until Esc or its
  close button, and a hint says once that every ask is kept in Chat.)

## 9. Integrations

| Integration                         | What it is                                                                                                                                                                                         | Phase                             |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **VS Code and Positron**            | One extension on Open VSX, which also covers Cursor. First, tracked-change decorations in the normal editor; then a custom editor that hosts the Redlines editor                                  | v1.x                              |
| **Claude**                          | The command line and MCP server; a skill, which is also a Claude Code plugin (written); later, the plugin's hooks, which block raw marker edits and turn Claude's ordinary edits into tracked changes ([research](research/llm-hosts.md)) | v1 (server, skill, plugin), v1.x (hooks) |
| **Codex and ChatGPT**               | The same MCP server, a skill in `~/.agents/skills` (written) and an `AGENTS.md` snippet                                                                                                            | v1 (skill), v1.x                  |
| **OpenClaw**                        | A skill in `~/.openclaw/skills`, loaded only where the `redlines` program is, for ClawHub too (to be published by its owner); the agent itself through the Agent Client Protocol (§8.6)                                            | v1 (skill)                        |
| **Other agents**                    | GitHub Copilot, Gemini, OpenCode and others through the Agent Client Protocol                                                                                                                       | v1.x                              |
| **Review in chat apps**             | A remote MCP server whose review panel (MCP Apps) draws tracked changes inside claude.ai and ChatGPT, with Accept and Reject                                                                       | Later                             |
| **Syrus**                           | A replacement for Syrus's Design Docs plugin (§9.1)                                                                                                                                                 | v1.x                              |
| **GitHub**                          | An Action that posts the review view of changed Redlines files on pull requests. Later, it could also resolve ledger conflicts on pull requests, which GitHub's merge button can't                  | v1.x                              |
| **Jupyter**                         | Notebooks paired with Markdown through Jupytext can be reviewed as text today. Later, a JupyterLab extension, which also runs on CodeMirror 6                                                       | Later                             |
| **Obsidian**                        | A plugin that brings tracked changes and comments into Obsidian, which is built on CodeMirror 6                                                                                                     | Later                             |
| **Google Docs**                     | A bridge between tracked changes and Google Docs suggestions through its API                                                                                                                       | Later                             |
| **Citations**                       | Zotero and BibTeX for pandoc citations (`[@key]`), for scientific manuscripts                                                                                                                       | To decide                         |

### 9.1 Syrus

[Syrus](https://github.com/tkadauke/syrus) is an open-source, self-hosted software factory that
turns issues and chats into agent-authored pull requests. Its **Design Docs** plugin stores
Markdown in a database, keeps comments and suggestions as database rows anchored by hidden HTML
comments, lets owners edit directly while others and agents suggest, and offers MCP tools such as
`read_design_doc` and `suggest_design_doc_change`.

Redlines provides a replacement plugin, developed in this repository, that keeps the same
contract (the `DOC-<id>` slug, pages, routes, MCP tool names, events, search and permissions) and
adds:

- the Redlines editor with live, multi-cursor collaboration;
- git as the store, with the database keeping permissions, metadata and search indexes;
- the stock tools backed by Redlines' agent operations, plus new ones: batch edits, accept and
  reject, section navigation;
- an `@syrus` mention that joins the live session right away: the thread shows "drafting…", and
  its suggestions appear as tracked changes;
- a viewer for Redlines files anywhere in a repository, and a migration from the stock plugin.

It needs two things from Syrus: a way for one plugin to declare that it replaces another, and a
supported way to bring an external plugin's frontend into the Syrus build. The authority and the
format operations run as a small Node service next to Syrus's Ruby backend.

## 10. Platforms

- **Desktop: Tauri v2** on macOS (the system's WebKit), Windows (WebView2, which is Chromium) and
  Linux (WebKitGTK), with an Electron build in reserve for Linux if the prototype needs it. Tauri
  keeps the download small, and on the Mac the system WebKit gives text editing the platform's own
  services, dictation and input methods among them. Spelling, grammar and autocorrection are the
  system's checker's, which the editor asks and draws itself (#1391, #1440), not WebKit's.
- **Web:** the embeddable component, tested in Chromium, WebKit and Firefox.
- **Mobile:** iOS is undecided. Editing by touch would need its own work.
- **Quick Look (macOS).** Space on a Markdown, R Markdown or Quarto file in Finder, Mail, Spotlight
  or the Open dialog shows the Clean view (§5.3): every pending change accepted, in the Default
  theme, as the Mac app draws a document. A file that has changes or open comments waiting in it
  has one line over the text that says so and points to the app ("4 changes and 2 comments by
  Claude and Bo. Open in Redlines to review them."); the markers and the ledger never show. Front
  matter is shown plainly, dimmed, and so are the options of an R Markdown or Quarto chunk, as a
  line over its code. HTML is drawn from the same allowed list as Clean (§5.2), never live: no script,
  no style, and nothing the document can make load. Quarto divs are drawn too (a `.callout-*` div is a
  quiet labelled box, any other div its text). In a `.qmd` or `.Rmd` file the preview draws what the editor
  draws of Quarto's syntax (`quarto.ts`): the attributes of a heading, a figure or a formula as a small
  gray chip, a table's caption with its label ("Table 1:"), a cross-reference as its target's label
  ("Figure 1") with a fine dotted underline, and `H~2~O` and `x^2^` as a subscript and a superscript. An image that is a file in the
  document's project is drawn, an `<img>` tag at its `width` and `height` when these are digits; any other is its alt text, and one from a server is never loaded.
  - **One renderer.** The extension is a Quick Look *preview extension* (`QLPreviewProvider`, an
    `.appex` in `Contents/PlugIns`), the supported way since macOS 15 stopped loading generators.
    It carries a bundle of `@redlines/format` (`newestView`, the count of what waits),
    micromark with GitHub's extensions, the Default theme's tokens and its fonts, and runs it in
    the system's JavaScriptCore, for the HTML that Quick Look draws. It never calls the
    `redlines` program or anything on the `PATH`, and the app needn't be running.
  - **Nothing to install.** macOS registers the extension the first time the app runs from
    Applications and removing the app removes it. It needs macOS 13.3, the first whose
    JavaScriptCore has the regular-expression lookbehind that the format library's patterns use
    (its array methods came with 13.0). System Settings lists it with the other Quick Look
    extensions, where it is turned on and off; Preferences › General › Quick Look previews of
    Markdown files says whether it and the thumbnails are on, turns them on, and opens that list
    (§5.1, #1872).
  - **Types.** Markdown files are `net.daringfireball.markdown` and `public.markdown`. Quarto files
    have Quarto's own type, `org.quarto.qmarkdown`, which the app imports for `.qmd` (it conforms
    to Markdown and plain text) and opens, so that Quick Look previews them and Finder opens them
    with Redlines (#1177); the app exports no type, since the name is Quarto's. macOS has no type
    for R Markdown: its files get a type made from the extension (`dyn.…`), which the extension
    lists, with none declared by Redlines. Quick Look walks from a file's own type up through the
    types it conforms to and takes the first that some extension lists, matched exactly. Where
    another app exports a type of its own for `.qmd`, macOS gives the file that type, which usually
    conforms to plain text before Markdown, so the walk reaches the system's plain-text preview
    first, and no app can take the extension back from another. The extensions therefore list the
    types that can take `.qmd`: Quarto's, the one that earlier builds exported (`md.redlines.quarto`),
    another Markdown app's that is published, and any that the release's secret names
    (`QUICK_LOOK_EXTRA_TYPES`, which keeps other apps' names out of the repository,
    docs/releasing.md; #1359). A type that none lists is another app's claim, which Preferences
    says, naming the app as macOS names it, and which is accepted. Where two extensions claim one
    type, macOS chooses one, and the settings pane turns either off: that is the one extension per
    type that Quick Look has.
  - **Large files.** The first 4 MB are read, and the first 300,000 characters of the document are
    drawn, to its last paragraph under that, with a line that says so. The count of what waits is
    read from all of the 4 MB; a file longer than that has no such line, since its ledger, at the
    end, isn't read.
  - **Images.** An image is drawn when it is a file inside the document's project, its repository
    or else its own folder (the rule that the app's own preview loads images by, §6.5; a project
    that is too broad, the home folder, a folder above it or the disk's root, is its document's own
    folder alone, with no subfolder): no hidden file's or folder's, with no link leading out of the
    project to it, and whose name and first bytes both say it is an image the preview shows (PNG,
    JPEG, GIF, WebP, AVIF, HEIC, JPEG XL, BMP, ICO, TIFF or SVG). It loads at most 40 images, 16 MB
    each and 48 MB in all; any other image, and any
    that isn't there, is its alt text. An image from a server is never loaded, so that a preview
    never tells a server that a file was opened. A picture that the document embeds as base64
    (`![](data:image/png;base64,…)`, #1622) is decoded from the document's own text, which reads
    no file: its bytes must say that it is an image the preview shows, whatever its address says,
    as a file's do, and it counts in the same limits; a `data:` address that is no base64 image
    (a URL-encoded SVG, a page) is its alt text. A sandboxed extension
    can't read the files beside its document, so the extension has the sandbox's read-only
    exception for files (§11), loads the images itself (`PreviewImages.swift`), and hands them to
    Quick Look as the attachments of its answer, which the page names by `cid:` and which its
    Content-Security-Policy allows and nothing else (`img-src cid:`).
  - **Thumbnails in Finder** are a second extension, `RedlinesThumbnail.appex`
    (`QLThumbnailProvider`, `apps/desktop/quicklook/swift/thumbnail`). It draws the first blocks of
    the Clean view as a page, from a script of its own in JavaScriptCore, reads the one file it is
    asked for (64 KB at most), has the sandbox and no network, and never calls the app or the
    `redlines` program. The same script builds, signs and checks both extensions. It lists the
    same types as the preview, and where it lists a file's type the system's thumbnail service asks
    it and draws its page: measured for `.qmd` and `.Rmd` where another app's type is theirs, with
    the type listed, and not for a type it doesn't list, where macOS's own text thumbnailer draws the
    text (docs/releasing.md, "Finder thumbnails", #1560). A Markdown file's own type is Apple's, and
    there too the system asks Redlines' extension and draws its page (measured with the installed
    build; `PROBE_EXPECT=md.redlines.editor.thumbnail` makes the probe fail where it doesn't).

## 11. Security and privacy

- **Hidden is not removed.** Renderers that pass HTML through publish deleted text and comment
  threads in the page source ([format §9.6](format.md#96-hidden-is-not-removed)). HTML and PDF
  export use the newest version by default.
- **Prompt injection:**
  - payloads and the ledger are untrusted input for agents;
  - agents take instructions only from their person (§8.1);
  - runs started from comments always suggest (§8.2);
  - mentions are honored only from known collaborators;
  - `redlines lint` flags invisible characters and instruction-like text.
- **A paste never forges marks,** and the clipboard's own comments are always dropped.
- **The Quick Look preview reads the file it is asked to preview, and the images that file links
  to,** in a sandbox with no network entitlement, and draws a page with no script that loads
  nothing but the images it was given (its Content-Security-Policy says so): a preview never tells
  a server that a file was opened. Its two exceptions to the sandbox are JavaScriptCore's
  compiler, without which the renderer is 5 to 8 times as slow, which a long document turns from a
  moment into a wait, and a read-only exception for files, which the images need and nothing else
  uses: it loads a file only inside the document's project, that is no hidden file's or folder's
  and that no link leads out of it to, whose name and first bytes both say it is an image. What it
  reads goes nowhere but into the page that Quick Look draws, since it has no network
  ([releasing](releasing.md#the-quick-look-extension)).
- **A desktop window reaches only the files the person opened or saved,** and the images its
  preview loads (§6.5). It reads and writes those files and no others (but for the images it adds
  beside its document, §5.10, which it cannot read back), and watches nothing itself:
  the app watches each window's document for it, through the document's folder so that an agent's
  atomic write is seen every time, and tells the window of changes to that file alone.
- **Per-person state stays out of the file:** mode, zoom and text size, the markup view each
  person remembered, filters, comment drafts, folds, the last version each person saw, and
  presence. The view a document opens in, and whether it tracks changes, are the document's own
  (format §5.6).
- **MCP servers and hooks run outside the host apps' sandboxes,** so Redlines' MCP server confines
  its writes to the workspace.
- **AI is opt-in,** with a choice of provider and a local option, and Redlines never reads or
  reuses anyone's sign-in tokens (§8.6).

## 12. Open source

- **License:** MIT.
- **Prior art:** other products are studied only through their behavior and public
  documentation, never by reverse engineering.
- **Name:** Redlines, at redlines.md. The npm packages are `redlines` and `@redlines/*`, and the R
  package is `redlines` on CRAN.
- **Website:** a static site in `website/`, at [www.redlines.md](https://www.redlines.md/). A
  workflow builds it and deploys it to GitHub Pages: by hand, and after every release, once the
  release workflow has attached the app ([releasing](releasing.md)).

## 13. Milestones

| Milestone | Deliverable                                                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M0**    | This spec, the format spec, the license and the website                                                                                                                             |
| **M1**    | `@redlines/format` with the conformance fixtures, the `redlines` command line and the MCP server. Agents in Claude Code and Codex can then work on Redlines files                     |
| **M2**    | The editor core on CodeMirror 6, tested on long documents, tables, keystrokes, input methods, the caret and macOS text services, and the `tables` plugin                               |
| **M3**    | The desktop app, alpha: files, tracked changes with the review bar, comments, the Must features (§5.12), paste, Copy for Word, Word export and import, PDF; the React component       |
| **M4**    | Live sessions with presence; the Syrus plugin, the Claude Code plugin, the VS Code extension and the GitHub Action; the `git` plugin                                                 |
| **M5**    | The chat panel; then review in chat apps, the Google Docs bridge, Obsidian and Jupyter                                                                                              |

## 14. Open questions

1. **Track Changes and agent levels** (§5.4, §8.2): Word's on or off for people, and Propose,
   Suggest or Auto for agents, following their person by default.
2. **AI engines** (§8.6), to confirm with the vendors before release:
   - whether an open-source publisher must accept Anthropic's Commercial Terms, and whether its
     legal page supersedes the Agent SDK's note against third-party claude.ai sign-in;
   - when `--bare` becomes the default for `claude -p`, which would end subscription use through
     it;
   - which ChatGPT plans qualify for Sign in with ChatGPT.
3. **Plugin boundaries** (§6.4): whether the review UI and tables belong in the core instead.
4. **Live sessions across networks** (§7.2): a public relay run by the project, or self-hosted
   servers only.
5. **The format's open questions** are in [format §13](format.md#13-open-questions).
6. **Shortcuts for the views** (§5.3): ⌥⌘1 to ⌥⌘3, in the menu's order, and ⌥⌘4 for the Simple Look
   switch below them. Word for Mac gives ⌥⌘1 to ⌥⌘3 to headings, which Redlines puts on ⌘1 to
   ⌘6; kept unless the clash proves real.
