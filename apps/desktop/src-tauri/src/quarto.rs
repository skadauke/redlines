//! File › Render with Quarto… (#1605): the window's Quarto document (`.qmd`, `.Rmd`) rendered with
//! `quarto render`, as it reads now: a clean copy of its text with every pending change accepted
//! (the page makes it; never the file with its marks), written beside the document so that its
//! includes, bibliography and pictures are found as they are for the document, rendered to HTML or
//! PDF, and the result named after the document and opened with the app that opens such files.
//! What Quarto says when it fails goes back to the page, for a sheet.
//!
//! Quarto is looked for where its installers put it and on the `PATH` (`find_quarto`); nothing here
//! installs it. A program started from Finder has not the shell's `PATH`, and Quarto finds R, Python
//! and LaTeX by it, so the render runs with the login shell's (`environment_for`).

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_fs::FsExt;

use crate::file_scope;
use crate::files::check_own_file;
use crate::windows::Windows;

/// How long a render may take: a PDF through LaTeX, or a document whose code runs, is slow.
const RENDER_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// The most of what Quarto said that goes back to the page: its end, where the error is.
const LOG_LIMIT: usize = 6000;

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

/// What the page gets back.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Rendered {
    /// The file written, named after the document; none where Quarto failed.
    path: Option<String>,
    /// What Quarto said, its last part, with no color codes.
    log: String,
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

/// `quarto` in `places`, then in the folders of `path`: the first that is a program.
fn find_in(places: &[PathBuf], path: Option<&OsStr>) -> Option<PathBuf> {
    let on_path = path.into_iter().flat_map(std::env::split_paths);
    places
        .iter()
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

/// Runs `command` with its output, both streams in the order they come, kept; it is stopped when it
/// takes longer than `timeout`, and what it said so far is kept too.
fn run_captured(
    command: &mut Command,
    timeout: Duration,
) -> io::Result<(Option<ExitStatus>, String)> {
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
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break Some(status);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            break None;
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
    Ok((status, text))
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

/// Renders `text`, the clean text of the Quarto document at `document`, with `quarto`: written beside
/// the document under a name of its own, rendered there with `folder` as its working folder, the
/// result moved to the document's name (`notes.qmd` to `notes.html`), as Quarto would have named it,
/// and the copy taken away again. Without a result, what Quarto said.
fn render(
    quarto: &Path,
    environment: &[(OsString, OsString)],
    document: &Path,
    text: &str,
    format: Format,
    timeout: Duration,
) -> Result<Rendered, String> {
    let folder = document.parent().ok_or("the document has no folder")?;
    let stem = document
        .file_stem()
        .and_then(OsStr::to_str)
        .ok_or("the document has no name")?;
    let extension = document
        .extension()
        .and_then(OsStr::to_str)
        .ok_or("the document has no extension")?;
    // A name of its own, so that no file of the person's is touched, and never the same twice.
    let copy_stem = format!("{stem}.redlines-render-{}", std::process::id());
    let copy = folder.join(format!("{copy_stem}.{extension}"));
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&copy)
        .and_then(|mut file| file.write_all(text.as_bytes()))
        .map_err(|error| format!("Couldn’t write the copy to render: {error}"))?;
    let outcome = render_copy(
        quarto,
        environment,
        folder,
        &copy,
        &copy_stem,
        stem,
        format,
        timeout,
    );
    // What a render leaves of the copy: the copy, and the folder of an HTML page's files.
    let _ = fs::remove_file(&copy);
    let _ = fs::remove_dir_all(folder.join(format!("{copy_stem}_files")));
    outcome
}

#[allow(clippy::too_many_arguments)]
fn render_copy(
    quarto: &Path,
    environment: &[(OsString, OsString)],
    folder: &Path,
    copy: &Path,
    copy_stem: &str,
    stem: &str,
    format: Format,
    timeout: Duration,
) -> Result<Rendered, String> {
    let mut command = Command::new(quarto);
    command
        .current_dir(folder)
        .env_clear()
        .envs(environment.iter().map(|(name, value)| (name, value)))
        .arg("render")
        .arg(copy.file_name().ok_or("the copy has no name")?)
        .args(["--to", format.name()]);
    // One file for the page, so that moving it to the document's name moves all of it.
    if format == Format::Html {
        command.args(["-M", "embed-resources:true"]);
    }
    let (status, said) = run_captured(&mut command, timeout)
        .map_err(|error| format!("Couldn’t start Quarto: {error}"))?;
    let log = tail(&plain(&said), LOG_LIMIT);
    let failed = |log: String| Rendered { path: None, log };
    let Some(status) = status else {
        let minutes = timeout.as_secs() / 60;
        return Ok(failed(format!(
            "Quarto took longer than {minutes} minutes and was stopped.\n\n{log}"
        )));
    };
    if !status.success() {
        return Ok(failed(log));
    }
    let made = created(&plain(&said), folder)
        .filter(|path| path.is_file())
        .or_else(|| {
            Some(folder.join(format!("{copy_stem}.{}", format.name())))
                .filter(|path| path.is_file())
        });
    let Some(made) = made else {
        return Ok(failed(format!(
            "Quarto finished, but no file was made.\n\n{log}"
        )));
    };
    let target = folder.join(format!("{stem}.{}", format.name()));
    fs::rename(&made, &target)
        .map_err(|error| format!("Couldn’t put the result at {}: {error}", target.display()))?;
    Ok(Rendered {
        path: target.to_str().map(str::to_owned),
        log,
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

/// File › Render with Quarto… (#1605): renders the window's own document, which the page gives as
/// the clean text it has now, to `format` (`html` or `pdf`), beside the document and named after it,
/// and opens the result. A render that fails gives back what Quarto said instead of a file.
///
/// Only the window's own `.qmd` or `.Rmd` file, as File › Rename… has it: a page names no other path
/// to put a file beside, or to run Quarto on.
#[tauri::command(async)]
pub fn render_with_quarto(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    text: String,
    format: String,
) -> Result<Rendered, String> {
    let format = Format::parse(&format).ok_or("Quarto is asked for HTML or PDF here.")?;
    let document = Path::new(&path);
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
    let quarto = find_quarto().ok_or("Quarto isn’t installed where Redlines looks for it.")?;
    let environment = environment_for(&quarto);
    let rendered = render(
        &quarto,
        &environment,
        document,
        &text,
        format,
        RENDER_TIMEOUT,
    )?;
    if let Some(made) = &rendered.path {
        open_result(Path::new(made));
    }
    Ok(rendered)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::atomic::{AtomicUsize, Ordering};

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

    /// A Quarto that keeps what it was asked and given, and writes the page a render writes.
    const WORKS: &str = "echo \"$@\" > asked.txt; cp \"$2\" given.txt; \
        stem=\"${2%.*}\"; echo '<html></html>' > \"$stem.html\"; \
        printf '\\033[1mstarting\\033[0m\\nOutput created: %s.html\\n' \"$stem\" >&2";

    #[test]
    fn renders_a_clean_copy_beside_the_document_and_names_the_result_after_it() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), WORKS);
        let document = dir.join("notes.qmd");
        fs::write(&document, "Marked <!--ins k3x9-->text<!--/k3x9-->.\n").unwrap();
        let rendered = render(
            &quarto,
            &environment(),
            &document,
            "Clean text.\n",
            Format::Html,
            Duration::from_secs(30),
        )
        .unwrap();
        // The page for the document: named after it, and it is there.
        assert_eq!(rendered.path.as_deref(), dir.join("notes.html").to_str());
        assert!(dir.join("notes.html").is_file());
        // Quarto was given the clean text, as a copy of its own beside the document, never the file.
        assert_eq!(
            fs::read_to_string(dir.join("given.txt")).unwrap(),
            "Clean text.\n"
        );
        let asked = fs::read_to_string(dir.join("asked.txt")).unwrap();
        assert!(
            asked.starts_with("render notes.redlines-render-"),
            "{asked}"
        );
        assert!(
            asked.contains(".qmd --to html -M embed-resources:true"),
            "{asked}"
        );
        assert!(!asked.contains("notes.qmd"));
        // The copy is gone, the document is as it was, and the log has no color codes.
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains("redlines-render"))
            .collect();
        assert!(left.is_empty(), "{left:?}");
        assert_eq!(
            fs::read_to_string(&document).unwrap(),
            "Marked <!--ins k3x9-->text<!--/k3x9-->.\n"
        );
        assert!(rendered.log.contains("starting") && !rendered.log.contains('\u{1b}'));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn asks_for_a_pdf_with_no_override_and_replaces_an_earlier_result() {
        let dir = folder();
        let quarto = program(
            &dir.join("quarto"),
            "echo \"$@\" > asked.txt; stem=\"${2%.*}\"; echo pdf > \"$stem.pdf\"; \
             echo \"Output created: $stem.pdf\" >&2",
        );
        let document = dir.join("notes.Rmd");
        fs::write(&document, "x").unwrap();
        fs::write(dir.join("notes.pdf"), "an earlier one").unwrap();
        let rendered = render(
            &quarto,
            &environment(),
            &document,
            "Text",
            Format::Pdf,
            Duration::from_secs(30),
        )
        .unwrap();
        assert_eq!(rendered.path.as_deref(), dir.join("notes.pdf").to_str());
        assert_eq!(fs::read_to_string(dir.join("notes.pdf")).unwrap(), "pdf\n");
        let asked = fs::read_to_string(dir.join("asked.txt")).unwrap();
        assert!(
            asked.contains(".Rmd --to pdf") && !asked.contains("embed-resources"),
            "{asked}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_render_gives_back_what_quarto_said_and_leaves_nothing() {
        let dir = folder();
        let quarto = program(
            &dir.join("quarto"),
            "echo 'compiling' ; echo '\\033[31mERROR\\033[0m: no LaTeX found' >&2; exit 1",
        );
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let rendered = render(
            &quarto,
            &environment(),
            &document,
            "Text",
            Format::Pdf,
            Duration::from_secs(30),
        )
        .unwrap();
        assert_eq!(rendered.path, None);
        assert!(
            rendered.log.contains("ERROR: no LaTeX found"),
            "{}",
            rendered.log
        );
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
    fn a_render_that_takes_too_long_is_stopped() {
        let dir = folder();
        let quarto = program(&dir.join("quarto"), "echo started; sleep 30");
        let document = dir.join("notes.qmd");
        fs::write(&document, "x").unwrap();
        let began = Instant::now();
        let rendered = render(
            &quarto,
            &environment(),
            &document,
            "T",
            Format::Html,
            Duration::from_millis(300),
        )
        .unwrap();
        assert!(began.elapsed() < Duration::from_secs(10));
        assert_eq!(rendered.path, None);
        assert!(
            rendered.log.contains("was stopped") && rendered.log.contains("started"),
            "{}",
            rendered.log
        );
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
}
