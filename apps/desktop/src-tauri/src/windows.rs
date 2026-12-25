//! One document per window (design §5.1, #14). The first window is `main`; the others are
//! `doc-<n>`, made from `main`'s entry in `tauri.conf.json`. Each window has its own page, so what
//! they share is kept here: which windows there are, the frontmost first, and what each holds, as
//! each says (`window_document`).
//!
//! Files the system hands to the app go to one window: the frontmost when it is empty and clean,
//! and otherwise a new one of their own. Files dropped on a window go the same way, with that
//! window in front.
//!
//! Quitting asks about unsaved edits, window by window. The windows do the asking among themselves
//! (`src/windows.ts`), and end by calling `quit_all` or `keep_running`. The menu starts them
//! itself. The Dock and a logout go straight to AppKit's `terminate:`, of which Tauri hears nothing
//! until the app is already going (no `RunEvent::ExitRequested`, only `RunEvent::Exit`), so `macos`
//! below stops that and starts them, and answers once every window has answered.
//!
//! A window opened for text holds it unsaved before its page has loaded far enough to be asked about
//! it, which a quit or its close button would not wait for. For its first moments (`Entry::starting`,
//! at most ten seconds) a quit is refused, whatever asks (the pages' asking, AppKit's terminate, and
//! the answer that every window has said yes: `hold_quit`), and so is the window's own close, and
//! the person is told to try again.

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    AppHandle, CloseRequestApi, Emitter, LogicalPosition, Manager, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, utils::config::WindowConfig,
};

use crate::{Opened, OpenedFile};

/// The label of the window that opens with the app, whose entry in `tauri.conf.json` every
/// document window is made from.
pub(crate) const MAIN_WINDOW: &str = "main";

/// The label of the Preferences window, which holds no document.
pub(crate) const PREFERENCES_WINDOW: &str = "preferences";

/// The label of the About Redlines window, which holds no document either.
pub(crate) const ABOUT_WINDOW: &str = "about";

/// The label of the window that sets up an OpenClaw connection (`src/openclaw-setup/main.ts`), which
/// holds no document either.
pub(crate) const OPENCLAW_SETUP_WINDOW: &str = "openclaw-setup";

/// The label of the first run's window (`src/welcome/main.ts`, #2350): the onboarding's welcome,
/// three questions and offer to try it (#2351), by themselves. It holds no document either.
pub(crate) const WELCOME_WINDOW: &str = "welcome";

/// How the labels of the document windows opened after the main one begin: `doc-1`, `doc-2` and
/// on (`Registry::next_label`).
const DOCUMENT_LABEL: &str = "doc-";

/// Whether `label` is a document window: the main one, or one opened after it. Preferences, About
/// and the install question are not.
pub(crate) fn is_document_window(label: &str) -> bool {
    label == MAIN_WINDOW || label.starts_with(DOCUMENT_LABEL)
}

/// The windows that hold no document and stay while the app runs: Preferences, About, the
/// OpenClaw setup and the first run's window. The app quits when its last window is gone, so these close with the last document
/// window, or they would keep it running behind a menu bar that can do nothing.
const WITHOUT_DOCUMENT: [&str; 4] = [
    PREFERENCES_WINDOW,
    ABOUT_WINDOW,
    OPENCLAW_SETUP_WINDOW,
    WELCOME_WINDOW,
];

/// The windows to close now that the window `closed` is gone and no document window is left: those
/// without a document, but for `closed` itself.
fn left_behind(closed: &str) -> impl Iterator<Item = &'static str> {
    WITHOUT_DOCUMENT
        .into_iter()
        .filter(move |label| *label != closed)
}

/// How far down and right of the window in front a new one opens.
const CASCADE_STEP: f64 = 26.0;

/// How long a window opened for text is held to its page's first report (`Entry::starting`). A page
/// reports as soon as it has loaded, in a second or two; one that hasn't in this long isn't going to,
/// and a window that can't be closed, or an app that can't quit, is worse than the text it holds.
const STARTING_GRACE: Duration = Duration::from_secs(10);

/// What a window is told when a quit was refused for a window that is starting. The pages listen for
/// it (`src/windows.ts`), and a test holds the two to each other.
const QUIT_HELD: &str = "quit-held";

/// What a window is told when its own close was refused because it is starting (`QUIT_HELD`).
const CLOSE_HELD: &str = "close-held";

/// What a window was opened for: a file, and a line in it; or text, for an Untitled document that
/// holds it; or nothing. The window reads the fields by name.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct WindowStart {
    path: Option<String>,
    line: Option<u32>,
    /// The text of the Untitled document the window starts with, which is unsaved: closing the
    /// window, or quitting, asks about it as about any edits. Never empty, and never with a file.
    ///
    /// The window may ask for it more than once. Its page asks what it was opened for each time it
    /// starts, and a reload is a start (Vite reloads the page in `pnpm tauri dev`): the page must
    /// find the text, as it finds the file and the line, and not a blank document. So the text is
    /// kept, but only while the window has no file. Once the window says its document is one, saved
    /// or replaced (`Registry::report`), the file holds the text, and the app needn't keep a long
    /// answer for as long as the window is open, nor bring it back, unsaved, over a saved file.
    text: Option<String>,
    /// The window joins the session of `path`, whose leader is another window: one document in
    /// several windows (session.rs). It is the second window of a file, which is otherwise brought
    /// forward and never opened twice.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    session: bool,
    /// The window shows the acknowledgements (#1597): the notices of what the app includes, as a
    /// document the person reads and can't edit, which its page makes from the notices it ships.
    /// It has no file and nothing unsaved, and a file the app is given doesn't take its place
    /// (`Entry::untouched`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    acknowledgements: bool,
    /// The window shows Welcome to Redlines (#2351): the app's own document to try it in, which its
    /// page ships. It can be edited, but it has no file and never has unsaved edits, so no question
    /// is asked about it, and a file the app is given doesn't take its place (`Entry::untouched`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    welcome: bool,
}

impl WindowStart {
    /// What `open_window` asks for. A window opens for a file or for text, not both: the file would
    /// be its document and the text would never show, so that is refused, not guessed at. Text that
    /// is empty is no text: the window opens for what else it was given, or for nothing, as New
    /// does.
    fn new(path: Option<String>, line: Option<u32>, text: Option<String>) -> Result<Self, String> {
        let text = text.filter(|text| !text.is_empty());
        if path.is_some() && text.is_some() {
            return Err(
                "A window opens for a file or for text, not both. Ask for one of them.".to_owned(),
            );
        }
        Ok(Self {
            path,
            line,
            text,
            session: false,
            acknowledgements: false,
            welcome: false,
        })
    }
}

/// A window, as the others ask about it. The window reads the fields by name.
#[derive(Debug, PartialEq, Serialize)]
pub struct DocumentWindow {
    label: String,
    path: Option<String>,
    dirty: bool,
    /// A window opened for text whose page hasn't said what it holds (`Entry::starting`): it can't be
    /// asked about the text yet, so a quit waits.
    starting: bool,
}

/// One open window.
#[derive(Debug)]
struct Entry {
    label: String,
    start: WindowStart,
    /// The document's file, as the window last said, or the file it has just been given.
    path: Option<String>,
    /// Whether the document has unsaved edits, as the window last said.
    dirty: bool,
    /// Whether the window has said what it holds. Until it has, the app goes by what it gave the
    /// window (`start`), for its page has told nothing yet.
    reported: bool,
    /// The files given to this window that it hasn't taken yet.
    files: Vec<OpenedFile>,
    /// When the window was opened.
    opened: Instant,
}

impl Entry {
    /// An Untitled document with nothing in it, which a file may take the place of. A window opened
    /// for text is not, even before its page says so. It isn't marked `dirty` until it does, for
    /// quitting asks only the windows that are, whose pages are sure to be listening
    /// (`Registry::begin_terminating`).
    fn untouched(&self) -> bool {
        self.path.is_none()
            && !self.dirty
            && (self.reported || self.start.text.is_none())
            // The acknowledgements are something to read, and Welcome to Redlines something to try,
            // though no file holds them.
            && !self.start.acknowledgements
            && !self.start.welcome
    }

    /// A window opened for text, in the first moments before its page has said what it holds. The
    /// text is the window's own and exists nowhere else, but the page can't be asked about it yet (it
    /// may not be listening), and the registry has it clean until the page says: so a quit or a close
    /// in that moment would lose it without a question. Both are held while a window is starting.
    /// Only for `STARTING_GRACE`: a page that never reports must not hold the app.
    fn starting(&self, now: Instant) -> bool {
        !self.reported
            && self.start.text.is_some()
            && now.saturating_duration_since(self.opened) < STARTING_GRACE
    }
}

/// What to do about files that `Registry::route` has given out.
#[derive(Debug, Default)]
pub struct Routed {
    /// The windows that now have files to take.
    to_tell: Vec<String>,
    /// The files that open in a window of their own.
    to_open: Vec<String>,
    /// The windows that already hold a file that was opened again: they come forward, and the
    /// file opens nowhere else, so that two windows never write the same file.
    to_raise: Vec<String>,
}

/// The document windows, and what the app knows of them.
#[derive(Debug, Default)]
pub struct Registry {
    /// The number of the last `doc-<n>` label given.
    last_label: u32,
    /// The open windows, the one that last had the focus first.
    entries: Vec<Entry>,
    /// The window asking the others while macOS waits to hear whether the app may terminate.
    asking: Option<String>,
}

impl Registry {
    /// A label for a new window. None comes twice: a window that has just closed may not be gone
    /// yet, and a new window can't have its label.
    pub(crate) fn next_label(&mut self) -> String {
        self.last_label += 1;
        format!("{DOCUMENT_LABEL}{}", self.last_label)
    }

    /// Adds a window as the frontmost, which a new window is about to be.
    fn add(&mut self, label: &str, start: WindowStart) {
        self.add_at(label, start, Instant::now());
    }

    /// `add`, for a window opened at `opened`.
    fn add_at(&mut self, label: &str, start: WindowStart, opened: Instant) {
        self.entries.insert(
            0,
            Entry {
                label: label.to_owned(),
                path: start.path.clone(),
                start,
                dirty: false,
                reported: false,
                files: Vec::new(),
                opened,
            },
        );
    }

    /// Takes a window away. Says whether it was the one asking the others, which leaves macOS
    /// without an answer.
    fn remove(&mut self, label: &str) -> bool {
        self.entries.retain(|entry| entry.label != label);
        let was_asking = self.asking.as_deref() == Some(label);
        if was_asking {
            self.asking = None;
        }
        was_asking
    }

    /// Notes that a window has the focus. The window keeps its place when another app takes the
    /// focus, so the frontmost window is still known when a file comes in from Finder.
    fn focus(&mut self, label: &str) {
        if let Some(place) = self.entries.iter().position(|entry| entry.label == label) {
            let entry = self.entries.remove(place);
            self.entries.insert(0, entry);
        }
    }

    fn frontmost(&self) -> Option<String> {
        self.entries.first().map(|entry| entry.label.clone())
    }

    fn entry_mut(&mut self, label: &str) -> Option<&mut Entry> {
        self.entries.iter_mut().find(|entry| entry.label == label)
    }

    /// Notes what a window holds. A window whose document is a file has no more use for the text it
    /// was opened for (`WindowStart::text`). Says whether the window is now edited, when that
    /// changed, for its close button to show (`macos::show_edited`); None when it didn't.
    fn report(&mut self, label: &str, path: Option<String>, dirty: bool) -> Option<bool> {
        let entry = self.entry_mut(label)?;
        if path.is_some() {
            entry.start.text = None;
        }
        entry.path = path;
        let changed = entry.dirty != dirty;
        entry.dirty = dirty;
        entry.reported = true;
        changed.then_some(dirty)
    }

    /// Whether the window's document is the file at `path`, as the window last said.
    fn holds(&self, label: &str, path: &str) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.label == label && entry.path.as_deref() == Some(path))
    }

    /// The window that shows the acknowledgements, if one is open: there is only ever one.
    fn acknowledgements(&self) -> Option<String> {
        self.entries
            .iter()
            .find(|entry| entry.start.acknowledgements)
            .map(|entry| entry.label.clone())
    }

    /// The window that shows Welcome to Redlines, if one is open and still shows it: there is only
    /// ever one. A window whose copy was saved holds a file of the person's, and is no longer it.
    fn welcome(&self) -> Option<String> {
        self.entries
            .iter()
            .find(|entry| entry.start.welcome && entry.path.is_none())
            .map(|entry| entry.label.clone())
    }

    /// The window whose document is the file at `path`, as the windows last said, the frontmost
    /// first.
    fn holder(&self, path: &str) -> Option<String> {
        self.entries
            .iter()
            .find(|entry| entry.path.as_deref() == Some(path))
            .map(|entry| entry.label.clone())
    }

    /// Gives a window's document another file, as the window will say itself a moment later: a
    /// second rename must not find the first one's old path held.
    fn set_path(&mut self, label: &str, path: String) {
        if let Some(entry) = self.entry_mut(label) {
            entry.path = Some(path);
        }
    }

    /// What a window was opened for, as often as it asks (`WindowStart::text` says why).
    fn start(&self, label: &str) -> WindowStart {
        self.entries
            .iter()
            .find(|entry| entry.label == label)
            .map(|entry| entry.start.clone())
            .unwrap_or_default()
    }

    /// The windows, the frontmost first, as they are at `now`.
    fn list(&self, now: Instant) -> Vec<DocumentWindow> {
        self.entries
            .iter()
            .map(|entry| DocumentWindow {
                label: entry.label.clone(),
                path: entry.path.clone(),
                dirty: entry.dirty,
                starting: entry.starting(now),
            })
            .collect()
    }

    /// Whether any window is starting (`Entry::starting`) at `now`: a quit is refused for it.
    fn any_starting(&self, now: Instant) -> bool {
        self.entries.iter().any(|entry| entry.starting(now))
    }

    /// Whether the window `label` is starting at `now`: its close waits for it.
    fn is_starting(&self, label: &str, now: Instant) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.label == label && entry.starting(now))
    }

    /// Gives out files, when there is a window to give them to: the frontmost window takes the
    /// first it can, if it is untouched, and each of the others opens a window of its own. A file
    /// the window may not use opens nothing: the frontmost window tells the person.
    fn route(&mut self, files: Vec<OpenedFile>) -> Routed {
        let mut routed = Routed::default();
        let held: Vec<(String, Option<String>)> = self
            .entries
            .iter()
            .map(|entry| (entry.label.clone(), entry.path.clone()))
            .collect();
        let Some(front) = self.entries.first_mut() else {
            return routed;
        };
        for file in files {
            if file.error.is_none() {
                if let Some(label) = held
                    .iter()
                    .find(|(_, held)| held.as_deref() == Some(file.path.as_str()))
                    .map(|(label, _)| label.clone())
                {
                    if !routed.to_raise.contains(&label) {
                        routed.to_raise.push(label);
                    }
                    continue;
                }
                if routed.to_open.contains(&file.path)
                    || front.files.iter().any(|taken| taken.path == file.path)
                {
                    // The same file twice in one batch opens one window.
                    continue;
                }
                if !front.untouched() {
                    routed.to_open.push(file.path);
                    continue;
                }
                // Until the window says otherwise, so that the next file doesn't take its place.
                front.path = Some(file.path.clone());
            }
            front.files.push(file);
            if routed.to_tell.is_empty() {
                routed.to_tell.push(front.label.clone());
            }
        }
        routed
    }

    /// The files given to a window since it last asked, oldest first.
    fn take_files(&mut self, label: &str) -> Vec<OpenedFile> {
        self.entry_mut(label)
            .map(|entry| std::mem::take(&mut entry.files))
            .unwrap_or_default()
    }

    /// macOS asks whether the app may terminate. The window that is to ask the others, if there are
    /// unsaved edits to ask about. It is one with edits, so its page is sure to be listening.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn begin_terminating(&mut self) -> Option<String> {
        let asking = self
            .entries
            .iter()
            .find(|entry| entry.dirty)
            .map(|entry| entry.label.clone());
        self.asking.clone_from(&asking);
        asking
    }

    /// The windows have answered. Says whether macOS is waiting to hear the outcome.
    fn finish_asking(&mut self) -> bool {
        self.asking.take().is_some()
    }
}

/// The app's `Registry`.
#[derive(Default)]
pub struct Windows(Mutex<Registry>);

impl Windows {
    /// Never held while a window is made or told something, which can wait on the main thread.
    fn lock(&self) -> MutexGuard<'_, Registry> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Whether the document of the window `label` is the file at `path`, as that window said.
    pub fn holds(&self, label: &str, path: &str) -> bool {
        self.lock().holds(label, path)
    }

    /// `dropped`, the paths of a drop that are there, landed on the window `label`: they go to it
    /// as they go to the window in front (`Registry::route`), which it now is. Says whether they
    /// are to be offered: not when there are none, nor when it isn't a document window, and then
    /// no window moves.
    pub fn dropped_on(&self, label: &str, dropped: &[std::path::PathBuf]) -> bool {
        if dropped.is_empty() {
            return false;
        }
        let mut registry = self.lock();
        let known = registry.entries.iter().any(|entry| entry.label == label);
        if known {
            registry.focus(label);
        }
        known
    }

    /// The window whose document is the file at `path`, the frontmost first, whatever links lead
    /// to it: both sides are compared as their real paths (#1351). The command line reaches the
    /// windows on Unix alone (`command_line/documents.rs`).
    #[cfg(unix)]
    pub fn holding(&self, path: &std::path::Path) -> Option<String> {
        let held: Vec<(String, String)> = self
            .lock()
            .entries
            .iter()
            .filter_map(|entry| Some((entry.label.clone(), entry.path.clone()?)))
            .collect();
        let real = |path: &std::path::Path| {
            std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
        };
        let wanted = real(path);
        held.into_iter()
            .find(|(_, held)| real(std::path::Path::new(held)) == wanted)
            .map(|(label, _)| label)
    }

    /// The windows' documents, as each last said or was opened for.
    pub fn documents(&self) -> Vec<String> {
        self.lock()
            .entries
            .iter()
            .filter_map(|entry| entry.path.clone())
            .collect()
    }

    /// A registry with one window holding `path`, for other modules' tests.
    #[cfg(test)]
    pub fn with_document(label: &str, path: &str) -> Self {
        let windows = Self::default();
        windows.lock().add(label, WindowStart::default());
        windows.lock().report(label, Some(path.to_owned()), false);
        windows
    }

    /// Notes that the window's document was renamed to `path`.
    pub fn renamed(&self, label: &str, path: &str) {
        self.lock().set_path(label, path.to_owned());
    }
}

/// A rectangle on the screens, in logical pixels.
#[derive(Debug, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Where a window of `size` opens, given where the window in front of it is: a step down and right,
/// or back at the screen's corner when that would run off the screen.
fn cascaded(from: (f64, f64), size: (f64, f64), screen: Option<&Area>) -> (f64, f64) {
    let (x, y) = (from.0 + CASCADE_STEP, from.1 + CASCADE_STEP);
    match screen {
        Some(screen)
            if x + size.0 > screen.x + screen.width || y + size.1 > screen.y + screen.height =>
        {
            (screen.x, screen.y)
        }
        _ => (x, y),
    }
}

/// Where a new window opens, given the window in front of it. Nothing when that can't be told.
fn cascade_from(window: &WebviewWindow, config: &WindowConfig) -> Option<(f64, f64)> {
    let scale = window.scale_factor().ok()?;
    let from: LogicalPosition<f64> = window.outer_position().ok()?.to_logical(scale);
    let screen = window.current_monitor().ok().flatten().map(|monitor| {
        let area = monitor.work_area();
        let (position, size) = (
            area.position.to_logical::<f64>(scale),
            area.size.to_logical::<f64>(scale),
        );
        Area {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        }
    });
    Some(cascaded(
        (from.x, from.y),
        (config.width, config.height),
        screen.as_ref(),
    ))
}

fn main_config(app: &AppHandle) -> tauri::Result<&WindowConfig> {
    app.config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .ok_or(tauri::Error::WindowNotFound)
}

/// Opens a window from `config`, which the app knows of before its page can ask anything.
fn build_window(
    app: &AppHandle,
    config: &WindowConfig,
    start: WindowStart,
    position: Option<(f64, f64)>,
) -> tauri::Result<WebviewWindow> {
    let windows = app.state::<Windows>();
    windows.lock().add(&config.label, start);
    let built = WebviewWindowBuilder::from_config(app, config).and_then(|builder| {
        match position {
            Some((x, y)) => builder.position(x, y),
            None => builder,
        }
        // The page starts at the app's zoom, which is set on the window right after it is built.
        .initialization_script(crate::zoom::init_script(app, &config.label))
        .build()
    });
    match &built {
        Ok(window) => crate::zoom::apply(window),
        Err(_) => {
            windows.lock().remove(&config.label);
        }
    }
    built
}

/// Opens the main window as `tauri.conf.json` describes it, and hands it the files that have been
/// waiting for a window. The app opens it itself, rather than Tauri at startup, so that on a Mac it
/// can first offer to install itself from a disk image.
pub fn open_main_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = build_window(app, main_config(app)?, WindowStart::default(), None)?;
    deliver(app);
    Ok(window)
}

/// Opens a new document window, a step down and right of the one in front.
fn open_document_window(app: &AppHandle, start: WindowStart) -> tauri::Result<WebviewWindow> {
    let windows = app.state::<Windows>();
    let (label, in_front) = {
        let mut registry = windows.lock();
        (registry.next_label(), registry.frontmost())
    };
    let config = WindowConfig {
        label,
        ..main_config(app)?.clone()
    };
    let position = in_front
        .and_then(|label| app.get_webview_window(&label))
        .and_then(|window| cascade_from(&window, &config));
    build_window(app, &config, start, position)
}

/// Gives the files the app has been handed to the windows, once there is a window. Until then they
/// wait: the main window takes them when it opens, and if the app installs itself from a disk image
/// instead, the installed copy does.
pub fn deliver(app: &AppHandle) {
    let windows = app.state::<Windows>();
    let routed = {
        let mut registry = windows.lock();
        if registry.frontmost().is_none() {
            return;
        }
        let opened = app.state::<Opened>();
        let mut waiting = opened
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        registry.route(std::mem::take(&mut *waiting))
    };
    for label in routed.to_tell {
        tell_of_files(app, &label);
    }
    for label in routed.to_raise {
        bring_forward(app, &label);
    }
    for path in routed.to_open {
        let start = WindowStart {
            path: Some(path.clone()),
            ..WindowStart::default()
        };
        if let Err(error) = open_document_window(app, start) {
            // The file isn't dropped: the frontmost window says so, in one line.
            eprintln!("Redlines can't open another window: {error}");
            let refused = OpenedFile {
                path,
                error: Some(error.to_string()),
            };
            let routed = windows.lock().route(vec![refused]);
            for label in routed.to_tell {
                tell_of_files(app, &label);
            }
        }
    }
}

/// Brings a window forward, minimized or not.
fn bring_forward(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        // Focus does nothing for a minimized window.
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Brings a window forward, minimized or not, and tells it it has files to take. The window asks
/// for its files when it starts, so an event it misses loses nothing. The event goes to this window
/// alone: the others have nothing to open.
fn tell_of_files(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        // Focus does nothing for a minimized window.
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit_to(label, "opened", ());
}

/// The files given to this window since it last asked, oldest first, each with the reason the
/// window may not use it, if there is one.
#[tauri::command]
pub fn opened_files(window: WebviewWindow, windows: tauri::State<'_, Windows>) -> Vec<OpenedFile> {
    windows.lock().take_files(window.label())
}

/// Opens a new window, for a file and a line in it, or for text, if it is given them, and says its
/// label. It lets the window use nothing new: a file it may not use says so in the window, as any
/// other does, and text is no file, with nothing to allow. A file and text together are refused
/// (`WindowStart::new`).
#[tauri::command(async)]
pub fn open_window(
    app: AppHandle,
    path: Option<String>,
    line: Option<u32>,
    text: Option<String>,
    session: Option<bool>,
) -> Result<String, String> {
    let mut start = WindowStart::new(path, line, text)?;
    // Another window on the document of a window that leads its session (`session_join`): it joins
    // that session, and the file is not brought forward.
    let joining = session == Some(true)
        && start
            .path
            .as_deref()
            .is_some_and(|path| app.state::<crate::session::Sessions>().has(path));
    start.session = joining;
    // A file that a window holds is not opened twice: that window comes forward.
    if let Some(path) = start.path.as_deref().filter(|_| !joining) {
        let holder = app.state::<Windows>().lock().holder(path);
        if let Some(label) = holder {
            bring_forward(&app, &label);
            return Ok(label);
        }
    }
    open_document_window(&app, start)
        .map(|window| window.label().to_owned())
        .map_err(|error| format!("Can't open another window: {error}"))
}

/// Opens the acknowledgements, or brings them forward: there is only ever one window of them. It is
/// a document window that shows the notices of what the app includes, as a Markdown document the
/// person reads and can't edit (#1597); its page makes the document from the notices it ships
/// (`WindowStart::acknowledgements`). About Redlines' link opens it (`src/about/main.ts`). It runs
/// off the main thread, as a command that makes a window should, and one call at a time, so that a
/// second click on the link finds the window the first is making.
#[tauri::command(async)]
pub fn open_acknowledgements(app: AppHandle) -> Result<(), String> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let open = app.state::<Windows>().lock().acknowledgements();
    if let Some(label) = open {
        bring_forward(&app, &label);
        return Ok(());
    }
    let start = WindowStart {
        acknowledgements: true,
        ..WindowStart::default()
    };
    open_document_window(&app, start)
        .map(|_| ())
        .map_err(|error| format!("Can't open the acknowledgements: {error}"))
}

/// Opens Welcome to Redlines in a window of its own, or brings it forward: there is only ever one
/// (#2351). Help › Welcome to Redlines opens it when the window it is chosen in holds a document;
/// an untouched window shows it itself. Its page makes the document from the text it ships
/// (`WindowStart::welcome`). One call at a time, as `open_acknowledgements`.
#[tauri::command(async)]
pub fn open_welcome_document(app: AppHandle) -> Result<(), String> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _turn = ONE_AT_A_TIME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let open = app.state::<Windows>().lock().welcome();
    if let Some(label) = open {
        bring_forward(&app, &label);
        return Ok(());
    }
    let start = WindowStart {
        welcome: true,
        ..WindowStart::default()
    };
    open_document_window(&app, start)
        .map(|_| ())
        .map_err(|error| format!("Can't open Welcome to Redlines: {error}"))
}

/// What this window was opened for, as often as its page asks: a page that reloads starts with the
/// same text as before (`WindowStart::text`).
#[tauri::command]
pub fn window_start(window: WebviewWindow, windows: tauri::State<'_, Windows>) -> WindowStart {
    windows.lock().start(window.label())
}

/// This window says what it holds: its document's file, and whether it has unsaved edits. A file
/// the window may use is its document, and the app remembers it for the next launch
/// (`file_scope::held`); any other is no document of the window's.
#[tauri::command]
pub fn window_document(
    window: WebviewWindow,
    windows: tauri::State<'_, Windows>,
    path: Option<String>,
    dirty: bool,
) {
    let app = window.app_handle();
    let edited = report_held(&windows, window.label(), path, dirty, |path| {
        crate::file_scope::held(app, path)
    });
    // A Mac window with unsaved edits has a dot in its close button (#1348). Windows and Linux
    // have none.
    #[cfg(target_os = "macos")]
    if let Some(edited) = edited {
        macos::show_edited(&window, edited);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = edited;
}

/// Notes what a window says it holds: the file as its document only when `held` says the window
/// may hold it. The page names the file, and the app believes it only for a file the window was
/// given. Says whether the window is now edited, when that changed (`Registry::report`).
fn report_held(
    windows: &Windows,
    label: &str,
    path: Option<String>,
    dirty: bool,
    held: impl FnOnce(&str) -> bool,
) -> Option<bool> {
    let path = path.filter(|path| held(path));
    windows.lock().report(label, path, dirty)
}

/// The windows, the frontmost first.
#[tauri::command]
pub fn document_windows(windows: tauri::State<'_, Windows>) -> Vec<DocumentWindow> {
    windows.lock().list(Instant::now())
}

/// Refuses a quit while a window is starting (`Entry::starting`), and tells the window in front. Says
/// whether it was refused. Every way to a quit comes through here at its last step, since a window
/// can open, with text that exists nowhere else, between the first question and the last answer.
fn hold_quit(app: &AppHandle) -> bool {
    let windows = app.state::<Windows>();
    let front = {
        let registry = windows.lock();
        if !registry.any_starting(Instant::now()) {
            return false;
        }
        registry.frontmost()
    };
    if let Some(front) = front {
        let _ = app.emit_to(front.as_str(), QUIT_HELD, ());
    }
    true
}

/// Every window has answered, and none said Cancel: the app quits. When macOS is waiting to hear,
/// by telling it; the app is then terminated as it would be from the Dock. Not while a window is
/// starting, which opened after the question was asked: that is a Cancel.
#[tauri::command]
pub fn quit_all(app: AppHandle) {
    if hold_quit(&app) {
        if app.state::<Windows>().lock().finish_asking() {
            #[cfg(target_os = "macos")]
            macos::answer(false);
        }
        return;
    }
    remember_for_next_version(&app);
    if app.state::<Windows>().lock().finish_asking() {
        #[cfg(target_os = "macos")]
        macos::answer(true);
    } else {
        app.exit(0);
    }
}

/// The app is quitting, every window having answered: the files its windows hold are written down
/// for a new version's first launch to open again (`reopen.rs`).
fn remember_for_next_version(app: &AppHandle) {
    let documents = app.state::<Windows>().documents();
    crate::reopen::remember(app, documents);
}

/// A window said Cancel, or couldn't ask: the app keeps running, and macOS, if it asked, hears so.
#[tauri::command]
pub fn keep_running(windows: tauri::State<'_, Windows>) {
    if windows.lock().finish_asking() {
        #[cfg(target_os = "macos")]
        macos::answer(false);
    }
}

/// The close button, ⌘W or File › Close of a window was pressed. A window opened for text that is
/// still starting can't ask about its text, which would be lost with it: the close is held, and the
/// window, if its page is listening, tells the person to try again (`CLOSE_HELD`).
///
/// This holds a close that no page handler takes. Once the page has registered its own
/// (`onCloseRequested`, early in its start), Tauri leaves the closing to that handler and destroys
/// the window when it lets it, whatever is prevented here: the handler asks the app whether the
/// window is starting (`document_windows`) and prevents the close itself.
pub fn close_requested(app: &AppHandle, label: &str, api: &CloseRequestApi) {
    let starting = app
        .state::<Windows>()
        .lock()
        .is_starting(label, Instant::now());
    if starting {
        api.prevent_close();
        let _ = app.emit_to(label, CLOSE_HELD, ());
    }
}

/// Keeps up with the windows: which has the focus, and which are gone. A closed window leaves the
/// menu bar showing its own menu, whose items can no longer do anything, and if no window takes the
/// focus next, as when the others are minimized, none would take the menu bar back.
pub fn on_window_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    let windows = app.state::<Windows>();
    match event {
        WindowEvent::Focused(true) => windows.lock().focus(label),
        WindowEvent::Destroyed => {
            // A window that was one of a document's, with others, is gone from its session; the
            // next one leads (session.rs).
            crate::session::window_closed(app, label);
            let (was_asking, front) = {
                let mut registry = windows.lock();
                (registry.remove(label), registry.frontmost())
            };
            // Its own close question ended it, with the quit still on.
            if was_asking {
                #[cfg(target_os = "macos")]
                macos::go_on_terminating(app);
            }
            match front {
                Some(front) => {
                    let _ = app.emit_to(front.as_str(), "frontmost", ());
                }
                // The last document window has closed, which quits, as long as Preferences and
                // About don't stay behind it with a menu bar that can do nothing.
                None => {
                    for other in left_behind(label) {
                        if let Some(window) = app.get_webview_window(other) {
                            let _ = window.close();
                        }
                    }
                }
            }
        }
        _ => {}
    }
}

#[cfg(target_os = "macos")]
pub mod macos {
    //! Answering AppKit's question whether the app may terminate. It is asked of the app's delegate,
    //! which is Tauri's window library's, and which doesn't answer: the Dock's Quit and a logout then
    //! end the app with no chance to save.

    use std::sync::OnceLock;

    use dispatch2::DispatchQueue;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply, NSWindow};
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

    use super::Windows;

    /// The app, for AppKit's question, which comes with nothing else.
    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// AppKit's `applicationShouldTerminate:`.
    extern "C-unwind" fn should_terminate(
        _delegate: &AnyObject,
        _selector: Sel,
        _application: &AnyObject,
    ) -> NSApplicationTerminateReply {
        match APP.get() {
            Some(app) => ask_windows(app),
            None => NSApplicationTerminateReply::TerminateNow,
        }
    }

    /// The window that was asking the others has closed: the next with unsaved edits asks in its
    /// place, and with none left, the app may go.
    pub fn go_on_terminating(app: &AppHandle) {
        match ask_windows(app) {
            NSApplicationTerminateReply::TerminateLater => {}
            reply => answer(reply == NSApplicationTerminateReply::TerminateNow),
        }
    }

    /// Without unsaved edits, the app may go. With them, the answer comes later: AppKit keeps the app
    /// running, and sheets working, until then.
    fn ask_windows(app: &AppHandle) -> NSApplicationTerminateReply {
        if super::hold_quit(app) {
            // A window opened for text can't be asked about it yet, and the text would go with the
            // app: the app keeps running, and the window in front tells the person to try again.
            return NSApplicationTerminateReply::TerminateCancel;
        }
        let asking = app.state::<Windows>().lock().begin_terminating();
        let Some(asking) = asking else {
            // Nothing unsaved, or every window has answered: the app goes.
            super::remember_for_next_version(app);
            return NSApplicationTerminateReply::TerminateNow;
        };
        if let Err(error) = app.emit_to(asking.as_str(), "quit-requested", ()) {
            // No window can ask, so the edits stay, and the app with them.
            eprintln!("Redlines can't ask about unsaved edits: {error}");
            app.state::<Windows>().lock().finish_asking();
            return NSApplicationTerminateReply::TerminateCancel;
        }
        NSApplicationTerminateReply::TerminateLater
    }

    /// Gives the app's delegate the method AppKit asks. It goes on the delegate's class, the only
    /// way into an object made by the window library, before the first time AppKit could ask. It
    /// replaces any the library has by then, so that a later version adding one of its own can't
    /// make the Dock stop asking.
    pub fn answer_should_terminate(app: &AppHandle) {
        let _ = APP.set(app.clone());
        let delegate = MainThreadMarker::new()
            .and_then(|main| NSApplication::sharedApplication(main).delegate());
        let Some(delegate) = delegate else {
            eprintln!("Redlines has no app delegate, and quitting won't ask about unsaved edits");
            return;
        };
        let delegate: &AnyObject = (*delegate).as_ref();
        let class: *const AnyClass = delegate.class();
        // SAFETY: The function has the signature of `applicationShouldTerminate:`, as the types say
        // (`Q` is the reply, an NSUInteger, then self, the selector and the application), and it
        // lasts as long as the program. This is the main thread, before the app has started.
        unsafe {
            let imp = std::mem::transmute::<
                extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> NSApplicationTerminateReply,
                Imp,
            >(should_terminate);
            objc2::ffi::class_replaceMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                imp,
                c"Q@:@".as_ptr(),
            );
        }
    }

    /// Shows the dot in the window's close button while its document has unsaved edits, as every
    /// Mac app does (`NSWindow.documentEdited`), or takes it away. AppKit wants it on the main
    /// thread.
    pub fn show_edited(window: &WebviewWindow, edited: bool) {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            let Ok(raw) = target.ns_window() else {
                return;
            };
            // SAFETY: Tauri gives the `NSWindow` of a window that is open, and this is its main
            // thread.
            let ns_window: &NSWindow = unsafe { &*raw.cast::<NSWindow>() };
            ns_window.setDocumentEdited(edited);
        });
    }

    /// Tells AppKit whether the app may terminate. Saying yes runs the delegate's
    /// `applicationWillTerminate:` at once, which the window library's event loop can't take from
    /// inside one of its own callbacks, where `run_on_main_thread` would put it: it would wait for
    /// itself. So it goes through the main queue, whose work runs between callbacks.
    pub fn answer(terminate: bool) {
        DispatchQueue::main().exec_async(move || {
            let main = MainThreadMarker::new().expect("the main queue runs on the main thread");
            NSApplication::sharedApplication(main).replyToApplicationShouldTerminate(terminate);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A registry with these windows, the first the frontmost, all of them empty and clean.
    fn registry_of(labels: &[&str]) -> Registry {
        let mut registry = Registry::default();
        for label in labels.iter().rev() {
            registry.add(label, WindowStart::default());
        }
        registry
    }

    fn allowed(path: &str) -> OpenedFile {
        OpenedFile {
            path: path.to_owned(),
            error: None,
        }
    }

    fn refused(path: &str) -> OpenedFile {
        OpenedFile {
            path: path.to_owned(),
            error: Some("no".to_owned()),
        }
    }

    #[test]
    fn a_window_reporting_a_file_outside_the_scope_holds_no_document() {
        let windows = Windows::with_document("doc-1", "/docs/plan.md");
        // A file the window was never given, which it names to be allowed what it holds.
        report_held(
            &windows,
            "doc-1",
            Some("/Users/ada/.ssh/id_ed25519".to_owned()),
            true,
            |_| false,
        );
        assert_eq!(windows.documents(), Vec::<String>::new());
        assert!(!windows.holds("doc-1", "/Users/ada/.ssh/id_ed25519"));
        // Its edits still count, so that quitting asks about them.
        assert_eq!(windows.lock().begin_terminating().as_deref(), Some("doc-1"));
        report_held(
            &windows,
            "doc-1",
            Some("/docs/plan.md".to_owned()),
            false,
            |path| path == "/docs/plan.md",
        );
        assert_eq!(windows.documents(), ["/docs/plan.md"]);
    }

    #[test]
    fn next_label_counts_up_and_never_gives_a_label_again() {
        let mut registry = Registry::default();
        assert_eq!(registry.next_label(), "doc-1");
        assert_eq!(registry.next_label(), "doc-2");
        registry.add("doc-2", WindowStart::default());
        registry.remove("doc-2");
        // A window that has just closed may still be going, and its label with it.
        assert_eq!(registry.next_label(), "doc-3");
    }

    #[test]
    fn the_labels_the_registry_gives_are_the_ones_the_document_capability_names() {
        // The capability that grants a document window its commands names windows by label
        // (`capabilities/default.json`), and a label it doesn't match gets no command at all. Only
        // the document windows' labels match, and Preferences' and the install question's don't.
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let patterns: Vec<&str> = capability["windows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|pattern| pattern.as_str().unwrap())
            .collect();
        let granted = |label: &str| {
            patterns
                .iter()
                .any(|pattern| match pattern.strip_suffix('*') {
                    Some(prefix) => label.starts_with(prefix),
                    None => label == *pattern,
                })
        };
        let mut registry = Registry::default();
        for _ in 0..3 {
            let label = registry.next_label();
            assert!(granted(&label), "{label}");
        }
        assert!(granted(MAIN_WINDOW));
        let question = crate::install::QUESTION_WINDOW;
        for label in [
            PREFERENCES_WINDOW,
            ABOUT_WINDOW,
            OPENCLAW_SETUP_WINDOW,
            WELCOME_WINDOW,
            question,
            "",
            "doc",
            "doc1",
            "main-2",
        ] {
            assert!(!granted(label), "{label}");
            assert!(!is_document_window(label), "{label}");
        }
        for label in [MAIN_WINDOW, "doc-1", "doc-12"] {
            assert!(is_document_window(label), "{label}");
        }
    }

    #[test]
    fn the_windows_without_a_document_close_with_the_last_document_window() {
        // Tauri ends the app when its window map is empty, and a window left behind keeps it
        // running with a menu bar that can do nothing (a ⌘Q in a page that is gone).
        for last in [MAIN_WINDOW, "doc-3"] {
            let closing: Vec<_> = left_behind(last).collect();
            assert_eq!(
                closing,
                [
                    PREFERENCES_WINDOW,
                    ABOUT_WINDOW,
                    OPENCLAW_SETUP_WINDOW,
                    WELCOME_WINDOW
                ],
                "{last}"
            );
        }
        // One of them closing last has nothing more to close but the others.
        assert_eq!(
            left_behind(PREFERENCES_WINDOW).collect::<Vec<_>>(),
            [ABOUT_WINDOW, OPENCLAW_SETUP_WINDOW, WELCOME_WINDOW]
        );
        assert_eq!(
            left_behind(ABOUT_WINDOW).collect::<Vec<_>>(),
            [PREFERENCES_WINDOW, OPENCLAW_SETUP_WINDOW, WELCOME_WINDOW]
        );
        assert_eq!(
            left_behind(OPENCLAW_SETUP_WINDOW).collect::<Vec<_>>(),
            [PREFERENCES_WINDOW, ABOUT_WINDOW, WELCOME_WINDOW]
        );
        assert_eq!(
            left_behind(WELCOME_WINDOW).collect::<Vec<_>>(),
            [PREFERENCES_WINDOW, ABOUT_WINDOW, OPENCLAW_SETUP_WINDOW]
        );
    }

    #[test]
    fn the_about_window_is_a_small_fixed_window_that_opens_hidden_and_has_a_capability_of_its_own()
    {
        // `open_about` builds it from the config, hidden: its page shows it once it is styled
        // (src/about/main.ts), and a visible window would flash unstyled. The title is the one
        // the system's tools read out; the page draws none.
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == ABOUT_WINDOW)
            .expect("About has a window in tauri.conf.json");
        assert_eq!(window["url"], "about.html");
        assert_eq!(window["title"], "About Redlines");
        assert_eq!(window["hiddenTitle"], true);
        assert_eq!(window["titleBarStyle"], "Overlay");
        assert_eq!(window["visible"], false);
        for fixed in ["resizable", "minimizable", "maximizable"] {
            assert_eq!(window[fixed], false, "{fixed}");
        }
        let page = include_str!("../../about.html");
        assert!(page.contains("<title>About Redlines</title>"), "{page}");
        // Its commands are granted to it alone, by its label.
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/about.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([ABOUT_WINDOW]));
    }

    #[test]
    fn the_first_run_is_a_window_of_its_own_that_opens_hidden_with_a_capability_of_its_own() {
        // `open_welcome` builds it from the config, hidden: its page sizes it to its screen and
        // shows it once it is styled (src/welcome/main.ts, #2350). It is not Preferences.
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == WELCOME_WINDOW)
            .expect("the first run has a window in tauri.conf.json");
        assert_eq!(window["url"], "welcome.html");
        assert_eq!(window["title"], "Welcome to Redlines");
        assert_eq!(window["hiddenTitle"], true);
        assert_eq!(window["visible"], false);
        for fixed in ["resizable", "minimizable", "maximizable"] {
            assert_eq!(window[fixed], false, "{fixed}");
        }
        let page = include_str!("../../welcome.html");
        assert!(page.contains("<title>Welcome to Redlines</title>"), "{page}");
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/welcome.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([WELCOME_WINDOW]));
    }

    #[test]
    fn the_openclaw_setup_window_is_a_resizable_window_that_opens_hidden_with_a_capability_of_its_own()
     {
        // `open_openclaw_setup` builds it from the config, hidden: its page shows it once it is
        // styled (src/openclaw-setup/main.ts). Unlike Preferences and About it can be resized: the
        // setup's text needs room.
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == OPENCLAW_SETUP_WINDOW)
            .expect("the setup has a window in tauri.conf.json");
        assert_eq!(window["url"], "openclaw-setup.html");
        assert_eq!(window["visible"], false);
        assert_eq!(window["resizable"], true);
        assert_eq!(window["hiddenTitle"], true);
        assert_eq!(window["titleBarStyle"], "Overlay");
        assert!(window["width"].as_f64().unwrap() >= 700.0);
        assert!(window["height"].as_f64().unwrap() >= 640.0);
        assert!(window["minWidth"].as_f64().unwrap() >= 520.0);
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/openclaw-setup.json")).unwrap();
        assert_eq!(
            capability["windows"],
            serde_json::json!([OPENCLAW_SETUP_WINDOW])
        );
    }

    #[test]
    fn the_windows_without_a_document_are_the_ones_the_config_names_beside_the_documents() {
        // A window added to `tauri.conf.json` that holds no document has to be named in
        // `WITHOUT_DOCUMENT` or it keeps the app running; the install question is shown before
        // any document window and is its own business (install.rs).
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let mut labels: Vec<&str> = config["app"]["windows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|window| window["label"].as_str().unwrap())
            .filter(|label| !is_document_window(label) && *label != crate::install::QUESTION_WINDOW)
            .collect();
        labels.sort_unstable();
        let mut named = WITHOUT_DOCUMENT.to_vec();
        named.sort_unstable();
        assert_eq!(labels, named);
    }

    #[test]
    fn says_which_windows_are_edited_when_that_changes_for_their_close_buttons() {
        // Two windows of one document, and a third of another (#1348).
        let mut registry = registry_of(&["doc-1", "doc-2", "doc-3"]);
        let plan = || Some("/docs/plan.md".to_owned());
        assert_eq!(registry.report("doc-1", plan(), false), None);
        assert_eq!(registry.report("doc-1", plan(), true), Some(true));
        assert_eq!(registry.report("doc-2", plan(), true), Some(true));
        // Typing on: the dot is on already.
        assert_eq!(registry.report("doc-1", plan(), true), None);
        let edited = |registry: &Registry| -> Vec<String> {
            registry
                .list(Instant::now())
                .into_iter()
                .filter(|window| window.dirty)
                .map(|window| window.label)
                .collect()
        };
        assert_eq!(edited(&registry), ["doc-1", "doc-2"]);
        // ⌘S in either window saves for both, and each says so.
        assert_eq!(registry.report("doc-2", plan(), false), Some(false));
        assert_eq!(registry.report("doc-1", plan(), false), Some(false));
        assert!(edited(&registry).is_empty());
        // A window the registry doesn't have has no button to change.
        assert_eq!(registry.report("doc-9", plan(), true), None);
    }

    #[test]
    fn a_file_goes_to_the_focused_window_when_it_is_empty_and_clean() {
        let mut registry = registry_of(&["main"]);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert_eq!(routed.to_tell, ["main"]);
        assert!(routed.to_open.is_empty());
        assert_eq!(registry.take_files("main"), [allowed("/docs/plan.md")]);
    }

    #[test]
    fn a_file_opens_a_new_window_when_the_focused_window_holds_a_document() {
        let mut registry = registry_of(&["main"]);
        registry.report("main", Some("/docs/old.md".to_owned()), false);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert!(routed.to_tell.is_empty());
        assert_eq!(routed.to_open, ["/docs/plan.md"]);
        assert!(registry.take_files("main").is_empty());
    }

    #[test]
    fn a_file_a_window_holds_brings_that_window_forward_and_opens_nothing() {
        let mut registry = registry_of(&["main", "doc-2"]);
        registry.report("doc-2", Some("/docs/plan.md".to_owned()), true);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert_eq!(routed.to_raise, ["doc-2"]);
        assert!(routed.to_open.is_empty() && routed.to_tell.is_empty());
        assert!(registry.take_files("main").is_empty());
        assert_eq!(registry.holder("/docs/plan.md").as_deref(), Some("doc-2"));
        assert_eq!(registry.holder("/docs/other.md"), None);
    }

    #[test]
    fn the_same_file_twice_in_one_batch_opens_one_window() {
        let mut registry = registry_of(&["main"]);
        registry.report("main", Some("/docs/old.md".to_owned()), false);
        let routed = registry.route(vec![allowed("/docs/plan.md"), allowed("/docs/plan.md")]);
        assert_eq!(routed.to_open, ["/docs/plan.md"]);
    }

    #[test]
    fn a_file_opens_a_new_window_when_the_focused_window_has_unsaved_edits() {
        let mut registry = registry_of(&["main"]);
        registry.report("main", None, true);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert!(routed.to_tell.is_empty());
        assert_eq!(routed.to_open, ["/docs/plan.md"]);
    }

    #[test]
    fn a_file_is_sent_to_one_window_only_and_never_to_an_empty_one_behind() {
        let mut registry = registry_of(&["main", "doc-1"]);
        registry.report("main", Some("/docs/old.md".to_owned()), false);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert!(routed.to_tell.is_empty());
        assert_eq!(routed.to_open, ["/docs/plan.md"]);
        assert!(registry.take_files("doc-1").is_empty());
    }

    #[test]
    fn the_focused_window_is_the_one_that_last_had_the_focus() {
        let mut registry = registry_of(&["main", "doc-1"]);
        registry.report("main", Some("/docs/old.md".to_owned()), false);
        registry.focus("doc-1");
        // The app needn't be active: the window keeps its place when another app takes the focus.
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert_eq!(routed.to_tell, ["doc-1"]);
    }

    #[test]
    fn of_several_files_the_first_takes_the_empty_window_and_the_rest_open_their_own() {
        let mut registry = registry_of(&["main"]);
        let routed = registry.route(vec![
            allowed("/docs/a.md"),
            allowed("/docs/b.md"),
            allowed("/docs/c.md"),
        ]);
        assert_eq!(routed.to_tell, ["main"]);
        assert_eq!(routed.to_open, ["/docs/b.md", "/docs/c.md"]);
        assert_eq!(registry.take_files("main"), [allowed("/docs/a.md")]);
    }

    #[test]
    fn a_window_that_was_given_a_file_isnt_given_another_before_it_says_what_it_holds() {
        let mut registry = registry_of(&["main"]);
        registry.route(vec![allowed("/docs/a.md")]);
        // The window hasn't opened the first yet.
        let routed = registry.route(vec![allowed("/docs/b.md")]);
        assert!(routed.to_tell.is_empty());
        assert_eq!(routed.to_open, ["/docs/b.md"]);

        // It couldn't open it, and stays empty: the next may have it.
        registry.report("main", None, false);
        let routed = registry.route(vec![allowed("/docs/c.md")]);
        assert_eq!(routed.to_tell, ["main"]);
    }

    #[test]
    fn a_file_the_window_may_not_use_is_told_to_the_focused_window_and_opens_nothing() {
        let mut registry = registry_of(&["main"]);
        registry.report("main", Some("/docs/old.md".to_owned()), false);
        let routed = registry.route(vec![refused("/docs/secret.md")]);
        assert_eq!(routed.to_tell, ["main"]);
        assert!(routed.to_open.is_empty());
        assert_eq!(registry.take_files("main"), [refused("/docs/secret.md")]);

        // Nor does it use up an empty window.
        let mut registry = registry_of(&["main"]);
        let routed = registry.route(vec![refused("/docs/secret.md"), allowed("/docs/plan.md")]);
        assert_eq!(routed.to_tell, ["main"]);
        assert!(routed.to_open.is_empty());
    }

    #[test]
    fn files_dropped_on_a_window_go_to_it_as_they_go_to_the_window_in_front() {
        let windows = Windows::default();
        windows.lock().add("doc-1", WindowStart::default());
        windows.lock().add("main", WindowStart::default());
        windows
            .lock()
            .report("main", Some("/docs/old.md".to_owned()), false);
        let dropped = [std::path::PathBuf::from("/docs/plan.md")];
        // Dropped on the empty window behind: it takes the file, as it would in front.
        assert!(windows.dropped_on("doc-1", &dropped));
        let routed = windows.lock().route(vec![allowed("/docs/plan.md")]);
        assert_eq!(routed.to_tell, ["doc-1"]);
        assert!(routed.to_open.is_empty());
        // What is dropped on Preferences opens nothing, and moves no window to the front.
        assert!(!windows.dropped_on(PREFERENCES_WINDOW, &dropped));
        assert_eq!(windows.lock().frontmost().as_deref(), Some("doc-1"));
    }

    #[test]
    fn a_drop_of_nothing_there_moves_no_window_to_the_front() {
        let windows = Windows::default();
        windows.lock().add("doc-1", WindowStart::default());
        windows.lock().add("main", WindowStart::default());
        // Text dragged within the page, or files gone by the time they land: nothing to offer, and
        // the next file from Finder still goes by the window that has the focus.
        assert!(!windows.dropped_on("doc-1", &[]));
        assert_eq!(windows.lock().frontmost().as_deref(), Some("main"));
    }

    #[test]
    fn a_window_takes_its_files_once() {
        let mut registry = registry_of(&["main"]);
        registry.route(vec![allowed("/docs/a.md")]);
        assert_eq!(registry.take_files("main").len(), 1);
        assert!(registry.take_files("main").is_empty());
        assert!(registry.take_files("no such window").is_empty());
    }

    #[test]
    fn a_window_opened_for_a_file_is_not_empty() {
        let mut registry = Registry::default();
        registry.add(
            "doc-1",
            WindowStart {
                path: Some("/docs/a.md".to_owned()),
                line: Some(7),
                ..WindowStart::default()
            },
        );
        let routed = registry.route(vec![allowed("/docs/b.md")]);
        assert_eq!(routed.to_open, ["/docs/b.md"]);
        assert_eq!(
            registry.start("doc-1"),
            WindowStart {
                path: Some("/docs/a.md".to_owned()),
                line: Some(7),
                ..WindowStart::default()
            }
        );
        // A window the app doesn't know was opened for nothing.
        assert_eq!(registry.start("install"), WindowStart::default());
    }

    fn opened_for_the_acknowledgements() -> WindowStart {
        WindowStart {
            acknowledgements: true,
            ..WindowStart::default()
        }
    }

    #[test]
    fn the_acknowledgements_window_is_found_and_told_what_it_is_for() {
        let mut registry = registry_of(&["main"]);
        assert_eq!(registry.acknowledgements(), None);
        registry.add("doc-1", opened_for_the_acknowledgements());
        registry.add("doc-2", WindowStart::default());
        // Whichever window has the focus, the one that shows them is the one asked for.
        assert_eq!(registry.acknowledgements().as_deref(), Some("doc-1"));
        // Its page asks what it was opened for, as often as it likes.
        for _ in 0..3 {
            assert_eq!(registry.start("doc-1"), opened_for_the_acknowledgements());
        }
        assert_eq!(registry.start("doc-2"), WindowStart::default());
        registry.remove("doc-1");
        assert_eq!(registry.acknowledgements(), None);
    }

    fn opened_for_welcome() -> WindowStart {
        WindowStart {
            welcome: true,
            ..WindowStart::default()
        }
    }

    #[test]
    fn welcome_to_redlines_is_found_until_its_copy_is_saved_and_takes_no_file() {
        let mut registry = registry_of(&["main"]);
        assert_eq!(registry.welcome(), None);
        registry.add("doc-1", opened_for_welcome());
        registry.report("doc-1", None, false);
        assert_eq!(registry.welcome().as_deref(), Some("doc-1"));
        assert_eq!(registry.start("doc-1"), opened_for_welcome());
        // A file given to the app goes to a window of its own, not in its place.
        let routed = registry.route(vec![allowed("/docs/a.md")]);
        assert_eq!(routed.to_open, ["/docs/a.md"]);
        assert!(routed.to_tell.is_empty());
        // Saved as a file of the person's, it is an ordinary document, and Help opens another.
        registry.report("doc-1", Some("/docs/welcome.md".to_owned()), false);
        assert_eq!(registry.welcome(), None);
    }

    #[test]
    fn the_acknowledgements_window_is_no_empty_window_for_a_file_to_take() {
        let mut registry = Registry::default();
        registry.add("doc-1", opened_for_the_acknowledgements());
        // The page has said it holds nothing and has nothing unsaved, as an empty window does.
        registry.report("doc-1", None, false);
        let routed = registry.route(vec![allowed("/docs/a.md")]);
        assert_eq!(routed.to_open, ["/docs/a.md"]);
        assert!(routed.to_tell.is_empty());
        // An empty window beside it takes the file, as it does.
        registry.add("doc-2", WindowStart::default());
        registry.report("doc-2", None, false);
        let routed = registry.route(vec![allowed("/docs/b.md")]);
        assert_eq!(routed.to_tell, ["doc-2"]);
        assert!(routed.to_open.is_empty());
    }

    const ANSWER: &str = "# The answer\n\nIt is 42.\n";

    fn opened_for_text(text: &str) -> WindowStart {
        WindowStart {
            text: Some(text.to_owned()),
            ..WindowStart::default()
        }
    }

    #[test]
    fn a_window_opened_for_text_is_told_the_text_each_time_it_asks() {
        let mut registry = Registry::default();
        registry.add("doc-1", opened_for_text(ANSWER));
        // A page that reloads asks again, and must start with the text again.
        for _ in 0..3 {
            assert_eq!(registry.start("doc-1"), opened_for_text(ANSWER));
        }
        // It stays when the window reports edits. The person's changes are the page's, and a reload
        // loses them: the page starts again from the text the window was opened for.
        registry.report("doc-1", None, true);
        assert_eq!(registry.start("doc-1"), opened_for_text(ANSWER));
        // Another window was opened for something else, and never hears of it.
        registry.add("doc-2", WindowStart::default());
        assert_eq!(registry.start("doc-2"), WindowStart::default());
    }

    #[test]
    fn a_window_opened_for_text_is_starting_until_its_page_reports() {
        let now = Instant::now();
        let mut registry = Registry::default();
        registry.add_at("doc-1", opened_for_text(ANSWER), now);
        // Its page hasn't said what it holds, so it can't be asked about the text, which is the
        // window's alone. The app has it clean (the page is the one that says otherwise): what holds
        // a quit and a close is that it is starting.
        assert!(registry.any_starting(now));
        assert!(registry.is_starting("doc-1", now));
        let listed = &registry.list(now)[0];
        assert!(listed.starting && !listed.dirty);
        // Once it has reported, whatever it holds, it is asked as any window is.
        registry.report("doc-1", None, true);
        assert!(!registry.any_starting(now));
        assert!(!registry.is_starting("doc-1", now));
        assert!(!registry.list(now)[0].starting);
    }

    #[test]
    fn a_window_opened_for_nothing_or_for_a_file_is_never_starting() {
        let now = Instant::now();
        let mut registry = Registry::default();
        registry.add_at("doc-1", WindowStart::default(), now);
        registry.add_at(
            "doc-2",
            WindowStart {
                path: Some("/docs/a.md".to_owned()),
                line: Some(3),
                ..WindowStart::default()
            },
            now,
        );
        assert!(!registry.any_starting(now));
        assert!(!registry.is_starting("doc-1", now));
        assert!(!registry.is_starting("doc-2", now));
        // A window the app doesn't know is no window to wait for.
        assert!(!registry.is_starting("install", now));
    }

    #[test]
    fn only_the_window_that_is_starting_is_held() {
        let now = Instant::now();
        let mut registry = registry_of(&["main"]);
        registry.add_at("doc-1", opened_for_text(ANSWER), now);
        assert!(registry.any_starting(now));
        assert!(registry.is_starting("doc-1", now));
        assert!(!registry.is_starting("main", now));
        let starting: Vec<_> = registry
            .list(now)
            .into_iter()
            .map(|window| (window.label, window.starting))
            .collect();
        assert_eq!(
            starting,
            [("doc-1".to_owned(), true), ("main".to_owned(), false)]
        );
    }

    #[test]
    fn the_events_the_pages_listen_for_are_the_ones_sent() {
        let page = include_str!("../../src/windows.ts");
        for name in [QUIT_HELD, CLOSE_HELD] {
            assert!(
                page.contains(&format!("'{name}'")),
                "{name} is not in windows.ts"
            );
        }
    }

    #[test]
    fn a_page_that_never_reports_does_not_hold_the_app_for_ever() {
        let opened = Instant::now();
        let mut registry = Registry::default();
        registry.add_at("doc-1", opened_for_text(ANSWER), opened);
        let almost = opened + STARTING_GRACE - Duration::from_millis(1);
        assert!(registry.is_starting("doc-1", almost));
        // A window that can't be closed, or an app that can't quit, is worse than the text.
        assert!(!registry.is_starting("doc-1", opened + STARTING_GRACE));
        assert!(!registry.any_starting(opened + STARTING_GRACE));
        assert!(!registry.list(opened + STARTING_GRACE)[0].starting);
    }

    #[test]
    fn the_text_is_let_go_once_the_window_holds_a_file() {
        let mut registry = Registry::default();
        registry.add("doc-1", opened_for_text(ANSWER));
        registry.add("doc-2", opened_for_text(ANSWER));
        // Saved, as Save As does: the file holds the text now, and the app need not.
        registry.report("doc-1", Some("/docs/answer.md".to_owned()), false);
        assert_eq!(registry.start("doc-1"), WindowStart::default());
        // The other has no file yet, and is clean only because everything was deleted.
        registry.report("doc-2", None, false);
        assert_eq!(registry.start("doc-2"), opened_for_text(ANSWER));
        // A window that is gone has nothing kept for it either.
        registry.remove("doc-2");
        assert_eq!(registry.start("doc-2"), WindowStart::default());
    }

    #[test]
    fn a_window_opened_for_text_is_not_empty_even_before_it_says_so() {
        let mut registry = Registry::default();
        registry.add("doc-1", opened_for_text(ANSWER));
        // Its page hasn't reported its edits yet, which it does once it holds the text. A file
        // that comes in meanwhile must not take the window's place, nor does it wait for the page
        // to send it on to a window of its own.
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert!(routed.to_tell.is_empty());
        assert_eq!(routed.to_open, ["/docs/plan.md"]);
        assert!(registry.take_files("doc-1").is_empty());
        // Quitting doesn't ask it either: a page that hasn't said so may not be listening.
        assert_eq!(registry.begin_terminating(), None);

        // Once it has said what it holds, it is as any other window: with its text deleted, it
        // is empty and clean, and a file takes its place.
        registry.report("doc-1", None, true);
        assert_eq!(registry.begin_terminating().as_deref(), Some("doc-1"));
        assert!(registry.finish_asking());
        registry.report("doc-1", None, false);
        let routed = registry.route(vec![allowed("/docs/plan.md")]);
        assert_eq!(routed.to_tell, ["doc-1"]);
    }

    #[test]
    fn a_window_is_opened_for_a_file_or_for_text_and_never_for_both() {
        let some = |text: &str| Some(text.to_owned());
        assert_eq!(
            WindowStart::new(None, None, some(ANSWER)),
            Ok(opened_for_text(ANSWER))
        );
        assert_eq!(
            WindowStart::new(some("/docs/a.md"), Some(7), None),
            Ok(WindowStart {
                path: some("/docs/a.md"),
                line: Some(7),
                text: None,
                session: false,
                acknowledgements: false,
                welcome: false,
            })
        );
        assert_eq!(
            WindowStart::new(None, None, None),
            Ok(WindowStart::default())
        );
        // Refused, with what to do about it, not guessed at: no window could show both.
        let refused = WindowStart::new(some("/docs/a.md"), None, some(ANSWER)).unwrap_err();
        assert!(
            refused.contains("a file or for text, not both"),
            "{refused}"
        );
        assert!(refused.contains("Ask for one"), "{refused}");
    }

    #[test]
    fn text_that_is_empty_is_no_text() {
        let empty = || Some(String::new());
        assert_eq!(
            WindowStart::new(None, None, empty()),
            Ok(WindowStart::default())
        );
        // So it cannot make a window that is not empty, nor keep a file from having its own.
        assert_eq!(
            WindowStart::new(Some("/docs/a.md".to_owned()), None, empty()),
            Ok(WindowStart {
                path: Some("/docs/a.md".to_owned()),
                ..WindowStart::default()
            })
        );
        // Not even whitespace is empty: the person's own text is not for the app to trim.
        assert_eq!(
            WindowStart::new(None, None, Some("\n".to_owned())),
            Ok(opened_for_text("\n"))
        );
    }

    #[test]
    fn the_list_has_the_frontmost_window_first_and_what_each_holds() {
        let mut registry = registry_of(&["main", "doc-1"]);
        registry.report("doc-1", Some("/docs/a.md".to_owned()), true);
        registry.focus("doc-1");
        assert_eq!(
            registry.list(Instant::now()),
            [
                DocumentWindow {
                    label: "doc-1".to_owned(),
                    path: Some("/docs/a.md".to_owned()),
                    dirty: true,
                    starting: false
                },
                DocumentWindow {
                    label: "main".to_owned(),
                    path: None,
                    dirty: false,
                    starting: false
                },
            ]
        );
        // What the app knows nothing of doesn't join the list: the install question's window.
        registry.focus("install");
        registry.report("install", None, true);
        assert_eq!(registry.list(Instant::now()).len(), 2);
        assert_eq!(registry.list(Instant::now())[0].label, "doc-1");
    }

    #[test]
    fn a_new_window_is_the_frontmost_and_a_closed_one_gives_way_to_the_one_behind() {
        let mut registry = registry_of(&["main"]);
        registry.add("doc-1", WindowStart::default());
        assert_eq!(registry.frontmost().as_deref(), Some("doc-1"));
        registry.remove("doc-1");
        assert_eq!(registry.frontmost().as_deref(), Some("main"));
        registry.remove("main");
        assert_eq!(registry.frontmost(), None);
    }

    #[test]
    fn terminating_needs_no_answer_when_nothing_is_unsaved() {
        let mut registry = registry_of(&["main", "doc-1"]);
        assert_eq!(registry.begin_terminating(), None);
        assert!(!registry.finish_asking());
    }

    #[test]
    fn terminating_waits_for_the_frontmost_window_with_unsaved_edits_to_ask() {
        // A window without edits may not have started, and could never answer.
        let mut registry = registry_of(&["main", "doc-1", "doc-2"]);
        registry.report("doc-1", None, true);
        registry.report("doc-2", None, true);
        assert_eq!(registry.begin_terminating().as_deref(), Some("doc-1"));
        // The app answers macOS once.
        assert!(registry.finish_asking());
        assert!(!registry.finish_asking());
    }

    #[test]
    fn when_the_window_asking_closes_the_next_with_edits_asks_in_its_place() {
        let mut registry = registry_of(&["main", "doc-1", "doc-2"]);
        registry.report("doc-1", None, true);
        registry.report("doc-2", None, true);
        assert_eq!(registry.begin_terminating().as_deref(), Some("doc-1"));
        assert!(!registry.remove("main"));
        assert!(registry.remove("doc-1"));
        assert_eq!(registry.begin_terminating().as_deref(), Some("doc-2"));
        // With no edits left, there is no one to ask, and nothing keeps the app.
        assert!(registry.remove("doc-2"));
        assert_eq!(registry.begin_terminating(), None);
        assert!(!registry.finish_asking());
    }

    const SCREEN: Area = Area {
        x: 0.0,
        y: 25.0,
        width: 1920.0,
        height: 1055.0,
    };

    #[test]
    fn a_new_window_opens_a_step_down_and_right_of_the_one_in_front() {
        let (x, y) = cascaded((100.0, 80.0), (1200.0, 820.0), Some(&SCREEN));
        assert_eq!((x, y), (100.0 + CASCADE_STEP, 80.0 + CASCADE_STEP));
    }

    #[test]
    fn a_window_that_would_run_off_the_screen_starts_again_at_its_corner() {
        assert_eq!(
            cascaded((800.0, 80.0), (1200.0, 820.0), Some(&SCREEN)),
            (0.0, 25.0)
        );
        assert_eq!(
            cascaded((100.0, 300.0), (1200.0, 820.0), Some(&SCREEN)),
            (0.0, 25.0)
        );
    }

    #[test]
    fn without_a_screen_to_measure_the_step_is_taken_anyway() {
        let (x, y) = cascaded((100.0, 80.0), (1200.0, 820.0), None);
        assert_eq!((x, y), (100.0 + CASCADE_STEP, 80.0 + CASCADE_STEP));
    }

    #[test]
    fn what_the_window_reads_reaches_it_by_name() {
        // src/host.ts and src/windows.ts read these fields.
        assert_eq!(
            serde_json::to_value(WindowStart {
                path: Some("/docs/a.md".to_owned()),
                line: Some(7),
                text: None,
                session: false,
                acknowledgements: false,
                welcome: false,
            })
            .unwrap(),
            serde_json::json!({ "path": "/docs/a.md", "line": 7, "text": null })
        );
        // A window opened for the acknowledgements is told so (#1597); the others are told nothing.
        assert_eq!(
            serde_json::to_value(opened_for_the_acknowledgements()).unwrap(),
            serde_json::json!({
                "path": null,
                "line": null,
                "text": null,
                "acknowledgements": true,
            })
        );
        // And a window opened for Welcome to Redlines (#2351).
        assert_eq!(
            serde_json::to_value(opened_for_welcome()).unwrap(),
            serde_json::json!({ "path": null, "line": null, "text": null, "welcome": true })
        );
        assert_eq!(
            serde_json::to_value(opened_for_text(ANSWER)).unwrap(),
            serde_json::json!({ "path": null, "line": null, "text": ANSWER })
        );
        // A window that joins a session is told so; the others are told nothing.
        assert_eq!(
            serde_json::to_value(WindowStart {
                path: Some("/docs/a.md".to_owned()),
                session: true,
                ..WindowStart::default()
            })
            .unwrap(),
            serde_json::json!({ "path": "/docs/a.md", "line": null, "text": null, "session": true })
        );
        assert_eq!(
            serde_json::to_value(WindowStart::default()).unwrap(),
            serde_json::json!({ "path": null, "line": null, "text": null })
        );
        assert_eq!(
            serde_json::to_value(DocumentWindow {
                label: "doc-1".to_owned(),
                path: None,
                dirty: true,
                starting: false,
            })
            .unwrap(),
            serde_json::json!({ "label": "doc-1", "path": null, "dirty": true, "starting": false })
        );
    }

    fn config() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn every_document_window_has_the_capability_of_the_first() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert_eq!(
            capability["windows"],
            serde_json::json!([MAIN_WINDOW, "doc-*"])
        );
        // A window that has to ask comes to the front first (src/main.ts).
        let permissions = capability["permissions"].as_array().unwrap();
        for permission in [
            "core:window:allow-set-focus",
            "core:window:allow-unminimize",
        ] {
            assert!(
                permissions.iter().any(|given| given == permission),
                "{permission}"
            );
        }
    }

    #[test]
    fn the_windows_can_be_tabs_as_any_on_the_mac() {
        // Without a tabbing identifier, Tauri turns the Mac's window tabs off.
        let windows = config()["app"]["windows"].clone();
        let main = windows
            .as_array()
            .unwrap()
            .iter()
            .find(|window| window["label"] == MAIN_WINDOW)
            .unwrap()
            .clone();
        assert!(main["tabbingIdentifier"].is_string());
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_window_holding_a_file_by_its_real_path() {
        let folder = std::env::temp_dir().join(format!("rl-holding-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let folder = std::fs::canonicalize(&folder).unwrap();
        let file = folder.join("plan.md");
        std::fs::write(&file, "Plan\n").unwrap();
        let link = folder.join("link.md");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&file, &link).unwrap();
        let windows = Windows::with_document("doc-1", file.to_str().unwrap());
        assert_eq!(windows.holding(&file).as_deref(), Some("doc-1"));
        // A command given the link reaches the same window.
        assert_eq!(windows.holding(&link).as_deref(), Some("doc-1"));
        assert_eq!(windows.holding(&folder.join("other.md")), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
