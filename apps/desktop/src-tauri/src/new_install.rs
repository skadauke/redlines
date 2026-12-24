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
//!   (`command_line`). Where only an administrator may remove it, macOS asks for one in its own
//!   dialog (`command_line::unlink_as_administrator`, #2349), and the app never sees the password;
//!   when the person cancels it, the link stays, everything else is still set aside, and the
//!   report says what stayed. Restore makes the link again the same way;
//! - the person's choices for the Quick Look preview and thumbnails (`pluginkit -e`, #2349): set
//!   back to the default a first run finds, and chosen again by Restore. The registration itself
//!   macOS makes again for any copy of the app that runs, so the app can't undo it; it is the
//!   choice that a first run's Quick Look step reads.
//!
//! What stays: the logs (`~/Library/Logs/<id>`: crash, dev and refusal logs are what a test is
//! reported from, and a first run reads none of them), the person's documents, and which app
//! opens `.md` files.
//!
//! **Nothing of the person's is ever deleted, only moved**, and every step can be run again after
//! any interruption (a crash, a power loss, a failed move) and finishes the job:
//! - The person's setup is moved into one dated folder below `~/Library/Application Support/Redlines
//!   Set Aside`, which is made once and never written over. Its `manifest.json` says what was
//!   where. It is written whole and renamed into place, and an entry is written *before* its move,
//!   so the folder never holds what the manifest doesn't name.
//! - What a new install makes is never the person's setup: it is moved into a folder of its own,
//!   `Test installs/<date time>`, which the app never deletes, by Restore and by a second Start as
//!   a New Install alike. It grows by a folder with each test install; it holds nothing of the
//!   person's own setup, and is safe to delete by hand.
//! - A place is the new install's only when the manifest names it *and* the dated folder still
//!   holds the person's copy. Anything else at a place is the person's (a first new install that
//!   stopped halfway, a move that failed), and a second Start as a New Install sets it aside into
//!   the same dated folder, as the first would have.
//! - Restore takes each entry off the manifest once it is back. An entry whose copy is no longer
//!   in the folder is already back. When the manifest is empty, Restore removes the manifest, the
//!   preferences' export it has imported, and the folder if nothing else is in it; anything else
//!   stays, and is said.
//!
//! The web view writes its storage until its processes end, so nothing is moved while the app
//! runs. The menu's command writes what to do in `pending`, with its process and the time, and
//! the app quits and starts again (`updates::relaunch_with`). The new process waits for the old one
//! to end, and a moment more for its web processes, then does it first thing, before Tauri or
//! WebKit start (`on_launch`, from `run`). A `pending` older than two minutes is ignored.
//!
//! Only what is under `$HOME` is touched. When `$HOME` isn't the account's own home folder (a
//! scratch profile, `HOME=/tmp/rl`), WebKit, `defaults` and `pluginkit` still use the account's,
//! and `/usr/local/bin` is the account's too, so those are left alone and the report says so.

use serde::{Deserialize, Serialize};
use std::cell::Cell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use crate::command_line::Privileged;
use crate::quick_look::Election;

/// Whether this build has the commands: not in a release.
pub const ENABLED: bool = cfg!(not(redlines_release));

/// The app's bundle identifier, which names its folders (held to `tauri.conf.json` by a test).
const IDENTIFIER: &str = "md.redlines.editor";
/// Where the set-aside setup is kept, below the home folder: beside the app's support folder,
/// never in a place that is set aside.
const SET_ASIDE: &str = "Library/Application Support/Redlines Set Aside";
/// What new installs made, below `SET_ASIDE`: never deleted by the app.
const TEST_INSTALLS: &str = "Test installs";
/// The file that says what the next start does.
const PENDING: &str = "pending";
/// What was where, in the dated folder.
const MANIFEST: &str = "manifest.json";
/// The preferences' export, in the dated folder and in a test install's.
const PREFERENCES: &str = "preferences.plist";
/// How old a `pending` may be and still be done: a relaunch that failed leaves one behind.
const PENDING_LASTS: u64 = 120;
/// How long the new process waits for the old one to end, and then for its web processes.
const OLD_PROCESS_WAIT: Duration = Duration::from_secs(20);
const WEB_PROCESS_GRACE: Duration = Duration::from_millis(1500);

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
        match word {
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
    /// Whether the person's preferences are in `preferences.plist`, and not yet put back.
    preferences: bool,
    /// The person's Quick Look choices, while they are set aside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quick_look: Option<Vec<Choice>>,
}

/// One Quick Look extension's choice, as it was: `on`, `off` or `unset` (`quick_look::Election`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Choice {
    identifier: String,
    election: Election,
}

impl Manifest {
    fn entry(&self, path: &Path) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.path == path)
    }
}

/// What a step did: the places it set aside or put back, and what it couldn't do.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub step: String,
    pub done: Vec<String>,
    pub problems: Vec<String>,
    /// Where what the new install made was moved, when anything was.
    pub test_install: Option<String>,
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

/// What is the account's, and not a file below `$HOME`: an administrator, for the command line's
/// link in `/usr/local/bin`, and the Quick Look choices. Tests stand in for all of it; only `System`
/// asks macOS.
pub trait Account {
    /// Removes `link`, a link to `program`, as an administrator, for whom macOS asks in its own
    /// dialog (`command_line::unlink_as_administrator`).
    fn unlink_as_administrator(&self, program: &Path, link: &Path) -> Privileged;
    /// Links `link` to `program` as an administrator (`command_line::as_administrator`).
    fn link_as_administrator(&self, program: &Path, link: &Path) -> Privileged;
    /// The choice for the Quick Look extension `identifier`.
    fn quick_look(&self, identifier: &str) -> Election;
    /// Chooses `election` (on, off, or unset: the default) for it.
    fn choose_quick_look(&self, identifier: &str, election: Election) -> Result<(), String>;
}

/// The real one.
struct System;

impl Account for System {
    fn unlink_as_administrator(&self, program: &Path, link: &Path) -> Privileged {
        crate::command_line::unlink_as_administrator(program, link)
    }
    fn link_as_administrator(&self, program: &Path, link: &Path) -> Privileged {
        crate::command_line::as_administrator(program, link)
    }
    fn quick_look(&self, identifier: &str) -> Election {
        crate::quick_look::election(identifier)
    }
    fn choose_quick_look(&self, identifier: &str, election: Election) -> Result<(), String> {
        crate::quick_look::choose(identifier, election)
    }
}

/// Whether `target` is the app's own program: the one this copy ships, or a file in the place of
/// the program in a bundle whose `Info.plist` names the app's identifier.
fn the_apps_program(target: &Path) -> bool {
    if crate::command_line::shipped_program().is_ok_and(|own| own == target) {
        return target.is_file();
    }
    crate::command_line::is_app_program(target)
        && fs::symlink_metadata(target).is_ok_and(|meta| meta.is_file())
        && target
            .ancestors()
            .nth(3)
            .and_then(crate::install::bundle_identifier)
            .is_some_and(|identifier| identifier == IDENTIFIER)
}

/// What a link's removal or making says when the person cancelled macOS's administrator dialog.
const CANCELLED: &str = "macOS’s administrator prompt was cancelled";

/// Whether two choices are the same to a first run: an extension never chosen and one not
/// registered yet both get the default.
fn same_choice(a: Election, b: Election) -> bool {
    let unset = |e| matches!(e, Election::Unset | Election::Missing);
    a == b || (unset(a) && unset(b))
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
        ("the Claude skill", crate::agents::SkillKind::Claude),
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

/// The folder that holds the set-aside setup, the test installs and `pending`.
fn root(home: &Path) -> PathBuf {
    home.join(SET_ASIDE)
}

/// The dated folder of the setup set aside, if there is one: a folder with a manifest in it.
fn set_aside(home: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(root(home))
        .ok()?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.join(MANIFEST).is_file())
        .collect();
    found.sort();
    found.into_iter().next()
}

fn read_manifest(folder: &Path) -> Result<Manifest, String> {
    let bytes = fs::read(folder.join(MANIFEST)).map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

/// Writes the manifest whole beside it, then renames it into place: a manifest is never torn.
fn save_manifest(folder: &Path, manifest: &Manifest) -> io::Result<()> {
    let bytes = serde_json::to_vec_pretty(manifest).map_err(io::Error::other)?;
    let partial = folder.join(format!("{MANIFEST}.partial"));
    fs::write(&partial, bytes)?;
    fs::rename(&partial, folder.join(MANIFEST))
}

/// Makes a new folder below `parent` named `stamp`, or `stamp 2`, `stamp 3`…: never one that is
/// there already.
fn new_folder(parent: &Path, stamp: &str) -> io::Result<PathBuf> {
    fs::create_dir_all(parent)?;
    for n in 1.. {
        let name = if n == 1 {
            stamp.to_owned()
        } else {
            format!("{stamp} {n}")
        };
        let folder = parent.join(name);
        match fs::create_dir(&folder) {
            Ok(()) => return Ok(folder),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    unreachable!()
}

/// Moves `from` to `to`; never onto something that is there.
fn move_to(from: &Path, to: &Path) -> io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("{} is there already", to.display()),
        ));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)
}

fn occupied(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// A name in a folder for each place: its number and its last two parts.
fn kept_name(index: usize, place_path: &Path) -> String {
    let part = |path: Option<&Path>| {
        path.and_then(Path::file_name)
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    format!(
        "{index:02} {} {}",
        part(place_path.parent()),
        part(Some(place_path))
    )
}

/// An interruption: in tests, the step stops here, as a crash would stop it.
#[derive(Debug)]
struct Halted;

/// The setup in one home folder, with its preferences.
pub struct Setup<'a> {
    pub home: PathBuf,
    pub own_home: bool,
    /// The shared folder of programs, `/usr/local/bin`: a folder in a temporary home in tests.
    pub shared: PathBuf,
    pub preferences: &'a dyn Preferences,
    /// An administrator, and the Quick Look choices.
    pub account: &'a dyn Account,
    /// How many changes on disk a step may make before it is interrupted (tests), or none.
    budget: Cell<Option<usize>>,
    halted: Cell<bool>,
}

/// The shared folder the command line may be linked in.
const SHARED: &str = "/usr/local/bin";

/// Where a step is: its report, the test install's folder once made, and the stamp for it.
struct Run {
    report: Report,
    stamp: String,
    test_install: Option<PathBuf>,
}

impl<'a> Setup<'a> {
    pub fn new(
        home: PathBuf,
        own_home: bool,
        shared: PathBuf,
        preferences: &'a dyn Preferences,
        account: &'a dyn Account,
    ) -> Self {
        Setup {
            home,
            own_home,
            shared,
            preferences,
            account,
            budget: Cell::new(None),
            halted: Cell::new(false),
        }
    }

    /// Before each change on disk: stops the step when its budget is spent (tests only).
    fn change(&self) -> Result<(), Halted> {
        match self.budget.get() {
            Some(0) => {
                self.halted.set(true);
                Err(Halted)
            }
            Some(n) => {
                self.budget.set(Some(n - 1));
                Ok(())
            }
            None => Ok(()),
        }
    }

    fn places(&self) -> Vec<Place> {
        places(&self.home, self.own_home, &self.shared)
    }

    /// Whether macOS may be asked for an administrator for the link at `path` to `target`: only
    /// for the shared link in the account's own home, and only to the app's own program
    /// (`the_apps_program`).
    fn administrator_for(&self, path: &Path, target: &Path) -> bool {
        self.own_home && path == self.shared.join("redlines") && the_apps_program(target)
    }

    /// Whether `path` is one of the app's own link places, and `target` a copy of its program:
    /// Restore puts back no other link.
    fn own_link(&self, path: &Path, target: &Path) -> bool {
        crate::command_line::is_app_program(target)
            && self
                .places()
                .iter()
                .any(|place| place.how == How::Link && place.path == path)
    }

    /// Removes the link at `path`, whose target is `target`; where only an administrator may,
    /// asks macOS for one, which takes it away only while it still leads to `target`.
    fn remove_link(&self, path: &Path, target: &Path) -> io::Result<()> {
        match fs::remove_file(path) {
            Err(error)
                if error.kind() == io::ErrorKind::PermissionDenied
                    && self.administrator_for(path, target) =>
            {
                match self.account.unlink_as_administrator(target, path) {
                    Privileged::Removed | Privileged::Gone => Ok(()),
                    Privileged::Cancelled => Err(io::Error::other(CANCELLED)),
                    Privileged::Left | Privileged::Linked => Err(io::Error::other(
                        "it doesn’t lead to the Redlines it led to any more",
                    )),
                    Privileged::Failed(why) => Err(io::Error::other(why)),
                }
            }
            done => done,
        }
    }

    /// Makes the link at `path` to `target`; where only an administrator may, asks macOS for one.
    fn make_link(&self, target: &Path, path: &Path) -> io::Result<()> {
        let made = path
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| std::os::unix::fs::symlink(target, path));
        match made {
            Err(error)
                if error.kind() == io::ErrorKind::PermissionDenied
                    && self.administrator_for(path, target) =>
            {
                match self.account.link_as_administrator(target, path) {
                    Privileged::Linked if fs::read_link(path).is_ok_and(|now| now == target) => {
                        Ok(())
                    }
                    Privileged::Cancelled => Err(io::Error::other(CANCELLED)),
                    Privileged::Failed(why) => Err(io::Error::other(why)),
                    _ => Err(io::Error::other("something else is there")),
                }
            }
            made => made,
        }
    }

    /// The folder what the new install made goes into, made the first time it is needed.
    fn test_install(&self, run: &mut Run) -> Result<io::Result<PathBuf>, Halted> {
        if let Some(folder) = &run.test_install {
            return Ok(Ok(folder.clone()));
        }
        self.change()?;
        let made = new_folder(&root(&self.home).join(TEST_INSTALLS), &run.stamp);
        if let Ok(folder) = &made {
            run.test_install = Some(folder.clone());
            run.report.test_install = Some(folder.display().to_string());
        }
        Ok(made)
    }

    /// Moves what the new install made at a place into the test install's folder. A link is
    /// written down there, with its target, and removed.
    fn move_new_install(&self, run: &mut Run, index: usize, path: &Path) -> Result<bool, Halted> {
        let folder = match self.test_install(run)? {
            Ok(folder) => folder,
            Err(error) => {
                run.report.problems.push(format!(
                    "the new install’s {} stays: no folder for it: {error}",
                    path.display()
                ));
                return Ok(false);
            }
        };
        let name = kept_name(index, path);
        let moved = match fs::read_link(path) {
            Ok(target) => {
                self.change()?;
                fs::write(
                    folder.join(format!("{name}.link")),
                    target.as_os_str().as_encoded_bytes(),
                )
                .and_then(|()| {
                    self.change().map_err(|Halted| io::Error::other("halted"))?;
                    self.remove_link(path, &target)
                })
            }
            Err(_) => {
                self.change()?;
                move_to(path, &folder.join(&name))
            }
        };
        if self.halted.get() {
            return Err(Halted);
        }
        match moved {
            Ok(()) => Ok(true),
            Err(error) => {
                run.report.problems.push(format!(
                    "the new install’s {} stays: {error}",
                    path.display()
                ));
                Ok(false)
            }
        }
    }

    /// Writes the manifest, saying so when it can't.
    fn save(&self, run: &mut Run, folder: &Path, manifest: &Manifest) -> Result<bool, Halted> {
        self.change()?;
        match save_manifest(folder, manifest) {
            Ok(()) => Ok(true),
            Err(error) => {
                run.report
                    .problems
                    .push(format!("the manifest couldn’t be written: {error}"));
                Ok(false)
            }
        }
    }

    /// Sets the person's setup aside in a new dated folder, then starts as a new install. With a
    /// setup set aside already, what is at each place is the new install's, and moves into a test
    /// install's folder; but whatever the manifest doesn't hold a copy of is the person's, and is
    /// set aside as the first time.
    pub fn new_install(&self, stamp: &str) -> Report {
        let mut run = Run {
            report: Report {
                step: "new install".to_owned(),
                ..Report::default()
            },
            stamp: stamp.to_owned(),
            test_install: None,
        };
        // An interruption a test made in the step before is over.
        self.halted.set(false);
        let _ = self.new_install_steps(&mut run);
        run.report
    }

    fn new_install_steps(&self, run: &mut Run) -> Result<(), Halted> {
        let (folder, mut manifest) = match set_aside(&self.home) {
            Some(folder) => match read_manifest(&folder) {
                Ok(manifest) => (folder, manifest),
                Err(error) => {
                    run.report.problems.push(format!(
                        "nothing was moved: the manifest in {} can’t be read: {error}",
                        folder.display()
                    ));
                    return Ok(());
                }
            },
            None => {
                self.change()?;
                let folder = match new_folder(&root(&self.home), &run.stamp) {
                    Ok(folder) => folder,
                    Err(error) => {
                        run.report.problems.push(format!(
                            "nothing was moved: the folder for your setup couldn’t be made: {error}"
                        ));
                        return Ok(());
                    }
                };
                let manifest = Manifest::default();
                if !self.save(run, &folder, &manifest)? {
                    return Ok(());
                }
                (folder, manifest)
            }
        };
        for (index, place) in self.places().into_iter().enumerate() {
            let Some(target) = present(&place, &self.home) else {
                continue;
            };
            let entry = manifest.entry(&place.path).cloned();
            match (place.how, entry) {
                // The person's copy is in the folder: what is here is the new install's.
                (How::Moved, Some(entry))
                    if entry
                        .kept_as
                        .as_ref()
                        .is_some_and(|kept| occupied(&folder.join(kept))) =>
                {
                    if self.move_new_install(run, index, &place.path)? {
                        run.report
                            .done
                            .push(format!("moved the new install’s {}", place.name));
                    }
                }
                // Written down and not yet moved: the person's, still here.
                (How::Moved, Some(entry)) => {
                    let kept = folder.join(entry.kept_as.unwrap_or_default());
                    self.change()?;
                    match move_to(&place.path, &kept) {
                        Ok(()) => run.report.done.push(format!("set aside {}", place.name)),
                        Err(error) => run.report.problems.push(format!(
                            "{} ({}) stays: {error}",
                            place.name,
                            place.path.display()
                        )),
                    }
                }
                (How::Moved, None) => {
                    let kept_as = kept_name(index, &place.path);
                    manifest.entries.push(Entry {
                        name: place.name.to_owned(),
                        path: place.path.clone(),
                        how: How::Moved,
                        kept_as: Some(kept_as.clone()),
                        target: None,
                    });
                    if !self.save(run, &folder, &manifest)? {
                        manifest.entries.pop();
                        continue;
                    }
                    self.change()?;
                    match move_to(&place.path, &folder.join(&kept_as)) {
                        Ok(()) => run.report.done.push(format!("set aside {}", place.name)),
                        Err(error) => {
                            run.report.problems.push(format!(
                                "{} ({}) stays: {error}",
                                place.name,
                                place.path.display()
                            ));
                            manifest.entries.pop();
                            self.save(run, &folder, &manifest)?;
                        }
                    }
                }
                // A link the manifest has: its target is written down, so removing it loses
                // nothing; one with another target is the new install's, and is written down in
                // the test install's folder first.
                (How::Link, Some(entry)) => {
                    if entry.target == target {
                        self.change()?;
                        let target = target.unwrap_or_default();
                        if let Err(error) = self.remove_link(&place.path, &target) {
                            run.report.problems.push(format!(
                                "{} ({}) stays: {error}",
                                place.name,
                                place.path.display()
                            ));
                        }
                    } else if self.move_new_install(run, index, &place.path)? {
                        run.report
                            .done
                            .push(format!("moved the new install’s {}", place.name));
                    }
                }
                (How::Link, None) => {
                    manifest.entries.push(Entry {
                        name: place.name.to_owned(),
                        path: place.path.clone(),
                        how: How::Link,
                        kept_as: None,
                        target: target.clone(),
                    });
                    if !self.save(run, &folder, &manifest)? {
                        manifest.entries.pop();
                        continue;
                    }
                    self.change()?;
                    match self.remove_link(&place.path, &target.unwrap_or_default()) {
                        Ok(()) => run.report.done.push(format!("set aside {}", place.name)),
                        Err(error) => {
                            run.report.problems.push(format!(
                                "{} ({}) stays: {error}",
                                place.name,
                                place.path.display()
                            ));
                            manifest.entries.pop();
                            self.save(run, &folder, &manifest)?;
                        }
                    }
                }
            }
        }
        if !self.own_home {
            run.report.problems.push(
                "$HOME isn’t the account’s home folder, so the web view’s storage, the \
                 preferences and /usr/local/bin, which are the account’s, stay"
                    .to_owned(),
            );
            return Ok(());
        }
        self.set_aside_quick_look(run, &folder, &mut manifest)?;
        if manifest.preferences {
            // The person's are in the folder: these are the new install's.
            let test_install = match self.test_install(run)? {
                Ok(folder) => folder,
                Err(error) => {
                    run.report.problems.push(format!(
                        "the new install’s preferences stay: no folder for them: {error}"
                    ));
                    return Ok(());
                }
            };
            self.change()?;
            match self.preferences.export(&test_install.join(PREFERENCES)) {
                Ok(true) => {
                    self.change()?;
                    match self.preferences.delete() {
                        Ok(()) => run
                            .report
                            .done
                            .push("moved the new install’s preferences".to_owned()),
                        Err(error) => run
                            .report
                            .problems
                            .push(format!("the new install’s preferences stay: {error}")),
                    }
                }
                Ok(false) => {}
                Err(error) => run
                    .report
                    .problems
                    .push(format!("the new install’s preferences stay: {error}")),
            }
        } else {
            self.change()?;
            match self.preferences.export(&folder.join(PREFERENCES)) {
                Ok(true) => {
                    manifest.preferences = true;
                    if !self.save(run, &folder, &manifest)? {
                        return Ok(());
                    }
                    self.change()?;
                    match self.preferences.delete() {
                        Ok(()) => run.report.done.push("set aside the preferences".to_owned()),
                        Err(error) => run
                            .report
                            .problems
                            .push(format!("the preferences stay: {error}")),
                    }
                }
                Ok(false) => {}
                Err(error) => run
                    .report
                    .problems
                    .push(format!("the preferences stay: {error}")),
            }
        }
        Ok(())
    }

    /// Sets the Quick Look choices back to the default, as a first run finds them, writing the
    /// person's down first; with the person's written down already, the choices now are the new
    /// install's, and are only set back.
    fn set_aside_quick_look(
        &self,
        run: &mut Run,
        folder: &Path,
        manifest: &mut Manifest,
    ) -> Result<(), Halted> {
        let now: Vec<Choice> = crate::quick_look::IDENTIFIERS
            .iter()
            .map(|identifier| Choice {
                identifier: (*identifier).to_owned(),
                election: self.account.quick_look(identifier),
            })
            .collect();
        if now
            .iter()
            .any(|choice| choice.election == Election::Unknown)
        {
            run.report.problems.push(
                "the Quick Look choices stay: pluginkit couldn’t say what they are".to_owned(),
            );
            return Ok(());
        }
        let whose = if manifest.quick_look.is_some() {
            "the new install’s"
        } else {
            manifest.quick_look = Some(now.clone());
            if !self.save(run, folder, manifest)? {
                manifest.quick_look = None;
                return Ok(());
            }
            "your"
        };
        let mut failed = Vec::new();
        let mut changed = false;
        for choice in &now {
            if same_choice(choice.election, Election::Unset) {
                continue;
            }
            self.change()?;
            changed = true;
            if let Err(error) = self
                .account
                .choose_quick_look(&choice.identifier, Election::Unset)
            {
                failed.push(error);
            }
        }
        if !failed.is_empty() {
            run.report.problems.push(format!(
                "{whose} Quick Look choices stay: {}",
                failed.join("; ")
            ));
        } else if changed {
            run.report
                .done
                .push(format!("set aside {whose} Quick Look choices"));
        }
        Ok(())
    }

    /// Chooses the person's Quick Look choices again, and takes them off the manifest once
    /// pluginkit says they are what they were.
    fn restore_quick_look(
        &self,
        run: &mut Run,
        folder: &Path,
        manifest: &mut Manifest,
    ) -> Result<(), Halted> {
        // They are the account's: a scratch home's restore leaves them for the account's own.
        let (true, Some(choices)) = (self.own_home, manifest.quick_look.clone()) else {
            return Ok(());
        };
        let mut failed = Vec::new();
        for choice in &choices {
            // Only the app's own two extensions.
            if !crate::quick_look::IDENTIFIERS.contains(&choice.identifier.as_str()) {
                continue;
            }
            let now = self.account.quick_look(&choice.identifier);
            if same_choice(now, choice.election) {
                continue;
            }
            self.change()?;
            let chosen = self
                .account
                .choose_quick_look(&choice.identifier, choice.election)
                .and_then(|()| {
                    let now = self.account.quick_look(&choice.identifier);
                    if same_choice(now, choice.election) {
                        Ok(())
                    } else {
                        Err(format!("{} is still {now:?}", choice.identifier))
                    }
                });
            if let Err(error) = chosen {
                failed.push(error);
            }
        }
        if failed.is_empty() {
            manifest.quick_look = None;
            if self.save(run, folder, manifest)? {
                run.report
                    .done
                    .push("put back the Quick Look choices".to_owned());
            }
        } else {
            run.report.problems.push(format!(
                "the Quick Look choices couldn’t go back: {}",
                failed.join("; ")
            ));
        }
        Ok(())
    }

    /// Puts the setup set aside back, entry by entry, moving what the new install made into a test
    /// install's folder first. Each entry comes off the manifest once it is back; the dated folder
    /// goes when nothing is left in it.
    pub fn restore(&self, stamp: &str) -> Report {
        let mut run = Run {
            report: Report {
                step: "restore".to_owned(),
                ..Report::default()
            },
            stamp: stamp.to_owned(),
            test_install: None,
        };
        // An interruption a test made in the step before is over.
        self.halted.set(false);
        let _ = self.restore_steps(&mut run);
        run.report
    }

    fn restore_steps(&self, run: &mut Run) -> Result<(), Halted> {
        let Some(folder) = set_aside(&self.home) else {
            run.report
                .problems
                .push("there is no setup set aside".to_owned());
            return Ok(());
        };
        let mut manifest = match read_manifest(&folder) {
            Ok(manifest) => manifest,
            Err(error) => {
                run.report.problems.push(format!(
                    "nothing was moved: the manifest in {} can’t be read: {error}",
                    folder.display()
                ));
                return Ok(());
            }
        };
        let places = self.places();
        for entry in manifest.entries.clone() {
            let index = places
                .iter()
                .position(|place| place.path == entry.path)
                .unwrap_or(99);
            let back = match entry.how {
                How::Moved => {
                    let kept = folder.join(entry.kept_as.clone().unwrap_or_default());
                    if occupied(&kept) {
                        if occupied(&entry.path)
                            && !self.move_new_install(run, index, &entry.path)?
                        {
                            continue;
                        }
                        self.change()?;
                        move_to(&kept, &entry.path)
                    } else if occupied(&entry.path) {
                        // Back already: a restore stopped before it took the entry off.
                        Ok(())
                    } else {
                        Err(io::Error::other(
                            "it is neither in the folder nor in its place",
                        ))
                    }
                }
                How::Link => {
                    let target = entry.target.clone().unwrap_or_default();
                    if !self.own_link(&entry.path, &target) {
                        run.report.problems.push(format!(
                            "{} ({}) wasn’t put back: Restore puts back only Redlines’ own link, \
                             in its own places",
                            entry.name,
                            entry.path.display()
                        ));
                        continue;
                    }
                    if fs::read_link(&entry.path).is_ok_and(|now| now == target) {
                        Ok(())
                    } else {
                        if occupied(&entry.path)
                            && !self.move_new_install(run, index, &entry.path)?
                        {
                            continue;
                        }
                        self.change()?;
                        self.make_link(&target, &entry.path)
                    }
                }
            };
            match back {
                Ok(()) => {
                    manifest.entries.retain(|kept| kept.path != entry.path);
                    if self.save(run, &folder, &manifest)? {
                        run.report.done.push(format!("put back {}", entry.name));
                    }
                }
                Err(error) => run.report.problems.push(format!(
                    "{} couldn’t go back to {}: {error}",
                    entry.name,
                    entry.path.display()
                )),
            }
        }
        self.restore_quick_look(run, &folder, &mut manifest)?;
        if manifest.preferences {
            // The new install's preferences are moved aside before the person's come back.
            let test_install = match self.test_install(run)? {
                Ok(test_install) => test_install,
                Err(error) => {
                    run.report.problems.push(format!(
                        "your preferences weren’t put back: no folder for the new install’s: {error}"
                    ));
                    return Ok(());
                }
            };
            self.change()?;
            let moved = self
                .preferences
                .export(&test_install.join(PREFERENCES))
                .and_then(|there| {
                    if there {
                        self.change().map_err(|Halted| "halted".to_owned())?;
                        self.preferences.delete()
                    } else {
                        Ok(())
                    }
                });
            if self.halted.get() {
                return Err(Halted);
            }
            match moved {
                Ok(()) => {
                    self.change()?;
                    match self.preferences.import(&folder.join(PREFERENCES)) {
                        Ok(()) => {
                            manifest.preferences = false;
                            if self.save(run, &folder, &manifest)? {
                                run.report.done.push("put back the preferences".to_owned());
                            }
                        }
                        Err(error) => run
                            .report
                            .problems
                            .push(format!("the preferences couldn’t go back: {error}")),
                    }
                }
                Err(error) => run.report.problems.push(format!(
                    "your preferences weren’t put back: the new install’s couldn’t be moved \
                     aside: {error}"
                )),
            }
        }
        if !manifest.entries.is_empty() || manifest.preferences || manifest.quick_look.is_some() {
            run.report.problems.push(format!(
                "what didn’t go back is still in {}, and Restore My Setup can be chosen again",
                folder.display()
            ));
            return Ok(());
        }
        // Everything is back: the folder's own files go, then the folder if nothing else is in it.
        for name in [PREFERENCES, &format!("{MANIFEST}.partial"), MANIFEST] {
            let file = folder.join(name);
            if occupied(&file) {
                self.change()?;
                let _ = fs::remove_file(&file);
            }
        }
        self.change()?;
        if let Err(error) = fs::remove_dir(&folder) {
            run.report.problems.push(format!(
                "{} stays, with what Redlines didn’t put there: {error}",
                folder.display()
            ));
        }
        Ok(())
    }
}

/// What `pending` asks: the step, the process that asked, and when.
#[derive(Debug, PartialEq)]
struct Pending {
    step: Step,
    pid: u32,
    at: u64,
}

fn seconds_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

impl Setup<'_> {
    /// Asks the next start to do `step`, for the process `pid`.
    fn ask(&self, step: Step, pid: u32, at: u64) -> io::Result<()> {
        let root = root(&self.home);
        fs::create_dir_all(&root)?;
        fs::write(root.join(PENDING), format!("{} {pid} {at}", step.word()))
    }

    /// What the next start was asked to do, which is taken: a start that fails halfway doesn't do
    /// it again. One asked more than `PENDING_LASTS` seconds before `now` is dropped.
    fn take(&self, now: u64) -> Option<Pending> {
        let file = root(&self.home).join(PENDING);
        let text = fs::read_to_string(&file).ok()?;
        let _ = fs::remove_file(&file);
        let mut words = text.split_whitespace();
        let pending = Pending {
            step: Step::from_word(words.next()?)?,
            pid: words.next()?.parse().ok()?,
            at: words.next()?.parse().ok()?,
        };
        (now.saturating_sub(pending.at) <= PENDING_LASTS).then_some(pending)
    }
}

/// Whether a process is still running.
fn running(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return false;
    };
    // SAFETY: signal 0 only asks whether the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

/// Waits for the process that asked to end, then a moment more for its web processes to write
/// their last. False when it still runs after `OLD_PROCESS_WAIT`.
fn wait_for(pid: u32) -> bool {
    let started = Instant::now();
    while running(pid) && pid != std::process::id() {
        if started.elapsed() > OLD_PROCESS_WAIT {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    std::thread::sleep(WEB_PROCESS_GRACE);
    true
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
    let setup = Setup::new(home, own_home, PathBuf::from(SHARED), &Defaults, &System);
    let Some(pending) = setup.take(seconds_now()) else {
        return;
    };
    let report = if !wait_for(pending.pid) {
        Report {
            step: pending.step.word().to_owned(),
            problems: vec![
                "nothing was moved: the Redlines that asked for it was still running".to_owned(),
            ],
            ..Report::default()
        }
    } else {
        match pending.step {
            Step::NewInstall => setup.new_install(&stamp()),
            Step::Restore => setup.restore(&stamp()),
        }
    };
    eprintln!("redlines: {}: {report:?}", report.step);
    let _ = LAUNCH.set(report);
}

/// What the page needs: whether a setup is set aside (for Restore My Setup and the reminder),
/// and what this start did, if it set one aside or put one back.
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

/// Starts the app again as a new install. The page has asked, and every window has asked about
/// its documents, first.
#[tauri::command]
pub fn start_as_new_install(app: AppHandle) -> Result<(), String> {
    again(app, Step::NewInstall)
}

/// Starts the app again with the setup set aside put back.
#[tauri::command]
pub fn restore_setup(app: AppHandle) -> Result<(), String> {
    again(app, Step::Restore)
}

/// Whether a build may do either: not a release.
fn allowed(enabled: bool) -> Result<(), String> {
    if enabled {
        Ok(())
    } else {
        Err("Only builds that aren’t releases can do this.".to_owned())
    }
}

fn again(app: AppHandle, step: Step) -> Result<(), String> {
    allowed(ENABLED)?;
    let (home, own_home) = home().ok_or("Redlines can’t tell where your home folder is.")?;
    let setup = Setup::new(home, own_home, PathBuf::from(SHARED), &Defaults, &System);
    if step == Step::Restore && set_aside(&setup.home).is_none() {
        return Err("There is no setup set aside.".to_owned());
    }
    setup
        .ask(step, std::process::id(), seconds_now())
        .map_err(|error| error.to_string())?;
    crate::updates::relaunch_with(&app, Vec::new());
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::os::unix::fs::symlink;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// Preferences kept in memory: the domain's text, or none; and failures to make. With them,
    /// the account's other half (`machine`).
    #[derive(Default)]
    struct Kept {
        domain: RefCell<Option<String>>,
        failing_exports: Cell<usize>,
        failing_imports: Cell<usize>,
        machine: Machine,
    }

    /// The account, in memory: the Quick Look choices, and an administrator whose dialog is
    /// answered by `cancels`. Every time the dialog would show is in `asked`. Its administrator
    /// does what the scripts do, in the temporary home: it makes the folder writable for the one
    /// change, as root may write it, and read-only again.
    #[derive(Default)]
    struct Machine {
        choices: RefCell<std::collections::BTreeMap<String, Election>>,
        /// pluginkit can't be asked.
        pluginkit_down: Cell<bool>,
        cancels: Cell<bool>,
        asked: RefCell<Vec<String>>,
    }

    /// The person's own choices, in `Kept::with`: the preview on, the thumbnails off.
    fn persons_choices() -> Vec<(String, Election)> {
        vec![
            ("md.redlines.editor.preview".to_owned(), Election::On),
            ("md.redlines.editor.thumbnail".to_owned(), Election::Off),
        ]
    }

    impl Machine {
        fn choices(&self) -> Vec<(String, Election)> {
            self.choices
                .borrow()
                .iter()
                .map(|(id, e)| (id.clone(), *e))
                .collect()
        }

        /// Does `change` in `link`'s folder as an administrator would.
        fn as_root<T>(&self, what: &str, link: &Path, change: impl FnOnce() -> T) -> Option<T> {
            self.asked
                .borrow_mut()
                .push(format!("{what} {}", link.display()));
            if self.cancels.get() {
                return None;
            }
            let folder = link.parent().unwrap();
            read_only(folder, false);
            let done = change();
            read_only(folder, true);
            Some(done)
        }
    }

    /// Makes `folder` read-only for its owner, as `/usr/local/bin` is to a person who isn't an
    /// administrator, or writable again.
    fn read_only(folder: &Path, yes: bool) {
        use std::os::unix::fs::PermissionsExt;
        let mode = if yes { 0o555 } else { 0o755 };
        fs::set_permissions(folder, fs::Permissions::from_mode(mode)).unwrap();
    }

    impl Account for Machine {
        fn unlink_as_administrator(&self, program: &Path, link: &Path) -> Privileged {
            self.as_root("unlink", link, || match fs::read_link(link) {
                Ok(target) if target == program => {
                    fs::remove_file(link).unwrap();
                    Privileged::Removed
                }
                Ok(_) => Privileged::Left,
                Err(_) if fs::symlink_metadata(link).is_ok() => Privileged::Left,
                Err(_) => Privileged::Gone,
            })
            .unwrap_or(Privileged::Cancelled)
        }
        fn link_as_administrator(&self, program: &Path, link: &Path) -> Privileged {
            self.as_root("link", link, || {
                if fs::symlink_metadata(link).is_ok() {
                    Privileged::Left
                } else {
                    symlink(program, link).unwrap();
                    Privileged::Linked
                }
            })
            .unwrap_or(Privileged::Cancelled)
        }
        fn quick_look(&self, identifier: &str) -> Election {
            if self.pluginkit_down.get() {
                return Election::Unknown;
            }
            self.choices
                .borrow()
                .get(identifier)
                .copied()
                .unwrap_or(Election::Missing)
        }
        fn choose_quick_look(&self, identifier: &str, election: Election) -> Result<(), String> {
            // `default` leaves an extension never chosen, as pluginkit does.
            let election = match election {
                Election::Missing => Election::Unset,
                election => election,
            };
            self.choices
                .borrow_mut()
                .insert(identifier.to_owned(), election);
            Ok(())
        }
    }

    impl Kept {
        fn with(text: &str) -> Self {
            let kept = Kept {
                domain: RefCell::new(Some(text.to_owned())),
                ..Kept::default()
            };
            kept.machine.choices.borrow_mut().extend(persons_choices());
            kept
        }
        fn now(&self) -> Option<String> {
            self.domain.borrow().clone()
        }
        fn set(&self, text: &str) {
            *self.domain.borrow_mut() = Some(text.to_owned());
        }
    }

    fn fails(count: &Cell<usize>) -> bool {
        let n = count.get();
        if n > 0 {
            count.set(n - 1);
        }
        n > 0
    }

    impl Preferences for Kept {
        fn export(&self, to: &Path) -> Result<bool, String> {
            if fails(&self.failing_exports) {
                return Err("export failed".to_owned());
            }
            match &*self.domain.borrow() {
                Some(text) => fs::write(to, text)
                    .map(|()| true)
                    .map_err(|e| e.to_string()),
                None => Ok(false),
            }
        }
        fn delete(&self) -> Result<(), String> {
            *self.domain.borrow_mut() = None;
            Ok(())
        }
        fn import(&self, from: &Path) -> Result<(), String> {
            if fails(&self.failing_imports) {
                return Err("import failed".to_owned());
            }
            *self.domain.borrow_mut() = Some(fs::read_to_string(from).map_err(|e| e.to_string())?);
            Ok(())
        }
    }

    /// A new temporary home, never a real path.
    fn temp_home(name: &str) -> PathBuf {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let home = std::env::temp_dir().join(format!(
            "redlines-new-install-{name}-{}-{}",
            std::process::id(),
            COUNT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        home
    }

    fn setup<'a>(home: &Path, preferences: &'a Kept) -> Setup<'a> {
        Setup::new(
            home.to_path_buf(),
            true,
            home.join("usr/local/bin"),
            preferences,
            &preferences.machine,
        )
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn link(target: &str, at: &Path) {
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        let _ = fs::remove_file(at);
        symlink(target, at).unwrap();
    }

    /// Every file below `folder`, with its text or link target; `skip` leaves out the set-aside
    /// folder.
    fn tree_of(folder: &Path, skip: bool) -> Vec<(String, String)> {
        fn walk(base: &Path, at: &Path, skip: bool, out: &mut Vec<(String, String)>) {
            let Ok(entries) = fs::read_dir(at) else {
                return;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                let shown = path.strip_prefix(base).unwrap().display().to_string();
                if skip && shown.starts_with(SET_ASIDE) {
                    continue;
                }
                let meta = fs::symlink_metadata(&path).unwrap();
                if meta.file_type().is_symlink() {
                    out.push((
                        shown,
                        format!("-> {}", fs::read_link(&path).unwrap().display()),
                    ));
                } else if meta.is_dir() {
                    walk(base, &path, skip, out);
                } else {
                    out.push((shown, fs::read_to_string(&path).unwrap_or_default()));
                }
            }
        }
        let mut out = Vec::new();
        walk(folder, folder, skip, &mut out);
        out.sort();
        out
    }

    fn tree(home: &Path) -> Vec<(String, String)> {
        tree_of(home, true)
    }

    /// Every file's text below the test installs' folder.
    fn test_installs(home: &Path) -> Vec<String> {
        tree_of(&root(home).join(TEST_INSTALLS), false)
            .into_iter()
            .map(|(name, text)| format!("{name}: {text}"))
            .collect()
    }

    const APP: &str = "/Applications/Redlines.app/Contents/MacOS/redlines";
    const TEST_APP: &str = "/Applications/Redlines Test.app/Contents/MacOS/redlines";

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
        link(APP, &home.join(".local/bin/redlines"));
        link(APP, &home.join("usr/local/bin/redlines"));
        write(&home.join("Documents/plan.md"), "# Plan");
    }

    /// What a new install writes as it runs: its own settings, storage, skill and link.
    fn a_new_install_runs(home: &Path, preferences: &Kept, tag: &str) {
        let lib = home.join("Library");
        write(
            &lib.join("Application Support/md.redlines.editor/zoom.json"),
            tag,
        );
        write(&lib.join("WebKit/md.redlines.editor/fresh"), tag);
        write(
            &home
                .join(crate::agents::SkillKind::Claude.relative_folder())
                .join("SKILL.md"),
            crate::agents::skill_copy(crate::agents::SkillKind::Claude),
        );
        link(TEST_APP, &home.join(".local/bin/redlines"));
        preferences.set(tag);
        // Its first run turned both Quick Look extensions on.
        for (identifier, _) in persons_choices() {
            preferences
                .machine
                .choices
                .borrow_mut()
                .insert(identifier, Election::On);
        }
    }

    /// Runs `step` with a budget of `n` changes; true when it was interrupted.
    fn interrupted(setup: &Setup, n: usize, step: impl FnOnce(&Setup) -> Report) -> bool {
        setup.budget.set(Some(n));
        setup.halted.set(false);
        step(setup);
        setup.budget.set(None);
        setup.halted.get()
    }

    /// For every number of changes a step can make before it stops, a fresh home and `case`.
    fn at_every_change(name: &str, mut case: impl FnMut(&Path, usize) -> bool) {
        for n in 0..400 {
            let home = temp_home(name);
            let more = case(&home, n);
            fs::remove_dir_all(&home).unwrap();
            if !more {
                assert!(n > 5, "{name}: the step made only {n} changes");
                return;
            }
        }
        panic!("{name}: the step never finished");
    }

    #[test]
    fn a_new_install_finds_nothing_of_the_app_and_restore_puts_back_exactly_what_was_there() {
        let home = temp_home("round");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept::with("{ zoom = 2; }");
        let setup = setup(&home, &preferences);

        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        let names: Vec<String> = tree(&home).into_iter().map(|(name, _)| name).collect();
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
        assert_eq!(preferences.now(), None);
        assert_eq!(
            preferences.machine.choices(),
            [
                ("md.redlines.editor.preview".to_owned(), Election::Unset),
                ("md.redlines.editor.thumbnail".to_owned(), Election::Unset),
            ],
            "the Quick Look choices a first run finds"
        );
        assert!(
            report
                .done
                .contains(&"set aside your Quick Look choices".to_owned())
        );

        a_new_install_runs(&home, &preferences, "new");
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.now().as_deref(), Some("{ zoom = 2; }"));
        assert_eq!(preferences.machine.choices(), persons_choices());
        // Nothing needed an administrator.
        assert_eq!(*preferences.machine.asked.borrow(), Vec::<String>::new());
        assert!(set_aside(&home).is_none(), "the dated folder is gone");
        // What the new install made is kept, not deleted.
        let kept = test_installs(&home);
        assert!(
            kept.iter().any(|line| line.ends_with("zoom.json: new")),
            "{kept:?}"
        );
        assert!(
            kept.iter().any(|line| line.contains("fresh: new")),
            "{kept:?}"
        );
        assert!(
            kept.iter()
                .any(|line| line.ends_with(&format!(".link: {TEST_APP}")))
        );
        assert!(
            kept.iter()
                .any(|line| line.ends_with("preferences.plist: new"))
        );
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_new_install_stopped_after_any_change_loses_nothing() {
        // Then Restore puts back exactly what was there.
        at_every_change("stopped-then-restore", |home, n| {
            a_setup(home);
            let before = tree(home);
            let preferences = Kept::with("mine");
            let setup = setup(home, &preferences);
            let stopped = interrupted(&setup, n, |s| s.new_install("2026-12-20 10.00.00"));
            if set_aside(home).is_some() {
                let report = setup.restore("2026-12-20 11.00.00");
                assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            }
            assert_eq!(tree(home), before, "after {n} changes");
            assert_eq!(
                preferences.now().as_deref(),
                Some("mine"),
                "after {n} changes"
            );
            assert_eq!(
                preferences.machine.choices(),
                persons_choices(),
                "after {n} changes"
            );
            stopped
        });
        // Or Start as a New Install again finishes the job, and Restore still brings back all.
        at_every_change("stopped-then-again", |home, n| {
            a_setup(home);
            let before = tree(home);
            let preferences = Kept::with("mine");
            let setup = setup(home, &preferences);
            let stopped = interrupted(&setup, n, |s| s.new_install("2026-12-20 10.00.00"));
            let report = setup.new_install("2026-12-20 10.30.00");
            assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            assert_eq!(preferences.now(), None, "after {n} changes");
            a_new_install_runs(home, &preferences, "new");
            let report = setup.restore("2026-12-20 11.00.00");
            assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            assert_eq!(tree(home), before, "after {n} changes");
            assert_eq!(
                preferences.now().as_deref(),
                Some("mine"),
                "after {n} changes"
            );
            assert_eq!(
                preferences.machine.choices(),
                persons_choices(),
                "after {n} changes"
            );
            stopped
        });
    }

    #[test]
    fn a_restore_stopped_after_any_change_loses_nothing() {
        // Restore again finishes it; what the new install made is in a test install's folder.
        at_every_change("restore-stopped", |home, n| {
            a_setup(home);
            let before = tree(home);
            let preferences = Kept::with("mine");
            let setup = setup(home, &preferences);
            setup.new_install("2026-12-20 10.00.00");
            a_new_install_runs(home, &preferences, "new");
            let stopped = interrupted(&setup, n, |s| s.restore("2026-12-20 11.00.00"));
            if set_aside(home).is_some() {
                let report = setup.restore("2026-12-20 11.30.00");
                assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            }
            assert_eq!(tree(home), before, "after {n} changes");
            assert_eq!(
                preferences.now().as_deref(),
                Some("mine"),
                "after {n} changes"
            );
            assert_eq!(
                preferences.machine.choices(),
                persons_choices(),
                "after {n} changes"
            );
            let kept = test_installs(home);
            assert!(
                kept.iter().any(|line| line.ends_with("zoom.json: new")),
                "after {n} changes: {kept:?}"
            );
            stopped
        });
        // Or a new install after it, and a restore after that.
        at_every_change("restore-stopped-then-new-install", |home, n| {
            a_setup(home);
            let before = tree(home);
            let preferences = Kept::with("mine");
            let setup = setup(home, &preferences);
            setup.new_install("2026-12-20 10.00.00");
            a_new_install_runs(home, &preferences, "new");
            let stopped = interrupted(&setup, n, |s| s.restore("2026-12-20 11.00.00"));
            let report = setup.new_install("2026-12-20 11.30.00");
            assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            a_new_install_runs(home, &preferences, "newer");
            let report = setup.restore("2026-12-20 12.00.00");
            assert_eq!(report.problems, Vec::<String>::new(), "after {n} changes");
            assert_eq!(tree(home), before, "after {n} changes");
            assert_eq!(
                preferences.now().as_deref(),
                Some("mine"),
                "after {n} changes"
            );
            assert_eq!(
                preferences.machine.choices(),
                persons_choices(),
                "after {n} changes"
            );
            stopped
        });
    }

    #[test]
    fn a_restore_that_failed_partly_can_be_run_again() {
        let home = temp_home("partly");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept::with("mine");
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");
        a_new_install_runs(&home, &preferences, "new");
        preferences.failing_imports.set(1);
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems.len(), 2, "{:?}", report.problems);
        assert!(report.problems[0].contains("import failed"));
        // The places are back, and off the manifest; only the preferences are left.
        let manifest = read_manifest(&set_aside(&home).unwrap()).unwrap();
        assert_eq!(manifest.entries, Vec::<Entry>::new());
        assert!(manifest.preferences);
        // A new install now sets the places aside again, and restore brings all of it back.
        setup.new_install("2026-12-20 11.30.00");
        let report = setup.restore("2026-12-20 12.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.now().as_deref(), Some("mine"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn preferences_that_stayed_are_set_aside_by_the_next_new_install() {
        let home = temp_home("prefs-stayed");
        a_setup(&home);
        let preferences = Kept::with("mine");
        preferences.failing_exports.set(1);
        let setup = setup(&home, &preferences);
        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(report.problems, ["the preferences stay: export failed"]);
        assert_eq!(preferences.now().as_deref(), Some("mine"));
        setup.new_install("2026-12-20 10.30.00");
        assert_eq!(preferences.now(), None);
        let folder = set_aside(&home).unwrap();
        assert_eq!(
            fs::read_to_string(folder.join(PREFERENCES)).unwrap(),
            "mine"
        );
        setup.restore("2026-12-20 11.00.00");
        assert_eq!(preferences.now().as_deref(), Some("mine"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn what_redlines_didnt_put_in_the_folder_stays_there() {
        let home = temp_home("stranger");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept::with("mine");
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");
        let folder = set_aside(&home).unwrap();
        write(&folder.join("08 bin redlines-copy"), "somebody's");
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(tree(&home), before);
        assert_eq!(report.problems.len(), 1, "{:?}", report.problems);
        assert!(report.problems[0].contains("stays"));
        assert_eq!(
            fs::read_to_string(folder.join("08 bin redlines-copy")).unwrap(),
            "somebody's"
        );
        assert!(
            set_aside(&home).is_none(),
            "its manifest went, so nothing is set aside"
        );
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_home_that_isnt_the_accounts_leaves_the_web_view_and_the_preferences_alone() {
        let home = temp_home("scratch");
        a_setup(&home);
        let before = tree(&home);
        let preferences = Kept::with("account");
        let setup = Setup::new(
            home.clone(),
            false,
            home.join("usr/local/bin"),
            &preferences,
            &preferences.machine,
        );
        let report = setup.new_install("2026-12-20 10.00.00");
        assert!(home.join("Library/WebKit/md.redlines.editor").exists());
        assert_eq!(preferences.now().as_deref(), Some("account"));
        assert_eq!(report.problems.len(), 1, "{:?}", report.problems);
        assert!(report.problems[0].contains("account’s home folder"));
        assert!(fs::symlink_metadata(home.join("usr/local/bin/redlines")).is_ok());
        assert!(fs::symlink_metadata(home.join(".local/bin/redlines")).is_err());
        assert!(
            !home
                .join("Library/Application Support/md.redlines.editor")
                .exists()
        );
        setup.restore("2026-12-20 11.00.00");
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.now().as_deref(), Some("account"));
        fs::remove_dir_all(&home).unwrap();
    }

    /// A copy of the app in the temporary home, `name.app`, whose `Info.plist` says `identifier`:
    /// its program.
    fn bundle(home: &Path, name: &str, identifier: Option<&str>) -> PathBuf {
        let app = home.join(format!("Apps/{name}.app/Contents"));
        write(&app.join("MacOS/redlines"), "#!/bin/sh\n");
        if let Some(identifier) = identifier {
            write(
                &app.join("Info.plist"),
                &format!(
                    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<plist version=\"1.0\"><dict>\
                     <key>CFBundleIdentifier</key><string>{identifier}</string></dict></plist>"
                ),
            );
        }
        app.join("MacOS/redlines")
    }

    /// The shared link, to a copy of the app in the temporary home, in a folder only an
    /// administrator may change (#2349).
    fn shared_link(home: &Path) -> PathBuf {
        let link = home.join("usr/local/bin/redlines");
        let program = bundle(home, "Redlines", Some(IDENTIFIER));
        self::link(program.to_str().unwrap(), &link);
        read_only(link.parent().unwrap(), true);
        link
    }

    /// Lets the test remove its home.
    fn done_with(home: &Path) {
        read_only(&home.join("usr/local/bin"), false);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn the_shared_link_goes_and_comes_back_through_macos_own_administrator_dialog() {
        let home = temp_home("admin");
        a_setup(&home);
        let link = shared_link(&home);
        let before = tree(&home);
        let preferences = Kept::with("mine");
        let setup = setup(&home, &preferences);

        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert!(fs::symlink_metadata(&link).is_err(), "the link is gone");
        // Asked once, for the one link only an administrator may remove; never for the one in
        // `~/.local/bin`.
        assert_eq!(
            *preferences.machine.asked.borrow(),
            [format!("unlink {}", link.display())]
        );

        a_new_install_runs(&home, &preferences, "new");
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(
            fs::read_link(&link).unwrap(),
            home.join("Apps/Redlines.app/Contents/MacOS/redlines")
        );
        assert_eq!(tree(&home), before);
        assert_eq!(
            *preferences.machine.asked.borrow(),
            [
                format!("unlink {}", link.display()),
                format!("link {}", link.display())
            ]
        );
        assert!(set_aside(&home).is_none());
        done_with(&home);
    }

    #[test]
    fn cancelling_the_administrator_dialog_leaves_the_link_and_does_all_the_rest() {
        let home = temp_home("cancel");
        a_setup(&home);
        let link = shared_link(&home);
        let before = tree(&home);
        let preferences = Kept::with("mine");
        preferences.machine.cancels.set(true);
        let setup = setup(&home, &preferences);

        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(
            report.problems,
            [format!(
                "the command line’s link ({}) stays: macOS’s administrator prompt was cancelled",
                link.display()
            )]
        );
        assert_eq!(
            fs::read_link(&link).unwrap(),
            home.join("Apps/Redlines.app/Contents/MacOS/redlines")
        );
        // The rest is set aside, as without the link.
        assert!(fs::symlink_metadata(home.join(".local/bin/redlines")).is_err());
        assert!(
            !home
                .join("Library/Application Support/md.redlines.editor")
                .exists()
        );
        assert_eq!(preferences.now(), None);
        assert!(
            preferences
                .machine
                .choices()
                .iter()
                .all(|(_, e)| *e == Election::Unset)
        );
        // Restore leaves the link that stayed as it is, and asks for nothing.
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.machine.choices(), persons_choices());
        assert_eq!(preferences.machine.asked.borrow().len(), 1);
        assert!(set_aside(&home).is_none());
        done_with(&home);
    }

    #[test]
    fn cancelling_it_on_restore_says_so_and_restore_can_be_chosen_again() {
        let home = temp_home("cancel-restore");
        a_setup(&home);
        let link = shared_link(&home);
        let before = tree(&home);
        let preferences = Kept::with("mine");
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");

        preferences.machine.cancels.set(true);
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems.len(), 2, "{:?}", report.problems);
        assert_eq!(
            report.problems[0],
            format!(
                "the command line’s link couldn’t go back to {}: {CANCELLED}",
                link.display()
            )
        );
        assert!(report.problems[1].contains("Restore My Setup can be chosen again"));
        assert!(fs::symlink_metadata(&link).is_err());

        preferences.machine.cancels.set(false);
        let report = setup.restore("2026-12-20 11.30.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(tree(&home), before);
        assert!(set_aside(&home).is_none());
        done_with(&home);
    }

    #[test]
    fn restore_puts_back_only_the_apps_own_links_and_choices() {
        let home = temp_home("own-only");
        let preferences = Kept::with("mine");
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");
        let folder = set_aside(&home).unwrap();
        // Folders only an administrator may write, and entries that aren't the app's own.
        let shared = home.join("usr/local/bin");
        let other = home.join("etc/paths.d");
        for folder in [&shared, &other] {
            fs::create_dir_all(folder).unwrap();
            read_only(folder, true);
        }
        let mut manifest = read_manifest(&folder).unwrap();
        let entry = |path: PathBuf, target: &str| Entry {
            name: "the command line’s link".to_owned(),
            path,
            how: How::Link,
            kept_as: None,
            target: Some(PathBuf::from(target)),
        };
        manifest.entries = vec![
            // One of the places, to something that isn't the app's program.
            entry(shared.join("redlines"), "/opt/elsewhere/redlines"),
            entry(home.join(".local/bin/redlines"), "/opt/elsewhere/redlines"),
            // The app's program, at a place that isn't one of the app's.
            entry(other.join("redlines"), APP),
            entry(home.join("Library/redlines"), APP),
        ];
        manifest.quick_look = Some(vec![
            Choice {
                identifier: "com.example.other".to_owned(),
                election: Election::On,
            },
            Choice {
                identifier: "md.redlines.editor.preview".to_owned(),
                election: Election::On,
            },
        ]);
        save_manifest(&folder, &manifest).unwrap();

        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(*preferences.machine.asked.borrow(), Vec::<String>::new());
        for path in [
            shared.join("redlines"),
            home.join(".local/bin/redlines"),
            other.join("redlines"),
            home.join("Library/redlines"),
        ] {
            assert!(fs::symlink_metadata(&path).is_err(), "{}", path.display());
            assert!(
                report
                    .problems
                    .iter()
                    .any(|problem| problem.contains(&format!(
                        "({}) wasn’t put back: Restore puts back only Redlines’ own link, in its own \
                     places",
                        path.display()
                    ))),
                "{:?}",
                report.problems
            );
        }
        // The entries stay in the folder, as anything that didn't go back does.
        assert_eq!(read_manifest(&folder).unwrap().entries.len(), 4);
        // Only the app's own extension is chosen.
        let choices = preferences.machine.choices();
        assert!(choices.iter().all(|(id, _)| id != "com.example.other"));
        assert!(choices.contains(&("md.redlines.editor.preview".to_owned(), Election::On)));
        read_only(&other, false);
        done_with(&home);
    }

    #[test]
    fn macos_is_asked_only_for_the_apps_own_program() {
        let home = temp_home("bundles");
        let preferences = Kept::default();
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");
        let folder = set_aside(&home).unwrap();
        let shared = home.join("usr/local/bin");
        fs::create_dir_all(&shared).unwrap();
        read_only(&shared, true);
        // Each in the shape of a copy of the app's program, and none the app's own.
        for (case, target) in [
            (
                "no such file",
                home.join("Gone.app/Contents/MacOS/redlines"),
            ),
            ("no Info.plist", bundle(&home, "Bare", None)),
            (
                "another app",
                bundle(&home, "Other", Some("com.example.other")),
            ),
        ] {
            let mut manifest = read_manifest(&folder).unwrap();
            manifest.entries = vec![Entry {
                name: "the command line’s link".to_owned(),
                path: shared.join("redlines"),
                how: How::Link,
                kept_as: None,
                target: Some(target),
            }];
            save_manifest(&folder, &manifest).unwrap();
            let report = setup.restore("2026-12-20 11.00.00");
            assert_eq!(
                *preferences.machine.asked.borrow(),
                Vec::<String>::new(),
                "{case}"
            );
            assert!(
                fs::symlink_metadata(shared.join("redlines")).is_err(),
                "{case}"
            );
            assert!(
                report.problems[0].starts_with("the command line’s link couldn’t go back"),
                "{case}: {:?}",
                report.problems
            );
        }
        // The app's own, as a real copy of it: asked.
        let own = bundle(&home, "Redlines", Some(IDENTIFIER));
        let mut manifest = read_manifest(&folder).unwrap();
        manifest.entries[0].target = Some(own.clone());
        save_manifest(&folder, &manifest).unwrap();
        let report = setup.restore("2026-12-20 12.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(fs::read_link(shared.join("redlines")).unwrap(), own);
        assert_eq!(preferences.machine.asked.borrow().len(), 1);
        done_with(&home);
    }

    #[test]
    fn a_shared_link_to_another_program_is_never_asked_about() {
        let home = temp_home("admin-other");
        link(
            "/opt/elsewhere/redlines",
            &home.join("usr/local/bin/redlines"),
        );
        let link = home.join("usr/local/bin/redlines");
        read_only(link.parent().unwrap(), true);
        let preferences = Kept::default();
        let report = setup(&home, &preferences).new_install("2026-12-20 10.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(
            fs::read_link(&link).unwrap(),
            Path::new("/opt/elsewhere/redlines")
        );
        assert_eq!(*preferences.machine.asked.borrow(), Vec::<String>::new());
        done_with(&home);
    }

    #[test]
    fn quick_look_choices_pluginkit_cant_say_stay_and_the_rest_is_done() {
        let home = temp_home("pluginkit");
        a_setup(&home);
        let preferences = Kept::with("mine");
        preferences.machine.pluginkit_down.set(true);
        let setup = setup(&home, &preferences);
        let report = setup.new_install("2026-12-20 10.00.00");
        assert_eq!(
            report.problems,
            ["the Quick Look choices stay: pluginkit couldn’t say what they are"]
        );
        assert_eq!(preferences.now(), None);
        assert_eq!(preferences.machine.choices(), persons_choices());
        preferences.machine.pluginkit_down.set(false);
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert_eq!(preferences.machine.choices(), persons_choices());
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_person_who_never_chose_gets_never_chosen_back() {
        let home = temp_home("unset");
        let preferences = Kept::default();
        let setup = setup(&home, &preferences);
        setup.new_install("2026-12-20 10.00.00");
        a_new_install_runs(&home, &preferences, "new");
        // A second new install sets the new install's choices back too.
        let report = setup.new_install("2026-12-20 10.30.00");
        assert!(
            report
                .done
                .contains(&"set aside the new install’s Quick Look choices".to_owned()),
            "{:?}",
            report.done
        );
        a_new_install_runs(&home, &preferences, "newer");
        let report = setup.restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, Vec::<String>::new());
        assert!(
            preferences
                .machine
                .choices()
                .iter()
                .all(|(_, e)| *e == Election::Unset)
        );
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn links_that_arent_the_apps_stay() {
        let home = temp_home("links");
        link("/opt/elsewhere/redlines", &home.join(".local/bin/redlines"));
        let preferences = Kept::default();
        setup(&home, &preferences).new_install("2026-12-20 10.00.00");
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
        let preferences = Kept::with("mine");
        let report = setup(&home, &preferences).restore("2026-12-20 11.00.00");
        assert_eq!(report.problems, ["there is no setup set aside"]);
        assert_eq!(tree(&home), before);
        assert_eq!(preferences.now().as_deref(), Some("mine"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_next_start_takes_its_step_once_and_only_while_it_is_fresh() {
        let home = temp_home("pending");
        let preferences = Kept::default();
        let setup = setup(&home, &preferences);
        assert_eq!(setup.take(1000), None);
        setup.ask(Step::Restore, 42, 1000).unwrap();
        assert_eq!(
            setup.take(1010),
            Some(Pending {
                step: Step::Restore,
                pid: 42,
                at: 1000
            })
        );
        assert_eq!(setup.take(1010), None);
        setup.ask(Step::NewInstall, 42, 1000).unwrap();
        assert_eq!(
            setup.take(1000 + PENDING_LASTS + 1),
            None,
            "a stale one is dropped"
        );
        assert!(!root(&home).join(PENDING).exists());
        write(&root(&home).join(PENDING), "new-install");
        assert_eq!(
            setup.take(1000),
            None,
            "one from before has no process and time"
        );
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_release_build_does_neither() {
        assert!(allowed(false).is_err());
        assert!(allowed(true).is_ok());
    }

    #[test]
    fn the_new_process_waits_for_none_that_has_ended() {
        assert!(!running(u32::MAX));
        assert!(running(std::process::id()));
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
