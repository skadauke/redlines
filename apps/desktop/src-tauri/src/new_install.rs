//! Start as a New Install, and Restore My Setup (#1874), in builds that aren't releases.
//!
//! Help › Start as a New Install… sets aside everything a first run would not find, and starts the
//! app again, which then runs its real first run. Help › Restore My Setup puts all of it back, as
//! it was, and starts again. The look sweeps and Test Drive walks did this by hand until now.
//!
//! What is set aside, each only where it is (`places`):
//! - the app's support folder: its settings, saved windows and sessions, the documents and folders
//!   it may open, the agents' settings and remembered answers, chats, unsaved edits kept for
//!   recovery, the zoom, the Dock icon and appearance;
//! - the web view's storage (`~/Library/WebKit/<id>`): the settings, the name, handle and color,
//!   onboarding, shortcuts, the shelf, sessions in IndexedDB; and its cookies (`HTTPStorages`);
//! - the app's caches, and the windows macOS restores (`Saved Application State`);
//! - the app's preferences (`defaults`), exported and deleted;
//! - the skills the app installed for Claude Code, Codex and OpenClaw, and only those
//!   (`agents::skills`: a skill of somebody's own with the same name, or a link, stays);
//! - the command line's link, in `~/.local/bin` or `/usr/local/bin`, only when it is Redlines' own
//!   (`command_line`), and only where the app may remove it without an administrator.
//!
//! What stays: the logs (`~/Library/Logs/<id>`: crash, dev and refusal logs are what a test is
//! reported from, and a first run reads none of them), the person's documents, and the Quick Look
//! registration, which macOS makes again for any copy of the app that runs, so the app can't undo
//! it.
//!
//! The web view writes its storage until its processes end, so nothing is moved while the app
//! runs. The menu's command writes what to do in `pending`, and the app quits and starts again
//! (`updates::relaunch_with`); the new process does it first thing, before Tauri or WebKit start
//! (`on_launch`, from `run`).
//!
//! The set-aside copy lives in one dated folder below `~/Library/Application Support/Redlines Set
//! Aside`, with `manifest.json` saying what was where. Starting as a new install again while one
//! is set aside clears the new install's state and keeps the setup that was set aside, so Restore
//! always brings back the person's own. Restore clears the new install's state, puts every place
//! back, and removes the dated folder; whatever it couldn't put back stays in the folder, and is
//! said.
//!
//! Only what is under `$HOME` is touched. When `$HOME` isn't the account's own home folder (a
//! scratch profile, `HOME=/tmp/rl`), WebKit and `defaults` still use the account's, and
//! `/usr/local/bin` is the account's too, so those are left alone and the report says so.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::AppHandle;

/// Whether this build has the commands: not in a release.
pub const ENABLED: bool = cfg!(not(redlines_release));

/// The app's bundle identifier, which names its folders (held to `tauri.conf.json` by a test).
const IDENTIFIER: &str = "md.redlines.editor";
/// Where the set-aside setup is kept, below the home folder: beside the app's support folder,
/// never in a place that is set aside.
const SET_ASIDE: &str = "Library/Application Support/Redlines Set Aside";
/// The file that says what the next start does: `new-install` or `restore`.
const PENDING: &str = "pending";
/// What was where, in the dated folder.
const MANIFEST: &str = "manifest.json";
/// The preferences' export, in the dated folder.
const PREFERENCES: &str = "preferences.plist";

/// What the next start does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    NewInstall,
    Restore,
}

impl Step {
    fn word(self) -> &'static str {
        match self {
            Step::NewInstall => "new-install",
            Step::Restore => "restore",
        }
    }

    fn from_word(word: &str) -> Option<Step> {
        match word.trim() {
            "new-install" => Some(Step::NewInstall),
            "restore" => Some(Step::Restore),
            _ => None,
        }
    }
}

/// How a place is set aside.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum How {
    /// A file or folder, moved into the dated folder and back.
    Moved,
    /// A link, removed, and made again with the target it had.
    Link,
}

/// One place the app writes that a first run would not find.
#[derive(Debug, Clone, PartialEq)]
struct Place {
    /// What it holds, as the report says it.
    name: &'static str,
    path: PathBuf,
    how: How,
}

/// What a place was when it was set aside.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    name: String,
    /// Where it was.
    path: PathBuf,
    how: How,
    /// Its name in the dated folder, for what was moved.
    kept_as: Option<String>,
    /// The link's target, for a link.
    target: Option<PathBuf>,
}

/// The dated folder's record.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    entries: Vec<Entry>,
    /// Whether the preferences were exported to `preferences.plist`.
    preferences: bool,
}

/// What a step did: the places it set aside or put back, and what it couldn't do.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub step: String,
    pub done: Vec<String>,
    pub problems: Vec<String>,
}

/// The app's preferences (`defaults`), which aren't a file the app may move.
pub trait Preferences {
    /// Writes the domain to `to`; false when there is none.
    fn export(&self, to: &Path) -> Result<bool, String>;
    fn delete(&self) -> Result<(), String>;
    fn import(&self, from: &Path) -> Result<(), String>;
}

/// The real ones, through `/usr/bin/defaults`.
struct Defaults;

fn defaults(args: &[&std::ffi::OsStr]) -> Result<std::process::Output, String> {
    std::process::Command::new("/usr/bin/defaults")
        .args(args)
        .output()
        .map_err(|error| format!("defaults: {error}"))
}

impl Preferences for Defaults {
    fn export(&self, to: &Path) -> Result<bool, String> {
        let read = defaults(&["read".as_ref(), IDENTIFIER.as_ref()])?;
        if !read.status.success() {
            return Ok(false);
        }
        let out = defaults(&["export".as_ref(), IDENTIFIER.as_ref(), to.as_os_str()])?;
        if out.status.success() {
            Ok(true)
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())
        }
    }

    fn delete(&self) -> Result<(), String> {
        // A domain that isn't there is already as a first run finds it.
        let _ = defaults(&["delete".as_ref(), IDENTIFIER.as_ref()])?;
        Ok(())
    }

    fn import(&self, from: &Path) -> Result<(), String> {
        let out = defaults(&["import".as_ref(), IDENTIFIER.as_ref(), from.as_os_str()])?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_owned())
        }
    }
}

/// The places, below `home`, and the command line's link in `shared` (`/usr/local/bin`). `own_home`
/// says whether `home` is the account's own, where WebKit keeps the web view's storage; elsewhere
/// those places aren't the app's.
fn places(home: &Path, own_home: bool, shared: &Path) -> Vec<Place> {
    let library = home.join("Library");
    let moved = |name, path: PathBuf| Place {
        name,
        path,
        how: How::Moved,
    };
    let mut places = vec![
        moved(
            "the app’s settings, saved windows and agents’ settings",
            library.join("Application Support").join(IDENTIFIER),
        ),
        moved("the app’s caches", library.join("Caches").join(IDENTIFIER)),
        moved(
            "the windows macOS restores",
            library
                .join("Saved Application State")
                .join(format!("{IDENTIFIER}.savedState")),
        ),
    ];
    if own_home {
        places.extend([
            moved(
                "the web view’s storage (settings, name, handle and color, onboarding)",
                library.join("WebKit").join(IDENTIFIER),
            ),
            moved(
                "the web view’s cookies",
                library.join("HTTPStorages").join(IDENTIFIER),
            ),
            moved(
                "the web view’s cookies",
                library
                    .join("HTTPStorages")
                    .join(format!("{IDENTIFIER}.binarycookies")),
            ),
        ]);
    }
    for (name, kind) in [
        ("the Claude Code skill", crate::agents::SkillKind::Claude),
        ("the Codex skill", crate::agents::SkillKind::Codex),
        ("the OpenClaw skill", crate::agents::SkillKind::OpenClaw),
    ] {
        places.push(moved(name, home.join(kind.relative_folder())));
    }
    // The shared folder is the account's, as WebKit's storage is: not a scratch home's.
    let mut links = vec![home.join(".local/bin/redlines")];
    if own_home {
        links.push(shared.join("redlines"));
    }
    for link in links {
        places.push(Place {
            name: "the command line’s link",
            path: link,
            how: How::Link,
        });
    }
    places
}

/// Whether what is at a place now is the app's to set aside, and its link's target.
fn present(place: &Place, home: &Path) -> Option<Option<PathBuf>> {
    let meta = fs::symlink_metadata(&place.path).ok()?;
    match place.how {
        How::Link => {
            let target = fs::read_link(&place.path).ok()?;
            crate::command_line::is_app_program(&target).then_some(Some(target))
        }
        How::Moved => {
            // A skill is set aside only when it is the app's (current, older or newer), never a
            // person's own skill of the same name or a link.
            if let Some(kind) = crate::agents::SkillKind::ALL
                .into_iter()
                .find(|kind| home.join(kind.relative_folder()) == place.path)
            {
                return crate::agents::skill_is_ours(kind, home).then_some(None);
            }
            (!meta.file_type().is_symlink()).then_some(None)
        }
    }
}

/// The folder that holds the set-aside setup and `pending`.
fn root(home: &Path) -> PathBuf {
    home.join(SET_ASIDE)
}

/// The dated folder of the setup set aside, if there is one.
fn set_aside(home: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(root(home))
        .ok()?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.join(MANIFEST).is_file())
        .collect();
    found.sort();
    found.pop()
}

/// Moves `from` to `to`, which must not be there.
fn move_to(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)
}

/// Removes what is at a path, a link as a link.
fn remove(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

/// A name in the dated folder for each place: its number and its last part.
fn kept_name(index: usize, place: &Place) -> String {
    let last = place
        .path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let parent = place
        .path
        .parent()
        .and_then(Path::file_name)
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    format!("{index:02} {parent} {last}")
}

/// The setup in one home folder, with its preferences.
pub struct Setup<'a> {
    pub home: PathBuf,
    pub own_home: bool,
    /// The shared folder of programs, `/usr/local/bin`: a folder in a temporary home in tests.
    pub shared: PathBuf,
    pub preferences: &'a dyn Preferences,
}

/// The shared folder the command line may be linked in.
const SHARED: &str = "/usr/local/bin";

impl Setup<'_> {
    /// The places, for the question and the report.
    fn places(&self) -> Vec<Place> {
        places(&self.home, self.own_home, &self.shared)
    }

    /// Takes away what the last new install made, where a setup is already set aside: what is at
    /// each place now is the new install's.
    fn clear(&self, report: &mut Report) {
        for place in self.places() {
            if present(&place, &self.home).is_none() {
                continue;
            }
            match remove(&place.path) {
                Ok(()) => report.done.push(format!("cleared {}", place.name)),
                Err(error) => report.problems.push(format!(
                    "{} ({}) couldn’t be cleared: {error}",
                    place.name,
                    place.path.display()
                )),
            }
        }
        if self.own_home
            && let Err(error) = self.preferences.delete()
        {
            report
                .problems
                .push(format!("the preferences couldn’t be cleared: {error}"));
        }
    }

    /// Sets the setup aside in a new dated folder named `stamp`, or, when one is set aside
    /// already, clears the new install's state and keeps it.
    pub fn new_install(&self, stamp: &str) -> Report {
        let mut report = Report {
            step: "new install".to_owned(),
            ..Report::default()
        };
        if set_aside(&self.home).is_some() {
            self.clear(&mut report);
            return report;
        }
        let folder = root(&self.home).join(stamp);
        if let Err(error) = fs::create_dir_all(&folder) {
            report.problems.push(format!(
                "the folder {} couldn’t be made: {error}",
                folder.display()
            ));
            return report;
        }
        let mut manifest = Manifest::default();
        let write = |manifest: &Manifest| {
            serde_json::to_vec_pretty(manifest)
                .map_err(io::Error::other)
                .and_then(|bytes| fs::write(folder.join(MANIFEST), bytes))
        };
        // The manifest is written first, and again after each place, so that a setup set aside
        // halfway is still one Restore can put back.
        if let Err(error) = write(&manifest) {
            report
                .problems
                .push(format!("the manifest couldn’t be written: {error}"));
            return report;
        }
        for (index, place) in self.places().into_iter().enumerate() {
            let Some(target) = present(&place, &self.home) else {
                continue;
            };
            let entry = match place.how {
                How::Moved => {
                    let kept_as = kept_name(index, &place);
                    move_to(&place.path, &folder.join(&kept_as)).map(|()| Entry {
                        name: place.name.to_owned(),
                        path: place.path.clone(),
                        how: How::Moved,
                        kept_as: Some(kept_as),
                        target: None,
                    })
                }
                How::Link => fs::remove_file(&place.path).map(|()| Entry {
                    name: place.name.to_owned(),
                    path: place.path.clone(),
                    how: How::Link,
                    kept_as: None,
                    target,
                }),
            };
            match entry {
                Ok(entry) => {
                    manifest.entries.push(entry);
                    report.done.push(format!("set aside {}", place.name));
                    if let Err(error) = write(&manifest) {
                        report
                            .problems
                            .push(format!("the manifest couldn’t be written: {error}"));
                    }
                }
                Err(error) => report.problems.push(format!(
                    "{} ({}) stays: {error}",
                    place.name,
                    place.path.display()
                )),
            }
        }
        if self.own_home {
            match self.preferences.export(&folder.join(PREFERENCES)) {
                Ok(true) => match self.preferences.delete() {
                    Ok(()) => {
                        manifest.preferences = true;
                        report.done.push("set aside the preferences".to_owned());
                    }
                    Err(error) => report
                        .problems
                        .push(format!("the preferences stay: {error}")),
                },
                Ok(false) => {}
                Err(error) => report
                    .problems
                    .push(format!("the preferences stay: {error}")),
            }
            if let Err(error) = write(&manifest) {
                report
                    .problems
                    .push(format!("the manifest couldn’t be written: {error}"));
            }
        } else {
            report.problems.push(
                "$HOME isn’t the account’s home folder, so the web view’s storage, the \
                 preferences and /usr/local/bin, which are the account’s, stay"
                    .to_owned(),
            );
        }
        report
    }

    /// Clears the new install's state and puts the setup set aside back where it was. The dated
    /// folder is removed when everything went back; what didn't stays in it.
    pub fn restore(&self) -> Report {
        let mut report = Report {
            step: "restore".to_owned(),
            ..Report::default()
        };
        let Some(folder) = set_aside(&self.home) else {
            report
                .problems
                .push("there is no setup set aside".to_owned());
            return report;
        };
        let manifest: Manifest = match fs::read(folder.join(MANIFEST))
            .map_err(|error| error.to_string())
            .and_then(|bytes| serde_json::from_slice(&bytes).map_err(|error| error.to_string()))
        {
            Ok(manifest) => manifest,
            Err(error) => {
                report
                    .problems
                    .push(format!("the manifest couldn’t be read: {error}"));
                return report;
            }
        };
        self.clear(&mut report);
        report.done.clear();
        let mut left = false;
        for entry in &manifest.entries {
            let back = match entry.how {
                How::Moved => entry
                    .kept_as
                    .as_ref()
                    .ok_or_else(|| io::Error::other("no name in the folder"))
                    .and_then(|kept_as| move_to(&folder.join(kept_as), &entry.path)),
                How::Link => entry
                    .target
                    .as_ref()
                    .ok_or_else(|| io::Error::other("no target"))
                    .and_then(|target| {
                        if let Some(parent) = entry.path.parent() {
                            fs::create_dir_all(parent)?;
                        }
                        std::os::unix::fs::symlink(target, &entry.path)
                    }),
            };
            match back {
                Ok(()) => report.done.push(format!("put back {}", entry.name)),
                Err(error) => {
                    left = true;
                    report.problems.push(format!(
                        "{} couldn’t go back to {}: {error}",
                        entry.name,
                        entry.path.display()
                    ));
                }
            }
        }
        if manifest.preferences {
            match self.preferences.import(&folder.join(PREFERENCES)) {
                Ok(()) => report.done.push("put back the preferences".to_owned()),
                Err(error) => {
                    left = true;
                    report
                        .problems
                        .push(format!("the preferences couldn’t go back: {error}"));
                }
            }
        }
        if left {
            report.problems.push(format!(
                "what didn’t go back is still in {}",
                folder.display()
            ));
        } else if let Err(error) = fs::remove_dir_all(&folder) {
            report.problems.push(format!(
                "the empty folder {} stays: {error}",
                folder.display()
            ));
        }
        report
    }

    /// Asks the next start to do `step`.
    fn ask(&self, step: Step) -> io::Result<()> {
        let root = root(&self.home);
        fs::create_dir_all(&root)?;
        fs::write(root.join(PENDING), step.word())
    }

    /// The step the next start was asked to do, which is taken: a start that fails halfway
    /// doesn't do it again.
    fn take(&self) -> Option<Step> {
        let pending = root(&self.home).join(PENDING);
        let word = fs::read_to_string(&pending).ok()?;
        let _ = fs::remove_file(&pending);
        Step::from_word(&word)
    }
}

/// The home folder, from `$HOME`, and whether it is the account's own.
fn home() -> Option<(PathBuf, bool)> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    if !home.is_absolute() {
        return None;
    }
    let own = account_home().is_some_and(|own| own == home);
    Some((home, own))
}

/// The account's home folder, which WebKit and `defaults` use whatever `$HOME` says.
fn account_home() -> Option<PathBuf> {
    // SAFETY: getpwuid_r writes into the buffers given and returns a pointer into them, which is
    // read before they go out of scope.
    unsafe {
        let mut entry: libc::passwd = std::mem::zeroed();
        let mut buffer = vec![0 as libc::c_char; 4096];
        let mut found: *mut libc::passwd = std::ptr::null_mut();
        let failed = libc::getpwuid_r(
            libc::getuid(),
            &mut entry,
            buffer.as_mut_ptr(),
            buffer.len(),
            &mut found,
        );
        if failed != 0 || found.is_null() || entry.pw_dir.is_null() {
            return None;
        }
        let dir = std::ffi::CStr::from_ptr(entry.pw_dir);
        use std::os::unix::ffi::OsStrExt;
        Some(PathBuf::from(std::ffi::OsStr::from_bytes(dir.to_bytes())))
    }
}

/// What this start did, for the page to say.
static LAUNCH: OnceLock<Report> = OnceLock::new();

/// A dated folder's name: the local time, as Finder sorts it.
fn stamp() -> String {
    // SAFETY: localtime_r writes the broken-down time into `tm`.
    unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        format!(
            "{:04}-{:02}-{:02} {:02}.{:02}.{:02}",
            tm.tm_year + 1900,
            tm.tm_mon + 1,
            tm.tm_mday,
            tm.tm_hour,
            tm.tm_min,
            tm.tm_sec
        )
    }
}

/// First thing at a start, before Tauri and WebKit: does what the last run asked for, if it did.
pub fn on_launch() {
    if !ENABLED {
        return;
    }
    let Some((home, own_home)) = home() else {
        return;
    };
    let setup = Setup {
        home,
        own_home,
        shared: PathBuf::from(SHARED),
        preferences: &Defaults,
    };
    let Some(step) = setup.take() else {
        return;
    };
    let report = match step {
        Step::NewInstall => setup.new_install(&stamp()),
        Step::Restore => setup.restore(),
    };
    eprintln!("redlines: {}: {report:?}", report.step);
    let _ = LAUNCH.set(report);
}

/// What the page needs: whether a setup is set aside (for Restore My Setup), and what this start
/// did, if it set one aside or put one back.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupState {
    pub set_aside: Option<String>,
    pub report: Option<Report>,
}

#[tauri::command]
pub fn setup_state() -> SetupState {
    let set_aside = ENABLED
        .then(home)
        .flatten()
        .and_then(|(home, _)| set_aside(&home))
        .map(|folder| folder.display().to_string());
    SetupState {
        set_aside,
        report: LAUNCH.get().cloned(),
    }
}

/// Starts the app again as a new install. The page has asked about every document first.
#[tauri::command]
pub fn start_as_new_install(app: AppHandle) -> Result<(), String> {
    again(app, Step::NewInstall)
}

/// Starts the app again with the setup set aside put back.
#[tauri::command]
pub fn restore_setup(app: AppHandle) -> Result<(), String> {
    again(app, Step::Restore)
}

fn again(app: AppHandle, step: Step) -> Result<(), String> {
    if !ENABLED {
        return Err("Only builds that aren’t releases can do this.".to_owned());
    }
    let (home, own_home) = home().ok_or("Redlines can’t tell where your home folder is.")?;
    let setup = Setup {
        home,
        own_home,
        shared: PathBuf::from(SHARED),
        preferences: &Defaults,
    };
    if step == Step::Restore && set_aside(&setup.home).is_none() {
        return Err("There is no setup set aside.".to_owned());
    }
    setup.ask(step).map_err(|error| error.to_string())?;
    crate::updates::relaunch_with(&app, Vec::new());
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::os::unix::fs::symlink;

    /// Preferences kept in memory: the domain's text, or none.
    #[derive(Default)]
    struct Kept(RefCell<Option<String>>);

    impl Preferences for Kept {
        fn export(&self, to: &Path) -> Result<bool, String> {
            match &*self.0.borrow() {
                Some(text) => fs::write(to, text)
                    .map(|()| true)
                    .map_err(|e| e.to_string()),
                None => Ok(false),
            }
        }
        fn delete(&self) -> Result<(), String> {
            *self.0.borrow_mut() = None;
            Ok(())
        }
        fn import(&self, from: &Path) -> Result<(), String> {
            *self.0.borrow_mut() = Some(fs::read_to_string(from).map_err(|e| e.to_string())?);
            Ok(())
        }
    }

    fn temp_home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!(
            "redlines-new-install-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        home
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// Every file below `folder` (not the set-aside folder), with its text or link target.
    fn tree(folder: &Path) -> Vec<(String, String)> {
        fn walk(base: &Path, at: &Path, out: &mut Vec<(String, String)>) {
            let Ok(entries) = fs::read_dir(at) else {
                return;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let shown = path.strip_prefix(base).unwrap().display().to_string();
                if shown.starts_with(SET_ASIDE) {
                    continue;
                }
                let meta = fs::symlink_metadata(&path).unwrap();
                if meta.file_type().is_symlink() {
                    out.push((
                        shown,
                        format!("-> {}", fs::read_link(&path).unwrap().display()),
                    ));
                } else if meta.is_dir() {
                    walk(base, &path, out);
                } else {
                    out.push((shown, fs::read_to_string(&path).unwrap_or_default()));
                }
            }
        }
        let mut out = Vec::new();
        walk(folder, folder, &mut out);
        out.sort();
        out
    }

    /// A home with a whole setup in it, and a few things that aren't the app's.
    fn a_setup(home: &Path) {
        let lib = home.join("Library");
        write(
            &lib.join("Application Support/md.redlines.editor/zoom.json"),
            "1.2",
        );
        write(
            &lib.join("Application Support/md.redlines.editor/chats/a.json"),
            "{}",
        );
        write(&lib.join("Caches/md.redlines.editor/x"), "cache");
        write(
            &lib.join("WebKit/md.redlines.editor/WebsiteData/LocalStorage/s"),
            "name=Ada",
        );
        write(
            &lib.join("HTTPStorages/md.redlines.editor.binarycookies"),
            "c",
        );
        write(
            &lib.join("Saved Application State/md.redlines.editor.savedState/windows.plist"),
            "w",
        );
        write(&lib.join("Logs/md.redlines.editor/crash/crash.log"), "kept");
        write(&lib.join("Application Support/Other App/keep"), "other");
        let skill = crate::agents::SkillKind::Claude.relative_folder();
        write(
            &home.join(skill).join("SKILL.md"),
            crate::agents::skill_copy(crate::agents::SkillKind::Claude),
        );
        // Somebody's own skill of the same name, for Codex: not the app's.
        write(
            &home
                .join(crate::agents::SkillKind::Codex.relative_folder())
                .join("SKILL.md"),
            "---\nname: redlines\ndescription: mine\n---\nMine.\n",
        );
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        symlink(
            "/Applications/Redlines.app/Contents/MacOS/redlines",
            home.join(".local/bin/redlines"),
        )
        .unwrap();
        write(&home.join("Documents/plan.md"), "# Plan");
    }

    #[test]
    fn a_new_install_finds_nothing_of_the_app_and_restore_puts_back_exactly_what_was_there() {
        let home = temp_home("round");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept(RefCell::new(Some("{ zoom = 2; }".to_owned())));
        let setup = Setup {
            home: home.clone(),
            own_home: true,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };

        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        let after = tree(&home);
        let names: Vec<&str> = after.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(
            names,
            [
                ".agents/skills/redlines/SKILL.md",
                "Documents/plan.md",
                "Library/Application Support/Other App/keep",
                "Library/Logs/md.redlines.editor/crash/crash.log",
            ],
            "what a first run finds"
        );
        assert_eq!(*preferences.0.borrow(), None);
        assert!(set_aside(&home).is_some());

        // The new install makes state of its own, which restore takes away.
        write(
            &home.join("Library/Application Support/md.redlines.editor/zoom.json"),
            "new",
        );
        write(&home.join("Library/WebKit/md.redlines.editor/fresh"), "new");
        *preferences.0.borrow_mut() = Some("{ new = 1; }".to_owned());

        let report = setup.restore();
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.0.borrow().as_deref(), Some("{ zoom = 2; }"));
        assert!(set_aside(&home).is_none(), "the dated folder is gone");
        assert!(!root(&home).join("2026-12-20 10.00.00").exists());
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_second_new_install_clears_the_first_and_keeps_the_setup_set_aside() {
        let home = temp_home("twice");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept(RefCell::new(Some("mine".to_owned())));
        let setup = Setup {
            home: home.clone(),
            own_home: true,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };
        setup.new_install("2026-12-20 10.00.00");
        write(
            &home.join("Library/Application Support/md.redlines.editor/zoom.json"),
            "first test",
        );
        *preferences.0.borrow_mut() = Some("first test".to_owned());

        let report = setup.new_install("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert!(
            !home
                .join("Library/Application Support/md.redlines.editor")
                .exists()
        );
        assert_eq!(*preferences.0.borrow(), None);
        assert!(
            !root(&home).join("2026-12-20 11.00.00").exists(),
            "no second folder"
        );

        setup.restore();
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.0.borrow().as_deref(), Some("mine"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_home_that_isnt_the_accounts_leaves_the_web_view_and_the_preferences_alone() {
        let home = temp_home("scratch");
        a_setup(&home);
        let preferences = Kept(RefCell::new(Some("account".to_owned())));
        let setup = Setup {
            home: home.clone(),
            own_home: false,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };
        fs::create_dir_all(home.join("usr/local/bin")).unwrap();
        symlink(
            "/Applications/Redlines.app/Contents/MacOS/redlines",
            home.join("usr/local/bin/redlines"),
        )
        .unwrap();
        let report = setup.new_install("2026-12-20 10.00.00");
        assert!(home.join("Library/WebKit/md.redlines.editor").exists());
        assert!(
            fs::symlink_metadata(home.join("usr/local/bin/redlines")).is_ok(),
            "the shared folder's link stays"
        );
        assert!(
            fs::symlink_metadata(home.join(".local/bin/redlines")).is_err(),
            "the home's link is set aside"
        );
        assert_eq!(preferences.0.borrow().as_deref(), Some("account"));
        assert_eq!(report.problems.len(), 1, "{:?}", report.problems);
        assert!(report.problems[0].contains("account’s home folder"));
        assert!(
            !home
                .join("Library/Application Support/md.redlines.editor")
                .exists()
        );
        setup.restore();
        assert_eq!(preferences.0.borrow().as_deref(), Some("account"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn links_that_arent_the_apps_stay() {
        let home = temp_home("links");
        fs::create_dir_all(home.join(".local/bin")).unwrap();
        symlink("/opt/elsewhere/redlines", home.join(".local/bin/redlines")).unwrap();
        let preferences = Kept::default();
        let setup = Setup {
            home: home.clone(),
            own_home: true,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };
        setup.new_install("2026-12-20 10.00.00");
        assert_eq!(
            fs::read_link(home.join(".local/bin/redlines")).unwrap(),
            Path::new("/opt/elsewhere/redlines")
        );
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn restore_with_nothing_set_aside_changes_nothing_and_says_so() {
        let home = temp_home("nothing");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept(RefCell::new(Some("mine".to_owned())));
        let setup = Setup {
            home: home.clone(),
            own_home: true,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };
        let report = setup.restore();
        assert_eq!(report.problems, ["there is no setup set aside"]);
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.0.borrow().as_deref(), Some("mine"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_next_start_takes_its_step_once() {
        let home = temp_home("pending");
        let preferences = Kept::default();
        let setup = Setup {
            home: home.clone(),
            own_home: true,
            shared: home.join("usr/local/bin"),
            preferences: &preferences,
        };
        assert_eq!(setup.take(), None);
        setup.ask(Step::Restore).unwrap();
        assert_eq!(setup.take(), Some(Step::Restore));
        assert_eq!(setup.take(), None);
        setup.ask(Step::NewInstall).unwrap();
        assert_eq!(setup.take(), Some(Step::NewInstall));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_identifier_is_the_apps() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }

    #[test]
    fn the_account_home_is_found() {
        assert!(account_home().is_some_and(|home| home.is_absolute()));
    }
}
