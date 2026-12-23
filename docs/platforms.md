# Platforms

Redlines is released for the Mac. This page lists the code that is the Mac's alone, and where each
piece belongs as the app reaches Windows and Linux (#1390). Keep it current: a change that adds
code for one system adds its row here.

## The line

- **Per system:** code that ties into the system (installing, updating, file types, previews, the
  Dock, processes, the pasteboard's private types) or that must be fast. Each system gets its own,
  behind one function that the rest of the app calls.
- **Shared:** anything a person sees or types. Where systems differ, the shared code asks a small
  adapter for the facts, and draws or handles the rest the same everywhere.

## Where it compiles

| System  | What CI does                                                                                 |
| ------- | -------------------------------------------------------------------------------------------- |
| macOS   | Everything is built for it; journeys and the Quick Look check run on the dev Mac.            |
| Linux   | The `desktop` job compiles and tests the app's Rust and the `redlines` program, without the Mac's code. Nothing runs the app. |
| Windows | The `windows` job runs `cargo check` on the app and the program. Nothing is built, tested or run. Agents are left out (`#[cfg(unix)]`). |

The page is the same TypeScript everywhere. `apps/desktop/src/system.ts` names the system it runs
on, for the little that differs in the page: which key "Cmd or Ctrl" is, and the keys the system
keeps.

## Per system

Each of these ties into the system, and stays the system's own. "Elsewhere" is what Windows and
Linux do today.

| Piece | Where | On the Mac | Elsewhere |
| --- | --- | --- | --- |
| Installing from the disk image | `install.rs`, `install/macos.rs` | `hdiutil`, `xattr`, translocation, the install question's window | Nothing yet (#1930) |
| Updating | `updates.rs` | A release build in an Applications folder updates itself | No updates yet (#1930) |
| The default app for Markdown and `.qmd` files | `default_app.rs` | NSWorkspace | Says nothing yet (#1930) |
| File types | `document-types.plist` | Info.plist's document types | None declared yet (#1930) |
| The command line | `command_line.rs`, `command_line/administrator.rs` | `/usr/local/bin`, through `osascript`, or `~/.local/bin` | Linux: `/usr/local/bin` or `~/.local/bin`, with no administrator's prompt; Windows: not yet (#1930) |
| Quick Look | `apps/desktop/quicklook` (Swift, about 1,000 lines), `quick_look.rs` | The preview and thumbnail extension | No preview yet (#1930) |
| The Dock icon | `dock_icon.rs` | AppKit | The window's icon, from a PNG; the setting says "Rotate the Window Icon" (`src/dock-icon.ts`) |
| Showing a file, opening a link or an image | `files.rs` (`reveal`), `links.rs` (`opener`), `project.rs` (`viewer`) | `open -R`, `open`, Preview | `explorer`, `rundll32`; `xdg-open` |
| What Finder keeps beside a name | `project.rs` (`finder`) | Aliases and Open With, refused before opening | Not checked yet (#1930) |
| Which drive a folder is on, for the pictures a document may show beyond its project (#1557) | `project.rs` (`Drives`, `Disk`) | The folder's device, which differs from its parent's where a volume is mounted; Linux: the same | Windows: the path's prefix, a drive letter or a share; not checked yet (#1930) |
| A rename that never replaces | `files.rs` (`exclusive_rename`) | `renamex_np` | The system's own |
| Where a dropped file landed | `image_files.rs` (`drop_points`) | wry gives points already | Physical pixels, which the window's scale turns into points |
| Agents' processes | `agents/` | Process groups, Unix sockets, Homebrew's paths, Terminal sign-in, Tailscale's install through `osascript`, this Mac's name through `scutil` (`openclaw_this_mac`) | Linux: the same, though Terminal sign-in and Tailscale's install call the Mac's programs; Windows: left out, and the page says "Agents aren't available on Windows yet." (`src/agents-available.ts`, #1930) |
| Finding an agent's program | `agents/which.rs` | The login shell's `PATH`; its test of `mktemp -t` runs only on the Mac | Linux: the same; Windows: left out (#1930) |
| The relay from an agent to the app | `redlines/src/relay.rs`, `agents/relay.rs` | A Unix socket | Linux: the same; Windows: says it can't (#1930) |
| The question before an agent is added | `agents/question.rs` | An alert of the system's, which no page can draw or answer | Left out with the agents (#1930) |
| Help › Start as a New Install… and Restore My Setup (dev builds) | `new_install.rs` | `~/Library`'s folders, `defaults`, the skills and the command line's links (through macOS's administrator dialog in `/usr/local/bin`), the Quick Look choices (`pluginkit -e`), the account's home from `getpwuid_r` | Linux: compiled and tested, with the Mac's folders; Windows: left out (`#[cfg(unix)]`), and its commands aren't registered |
| Pictures copied in Word | `office_picture.rs` | The pasteboard's Office type | The pasted PNG alone (#1930) |
| Undo, Redo and Paste in a text field | `edit_menu.rs` | Sent down AppKit's responder chain, Paste only when the pasteboard holds something | Not sent: the field's own keys do it (#1930) |
| Quitting from the Dock or a logout | `windows.rs` (`macos`) | AppKit's question, answered after the documents' | The window's own close (#1930) |
| Export as PDF | `pdf.rs` | WKWebView's print operation, saved to a file | Not yet (#1930) |
| File › Print | `pdf.rs` (`print_with_panel`), `files.rs` (`print_window`) | WKWebView's print operation as a sheet, with the page's inch in its print info as Export as PDF has it, which Tauri's own `print` does not give (#1598) | Tauri's `print`, the system web view's (#1930) |
| File › Render with Quarto… | `quarto.rs` | `quarto render` on a clean copy beside the document, with the login shell's `PATH`, found where Quarto's installers put it; the Unix `agents::Programs` gives the `PATH`; Quarto runs in a process group of its own, which Cancel stops whole (`killpg`); a result never replaces a file but by the person's word (`renamex_np` with `RENAME_EXCL`) | Not yet: the `PATH`, the places and the process group for Windows (#1605) |
| A web view that stops | `crash.rs` (`terminated`) | WKWebView's ending, kept for the crash report | Not seen yet (#1930) |
| Whether git is there | `lib.rs` (`git_available`) | `xcode-select -p`, so the stub `git` never asks to install | Assumed (#1930) |
| Dragging the file out of the title bar | `drag.rs` (`platform`), `src/main.ts` (`canDragFile`) | An AppKit drag session | No drag yet (#1930) |
| File names in the watcher | `watch.rs` | Compared in their composed form, as macOS keeps them | The same |
| Spelling and grammar's checker | `spelling.rs` (`spelling_check`) | NSSpellChecker, with grammar and the learned words | The page's bundled dictionary (Windows and Linux: #1930) |

The crates that build only on the Mac (`objc2`, `objc2-app-kit`, `objc2-foundation`, `block2`,
`dispatch2`, `core-foundation`) are in `src-tauri/Cargo.toml` under `cfg(target_os = "macos")`.

## Shared, with an adapter

These touch what a person sees or types. Each is drawn or handled by shared code, or will be, with
only the facts asked of the system.

| Piece | Today | Where it goes |
| --- | --- | --- |
| Spelling and grammar | Redlines' own underlines and suggestions, from one checker per system (#1391) | Done; the checkers of Windows and Linux are in #1930 |
| Shortcuts in the page | The matcher takes Ctrl for "Cmd or Ctrl" off the Mac, and the Shortcuts pane records Ctrl and refuses the keys each system keeps (#1390) | Done; the keys are still drawn with the Mac's glyphs (#1930) |
| The title bar | Drawn by the page over an overlay window, beside the traffic lights (`titleBarStyle`, `trafficLightPosition` in `tauri.conf.json`) | Drawn by the page on every system, with the window buttons each system has (#1930) |
| The menu bar | One menu for the app, with the Mac's Window and Help menus (`native-menu.ts`) | One model, drawn as each system draws menus: per window, or in the page (#1930) |
| The text-zoom chords | ⌘+ and ⌃⌘+ (`installPlusKeys`, installed only where `src/main.ts` sees `Macintosh`); off the Mac, Ctrl+= is both | Chords that are distinct on every system (#1930) |
| Print and Export as PDF | WKWebView's print operation | Each system's web view prints and saves the same page (#1930) |
| A file opened while the app runs | `RunEvent::Opened`, the Mac's; the quit question | A second launch hands its files to the running app (#1930) |
| ⌘-click on a link | `packages/editor/src/preview/links.ts` (`isMac`): ⌘ on the Mac, Ctrl elsewhere, in the hint too | Done |
| The Mac's line keys in a table cell | `packages/editor/src/table/keys.ts`: ⌘← and ⌘→, ⌃A, ⌃E, ⌃H and ⌃D only on the Mac, Ctrl-Home and Ctrl-End elsewhere, as CodeMirror binds them | Done |
| Scripted keys in the checks | `packages/editor/src/blocks/script.ts`: a script's `Mod` is ⌘ on the Mac, as the page that plays it reads it | Done (checks only) |

**AltGr on Windows.** Windows reports AltGr as Ctrl and Alt held together, so the Shortcuts pane records AltGr with a key as Ctrl+Alt (`Alt-Mod-…`), as Windows' own apps see it. On a layout that types a character with AltGr, that shortcut takes the character's key. Choose another key there.
