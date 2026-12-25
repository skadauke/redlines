# Redlines

**A beautiful, free Markdown editor that shows every change.**

Status: November 2026. v0.2, version 0.2.0, is a signed, notarized Mac app that installs and
updates itself ([releasing](docs/releasing.md)). The Mac app also builds from source
([below](#run-it)). This repository holds the design, the file format, the
research behind them, the website, and the code: the format library, the editor, the review
interface, find, code blocks, agents, the command line and the desktop app.

1. **The most beautiful Markdown editor for Mac, Windows and Linux.** Free and open source. What
   you see is the document; Markdown syntax appears only where the caret is.
2. **Made for the documents AI writes.** Markdown is the document format of AI. Files from
   ChatGPT, Claude and agents open as beautifully rendered documents, not code, and copy and paste
   with Word, Google Docs and the web just work.
3. **See every change.** When a colleague or an AI edits your document, every change shows who
   made it, and you accept or reject it, like Track Changes in Word or Suggesting in Google Docs.
   It is all saved in the plain Markdown file.

## What a Redlines file looks like

The editor shows a document three ways. This is one short document in all three.

**Redlines** shows who changed what. Ada added "new". Claude, working for Ada, replaced "March"
with "April". Bo deleted a sentence and asked a question. Each change can be accepted or rejected.
A click on a change bar in the margin, or View › Simple Look (⌥⌘4), switches Redlines to its simple
look, which reads like Clean, with a bar beside each changed screen line and the comments kept; the
same click or key switches back.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/view-redlines-dark.png">
  <img src="docs/img/view-redlines-light.png" width="760" alt="The Redlines view: 'new' underlined in red, 'March' struck through before 'April' in purple, a deleted sentence struck through in green, and two cards in the margin: Claude's replacement with Accept and Reject, and Bo's question.">
</picture>

**Clean** shows the document with every change accepted. GitHub, VS Code and other Markdown tools
show the same, because they hide HTML comments.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/view-clean-dark.png">
  <img src="docs/img/view-clean-light.png" width="760" alt="The Clean view: 'We will ship the new importer in April, after the security review.'">
</picture>

**Plain** shows the file itself. Each change is a short HTML comment with an id. Who made each change
and when, and the comment threads, are in a block at the end of the file.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/view-raw-dark.png">
  <img src="docs/img/view-raw-light.png" width="760" alt="The Plain view: the Markdown source with each change in a short HTML comment, followed by a YAML block that lists the people, who made each change and when, and Bo's comment.">
</picture>

## What is in the Mac app

- **Writing.** Open, Open Recent, Save, Save As, Rename, Move To, Print, Export as PDF and Reveal in
  Finder from the File menu; Save As to another folder and Move To take the document's pictures
  along. View › New Window shows the same document in a second window, and the two edit it
  together, with no network and no account. Export to Word… writes a `.docx` with the tracked
  changes and comments, and Open .docx… reads one, Google Docs' too. R Markdown and Quarto files
  show their callouts, columns, includes, cross-references and math, and their citations as the
  document's bibliography prints them, with the list of works cited; a Quarto document's Word
  export holds them too. Spelling and grammar are checked as you type, in prose only, and the system's
  autocorrection and text replacements work.
  Find and Replace (⌘F, ⌥⌘F) works on the text you see, and with Track Changes on a replacement is
  a tracked change. ⌘= and ⌘- zoom the whole window, and a pinch or ⌃⌘= and ⌃⌘- the text alone. File › Back and Forward (⌃⌘← and ⌃⌘→) step through the files a
  window has shown. The sidebar (⌃⌘S) lists
  the folders and documents of the document's project, its repository or else its folder, and
  holds the chat; Preferences › General says whether it opens with a file (off at first). Plain
  text files (`.txt`) open and save as Markdown files do, and code blocks have syntax colors. Local
  images inside the project show in the document, and an image dropped on the editor, pasted or
  chosen with Insert › Image… is saved in the project’s `images` folder and linked, as a tracked insertion when
  Track Changes is on. ⌘-click on a link opens it in the browser. GitHub alerts show as boxes with a
  type menu, `<sub>` and `<sup>` as subscript and superscript (⌥⌘, and ⌥⌘.), and emoji shortcodes
  as emoji, with a list after a colon. With a heading, a column of lines in the left
  margin is the outline: hover to open it, click a heading to go there, ⌃⌘O for the keyboard.
- **The window.** The title bar is the page: the text scrolls under it, the document icon next to
  the name drags the file, a double-click on the name renames it, and the view button (a page that shows the view) and the pen switch
  Clean and Redlines and turn Track Changes on and off. A small word count sits in the lower right
  corner. No toolbar sits on the page: it opens on right-click and from the keyboard (⇧⌘P), and goes
  away again, unless Preferences keeps it docked; Highlight is ⇧⌘H.
- **Reviewing.** The View menu lists Clean, Redlines and Plain. A click on a change bar, or View ›
  Simple Look, switches Redlines to its simple look; a note's Accept and Reject there decide in
  place, and say what they decide. Notes in the rail follow the view, level with the text on the
  screen. Your own comments and replies can be edited and deleted. The file records the view it
  was saved in, and whether Track Changes is on.
- **Preferences** (⌘,): your name and handle, the default folder for new documents, themes, zoom and
  text size (the text alone goes from 25% to 400%), the editor's habits (including where images are saved
  and whether the word count shows), and the agents.
- **Agents.** Select text and press ⌥⌘K (or Ask in the toolbar) to ask a question, answered in a
  bubble beside it. Write `@Claude` or `@Codex` in a comment and post it, and that agent works on the
  thread: one gray line shows what it is doing (with Stop), then a short reply appears in the
  thread, and any change it makes is a tracked change in its name, for you to accept or reject. An
  agent is your own Claude Code or Codex, signed in the way you signed it in; Redlines never
  handles those credentials. Preferences › Agents lists the agents, each with its state (Ready, Not
  signed in, Needs an update, Not installed), and a row opens that agent's sheet with its version
  and the next step: Update when it is too old, Sign In when it is signed out (each runs the agent's
  own command), or the command that installs it; where each program is installed is under Advanced.
  A run that fails for one of
  those reasons says so in its line, which offers to open Preferences. The first time an agent runs
  in a folder it asks, once for every agent, whether it may read the folder or only the document;
  Preferences › Agents › Agents may read answers that in advance: only the document, its folder, its
  project (the git repository) or your home folder (which leaves out hidden files and folders, and
  `~/Library` but its cloud folders). A document it cites,
  such as `plan.md:42`, opens at that line, and an image or a PDF in its default app.
  An OpenClaw agent, added in Preferences › Agents with Add Agent…, answers a comment that names it
  with a reply.
  Every run writes a log, which Help › Show Agent Logs opens.
- **Quick Look.** Space on a Markdown file in Finder, Mail, Spotlight or the Open dialog shows it
  as the Clean view does: every change accepted, in the Default theme, under one line that says
  what is waiting in the file ("3 changes and 1 comment by Ada, Claude and Bo. Open in Redlines to
  review them."). R Markdown and Quarto files preview the same way, unless another app on the Mac
  declares those extensions as its own type, in which case macOS asks that app (Preferences ›
  General says when it does for `.qmd`). It comes with the
  app and needs nothing installed (macOS 13.3 or later; System Settings turns it off, with the
  other Quick Look extensions, and Preferences › General says whether both extensions are on, and
  has Turn On while they aren't); Finder's thumbnails of those files are the page's first blocks, from a second extension. It draws no script and loads nothing from a server. An image that is a file in the
  document's project is drawn, and any other is its alt text.
- **The `redlines` command line** is inside the app, and needs no Node. Preferences › General ›
  Command line › Install links it at `/usr/local/bin/redlines`, so that it works in any new
  Terminal window. macOS asks for an administrator's password if that folder needs one; without
  one, it can go in `~/.local/bin` instead.

There is a short demo document in [docs/demo](docs/demo/line-endings.md).

## Run it

You need [Node](https://nodejs.org) 22 or later and pnpm 10.28.0 (`corepack enable` picks the
version in `package.json`). For the desktop app, also [Rust](https://rustup.rs) and, on a Mac, the
Xcode command line tools (`xcode-select --install`). From the root of a checkout:

```sh
pnpm install
```

**In a browser.** The quickest way to try the editor, with nothing native to build. Agents need
the app, because a browser can't start their programs:

```sh
pnpm --filter @redlines/desktop dev
```

Open <http://localhost:1420>. It shows the welcome document, `sample.md`, with an edit, a
suggestion, comments and an agent's change in it. You are Ada, one of its authors, and saving
keeps the file in memory.

**The desktop app, while working on it.** It opens with an empty document; File › Open (⌘O) opens
a Markdown file. Once in a new checkout, run `scripts/build-redlines` in `apps/desktop` first: it
builds the `redlines` program that the app carries, which Rust's `cargo` needs to find. Then:

```sh
cd apps/desktop
pnpm tauri dev
```

**Build Redlines.app.**

```sh
cd apps/desktop
pnpm tauri build --bundles app
open src-tauri/target/release/bundle/macos/Redlines.app
```

To open a file in it from the terminal: `open -a /path/to/Redlines.app plan.md`. The app follows
the system's light or dark appearance, unless Redlines › Preferences › Appearance sets Light or
Dark; the same pane picks the theme. Its icon is a
red caret on warm paper, and while the app runs, its Dock icon shows another mark of the same
family, a different one at each launch; turning off Redlines › Preferences › General › Rotate the Dock
Icon keeps the caret. Redlines › About Redlines says which build it is: the version and, in parentheses, the
commit and the time it was built (`0.1.0-dev (1a2b3c4-20261101.1430)`), after a test build's
number where it has one (`build 25 · `); a release shows its version and commit.

**Build the disk image.** After building Redlines.app, in `apps/desktop`:

```sh
scripts/make-dmg
```

It writes `src-tauri/target/release/bundle/dmg/Redlines_<version>_<arch>.dmg` (`--debug` packages
the debug build). The script needs Python 3, which comes with the Xcode command line tools; its
first run sets up ds_store, mac_alias and Pillow in `src-tauri/target/dmg-tools`. It checks the
image it built before it says it is done.

The image holds only Redlines, the window's picture and its layout, so its window shows Redlines and nothing
else, without a scroll bar, even in a Finder that shows hidden files: the app's icon on a white
page, circled in red pen, with "Double-click to install" under it. The window's background, the
circle and the line, is `src-tauri/dmg/background.tiff`, which `scripts/make-dmg` puts on the image
as `.background/background.tiff`; after a change to either, or to where the icon sits,
`scripts/make-dmg --background` draws it again (at 1x and 2x, and it checks that the circle clears
the icon and its name), and the image needs building again.

There is nothing to drag: double-click Redlines and it asks "Install Redlines in your Applications
folder?" in a small window with two buttons to press, Not Now and Install, and no window buttons
(Return is Install, and Escape is Not Now). It installs itself in the Applications folder in your
home folder, or replaces the copy that is there already, or in /Applications where you can write.
Then it opens the installed copy and ejects the image. The installed copy is taken out of the
quarantine that a downloaded image's files carry, so macOS doesn't ask about it again, and it can
update itself. A release is signed and notarized; a build of your own isn't, and Gatekeeper stops
it on a downloaded image: allow it under System Settings › Privacy & Security, with Open Anyway.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/v0.2/app-default-dark.png">
  <img src="docs/img/v0.2/app-default-light.png" width="760" alt="The Redlines window: the welcome document with tracked changes in the authors' colors, a format change underlined in dots, a task list, and notes in the right margin for Claude's change and its reply to Bo's question.">
</picture>

**Releases** are built, signed, notarized and published by a workflow when a GitHub release is
published, and installed copies update themselves quietly: [docs/releasing.md](docs/releasing.md).

**Check your changes** as CI does: `pnpm typecheck && pnpm lint && pnpm test && pnpm format:check`.

## Claude Code, Codex and OpenClaw

Inside the app, @Claude and @Codex do this for you. From a terminal, or a chat of an agent's own,
an agent edits a Redlines file through the `redlines` command line, so that each edit is a tracked
suggestion in its own name, for you to accept or reject. A skill teaches it that, and what a
Redlines file is. In the app, Redlines › Preferences › Agents has Install Skill on the rows of Claude
and Codex. Without it, or for OpenClaw, copy the skill for the agent:

```sh
# Claude Code, in ~/.claude/skills (or as a plugin: claude plugin marketplace add skadauke/redlines
# and claude plugin install redlines@redlines)
mkdir -p ~/.claude/skills/redlines
cp integrations/claude-code/skills/redlines/SKILL.md ~/.claude/skills/redlines/SKILL.md

# Codex, in ~/.agents/skills, which OpenClaw reads too
mkdir -p ~/.agents/skills/redlines
cp integrations/codex/skills/redlines/SKILL.md ~/.agents/skills/redlines/SKILL.md

# OpenClaw, in ~/.openclaw/skills
mkdir -p ~/.openclaw/skills/redlines
cp integrations/openclaw/skills/redlines/SKILL.md ~/.openclaw/skills/redlines/SKILL.md
```

An agent with a name of its own writes in it: an OpenClaw agent called Moby writes as `moby-ada`,
where Claude writes as `claude-ada`. The [integrations README](integrations/README.md) has the
rest: the plugin, changing the skill, publishing it on ClawHub, and asking an OpenClaw agent from a
comment (Preferences › Agents › Add Agent…), which answers in a reply through its Gateway.

Install the command line from the app (Redlines › Preferences › General › Command line), then:

```sh
redlines view --review /path/to/plan.md
redlines str-replace /path/to/plan.md --old 'in March' --new 'in April' \
  --as claude-ada --name Claude --for ada --note 'The roadmap moved the launch'
```

In a checkout without the app, run it from the root as `pnpm -s redlines`, with the file's full
path, because pnpm runs from the root.

With the file open in Redlines, the suggestion shows up as soon as the command writes the file:
the app reloads a file that changed on disk, and keeps your unsaved edits if you have any. The
[integrations README](integrations/README.md) says more of the command line.

## Read this first

- **[Design](docs/design.md):** what Redlines does and how it is built.
- **[Format](docs/format.md):** how tracked changes, comments and history are stored in a Markdown
  file.
- **[Hardening](docs/hardening.md):** what the format is built to hold, what holds it, what is known
  not to hold, and how to add a rule without loosening one. [How an edit is checked](docs/soundness.md)
  walks one edit through it, with the commands to run.
- **[Releasing](docs/releasing.md):** how a release is built, signed and published, and how the app
  updates itself.

The [research](docs/research/README.md) behind both, the [Word export](docs/word-export/README.md)
notes and the [website](website/README.md) are here too. Feedback is welcome as an issue or as a
comment on a pull request.

## License

[MIT](LICENSE).
