//! The dev log (#1205): a rolling record of what happened, for troubleshooting a Test Drive. It
//! exists in builds that aren't releases (`build.rs` sets `redlines_release` for a release, as it
//! does for the updater), and a release build has no log: its commands write no lines, and the
//! page, told so, draws no Write to Log… command. A release build keeps one thing of it (#1562):
//! the refusal and "Make edit?" entries below, on the Mac, for Report a Problem to offer.
//!
//! The log holds the kinds of event below, one line each, with the time and the window: the page
//! sends messages the app wrote itself, a key's name and never the letter typed, and a hash of the
//! document; and this module cuts every line short, takes the home folder out, and hides anything
//! that looks like a secret.
//!
//! An entry (#1387, #1388) is more than a line: a folder of its own under `entries/`, beside the
//! log, that holds what is needed to see the moment again. A mark (Write to Log…) holds the note,
//! the screenshots, the whole document as it is on screen and the window's state; a refusal and a
//! question ("Make edit?") hold the text around them, with its marks and their ledger entries. The
//! log's line for it names the folder. Only a build that isn't a release has any of it.

use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::crash::{append, cut, iso, now_seconds, scrub};

/// Whether this build keeps the log: every build that is not a release.
pub const ENABLED: bool = cfg!(not(redlines_release));

/// What a line can be about. The page names one; anything else is refused.
pub const KINDS: [&str; 9] = [
    "refusal", "alert", "error", "agent", "slow", "note", "snapshot", "mark", "question",
];

/// The kinds of entry, each a folder of its own (`dev_log_entry`).
pub const ENTRY_KINDS: [&str; 3] = ["mark", "refusal", "question"];

/// The most an entry may hold, all its files together: a few screenshots and a long document.
const ENTRY_MOST: usize = 64 * 1024 * 1024;

/// What a build keeps of the entries: which kinds, how many (the newest), and how many bytes in all
/// (#1562).
pub struct Keeps {
    pub kinds: &'static [&'static str],
    pub most: usize,
    pub bytes: u64,
}

/// A build that isn't a release keeps every kind of entry: the newest 500, 500 MB at most.
pub const KEEPS_ALL: Keeps = Keeps {
    kinds: &ENTRY_KINDS,
    most: ENTRIES_KEPT,
    bytes: ENTRIES_BYTES,
};

/// A release build keeps the refusals and the "Make edit?" questions, and nothing else, on the Mac
/// (#1562): the newest 200, 16 MB at most, which the text around a selection never comes near.
pub const KEEPS_REFUSALS: Keeps = Keeps {
    kinds: &["refusal", "question"],
    most: 200,
    bytes: 16 * 1024 * 1024,
};

/// What this build keeps of the entries.
pub fn keeps() -> &'static Keeps {
    if ENABLED { &KEEPS_ALL } else { &KEEPS_REFUSALS }
}

/// The most entries kept, and the most bytes they hold in all: after each entry, the oldest go
/// until both hold (`prune_entries`).
const ENTRIES_KEPT: usize = 500;
const ENTRIES_BYTES: u64 = 500 * 1024 * 1024;

const LINE_MOST: usize = 400;

/// A line of the log, or none for a kind it doesn't know.
pub fn line(at: u64, window: &str, kind: &str, detail: &str, home: Option<&str>) -> Option<String> {
    if !KINDS.contains(&kind) {
        return None;
    }
    let flat: String = detail
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let text = hide_secrets(&scrub(&cut(&flat, LINE_MOST), home));
    Some(format!("{} {window} {kind}: {text}\n", iso(at)))
}

/// Replaces what looks like a key or a token with `[hidden]`: a word after `Bearer`, a value after
/// `key=`, `token=`, `secret=` or `password=`, and any long run of letters, digits and `-_+/=.`
/// that has a digit and a letter in it (an API key). A hash of the document, 12 hexadecimal
/// digits, is shorter than that and stays.
pub fn hide_secrets(text: &str) -> String {
    let mut out = Vec::new();
    let mut after_bearer = false;
    for word in text.split(' ') {
        let lower = word.to_ascii_lowercase();
        let named = ["key=", "token=", "secret=", "password=", "apikey="]
            .iter()
            .find(|name| lower.contains(*name));
        let long = word.len() >= 24
            && word
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_+/=.".contains(c))
            && word.chars().any(|c| c.is_ascii_digit())
            && word.chars().any(|c| c.is_ascii_alphabetic());
        if after_bearer || long {
            out.push("[hidden]".to_owned());
        } else if let Some(name) = named {
            let at = lower.find(*name).unwrap_or(0) + name.len();
            out.push(format!("{}[hidden]", &word[..at]));
        } else {
            out.push(word.to_owned());
        }
        after_bearer = lower == "bearer";
    }
    out.join(" ")
}

/// Where a build keeps its log, under the app's log folder: a build that isn't a release in `dev`,
/// and a release build, which keeps its refusals alone, in a folder of its own, `refusals`. They
/// don't share one: a Mac that ran a test build and then a release build would else have the
/// release build's pruning, to the newest 200, delete the test build's entries (#1562).
pub fn folder_name(enabled: bool) -> &'static str {
    if enabled { "dev" } else { "refusals" }
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let logs = app.path().app_log_dir().map_err(|e| e.to_string())?;
    Ok(logs.join(folder_name(ENABLED)))
}

/// A file of an entry, as the page sends it: text, or bytes in base64 (a screenshot).
#[derive(Debug, Deserialize)]
pub struct EntryFile {
    pub name: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub base64: Option<String>,
}

/// A file name the entry's folder may hold: letters, digits, `.`, `-` and `_`, not starting with a
/// dot, so that the page can never name a file outside the folder or a hidden one.
pub fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
}

/// Takes the home folder out of an entry's `state.json`, where the document's path is, as every
/// line of the log does: the document itself, `document.md`, is left as it is.
pub fn scrub_state(files: &mut [EntryFile], home: Option<&str>) {
    for file in files.iter_mut().filter(|file| file.name == "state.json") {
        if let Some(text) = &file.text {
            file.text = Some(scrub(text, home));
        }
    }
}

/// The folder's name for an entry: `2026-11-28T21-16-32Z-main-mark`, which sorts by time.
pub fn entry_name(at: u64, window: &str, kind: &str) -> String {
    let window: String = window
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    format!("{}-{window}-{kind}", iso(at).replace(':', "-"))
}

/// Writes the entry's files into a new folder under `entries` of `log_folder`, and returns its
/// path. A second entry in the same second gets `-2`, `-3`… Refuses a kind that `keeps` doesn't
/// keep, a name that isn't `safe_name`, a file with neither text nor bytes, and more than
/// `ENTRY_MOST` in all. The oldest entries go when there are more than `keeps` allows.
pub fn write_entry(
    keeps: &Keeps,
    log_folder: &Path,
    at: u64,
    window: &str,
    kind: &str,
    files: &[EntryFile],
) -> Result<PathBuf, String> {
    if !keeps.kinds.contains(&kind) {
        return Err(format!("No entry is a {kind}."));
    }
    let mut contents = Vec::with_capacity(files.len());
    let mut total = 0;
    for file in files {
        if !safe_name(&file.name) {
            return Err(format!("An entry can't hold a file named {:?}.", file.name));
        }
        let bytes = match (&file.text, &file.base64) {
            (Some(text), None) => text.as_bytes().to_vec(),
            (None, Some(encoded)) => base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .map_err(|error| format!("{}: {error}", file.name))?,
            _ => return Err(format!("{} has to be text or bytes.", file.name)),
        };
        total += bytes.len();
        if total > ENTRY_MOST {
            return Err("The entry is too big.".to_owned());
        }
        contents.push((&file.name, bytes));
    }
    let entries = log_folder.join("entries");
    std::fs::create_dir_all(&entries).map_err(|e| e.to_string())?;
    let base = entry_name(at, window, kind);
    let mut folder = entries.join(&base);
    let mut n = 1;
    // `create_dir` fails on a folder that is there: two entries never share one.
    while let Err(error) = std::fs::create_dir(&folder) {
        if error.kind() != std::io::ErrorKind::AlreadyExists || n > 999 {
            return Err(error.to_string());
        }
        n += 1;
        folder = entries.join(format!("{base}-{n}"));
    }
    for (name, bytes) in contents {
        std::fs::write(folder.join(name), bytes).map_err(|e| e.to_string())?;
    }
    prune_entries(&entries, keeps.most, keeps.bytes, &folder);
    Ok(folder)
}

/// The bytes of the files in `folder`, which holds no folders.
fn folder_bytes(folder: &Path) -> u64 {
    std::fs::read_dir(folder)
        .map(|files| {
            files
                .filter_map(Result::ok)
                .filter_map(|file| file.metadata().ok())
                .map(|meta| meta.len())
                .sum()
        })
        .unwrap_or(0)
}

/// Deletes the oldest entries in `entries` (their names sort by time) until at most `most` are
/// left and they hold at most `bytes` in all, but never `keep`, the one just written.
pub fn prune_entries(entries: &Path, most: usize, bytes: u64, keep: &Path) {
    let Ok(read) = std::fs::read_dir(entries) else {
        return;
    };
    let mut found: Vec<(PathBuf, u64)> = read
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| {
            let path = entry.path();
            let size = folder_bytes(&path);
            (path, size)
        })
        .collect();
    found.sort_by(|a, b| a.0.file_name().cmp(&b.0.file_name()));
    let mut count = found.len();
    let mut total: u64 = found.iter().map(|(_, size)| size).sum();
    for (path, size) in found {
        if count <= most && total <= bytes {
            break;
        }
        if path == keep {
            continue;
        }
        if std::fs::remove_dir_all(&path).is_ok() {
            count -= 1;
            total = total.saturating_sub(size);
        }
    }
}

/// Writes an entry (above), and a line of the log for it: `summary`, and where the folder is.
/// Resolves to the folder's path. A release build keeps refusals and questions (`KEEPS_REFUSALS`),
/// with no line, since it has no `dev.log`, and refuses any other kind.
#[tauri::command(async)]
pub fn dev_log_entry(
    app: AppHandle,
    window: WebviewWindow,
    kind: String,
    summary: String,
    mut files: Vec<EntryFile>,
) -> Result<String, String> {
    let folder = folder(&app)?;
    let at = now_seconds();
    let home = std::env::var("HOME").ok();
    scrub_state(&mut files, home.as_deref());
    let written = write_entry(keeps(), &folder, at, window.label(), &kind, &files)?;
    let place = written
        .strip_prefix(&folder)
        .unwrap_or(&written)
        .to_string_lossy()
        .into_owned();
    if ENABLED
        && let Some(text) = line(
            at,
            window.label(),
            &kind,
            &format!("{summary} [{place}]"),
            home.as_deref(),
        )
    {
        append(&folder, "dev.log", &text).map_err(|e| e.to_string())?;
    }
    Ok(written.to_string_lossy().into_owned())
}

/// A refusal or question that was kept, as Report a Problem reads it: the entry's folder name,
/// which says when and from which window (`2026-11-30T03-02-26Z-main-refusal`), and what a report
/// holds of its JSON file (`for_report`).
#[derive(Debug, PartialEq, Serialize)]
pub struct KeptEntry {
    pub name: String,
    pub text: String,
}

/// The most a kept entry's file may hold to be read at all. The text around a selection is a few
/// thousand characters, but the ledger cut to the marks around it, with every person and every
/// thread, can be much more in a review document: past this, the entry is left out.
const RECENT_FILE_MOST: u64 = 4 * 1024 * 1024;

/// What a report reads of an entry's JSON, which the page gets and nothing else: the words (the
/// refusal's message, or the question and its answer), Track Changes, the view, and the text
/// around the selection with the selection in it. The rest stays on the Mac: the last keys, the
/// document's hash, name and length, and the marks, comments and ledger with their people. A file
/// that isn't an entry's JSON gives none.
fn for_report(text: &str) -> Option<String> {
    let mut file: serde_json::Value = serde_json::from_str(text).ok()?;
    let object = file.as_object_mut()?;
    object.retain(|key, _| {
        matches!(
            key.as_str(),
            "message" | "question" | "answer" | "tracking" | "view" | "around"
        )
    });
    if let Some(around) = object
        .get_mut("around")
        .and_then(|around| around.as_object_mut())
    {
        around.retain(|key, _| matches!(key.as_str(), "text" | "selection"));
    }
    Some(file.to_string())
}

/// The most entries a report is asked to read.
const RECENT_MOST: usize = 20;

/// The newest `count` refusals and questions in the `entries` folder of `log_folder`, newest first
/// (the names sort by time), each as what a report holds of it (`for_report`). A mark has no such
/// file and is not read; a file that can't be read, is over `RECENT_FILE_MOST` or isn't an
/// entry's JSON leaves its entry out.
pub fn recent_entries(log_folder: &Path, count: usize) -> Vec<KeptEntry> {
    let entries = log_folder.join("entries");
    let Ok(read) = std::fs::read_dir(&entries) else {
        return Vec::new();
    };
    let mut names: Vec<String> = read
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort_unstable_by(|a, b| b.cmp(a));
    let mut found = Vec::new();
    for name in names {
        if found.len() >= count {
            break;
        }
        let text = ["refusal.json", "question.json"].iter().find_map(|file| {
            let path = entries.join(&name).join(file);
            if std::fs::metadata(&path).ok()?.len() > RECENT_FILE_MOST {
                return None;
            }
            for_report(&std::fs::read_to_string(&path).ok()?)
        });
        if let Some(text) = text {
            found.push(KeptEntry { name, text });
        }
    }
    found
}

/// The newest `count` refusals and questions this Mac kept, for Report a Problem to offer to
/// include (#1562). Nothing leaves the Mac from here: the page puts them in a report only when the
/// person says so, and the person reads the report before sending it.
#[tauri::command(async)]
pub fn dev_log_recent(app: AppHandle, count: usize) -> Result<Vec<KeptEntry>, String> {
    Ok(recent_entries(&folder(&app)?, count.min(RECENT_MOST)))
}

/// A picture dropped on the window while Write to Log… is open, for its note.
#[derive(Debug, Serialize)]
pub struct DroppedPicture {
    #[serde(rename = "type")]
    kind: String,
    base64: String,
}

/// The type of a picture by its file's extension, or none for a file that isn't one.
pub fn picture_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "tif" | "tiff" => "image/tiff",
        _ => return None,
    })
}

/// The pictures dropped on the window under `id` (`image_files::dropped`), read for Write to Log…,
/// which takes them in place of the document: the window gives them out once. Nothing in a release
/// build.
#[tauri::command(async)]
pub fn dev_log_dropped(
    window: WebviewWindow,
    sources: tauri::State<'_, crate::image_files::ImageSources>,
    id: u64,
) -> Result<Vec<DroppedPicture>, String> {
    if !ENABLED {
        return Err("There is no dev log in a release build.".to_owned());
    }
    let files = sources.take(window.label(), id).unwrap_or_default();
    let mut pictures = Vec::new();
    let mut total = 0;
    for path in files {
        let Some(kind) = picture_type(&path) else {
            continue;
        };
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        total += bytes.len();
        if total > ENTRY_MOST {
            return Err("The pictures are too big.".to_owned());
        }
        pictures.push(DroppedPicture {
            kind: kind.to_owned(),
            base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        });
    }
    Ok(pictures)
}

/// A picture of the window's page as it is drawn now, as a PNG in base64, for a mark's
/// screenshot. Nothing in a release build.
#[tauri::command(async)]
pub fn dev_log_snapshot(window: WebviewWindow) -> Result<String, String> {
    if !ENABLED {
        return Err("There is no dev log in a release build.".to_owned());
    }
    let png = snapshot(&window)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(png))
}

#[cfg(target_os = "macos")]
fn snapshot(window: &WebviewWindow) -> Result<Vec<u8>, String> {
    let (done, wait) = std::sync::mpsc::channel();
    let failed = done.clone();
    window
        .with_webview(move |webview| {
            if let Err(error) = mac::snapshot(webview.inner(), done) {
                let _ = failed.send(Err(error));
            }
        })
        .map_err(|error| error.to_string())?;
    wait.recv_timeout(std::time::Duration::from_secs(10))
        .map_err(|_| "Timed out taking the screenshot".to_string())?
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_window: &WebviewWindow) -> Result<Vec<u8>, String> {
    Err("A screenshot of the window is for the Mac app.".into())
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;
    use std::sync::mpsc::Sender;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{MainThreadMarker, msg_send};
    use objc2_foundation::{NSData, NSDictionary, NSError};

    /// Asks the web view `webview` (a `WKWebView`) for a picture of what it draws, on the main
    /// thread; `done` is sent the PNG's bytes, or why there are none.
    pub fn snapshot(
        webview: *mut c_void,
        done: Sender<Result<Vec<u8>, String>>,
    ) -> Result<(), String> {
        MainThreadMarker::new().ok_or("not on the main thread")?;
        let taken = RcBlock::new(move |image: *mut AnyObject, _error: *mut NSError| {
            // SAFETY: WebKit gives nil or an `NSImage` that lives through the call.
            let png = unsafe { image.as_ref() }
                .ok_or_else(|| "no picture".to_string())
                .and_then(png);
            let _ = done.send(png);
        });
        // SAFETY: `webview` is the window's live WKWebView, on the main thread (`with_webview`).
        // `takeSnapshotWithConfiguration:completionHandler:` takes nil for the whole view and a
        // block, which it keeps until it calls it, once.
        unsafe {
            let web_view: &AnyObject = (webview as *const AnyObject)
                .as_ref()
                .ok_or("the window has no page")?;
            let _: () = msg_send![
                web_view,
                takeSnapshotWithConfiguration: std::ptr::null::<AnyObject>(),
                completionHandler: &*taken
            ];
        }
        Ok(())
    }

    /// The PNG of an `NSImage`.
    fn png(image: &AnyObject) -> Result<Vec<u8>, String> {
        // SAFETY: messages to an NSImage and to AppKit's NSBitmapImageRep, each of which gives an
        // object or nil, checked before use. 4 is `NSBitmapImageFileTypePNG`.
        unsafe {
            let tiff: Option<Retained<NSData>> = msg_send![image, TIFFRepresentation];
            let tiff = tiff.ok_or("no picture")?;
            let class = AnyClass::get(c"NSBitmapImageRep").ok_or("no image class")?;
            let rep: Option<Retained<AnyObject>> = msg_send![class, imageRepWithData: &*tiff];
            let rep = rep.ok_or("no picture")?;
            let properties = NSDictionary::<AnyObject, AnyObject>::new();
            let data: Option<Retained<NSData>> = msg_send![
                &*rep,
                representationUsingType: 4usize,
                properties: &*properties
            ];
            Ok(data.ok_or("no PNG")?.to_vec())
        }
    }
}

/// Whether this build keeps the log: the page draws Write to Log… and sends lines only if so.
#[tauri::command]
pub fn dev_log_enabled() -> bool {
    ENABLED
}

/// Adds a line to `dev.log`. Nothing in a release build.
#[tauri::command(async)]
pub fn dev_log_write(app: AppHandle, window: WebviewWindow, kind: String, detail: String) {
    if !ENABLED {
        return;
    }
    let home = std::env::var("HOME").ok();
    let Some(text) = line(
        now_seconds(),
        window.label(),
        &kind,
        &detail,
        home.as_deref(),
    ) else {
        return;
    };
    if let Ok(folder) = folder(&app)
        && let Err(error) = append(&folder, "dev.log", &text)
    {
        eprintln!("Could not write the dev log: {error}");
    }
}

/// Shows `dev.log` in Finder, or the system's file manager (`files::reveal`), with the `entries`
/// folder of the marks, refusals and questions beside it. Nothing in a release build.
#[tauri::command(async)]
pub fn dev_log_reveal(app: AppHandle) -> Result<(), String> {
    if !ENABLED {
        return Err("There is no dev log in a release build.".to_owned());
    }
    let folder = folder(&app)?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let log = folder.join("dev.log");
    if !log.exists() {
        std::fs::write(&log, "").map_err(|e| e.to_string())?;
    }
    crate::files::reveal(&log).map_err(|_| "Couldn’t show the log.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_names_its_kind_and_refuses_another() {
        let l = line(0, "main", "refusal", "Can't edit code", None).unwrap();
        assert_eq!(l, "1970-01-01T00:00:00Z main refusal: Can't edit code\n");
        assert!(line(0, "main", "text", "anything", None).is_none());
    }

    #[test]
    fn a_line_is_one_line_cut_short_without_the_home_folder() {
        let l = line(
            0,
            "main",
            "error",
            "a\nb /Users/ann/x.md",
            Some("/Users/ann"),
        )
        .unwrap();
        assert!(l.contains("a b ~/x.md"));
        let long = line(0, "main", "note", &"w ".repeat(1000), None).unwrap();
        assert!(long.len() < LINE_MOST + 80);
        assert_eq!(long.matches('\n').count(), 1);
    }

    #[test]
    fn secrets_are_hidden_and_a_document_hash_stays() {
        assert_eq!(
            hide_secrets(
                "sent Bearer abc123 with key=sk12 and sk-ant-api03-ABCDEFGHIJKLMNOP1234567 ok"
            ),
            "sent Bearer [hidden] with key=[hidden] and [hidden] ok"
        );
        assert_eq!(hide_secrets("doc 3f9a8c1b2d4e"), "doc 3f9a8c1b2d4e");
    }

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("redlines-dev-log-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn text(name: &str, text: &str) -> EntryFile {
        EntryFile {
            name: name.to_owned(),
            text: Some(text.to_owned()),
            base64: None,
        }
    }

    #[test]
    fn an_entry_is_a_folder_of_its_files_named_by_time_window_and_kind() {
        let dir = temp("entry");
        let png = EntryFile {
            name: "screenshot-1.png".to_owned(),
            text: None,
            base64: Some("iVBORw0K".to_owned()),
        };
        let files = [text("note.txt", "odd"), text("document.md", "# Hi\n"), png];
        let first = write_entry(&KEEPS_ALL, &dir, 0, "main", "mark", &files).unwrap();
        assert_eq!(first, dir.join("entries/1970-01-01T00-00-00Z-main-mark"));
        assert_eq!(
            std::fs::read_to_string(first.join("note.txt")).unwrap(),
            "odd"
        );
        assert_eq!(
            std::fs::read_to_string(first.join("document.md")).unwrap(),
            "# Hi\n"
        );
        assert_eq!(
            std::fs::read(first.join("screenshot-1.png")).unwrap(),
            b"\x89PNG\r\n"
        );
        // A second in the same second has a folder of its own.
        let second = write_entry(&KEEPS_ALL, &dir, 0, "main", "mark", &files).unwrap();
        assert!(second.ends_with("1970-01-01T00-00-00Z-main-mark-2"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_home_folder_is_taken_out_of_the_state_and_not_out_of_the_document() {
        let mut files = [
            text("state.json", "{\"path\": \"/Users/ann/notes/plan.md\"}"),
            text("document.md", "See /Users/ann/notes.\n"),
        ];
        scrub_state(&mut files, Some("/Users/ann"));
        assert_eq!(
            files[0].text.as_deref(),
            Some("{\"path\": \"~/notes/plan.md\"}")
        );
        assert_eq!(files[1].text.as_deref(), Some("See /Users/ann/notes.\n"));
    }

    #[test]
    fn the_oldest_entries_go_past_the_count_or_the_bytes_and_never_the_newest() {
        let dir = temp("prune");
        let entries = dir.join("entries");
        for (i, size) in [10, 10, 10, 10, 10].iter().enumerate() {
            let folder = entries.join(format!("2026-11-28T10-00-0{i}Z-main-refusal"));
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("refusal.json"), vec![b'x'; *size]).unwrap();
        }
        let newest = entries.join("2026-11-28T10-00-04Z-main-refusal");
        let names = || {
            let mut names: Vec<String> = std::fs::read_dir(&entries)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        };
        // By count: three kept, the newest.
        prune_entries(&entries, 3, 1_000, &newest);
        assert_eq!(
            names(),
            [
                "2026-11-28T10-00-02Z-main-refusal",
                "2026-11-28T10-00-03Z-main-refusal",
                "2026-11-28T10-00-04Z-main-refusal"
            ]
        );
        // By bytes: 20 bytes is two of them.
        prune_entries(&entries, 500, 20, &newest);
        assert_eq!(names().len(), 2);
        // The one just written stays, though it alone is over.
        prune_entries(&entries, 0, 0, &newest);
        assert_eq!(names(), ["2026-11-28T10-00-04Z-main-refusal"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_refuses_a_name_outside_its_folder_and_a_kind_it_doesnt_know() {
        let dir = temp("refuse");
        for name in ["../x", "a/b", ".hidden", "", "x y"] {
            assert!(!safe_name(name), "{name}");
            assert!(write_entry(&KEEPS_ALL, &dir, 0, "main", "mark", &[text(name, "x")]).is_err());
        }
        assert!(safe_name("state.json"));
        assert_eq!(picture_type(Path::new("/a/Shot 1.PNG")), Some("image/png"));
        assert_eq!(picture_type(Path::new("a.jpeg")), Some("image/jpeg"));
        assert_eq!(picture_type(Path::new("a.md")), None);
        assert!(write_entry(&KEEPS_ALL, &dir, 0, "main", "alert", &[]).is_err());
        let neither = EntryFile {
            name: "x.txt".to_owned(),
            text: None,
            base64: None,
        };
        assert!(write_entry(&KEEPS_ALL, &dir, 0, "main", "refusal", &[neither]).is_err());
        assert!(
            !dir.join("entries")
                .join("1970-01-01T00-00-00Z-main-alert")
                .exists()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A release build keeps no log: the flag is the one `build.rs` sets for it.
    #[test]
    fn a_release_build_has_no_log() {
        // The tests run in a dev build, which does keep it; a release build compiles it out.
        let release = cfg!(redlines_release);
        assert_eq!(ENABLED, !release);
        assert_eq!(dev_log_enabled(), !release);
        // What a build keeps of the entries follows: all of them, or refusals alone (#1562).
        assert_eq!(
            keeps().kinds,
            if release { &KEEPS_REFUSALS } else { &KEEPS_ALL }.kinds
        );
    }

    fn refusal(message: &str) -> [EntryFile; 1] {
        [text(
            "refusal.json",
            &format!("{{\"message\": {message:?}}}"),
        )]
    }

    fn names_in(entries: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(entries)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_release_build_keeps_refusals_and_questions_and_no_other_entry() {
        let dir = temp("release-kinds");
        let kept =
            write_entry(&KEEPS_REFUSALS, &dir, 0, "main", "refusal", &refusal("No")).unwrap();
        assert!(kept.join("refusal.json").exists());
        let question = [text("question.json", "{}")];
        write_entry(&KEEPS_REFUSALS, &dir, 1, "main", "question", &question).unwrap();
        // A mark is Write to Log…'s, which a release build has not, and the rest is the dev log's.
        for kind in ["mark", "alert", "refusal-ish"] {
            let note = [text("note.txt", "x")];
            let result = write_entry(&KEEPS_REFUSALS, &dir, 2, "main", kind, &note);
            assert!(result.is_err(), "{kind}");
        }
        assert_eq!(names_in(&dir.join("entries")).len(), 2);
        // A dev build keeps a mark as ever.
        write_entry(
            &KEEPS_ALL,
            &dir,
            3,
            "main",
            "mark",
            &[text("note.txt", "x")],
        )
        .unwrap();
        assert_eq!(names_in(&dir.join("entries")).len(), 3);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_release_build_keeps_the_newest_two_hundred_and_a_dev_build_five_hundred() {
        assert_eq!(KEEPS_REFUSALS.most, 200);
        assert_eq!(KEEPS_ALL.most, 500);
        // The bytes are a cap with room: 200 entries of the text around a selection are a few MB.
        const {
            assert!(
                KEEPS_REFUSALS.bytes >= 8 * 1024 * 1024 && KEEPS_REFUSALS.bytes < KEEPS_ALL.bytes
            )
        };
        let dir = temp("release-count");
        for at in 0..205 {
            write_entry(&KEEPS_REFUSALS, &dir, at, "main", "refusal", &refusal("No")).unwrap();
        }
        let names = names_in(&dir.join("entries"));
        assert_eq!(names.len(), 200);
        assert_eq!(names[0], "1970-01-01T00-00-05Z-main-refusal");
        assert_eq!(names[199], "1970-01-01T00-03-24Z-main-refusal");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_newest_refusals_and_questions_are_read_for_a_report() {
        let dir = temp("recent");
        let one = [text("refusal.json", "{\"message\": \"first\"}")];
        let note = [text("note.txt", "a note")];
        let ask = [text("question.json", "{\"question\": \"Make edit?\"}")];
        let three = [text("refusal.json", "{\"message\": \"third\"}")];
        write_entry(&KEEPS_ALL, &dir, 1, "main", "refusal", &one).unwrap();
        write_entry(&KEEPS_ALL, &dir, 2, "main", "mark", &note).unwrap();
        write_entry(&KEEPS_ALL, &dir, 3, "doc-2", "question", &ask).unwrap();
        write_entry(&KEEPS_ALL, &dir, 4, "main", "refusal", &three).unwrap();
        let found = recent_entries(&dir, 2);
        let names: Vec<&str> = found.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "1970-01-01T00-00-04Z-main-refusal",
                "1970-01-01T00-00-03Z-doc-2-question"
            ]
        );
        assert_eq!(
            json(&found[0].text),
            serde_json::json!({"message": "third"})
        );
        // The mark is a note, not a refusal: three of the four entries are read, newest first.
        assert_eq!(recent_entries(&dir, 10).len(), 3);
        // Nothing kept, nothing read.
        assert!(recent_entries(&temp("recent-none"), 5).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn json(text: &str) -> serde_json::Value {
        serde_json::from_str(text).unwrap()
    }

    /// What the page writes for a refusal in a dev build, with all that an entry holds.
    fn whole_refusal(ledger: &str) -> String {
        serde_json::json!({
            "message": "A marker can't go at the end of this line.",
            "recent": ["key ⌘Z", "key Return"],
            "hash": "77f42b9bfe30",
            "document": {"name": "plan.md", "length": 5000},
            "selection": {"anchor": 30, "head": 30},
            "tracking": true,
            "view": "redlines",
            "around": {
                "from": 0,
                "to": 60,
                "text": "First paragraph.\n\nSecond paragraph.\n",
                "selection": {"anchor": 30, "head": 30},
                "marks": {"k3x9": {"kind": "ins", "entry": {"by": "ada"}}},
                "comments": [{"id": "c1", "by": "ada", "text": "Is this right?"}],
                "ledger": ledger
            }
        })
        .to_string()
    }

    #[test]
    fn a_refusal_is_read_for_a_report_as_what_a_report_holds_and_no_more() {
        let dir = temp("recent-trim");
        let files = [text(
            "refusal.json",
            &whole_refusal("<!-- redlines\npeople: ada -->"),
        )];
        write_entry(&KEEPS_ALL, &dir, 1, "main", "refusal", &files).unwrap();
        let found = recent_entries(&dir, 1);
        assert_eq!(found.len(), 1);
        // The words, Track Changes, the view, and the text around the selection with the selection;
        // not the last keys, the document's hash, name or length, nor the marks, the comments and the
        // ledger with its people.
        assert_eq!(
            json(&found[0].text),
            serde_json::json!({
                "message": "A marker can't go at the end of this line.",
                "tracking": true,
                "view": "redlines",
                "around": {
                    "text": "First paragraph.\n\nSecond paragraph.\n",
                    "selection": {"anchor": 30, "head": 30}
                }
            })
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_refusal_with_a_big_ledger_is_offered_trimmed_and_not_left_out() {
        let dir = temp("recent-big-ledger");
        // A review document's ledger holds every person and every thread: a file past 64 KB.
        let big = whole_refusal(&"- ada: a thread of replies\n".repeat(8_000));
        assert!(big.len() > 200 * 1024);
        write_entry(
            &KEEPS_ALL,
            &dir,
            1,
            "main",
            "refusal",
            &[text("refusal.json", &big)],
        )
        .unwrap();
        let found = recent_entries(&dir, 1);
        assert_eq!(found.len(), 1);
        assert!(found[0].text.len() < 1024);
        assert_eq!(
            json(&found[0].text)["message"],
            "A marker can't go at the end of this line."
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_too_big_to_read_or_no_json_is_left_out_and_the_next_one_read() {
        let dir = temp("recent-left-out");
        let small = [text("refusal.json", "{\"message\": \"small\"}")];
        let huge = [text(
            "refusal.json",
            &"x".repeat(RECENT_FILE_MOST as usize + 1),
        )];
        let broken = [text("refusal.json", "not json")];
        write_entry(&KEEPS_ALL, &dir, 1, "main", "refusal", &small).unwrap();
        write_entry(&KEEPS_ALL, &dir, 2, "main", "refusal", &huge).unwrap();
        write_entry(&KEEPS_ALL, &dir, 3, "main", "refusal", &broken).unwrap();
        let found = recent_entries(&dir, 1);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "1970-01-01T00-00-01Z-main-refusal");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_release_build_keeps_its_refusals_in_a_folder_of_its_own() {
        assert_eq!(folder_name(true), "dev");
        assert_eq!(folder_name(false), "refusals");
        // A Mac that ran a test build, then a release build: the release build's pruning, to the
        // newest 200, never reaches the test build's entries, marks among them.
        let dir = temp("two-folders");
        let dev = dir.join(folder_name(true));
        let release = dir.join(folder_name(false));
        write_entry(
            &KEEPS_ALL,
            &dev,
            0,
            "main",
            "mark",
            &[text("note.txt", "x")],
        )
        .unwrap();
        for at in 0..3 {
            write_entry(&KEEPS_ALL, &dev, at, "main", "refusal", &refusal("No")).unwrap();
        }
        for at in 0..205 {
            write_entry(
                &KEEPS_REFUSALS,
                &release,
                at,
                "main",
                "refusal",
                &refusal("No"),
            )
            .unwrap();
        }
        assert_eq!(names_in(&release.join("entries")).len(), 200);
        assert_eq!(names_in(&dev.join("entries")).len(), 4);
        assert!(
            names_in(&dev.join("entries"))
                .iter()
                .any(|name| name.ends_with("-mark"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
