//! File › Render with Quarto… (#1605): the window's Quarto document (`.qmd`, `.Rmd`) rendered with
//! `quarto render`, as it reads now: a clean copy of its text with every pending change accepted
//! (the page makes it; never the file with its marks), written beside the document so that its
//! includes, bibliography and pictures are found as they are for the document, rendered to HTML or
//! PDF, and the result named after the document and opened with the app that opens such files.
//! What Quarto says when it fails goes back to the page, for a sheet: its last lines, with the rest
//! in a log that Reveal Log shows.
//!
//! No file of the person's is replaced unless they said so. Where the result's name (`notes.html`) is
//! taken the page asks, and the answer is Replace or Keep Both (`notes 2.html`); with any other
//! answer the name is never replaced, whatever happens between the question and the end of the
//! render (`put_result`). Quarto and everything it starts run in a process group of their own, which
//! Cancel, and a render that takes too long, stop whole.
//!
//! Quarto is looked for where its installers put it and on the `PATH` (`find_quarto`); nothing here
//! installs it. A program started from Finder has not the shell's `PATH`, and Quarto finds R, Python
//! and LaTeX by it, so the render runs with the login shell's (`environment_for`).

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read, Write};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_fs::FsExt;

use crate::file_scope;
use crate::files::{check_own_file, rename_without_replacing};
use crate::windows::Windows;

/// How long a render may take: a PDF through LaTeX, or a document whose code runs, is slow.
const RENDER_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// How much of what Quarto said goes in a sheet: its last lines, where the error is, and no more
/// than a sheet reads well. All of it is in the log (`save_log`).
const SHEET_LINES: usize = 12;
const SHEET_BYTES: usize = 1200;

/// The most of what Quarto said that goes in the log: its end.
const LOG_KEPT: usize = 1 << 20;

/// The log of the last render that failed, in the app's log folder, which Reveal Log shows.
const LOG_NAME: &str = "quarto-render.log";

/// What every file of a render's own has in its name, before the id of the program that made it:
/// `notes.redlines-render-123.qmd`.
const MARK: &str = ".redlines-render-";

/// How many names a result may try (`notes 2.html` to `notes 999.html`) before giving up.
const MOST_NAMES: u32 = 999;

/// The formats the person may ask for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Format {
    Html,
    Pdf,
}

impl Format {
    fn parse(word: &str) -> Option<Self> {
        match word {
            "html" => Some(Self::Html),
            "pdf" => Some(Self::Pdf),
            _ => None,
        }
    }

    /// The format's name for `--to`, and the extension of the file it makes.
    fn name(self) -> &'static str {
        match self {
            Self::Html => "html",
            Self::Pdf => "pdf",
        }
    }
}

/// What to do where the result's name is taken, as the person said: only `Replace` replaces.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum IfTaken {
    /// Put the result under the next name that is free (`notes 2.html`).
    KeepBoth,
    /// Replace the file.
    Replace,
}

/// What the page gets back.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Rendered {
    /// The file written, named after the document; none where Quarto failed or was stopped.
    path: Option<String>,
    /// What Quarto said, its last lines, with no color codes: for a sheet.
    log: String,
    /// The person stopped the render.
    cancelled: bool,
    /// Quarto said more than `log` has: the rest is in the log file (`save_log`).
    more: bool,
    /// All that Quarto said, for the log file.
    #[serde(skip)]
    full: String,
}

/// The places Quarto's installers put it: its own folder in Applications, the folder its Homebrew
/// cask and its installer link into, and the person's own.
fn known_places() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut places = vec![
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/Applications/quarto/bin"),
    ];
    if let Some(home) = home {
        places.push(home.join(".local/bin"));
        places.push(home.join("Applications/quarto/bin"));
    }
    places
}

/// Whether `path` is a file that can be run.
fn is_program(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

/// The folders of a `PATH` that are somewhere: an empty entry means the working folder, and so does
/// a relative one, where a file called `quarto` is no one's Quarto.
fn folders_of(path: &OsStr) -> impl Iterator<Item = PathBuf> {
    std::env::split_paths(path).filter(|folder| folder.is_absolute())
}

/// `quarto` in `places`, then in the folders of `path`: the first that is a program.
fn find_in(places: &[PathBuf], path: Option<&OsStr>) -> Option<PathBuf> {
    let on_path = path.into_iter().flat_map(folders_of);
    places
        .iter()
        .filter(|folder| folder.is_absolute())
        .cloned()
        .chain(on_path)
        .map(|folder| folder.join("quarto"))
        .find(|candidate| is_program(candidate))
}

/// Where Quarto is on this machine, if it is where the app looks.
fn find_quarto() -> Option<PathBuf> {
    find_in(&known_places(), std::env::var_os("PATH").as_deref())
}

/// Whether Quarto is installed where the app looks: File › Render with Quarto… follows it. It looks
/// at files and asks no shell, so the page may ask each time its window comes to the front.
#[tauri::command(async)]
pub fn quarto_found() -> bool {
    find_quarto().is_some()
}

/// The environment to run Quarto with: the app's, with the login shell's `PATH`.
#[cfg(unix)]
fn environment_for(quarto: &Path) -> Vec<(OsString, OsString)> {
    let programs = crate::agents::Programs::for_this_machine();
    // Asking for a program makes the login shell's `PATH` known, once.
    let _ = programs.on_login_path("quarto");
    programs.environment_for(quarto)
}

#[cfg(not(unix))]
fn environment_for(_quarto: &Path) -> Vec<(OsString, OsString)> {
    std::env::vars_os().collect()
}

/// `text` without the color codes a terminal would draw (`ESC [ … letter`).
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The last `limit` bytes of `text`, cut at a character, with a mark where it was cut.
fn tail(text: &str, limit: usize) -> String {
    let text = text.trim_end();
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut from = text.len() - limit;
    while !text.is_char_boundary(from) {
        from += 1;
    }
    format!("…{}", &text[from..])
}

/// The part of `said` that a sheet shows: its last lines, cut to a length that a sheet reads well,
/// and whether anything was left out.
fn for_sheet(said: &str) -> (String, bool) {
    let lines: Vec<&str> = said.trim_end().lines().collect();
    let from = lines.len().saturating_sub(SHEET_LINES);
    let last = lines[from..].join("\n");
    let shown = tail(&last, SHEET_BYTES);
    let more = from > 0 || shown != last;
    (shown, more)
}

/// Writes `full`, its last `kept` bytes, to the log file `file`, in place of the last one.
fn save_log(file: &Path, full: &str, kept: usize) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::write(file, tail(full, kept))
}

/// The log file, in the app's log folder, which Reveal Log shows.
fn log_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_log_dir()
        .map_err(|error| error.to_string())?;
    Ok(folder.join(LOG_NAME))
}

/// Reads `stream` to its end into `into`, as it comes.
fn collect(
    mut stream: impl Read + Send + 'static,
    into: Arc<Mutex<Vec<u8>>>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut chunk = [0_u8; 4096];
        while let Ok(n) = stream.read(&mut chunk) {
            if n == 0 {
                break;
            }
            into.lock()
                .unwrap_or_else(PoisonError::into_inner)
                .extend_from_slice(&chunk[..n]);
        }
    })
}

/// How a run ended.
#[derive(Debug)]
enum Ended {
    Exited(ExitStatus),
    /// It took longer than it may, and was stopped.
    TimedOut,
    /// The person stopped it.
    Cancelled,
}

/// Stops `child` and everything it started: a run leads a process group of its own
/// (`run_captured`), which is all stopped, before the child is collected, so that no other process
/// can have its id.
fn stop_all(child: &mut Child) {
    #[cfg(unix)]
    if let Ok(group) = libc::pid_t::try_from(child.id()) {
        // SAFETY: `group` is the group `run_captured` made for `child`, which has not been collected,
        // so that its id is no one else's; the call has no memory effects.
        unsafe { libc::killpg(group, libc::SIGKILL) };
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Runs `command` in a process group of its own, with its output, both streams in the order they
/// come, kept. It is stopped, with all it started, when it takes longer than `timeout` or `cancel`
/// is set; what it said so far is kept too.
fn run_captured(
    command: &mut Command,
    timeout: Duration,
    cancel: &AtomicBool,
) -> io::Result<(Ended, String)> {
    // The program leads a group, so that stopping it stops deno, pandoc and LaTeX as well.
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let said = Arc::new(Mutex::new(Vec::new()));
    let readers: Vec<_> = [
        child
            .stdout
            .take()
            .map(|stream| collect(stream, Arc::clone(&said))),
        child
            .stderr
            .take()
            .map(|stream| collect(stream, Arc::clone(&said))),
    ]
    .into_iter()
    .flatten()
    .collect();
    let deadline = Instant::now() + timeout;
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ended::Exited(status),
            Ok(None) => {}
            Err(error) => {
                stop_all(&mut child);
                return Err(error);
            }
        }
        let stop = if cancel.load(Ordering::SeqCst) {
            Some(Ended::Cancelled)
        } else if Instant::now() >= deadline {
            Some(Ended::TimedOut)
        } else {
            None
        };
        if let Some(stop) = stop {
            stop_all(&mut child);
            break stop;
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    // The streams end with the program, unless something it started holds them: wait a moment.
    let grace = Instant::now() + Duration::from_secs(2);
    for reader in readers {
        while !reader.is_finished() && Instant::now() < grace {
            std::thread::sleep(Duration::from_millis(5));
        }
        if reader.is_finished() {
            let _ = reader.join();
        }
    }
    let text =
        String::from_utf8_lossy(&said.lock().unwrap_or_else(PoisonError::into_inner)).into_owned();
    Ok((ended, text))
}

/// The file Quarto says it wrote: the last "Output created: …" line, as a path from `folder`.
fn created(log: &str, folder: &Path) -> Option<PathBuf> {
    let line = log
        .lines()
        .rev()
        .find_map(|line| line.trim().strip_prefix("Output created:"))?;
    let path = Path::new(line.trim());
    Some(if path.is_absolute() {
        path.to_path_buf()
    } else {
        folder.join(path)
    })
}

/// Whether anything is at `path`, a link, even one that leads nowhere, included.
fn is_taken(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// The name of a result: `notes.html`, then `notes 2.html`, `notes 3.html`, …
fn result_name(stem: &str, extension: &str, number: u32) -> String {
    if number <= 1 {
        format!("{stem}.{extension}")
    } else {
        format!("{stem} {number}.{extension}")
    }
}

/// Removes what is at `path`: a file or a link, or a folder with what is in it. A link is never
/// followed.
fn remove(path: &Path) {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => {
            let _ = fs::remove_dir_all(path);
        }
        Ok(_) => {
            let _ = fs::remove_file(path);
        }
        Err(_) => {}
    }
}

/// What a render of its own leaves beside the document, all named after its copy: the copy, the
/// folder of an HTML page's files, and what LaTeX and R write (`<copy>.tex`, `<copy>.log`,
/// `<copy>_cache`).
fn remove_leftovers(folder: &Path, copy_stem: &str) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let ours = name
            .to_str()
            .and_then(|name| name.strip_prefix(copy_stem))
            .is_some_and(|rest| rest.starts_with('.') || rest.starts_with('_'));
        if ours {
            remove(&entry.path());
        }
    }
}

/// The id of the program that made a file of a render's own, from its name
/// (`notes.redlines-render-123.qmd`, `notes.redlines-render-123_files`).
fn leftover_pid(name: &str) -> Option<u32> {
    let after = &name[name.find(MARK)? + MARK.len()..];
    let digits = after.bytes().take_while(u8::is_ascii_digit).count();
    let (pid, rest) = after.split_at(digits);
    if !(rest.starts_with('.') || rest.starts_with('_')) {
        return None;
    }
    pid.parse().ok()
}

/// Whether the program `pid` is running.
#[cfg(unix)]
fn process_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else {
        return false;
    };
    // SAFETY: signal 0 sends nothing; it only asks whether the process exists.
    let result = unsafe { libc::kill(pid, 0) };
    result == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// Not asked off Unix, where every program is taken to be running: nothing is swept.
#[cfg(not(unix))]
fn process_alive(_pid: u32) -> bool {
    true
}

/// Takes away what a render left beside the documents of `folder` when the program that made it
/// ended before it could (a crash, a force quit): any file of a render's own whose program is no
/// longer running. This program's own, and any that is running, are left.
fn sweep(folder: &Path, alive: impl Fn(u32) -> bool) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    let own = std::process::id();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(leftover_pid) else {
            continue;
        };
        if pid != own && !alive(pid) {
            remove(&entry.path());
        }
    }
}

/// Moves `from` to `to`, which no file may have: `AlreadyExists` where one has, with the system
/// itself refusing (`rename_without_replacing`). A volume that can't refuse, a share perhaps, is
/// looked at first.
fn put_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    match rename_without_replacing(from, to) {
        Err(error) if error.kind() == io::ErrorKind::Unsupported => {
            if is_taken(to) {
                Err(io::ErrorKind::AlreadyExists.into())
            } else {
                fs::rename(from, to)
            }
        }
        other => other,
    }
}

/// Moves `made`, what Quarto wrote, to the result's name in `folder`. A file is replaced only for
/// `IfTaken::Replace`; for `KeepBoth` the name is the first of `notes.html`, `notes 2.html`, … that
/// no file has, taken as it is renamed, so that nothing can take it in between.
fn put_result(
    made: &Path,
    folder: &Path,
    stem: &str,
    extension: &str,
    if_taken: IfTaken,
) -> Result<PathBuf, String> {
    let refused = |target: &Path, error: io::Error| {
        format!("Couldn’t put the result at {}: {error}", target.display())
    };
    if if_taken == IfTaken::Replace {
        let target = folder.join(result_name(stem, extension, 1));
        fs::rename(made, &target).map_err(|error| refused(&target, error))?;
        return Ok(target);
    }
    for number in 1..=MOST_NAMES {
        let target = folder.join(result_name(stem, extension, number));
        match put_without_replacing(made, &target) {
            Ok(()) => return Ok(target),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(refused(&target, error)),
        }
    }
    Err(format!(
        "There are too many files named like {}.",
        result_name(stem, extension, 1)
    ))
}

/// What a render is asked to do.
struct Job<'a> {
    quarto: &'a Path,
    environment: &'a [(OsString, OsString)],
    /// The document: its folder is where the copy and the result go.
    document: &'a Path,
    /// The document's clean text.
    text: &'a str,
    format: Format,
    if_taken: IfTaken,
    timeout: Duration,
    /// Set to stop the render.
    cancel: &'a AtomicBool,
}

/// Renders `job.text`, the clean text of the Quarto document `job.document`, with Quarto: written
/// beside the document under a name of its own, rendered there with its folder as the working
/// folder, the result moved to the document's name (`notes.qmd` to `notes.html`), as Quarto would
/// have named it, and everything of the render's own taken away again. Without a result, what Quarto
/// said.
fn render(job: &Job) -> Result<Rendered, String> {
    let folder = job.document.parent().ok_or("the document has no folder")?;
    let stem = job
        .document
        .file_stem()
        .and_then(OsStr::to_str)
        .ok_or("the document has no name")?;
    let extension = job
        .document
        .extension()
        .and_then(OsStr::to_str)
        .ok_or("the document has no extension")?;
    // What an earlier render left, if its program ended before it could take it away.
    sweep(folder, process_alive);
    // A name of its own, so that no file of the person's is touched, and never the same twice.
    let copy_stem = format!("{stem}{MARK}{}", std::process::id());
    let copy = folder.join(format!("{copy_stem}.{extension}"));
    let written = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&copy)
        .and_then(|mut file| file.write_all(job.text.as_bytes()));
    if let Err(error) = written {
        remove_leftovers(folder, &copy_stem);
        return Err(format!("Couldn’t write the copy to render: {error}"));
    }
    let outcome = render_copy(job, folder, &copy, stem);
    remove_leftovers(folder, &copy_stem);
    outcome
}

fn render_copy(job: &Job, folder: &Path, copy: &Path, stem: &str) -> Result<Rendered, String> {
    let mut command = Command::new(job.quarto);
    command
        .current_dir(folder)
        .env_clear()
        .envs(job.environment.iter().map(|(name, value)| (name, value)))
        .arg("render")
        // With `./`, so that a name that starts with a dash is a file and not an option.
        .arg(Path::new(".").join(copy.file_name().ok_or("the copy has no name")?))
        .args(["--to", job.format.name()]);
    // One file for the page, so that moving it to the document's name moves all of it.
    if job.format == Format::Html {
        command.args(["-M", "embed-resources:true"]);
    }
    let (ended, said) = run_captured(&mut command, job.timeout, job.cancel)
        .map_err(|error| format!("Couldn’t start Quarto: {error}"))?;
    let said = plain(&said);
    let (log, more) = for_sheet(&said);
    let failed = |log: String| Rendered {
        path: None,
        log,
        cancelled: false,
        more,
        full: said.clone(),
    };
    let status = match ended {
        Ended::Cancelled => {
            return Ok(Rendered {
                path: None,
                log: String::new(),
                cancelled: true,
                more: false,
                full: String::new(),
            });
        }
        Ended::TimedOut => {
            let minutes = job.timeout.as_secs() / 60;
            return Ok(failed(format!(
                "Quarto took longer than {minutes} minutes and was stopped.\n\n{log}"
            )));
        }
        Ended::Exited(status) => status,
    };
    if !status.success() {
        return Ok(failed(log));
    }
    let made = created(&said, folder)
        .filter(|path| path.is_file())
        .or_else(|| Some(copy.with_extension(job.format.name())).filter(|path| path.is_file()));
    let Some(made) = made else {
        return Ok(failed(format!(
            "Quarto finished, but no file was made.\n\n{log}"
        )));
    };
    let target = put_result(&made, folder, stem, job.format.name(), job.if_taken)?;
    Ok(Rendered {
        path: target.to_str().map(str::to_owned),
        log,
        cancelled: false,
        more: false,
        full: String::new(),
    })
}

/// Opens the result with the app that opens such files.
fn open_result(path: &Path) {
    #[cfg(target_os = "macos")]
    let mut command = Command::new("open");
    #[cfg(not(target_os = "macos"))]
    let mut command = Command::new("xdg-open");
    let _ = command.arg(path).status();
}

/// The renders under way, by the label of the window that asked: each with the flag that stops it.
fn running() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    RUNNING.get_or_init(Mutex::default)
}

/// A render under way in a window, until it is dropped: a window renders one document at a time.
struct Running {
    label: String,
    stop: Arc<AtomicBool>,
}

impl Running {
    fn start(label: &str) -> Result<Self, String> {
        let mut all = running().lock().unwrap_or_else(PoisonError::into_inner);
        if all.contains_key(label) {
            return Err("Quarto is rendering this window’s document already.".to_owned());
        }
        let stop = Arc::new(AtomicBool::new(false));
        all.insert(label.to_owned(), Arc::clone(&stop));
        Ok(Self {
            label: label.to_owned(),
            stop,
        })
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        running()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.label);
    }
}

/// Stops the render under way in the window `label`, if there is one.
fn stop_render(label: &str) -> bool {
    let all = running().lock().unwrap_or_else(PoisonError::into_inner);
    all.get(label).is_some_and(|stop| {
        stop.store(true, Ordering::SeqCst);
        true
    })
}

/// The window's own document `path`, if it is a Quarto one (`.qmd`, `.Rmd`): the page names no other
/// file to put one beside, or to run Quarto on. As File › Rename… has it.
fn own_quarto_document<'a>(
    app: &AppHandle,
    window: &WebviewWindow,
    path: &'a str,
) -> Result<&'a Path, String> {
    let document = Path::new(path);
    let scope = app.fs_scope();
    let windows = app.state::<Windows>();
    check_own_file(&windows, window.label(), document, true, |path| {
        file_scope::allowed(&scope, path)
    })?;
    let quarto_document = document
        .extension()
        .and_then(OsStr::to_str)
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("qmd") || extension.eq_ignore_ascii_case("rmd")
        });
    if !quarto_document {
        return Err("Quarto renders a .qmd or .Rmd document.".to_owned());
    }
    Ok(document)
}

/// Whether the file that rendering the window's own document as `format` would make, beside it
/// (`notes.html`), is taken: its name when it is, so that the page can ask what to do. The page
/// learns this of the one name the app gives the result, and of no other file.
#[tauri::command(async)]
pub fn quarto_result_taken(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    format: String,
) -> Result<Option<String>, String> {
    let format = Format::parse(&format).ok_or("Quarto is asked for HTML or PDF here.")?;
    let document = own_quarto_document(&app, &window, &path)?;
    let folder = document.parent().ok_or("the document has no folder")?;
    let stem = document
        .file_stem()
        .and_then(OsStr::to_str)
        .ok_or("the document has no name")?;
    let name = result_name(stem, format.name(), 1);
    Ok(is_taken(&folder.join(&name)).then_some(name))
}

/// File › Render with Quarto… (#1605): renders the window's own document, which the page gives as
/// the clean text it has now, to `format` (`html` or `pdf`), beside the document and named after it
/// (`notes.html`), and opens the result. Where that name is taken a file is replaced only if
/// `replace` says so, which the person has been asked; otherwise the result goes under the next
/// free name (`notes 2.html`). A render that fails gives back what Quarto said instead of a file; one
/// the person stopped (`cancel_quarto_render`) says so.
///
/// Only the window's own `.qmd` or `.Rmd` file, as File › Rename… has it, and one render at a time in
/// a window.
#[tauri::command(async)]
pub fn render_with_quarto(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    text: String,
    format: String,
    replace: bool,
) -> Result<Rendered, String> {
    let format = Format::parse(&format).ok_or("Quarto is asked for HTML or PDF here.")?;
    let document = own_quarto_document(&app, &window, &path)?;
    let quarto = find_quarto().ok_or("Quarto isn’t installed where Redlines looks for it.")?;
    let environment = environment_for(&quarto);
    let running = Running::start(window.label())?;
    let mut rendered = render(&Job {
        quarto: &quarto,
        environment: &environment,
        document,
        text: &text,
        format,
        if_taken: if replace {
            IfTaken::Replace
        } else {
            IfTaken::KeepBoth
        },
        timeout: RENDER_TIMEOUT,
        cancel: &running.stop,
    })?;
    // What the sheet doesn't show is in the log, which Reveal Log shows: if it can't be written,
    // the sheet doesn't offer it.
    if rendered.more
        && log_file(&app)
            .and_then(|file| save_log(&file, &rendered.full, LOG_KEPT).map_err(|e| e.to_string()))
            .is_err()
    {
        rendered.more = false;
    }
    if let Some(made) = &rendered.path {
        open_result(Path::new(made));
    }
    Ok(rendered)
}

/// Stops the render that this window's File › Render with Quarto… has under way, with Quarto and
/// all it started: its Cancel. Whether there was one. A window can stop its own render and no other.
#[tauri::command(async)]
pub fn cancel_quarto_render(window: WebviewWindow) -> bool {
    stop_render(window.label())
}

/// Shows the log of the last render that failed in the file manager, selected: what Quarto said
/// beyond the sheet's last lines. It names no file the page gave.
#[tauri::command(async)]
pub fn quarto_log_reveal(app: AppHandle) -> Result<(), String> {
    let log = log_file(&app)?;
    if !log.is_file() {
        return Err("There is no log of a render.".to_owned());
    }
    crate::files::reveal(&log).map_err(|_| "Couldn’t show the log.".to_owned())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::atomic::AtomicUsize;

    /// A new empty folder for one test.
    fn folder() -> PathBuf {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let folder = std::env::temp_dir().join(format!(
            "redlines-quarto-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// A program at `path` with `script` as its text.
    fn program(path: &Path, script: &str) -> PathBuf {
        fs::write(path, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        path.to_path_buf()
    }

    fn environment() -> Vec<(OsString, OsString)> {
        vec![(OsString::from("PATH"), OsString::from("/usr/bin:/bin"))]
    }

    /// A render that may take half a minute, and that nothing stops.
    fn run(
        quarto: &Path,
        document: &Path,
        text: &str,
        format: Format,
        if_taken: IfTaken,
    ) -> Rendered {
        run_for(
            quarto,
            document,
            text,
            format,
            if_taken,
            Duration::from_secs(30),
            &AtomicBool::new(false),
        )
    }

    fn run_for(
        quarto: &Path,
        document: &Path,
        text: &str,
        format: Format,
        if_taken: IfTaken,
        timeout: Duration,
        cancel: &AtomicBool,
    ) -> Rendered {
        render(&Job {
            quarto,
            environment: &environment(),
            document,
            text,
            format,
            if_taken,
            timeout,
            cancel,
        })
        .unwrap()
    }

    fn read(path: impl AsRef<Path>) -> String {
        fs::read_to_string(path).unwrap()
    }

    /// The names in `dir` that have `part` in them.
    fn named(dir: &Path, part: &str) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(part))
            .collect();
        names.sort();
        names
    }

    /// A Quarto that keeps what it was asked and given, and writes the page a render writes.
    const WORKS: &str = "echo \"$@\" > asked.txt; cp \"$2\" given.txt; \
        stem=\"${2%.*}\"; echo '<html></html>' > \"$stem.html\"; \
        printf '\\033[1mstarting\\033[0m\\nOutput created: %s.html\\n' \"$stem\" >&2";

    /// A Quarto that makes a PDF.
    const MAKES_A_PDF: &str = "echo \"$@\" > asked.txt; stem=\"${2%.*}\"; echo pdf > \"$stem.pdf\"; \
        echo \"Output created: $stem.pdf\" >&2";

    #[test]
    fn renders_a_clean_copy_beside_the_document_and_names_the_result_after_it() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), WORKS);
        let document = dir.join("notes.qmd");
        fs::write(&document, "Marked <!--ins k3x9-->text<!--/k3x9-->.\n").unwrap();
        let rendered = run(
            &quarto,
            &document,
            "Clean text.\n",
            Format::Html,
            IfTaken::KeepBoth,
        );
        // The page for the document: named after it, and it is there.
        assert_eq!(rendered.path.as_deref(), dir.join("notes.html").to_str());
        assert!(dir.join("notes.html").is_file());
        // Quarto was given the clean text, as a copy of its own beside the document, never the file.
        assert_eq!(read(dir.join("given.txt")), "Clean text.\n");
        let asked = read(dir.join("asked.txt"));
        assert!(
            asked.starts_with("render ./notes.redlines-render-"),
            "{asked}"
        );
        assert!(
            asked.contains(".qmd --to html -M embed-resources:true"),
            "{asked}"
        );
        assert!(!asked.contains("notes.qmd"));
        // The copy is gone, the document is as it was, and the log has no color codes.
        assert_eq!(named(&dir, "redlines-render"), Vec::<String>::new());
        assert_eq!(read(&document), "Marked <!--ins k3x9-->text<!--/k3x9-->.\n");
        assert!(rendered.log.contains("starting") && !rendered.log.contains('\u{1b}'));
        assert!(!rendered.cancelled && !rendered.more);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_that_starts_with_a_dash_is_given_to_quarto_as_a_file_and_not_an_option() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), WORKS);
        let document = dir.join("-x.qmd");
        fs::write(&document, "x").unwrap();
        let rendered = run(&quarto, &document, "T", Format::Html, IfTaken::KeepBoth);
        assert_eq!(rendered.path.as_deref(), dir.join("-x.html").to_str());
        let asked = read(dir.join("asked.txt"));
        assert!(asked.starts_with("render ./-x.redlines-render-"), "{asked}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn asks_for_a_pdf_with_no_override_and_a_free_name_is_the_documents() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), MAKES_A_PDF);
        let document = dir.join("notes.Rmd");
        fs::write(&document, "x").unwrap();
        let rendered = run(&quarto, &document, "Text", Format::Pdf, IfTaken::KeepBoth);
        assert_eq!(rendered.path.as_deref(), dir.join("notes.pdf").to_str());
        assert_eq!(read(dir.join("notes.pdf")), "pdf\n");
        let asked = read(dir.join("asked.txt"));
        assert!(
            asked.contains(".Rmd --to pdf") && !asked.contains("embed-resources"),
            "{asked}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_that_is_taken_is_never_replaced_unless_the_person_said_so() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), MAKES_A_PDF);
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        fs::write(dir.join("notes.pdf"), "one the person was sent").unwrap();
        // Keep Both: the next name, and the person's file as it was.
        let kept = run(&quarto, &document, "T", Format::Pdf, IfTaken::KeepBoth);
        assert_eq!(kept.path.as_deref(), dir.join("notes 2.pdf").to_str());
        assert_eq!(read(dir.join("notes.pdf")), "one the person was sent");
        assert_eq!(read(dir.join("notes 2.pdf")), "pdf\n");
        // Again: the next free name after that, and none of the others touched.
        fs::write(dir.join("notes 2.pdf"), "an earlier render").unwrap();
        let again = run(&quarto, &document, "T", Format::Pdf, IfTaken::KeepBoth);
        assert_eq!(again.path.as_deref(), dir.join("notes 3.pdf").to_str());
        assert_eq!(read(dir.join("notes.pdf")), "one the person was sent");
        assert_eq!(read(dir.join("notes 2.pdf")), "an earlier render");
        assert_eq!(read(dir.join("notes 3.pdf")), "pdf\n");
        // What was made under Quarto's own name is not left behind.
        assert_eq!(named(&dir, "redlines-render"), Vec::<String>::new());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_that_is_taken_by_a_link_or_a_folder_is_not_replaced_either() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), MAKES_A_PDF);
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        // A link that leads nowhere, and a folder: both are names that are taken.
        std::os::unix::fs::symlink(dir.join("nowhere"), dir.join("notes.pdf")).unwrap();
        fs::create_dir(dir.join("notes 2.pdf")).unwrap();
        let rendered = run(&quarto, &document, "T", Format::Pdf, IfTaken::KeepBoth);
        assert_eq!(rendered.path.as_deref(), dir.join("notes 3.pdf").to_str());
        assert!(
            fs::symlink_metadata(dir.join("notes.pdf"))
                .unwrap()
                .is_symlink()
        );
        assert!(dir.join("notes 2.pdf").is_dir());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_that_is_taken_is_replaced_when_the_person_said_replace() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), MAKES_A_PDF);
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        fs::write(dir.join("notes.pdf"), "an earlier one").unwrap();
        let rendered = run(&quarto, &document, "T", Format::Pdf, IfTaken::Replace);
        assert_eq!(rendered.path.as_deref(), dir.join("notes.pdf").to_str());
        assert_eq!(read(dir.join("notes.pdf")), "pdf\n");
        assert!(!dir.join("notes 2.pdf").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_the_result_after_the_document_and_numbers_the_ones_kept_beside_it() {
        assert_eq!(result_name("notes", "html", 1), "notes.html");
        assert_eq!(result_name("notes", "html", 2), "notes 2.html");
        assert_eq!(result_name("my notes", "pdf", 10), "my notes 10.pdf");
        let dir = folder();
        assert!(!is_taken(&dir.join("notes.html")));
        fs::write(dir.join("notes.html"), "").unwrap();
        assert!(is_taken(&dir.join("notes.html")));
        // A link to nothing is a name that is taken.
        std::os::unix::fs::symlink(dir.join("nowhere"), dir.join("link.html")).unwrap();
        assert!(is_taken(&dir.join("link.html")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_render_gives_back_what_quarto_said_and_leaves_nothing() {
        let dir = folder();
        // It writes what LaTeX writes beside the copy before it fails.
        let quarto = program(
            &dir.join("quarto"),
            "stem=\"${2%.*}\"; echo x > \"$stem.tex\"; echo x > \"$stem.log\"; mkdir \"${stem}_files\"; \
             echo 'compiling' ; echo '\\033[31mERROR\\033[0m: no LaTeX found' >&2; exit 1",
        );
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let rendered = run(&quarto, &document, "Text", Format::Pdf, IfTaken::KeepBoth);
        assert_eq!(rendered.path, None);
        assert!(
            rendered.log.contains("ERROR: no LaTeX found"),
            "{}",
            rendered.log
        );
        assert!(rendered.full.contains("compiling"));
        // Short enough for the sheet: nothing more to show.
        assert!(!rendered.more && !rendered.cancelled);
        assert!(!dir.join("notes.pdf").exists());
        let names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(
            names.len(),
            2,
            "only the program and the document: {names:?}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failure_with_a_long_log_gives_a_sheet_its_last_lines_and_says_there_is_more() {
        let dir = folder();
        // All of it on one stream, so that its order is the order it was written in.
        let quarto = program(
            &dir.join("quarto"),
            "i=1; while [ $i -le 60 ]; do echo \"line $i\" >&2; i=$((i+1)); done; echo 'ERROR: it broke' >&2; exit 1",
        );
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let rendered = run(&quarto, &document, "T", Format::Pdf, IfTaken::KeepBoth);
        assert!(rendered.more);
        assert!(
            rendered.log.ends_with("ERROR: it broke"),
            "{}",
            rendered.log
        );
        assert!(
            rendered.log.lines().count() <= SHEET_LINES,
            "{}",
            rendered.log
        );
        assert!(!rendered.log.contains("line 1\n"), "{}", rendered.log);
        // All of it is kept for the log.
        assert!(rendered.full.contains("line 1\n") && rendered.full.contains("line 60"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_sheet_gets_the_last_lines_cut_to_a_length_it_reads_well() {
        // Short: all of it.
        assert_eq!(for_sheet("a\nb\n"), ("a\nb".to_owned(), false));
        assert_eq!(for_sheet(""), (String::new(), false));
        // Many lines: the last ones, with a line of the first dropped.
        let many: String = (1..=40).map(|n| format!("line {n}\n")).collect();
        let (shown, more) = for_sheet(&many);
        assert!(more);
        assert_eq!(shown.lines().count(), SHEET_LINES);
        assert!(
            shown.ends_with("line 40") && shown.starts_with("line 29"),
            "{shown}"
        );
        // One very long line: its end, with a mark where it was cut.
        let long = format!("{}end", "é".repeat(SHEET_BYTES));
        let (shown, more) = for_sheet(&long);
        assert!(more && shown.starts_with('…') && shown.ends_with("end"));
        assert!(shown.len() <= SHEET_BYTES + '…'.len_utf8());
    }

    #[test]
    fn the_log_keeps_the_end_of_what_quarto_said_in_place_of_the_last_one() {
        let dir = folder();
        let file = dir.join("logs").join(LOG_NAME);
        save_log(&file, "the first render's words", 1000).unwrap();
        save_log(&file, &format!("{}the end", "x".repeat(50)), 20).unwrap();
        let kept = read(&file);
        assert!(kept.starts_with('…') && kept.ends_with("the end"), "{kept}");
        assert!(kept.len() <= 20 + '…'.len_utf8());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_render_that_takes_too_long_is_stopped() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), "echo started; sleep 30");
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let began = Instant::now();
        let rendered = run_for(
            &quarto,
            &document,
            "T",
            Format::Html,
            IfTaken::KeepBoth,
            Duration::from_secs(2),
            &AtomicBool::new(false),
        );
        assert!(began.elapsed() < Duration::from_secs(10));
        assert_eq!(rendered.path, None);
        assert!(!rendered.cancelled);
        assert!(
            rendered.log.contains("was stopped") && rendered.log.contains("started"),
            "{}",
            rendered.log
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_render_the_person_stops_ends_at_once_and_leaves_nothing() {
        let dir = folder();
        let quarto = program(
            &dir.join("quarto"),
            "stem=\"${2%.*}\"; echo x > \"$stem.tex\"; echo started; sleep 30",
        );
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let stopper = {
            let cancel = Arc::clone(&cancel);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                cancel.store(true, Ordering::SeqCst);
            })
        };
        let began = Instant::now();
        let rendered = run_for(
            &quarto,
            &document,
            "T",
            Format::Pdf,
            IfTaken::KeepBoth,
            Duration::from_secs(30),
            &cancel,
        );
        stopper.join().unwrap();
        assert!(began.elapsed() < Duration::from_secs(10));
        assert!(rendered.cancelled);
        assert_eq!(rendered.path, None);
        assert!(rendered.log.is_empty() && !rendered.more);
        assert_eq!(named(&dir, "redlines-render"), Vec::<String>::new());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stopping_a_render_stops_what_quarto_started_too() {
        let dir = folder();
        // As Quarto starts deno, pandoc and LaTeX: a program that waits for one it started.
        let quarto = program(&dir.join("quarto"), "sleep 60 &\necho $! > child.pid\nwait");
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let rendered = run_for(
            &quarto,
            &document,
            "T",
            Format::Html,
            IfTaken::KeepBoth,
            Duration::from_secs(2),
            &AtomicBool::new(false),
        );
        assert!(rendered.log.contains("was stopped"), "{}", rendered.log);
        let child: libc::pid_t = read(dir.join("child.pid")).trim().parse().unwrap();
        // Gone, once the system has collected it.
        let gone = (0..300).any(|_| {
            std::thread::sleep(Duration::from_millis(10));
            // SAFETY: signal 0 only asks whether the process exists.
            unsafe { libc::kill(child, 0) != 0 }
        });
        if !gone {
            // SAFETY: the program this test started, which it ends.
            unsafe { libc::kill(child, libc::SIGKILL) };
        }
        assert!(gone, "what Quarto started is still running");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_quarto_in_the_places_and_on_the_path_and_not_a_file_that_cannot_run() {
        let a = folder();
        let b = folder();
        fs::write(a.join("quarto"), "not a program").unwrap();
        assert_eq!(
            find_in(std::slice::from_ref(&a), None),
            None,
            "no execute bit"
        );
        let found = program(&b.join("quarto"), "true");
        assert_eq!(find_in(&[a.clone(), b.clone()], None), Some(found.clone()));
        let path = std::env::join_paths([&a, &b]).unwrap();
        assert_eq!(find_in(&[], Some(path.as_os_str())), Some(found));
        assert_eq!(find_in(&[], None), None);
        let _ = fs::remove_dir_all(&a);
        let _ = fs::remove_dir_all(&b);
    }

    #[test]
    fn looks_only_in_places_that_are_somewhere_never_in_the_working_folder() {
        // An empty entry and a relative one are the working folder, whatever is called quarto there.
        let path = OsStr::new(":.:bin:../x:/usr/bin:");
        assert_eq!(
            folders_of(path).collect::<Vec<_>>(),
            vec![PathBuf::from("/usr/bin")]
        );
        // The same for the places, and the working folder never finds a Quarto.
        assert_eq!(
            find_in(&[PathBuf::new(), PathBuf::from(".")], Some(path)),
            None
        );
    }

    #[test]
    fn keeps_the_end_of_a_long_log_and_takes_the_color_out() {
        assert_eq!(plain("\u{1b}[1;31mERROR\u{1b}[0m: it"), "ERROR: it");
        assert_eq!(tail("short\n", 100), "short");
        let long = format!("{}end", "é".repeat(100));
        let cut = tail(&long, 20);
        assert!(
            cut.starts_with('…') && cut.ends_with("end") && cut.len() <= 24,
            "{cut}"
        );
        assert_eq!(
            created("a\nOutput created: _site/x.html\n", Path::new("/p")),
            Some(PathBuf::from("/p/_site/x.html"))
        );
        assert_eq!(created("nothing", Path::new("/p")), None);
    }

    #[test]
    fn reads_the_program_that_made_a_leftover_from_its_name() {
        assert_eq!(leftover_pid("notes.redlines-render-123.qmd"), Some(123));
        assert_eq!(leftover_pid("notes.redlines-render-123_files"), Some(123));
        assert_eq!(leftover_pid("my.notes.redlines-render-9.tex"), Some(9));
        // Not a render's own: no id, an id that goes on, or no mark.
        assert_eq!(leftover_pid("notes.redlines-render-.qmd"), None);
        assert_eq!(leftover_pid("notes.redlines-render-12x.qmd"), None);
        assert_eq!(leftover_pid("notes.qmd"), None);
        assert_eq!(leftover_pid("redlines-render-5.qmd"), None);
    }

    #[test]
    fn a_render_sweeps_what_one_that_was_cut_short_left_and_nothing_else() {
        let dir = folder();
        // A program that has ended, and one that is running.
        let mut ended = Command::new("true").spawn().unwrap();
        let gone = ended.id();
        ended.wait().unwrap();
        let mut alive = Command::new("sleep").arg("30").spawn().unwrap();
        let own = std::process::id();
        let swept = [
            format!("notes.redlines-render-{gone}.qmd"),
            format!("notes.redlines-render-{gone}.tex"),
        ];
        let kept = [
            format!("notes.redlines-render-{}.qmd", alive.id()),
            format!("notes.redlines-render-{own}.qmd"),
            "notes.qmd".to_owned(),
            "notes.html".to_owned(),
            "notes.redlines-render-12x.qmd".to_owned(),
        ];
        for name in swept.iter().chain(&kept) {
            fs::write(dir.join(name), "x").unwrap();
        }
        let files = dir.join(format!("notes.redlines-render-{gone}_files"));
        fs::create_dir(&files).unwrap();
        fs::write(files.join("a.css"), "x").unwrap();
        sweep(&dir, process_alive);
        alive.kill().unwrap();
        alive.wait().unwrap();
        for name in &swept {
            assert!(!dir.join(name).exists(), "{name} is still there");
        }
        assert!(!files.exists());
        for name in &kept {
            assert!(dir.join(name).exists(), "{name} was taken away");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_window_renders_one_document_at_a_time_and_can_stop_only_its_own_render() {
        let a = Running::start("quarto-test-a").unwrap();
        assert!(Running::start("quarto-test-a").is_err());
        let b = Running::start("quarto-test-b").unwrap();
        assert!(stop_render("quarto-test-a"));
        assert!(a.stop.load(Ordering::SeqCst));
        assert!(!b.stop.load(Ordering::SeqCst));
        assert!(!stop_render("quarto-test-none"));
        drop(a);
        // Its render is over: there is nothing to stop, and the window may start another.
        assert!(!stop_render("quarto-test-a"));
        let again = Running::start("quarto-test-a").unwrap();
        assert!(!again.stop.load(Ordering::SeqCst));
    }
}
