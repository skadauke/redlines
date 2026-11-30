// What File › Rename…, Reveal in Finder and Print… need from the app: renaming a file in its folder
// without losing the window's permission to use it, showing it in the file manager, and printing the
// window; and for the default folder of new documents (Preferences, General), asking for a folder
// and telling whether it is still there. The window's page asks for these by name
// (`src/host.ts`, `src/preferences/main.ts`).

use std::io;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

use crate::file_scope::{self, Remembered};
use crate::windows::Windows;

/// What the window gets back when the new name is taken, for it to say so (`host.ts`).
const EXISTS: &str = "exists";

/// Renames the window's own document within its folder, and lets the window go on using it under
/// the new name, as it could under the old. The file's watch is the window's to move
/// (`src/document.ts`).
///
/// Only the file the window holds (`window_document`), and only a plain file: the page has no
/// business renaming anything else. Never replaces a file: a name that is taken is refused with
/// "exists". Not to a hidden name, which could be another program's settings.
#[tauri::command(async)]
pub fn rename_file(
    app: AppHandle,
    window: WebviewWindow,
    from: String,
    to: String,
) -> Result<(), String> {
    let scope = app.fs_scope();
    let windows = app.state::<Windows>();
    let (from, to) = (Path::new(&from), Path::new(&to));
    let may_use = |path: &Path| file_scope::allowed(&scope, path);
    check_own_file(&windows, window.label(), from, true, may_use)?;
    check_names(from, to)?;
    // As the next launch would allow it again, while it is there to look at.
    let remembered_as = file_scope::real(from);
    rename_without_replacing(from, to).map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => EXISTS.to_owned(),
        _ => format!("{}: {error}", from.display()),
    })?;
    // The window may use its document by the document's path (`file_scope`), which has just
    // changed. The old name is no file of the person's any more, and isn't allowed at the next
    // launch.
    scope.allow_file(to).map_err(|error| error.to_string())?;
    windows.renamed(window.label(), &to.to_string_lossy());
    app.state::<Remembered>()
        .forget(&remembered_as.to_string_lossy());
    Ok(())
}

/// File › Move To… (#1350): moves the window's own document to `to`, in any folder, as Finder
/// would, and lets the window go on using it there. `to` is the place the save panel chose, which
/// the window may use since. Never replaces a file: a name that is taken is refused with "exists".
/// Across volumes, where a rename can't go, the file is copied and the original then removed.
#[tauri::command(async)]
pub fn move_file(
    app: AppHandle,
    window: WebviewWindow,
    from: String,
    to: String,
) -> Result<Option<String>, String> {
    let scope = app.fs_scope();
    let windows = app.state::<Windows>();
    let (from, to) = (Path::new(&from), Path::new(&to));
    let may_use = |path: &Path| file_scope::allowed(&scope, path);
    check_own_file(&windows, window.label(), from, true, may_use)?;
    check_move(to, may_use)?;
    let remembered_as = file_scope::real(from);
    let moved = move_without_replacing(from, to).map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => EXISTS.to_owned(),
        _ => format!("{}: {error}", from.display()),
    })?;
    // The document is at `to` now, whether or not the original could be removed.
    scope.allow_file(to).map_err(|error| error.to_string())?;
    windows.renamed(window.label(), &to.to_string_lossy());
    app.state::<Remembered>()
        .forget(&remembered_as.to_string_lossy());
    Ok(match moved {
        Moved::Whole => None,
        Moved::OriginalLeft => Some(format!(
            "Copied to {}, but the original at {} couldn’t be removed.",
            to.display(),
            from.display()
        )),
    })
}

/// How a move went: whole, or copied with the original left where it was (across volumes, when
/// it couldn't be removed).
#[derive(Debug, PartialEq)]
enum Moved {
    Whole,
    OriginalLeft,
}

/// Whether `to` is a place to move a document to: a document's name that isn't hidden, in a
/// folder that is there, which the window `may_use` (the save panel's leave).
fn check_move(to: &Path, may_use: impl Fn(&Path) -> bool) -> Result<(), String> {
    match to.file_name().and_then(|name| name.to_str()) {
        None => return Err("the new place is not a file name".to_owned()),
        Some(name) if name.starts_with('.') => {
            return Err("a file can't be moved to a hidden name".to_owned());
        }
        Some(_) => {}
    }
    if !crate::project::is_document(to) {
        return Err(crate::project::NOT_A_DOCUMENT.to_owned());
    }
    if !to.parent().is_some_and(Path::is_dir) || !may_use(to) {
        return Err(format!("{}: not a place this window may use", to.display()));
    }
    Ok(())
}

/// Moves `from` to `to` without replacing a file: a rename, or across volumes a copy into a new
/// file, and then the original removed.
fn move_without_replacing(from: &Path, to: &Path) -> io::Result<Moved> {
    match rename_without_replacing(from, to) {
        Ok(()) => Ok(Moved::Whole),
        Err(error) if error.kind() == io::ErrorKind::CrossesDevices => copy_then_remove(from, to),
        Err(error) => Err(error),
    }
}

/// A move across volumes: `from` copied into a new file at `to`, whole (its length checked, its
/// bytes and its folder synced to the disk, its mode and time kept), and only then removed. A copy
/// that fails is taken away again, and the original stays. An original that can't be removed stays
/// too, and says so (`Moved::OriginalLeft`): the document is at `to` all the same.
fn copy_then_remove(from: &Path, to: &Path) -> io::Result<Moved> {
    let mut source = std::fs::File::open(from)?;
    let meta = source.metadata()?;
    let mut copy = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)?;
    let copied = io::copy(&mut source, &mut copy).and_then(|written| {
        if written != meta.len() {
            return Err(io::Error::other("the copy is not as long as the file"));
        }
        // The mode and the time the file was changed, as a move keeps them; neither is worth
        // failing the move for.
        let _ = copy.set_permissions(meta.permissions());
        if let Ok(changed) = meta.modified() {
            let _ = copy.set_modified(changed);
        }
        copy.sync_all()?;
        if let Some(folder) = to.parent() {
            std::fs::File::open(folder)?.sync_all()?;
        }
        Ok(())
    });
    if let Err(error) = copied {
        drop(copy);
        let _ = std::fs::remove_file(to);
        return Err(error);
    }
    match std::fs::remove_file(from) {
        Ok(()) => Ok(Moved::Whole),
        Err(_) => Ok(Moved::OriginalLeft),
    }
}

/// Whether `path` is the document of the window `label`, a file the window `may_use`, and, for
/// `plain`, a plain file: not a folder, and not a link, whose own name a rename would change and not
/// the file's. A window's document is what it says it is (`window_document`), or the file it was
/// opened for (`open_window`), which the page names too: only the scope says what it may use.
pub(crate) fn check_own_file(
    windows: &Windows,
    label: &str,
    path: &Path,
    plain: bool,
    may_use: impl Fn(&Path) -> bool,
) -> Result<(), String> {
    let refused = || format!("{}: not this window's file", path.display());
    let held = path.to_str().is_some_and(|path| windows.holds(label, path));
    if !held || !may_use(path) {
        return Err(refused());
    }
    if plain && !std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file()) {
        return Err(refused());
    }
    Ok(())
}

/// Whether `to` is another name for the file at `from`, in its folder.
fn check_names(from: &Path, to: &Path) -> Result<(), String> {
    let name = to.file_name().and_then(|name| name.to_str());
    match name {
        None => return Err("the new name is not a file name".to_owned()),
        Some(name) if name.starts_with('.') => {
            return Err("a file can't be renamed to a hidden name".to_owned());
        }
        Some(_) => {}
    }
    if from.parent() != to.parent() {
        return Err("a file is renamed within its folder".to_owned());
    }
    Ok(())
}

/// Renames `from` to `to`, failing with `AlreadyExists` where a file would be replaced. A name that
/// differs from the old one only in case (on a file system that doesn't tell them apart) is the same
/// file, and is allowed.
pub(crate) fn rename_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    // The same file when `to` is no link and leads to `from`: a link to it is another file, which a
    // rename would replace.
    let to_is_link = std::fs::symlink_metadata(to).is_ok_and(|meta| meta.is_symlink());
    if !to_is_link
        && let (Ok(old), Ok(new)) = (std::fs::canonicalize(from), std::fs::canonicalize(to))
        && old == new
    {
        return std::fs::rename(from, to);
    }
    exclusive_rename(from, to)
}

/// The rename the system itself refuses to let replace a file, so that nothing can take the name
/// between looking and renaming.
#[cfg(target_os = "macos")]
fn exclusive_rename(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let c_path = |path: &Path| {
        CString::new(path.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "a path with a NUL"))
    };
    let (from, to) = (c_path(from)?, c_path(to)?);
    // SAFETY: both are NUL-terminated strings that live through the call.
    let status = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn exclusive_rename(from: &Path, to: &Path) -> io::Result<()> {
    // `hard_link` refuses a name that is taken, and is as atomic as a rename.
    std::fs::hard_link(from, to)?;
    std::fs::remove_file(from)
}

/// Shows a file in the file manager, selected: the window's own document, or a Word file it
/// exported (`may_reveal`).
#[tauri::command(async)]
pub fn reveal_in_finder(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    let file = Path::new(&path);
    let scope = app.fs_scope();
    let may_use = |path: &Path| file_scope::allowed(&scope, path);
    may_reveal(&app.state::<Windows>(), window.label(), file, may_use)?;
    reveal(file).map_err(|error| format!("{path}: {error}"))
}

/// Whether the window `label` may show `path` in the file manager: its own document
/// (`check_own_file`), or a Word file it may use, which is the one it has just exported (#1337).
/// Export to Word writes through the save panel, which lets the window use that file and no other,
/// and Show in Finder on the notification that follows asks for it. Showing a file only selects
/// it in a Finder window; nothing is read or opened.
fn may_reveal(
    windows: &Windows,
    label: &str,
    path: &Path,
    may_use: impl Fn(&Path) -> bool,
) -> Result<(), String> {
    let exported = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("docx"))
        && std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
        && may_use(path);
    if exported {
        return Ok(());
    }
    check_own_file(windows, label, path, false, may_use)
}

/// Shows `file` in the system's file manager: selected in Finder or Explorer, or its folder
/// opened elsewhere. Every reveal goes through here, so that each system gets its own program.
#[cfg(target_os = "macos")]
pub(crate) fn reveal(file: &Path) -> io::Result<()> {
    run(std::process::Command::new("open").arg("-R").arg(file))
}

#[cfg(windows)]
pub(crate) fn reveal(file: &Path) -> io::Result<()> {
    let mut select = std::ffi::OsString::from("/select,");
    select.push(file);
    // Explorer exits with 1 even when it worked.
    std::process::Command::new("explorer")
        .arg(select)
        .status()
        .map(drop)
}

#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) fn reveal(file: &Path) -> io::Result<()> {
    run(std::process::Command::new("xdg-open").arg(file.parent().unwrap_or(file)))
}

#[cfg(not(windows))]
fn run(command: &mut std::process::Command) -> io::Result<()> {
    let status = command.status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "{command:?} exited with {status}"
        )))
    }
}

/// Opens the print dialog for the window's page. The page makes itself ready first (`src/print.ts`).
/// On the Mac the print operation is the app's own (`src/pdf.rs`), with the page's margin in its
/// print info as Export as PDF has it: Tauri's `print` gives it none (#1598).
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn print_window(window: WebviewWindow) -> Result<(), String> {
    let (started, outcome) = std::sync::mpsc::channel();
    window
        .with_webview(move |webview| {
            let _ = started.send(crate::pdf::print_with_panel(webview.inner()));
        })
        .map_err(|error| error.to_string())?;
    outcome
        .recv_timeout(std::time::Duration::from_secs(10))
        .map_err(|_| "Timed out opening the print dialog".to_string())?
}

/// Opens the print dialog for the window's page. The page makes itself ready first (`src/print.ts`).
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn print_window(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|error| error.to_string())
}

/// Asks where to save the window's printed page as a PDF, with the system's save panel as a sheet of
/// the window, starting from `name` in `folder` when that is a folder that is there, and writes it
/// there, paginated as the print dialog would (`src/pdf.rs`). The page makes itself ready first
/// (`src/print.ts`). Resolves to the file's path, or to nothing when the person cancels. The app
/// opens the panel, not the page, so a page can never name a file to write. A debug build started
/// with `REDLINES_EXPORT_PDF` set to a path writes there with no panel, for unattended checks.
#[tauri::command(async)]
pub fn export_pdf(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    folder: Option<String>,
) -> Result<Option<String>, String> {
    let chosen = if cfg!(debug_assertions) && std::env::var_os("REDLINES_EXPORT_PDF").is_some() {
        std::env::var("REDLINES_EXPORT_PDF").ok().map(PathBuf::from)
    } else {
        let mut panel = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_can_create_directories(true)
            .add_filter("PDF", &["pdf"])
            .set_file_name(pdf_name(&name));
        if let Some(folder) = panel_start(folder) {
            panel = panel.set_directory(folder);
        }
        match panel.blocking_save_file() {
            Some(path) => Some(path.into_path().map_err(|error| error.to_string())?),
            None => None,
        }
    };
    let Some(mut path) = chosen else {
        return Ok(None);
    };
    if !path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
    {
        // The panel confirmed the name as typed, not another: add the extension, and never write
        // over a file the person didn't see named.
        let mut named = path.into_os_string();
        named.push(".pdf");
        path = PathBuf::from(named);
        if path.exists() {
            return Err(format!("{} already exists.", path.display()));
        }
    }
    write_pdf(&window, path.to_string_lossy().into_owned())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Writes the window's printed page to the PDF file `target`, once WebKit has run the operation.
#[cfg(target_os = "macos")]
fn write_pdf(window: &WebviewWindow, target: String) -> Result<(), String> {
    let (done, wait) = std::sync::mpsc::channel();
    let failed = done.clone();
    window
        .with_webview(move |webview| {
            if let Err(error) = crate::pdf::print_to_pdf(webview.inner(), &target, done) {
                let _ = failed.send(Err(error));
            }
        })
        .map_err(|error| error.to_string())?;
    wait.recv_timeout(std::time::Duration::from_secs(120))
        .map_err(|_| "Timed out writing the PDF".to_string())?
}

#[cfg(not(target_os = "macos"))]
fn write_pdf(_window: &WebviewWindow, _target: String) -> Result<(), String> {
    Err("Export as PDF is for the Mac app.".into())
}

/// The panel's suggested name for the document `name`: its own, with `.pdf` for its extension.
fn pdf_name(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .filter(|stem| !stem.is_empty())
        .unwrap_or_else(|| "Untitled".to_string());
    format!("{stem}.pdf")
}

/// The file in the app's data folder that holds the folders the person chose in Preferences.
const CHOSEN_FILE: &str = "folders.json";

/// The folders the person chose with the folder panel (`choose_folder`), kept for the next launch.
/// `folder_exists` answers of these and of what a sidebar shows, and of no other path.
#[derive(Default)]
pub struct ChosenFolders(Remembered);

/// Makes the chosen folders known to the app, those of the last launches included.
pub fn set_up(app: &AppHandle) {
    let chosen = match app.path().app_data_dir() {
        Ok(folder) => ChosenFolders(Remembered::load(folder.join(CHOSEN_FILE))),
        Err(_) => ChosenFolders::default(),
    };
    app.manage(chosen);
}

/// Whether `path` is a folder that is there, and is one the person chose in Preferences or one a
/// sidebar shows, or is inside one, by what it really is (links followed, hidden names refused).
/// The save panel starts in the default folder for new documents only while it is there: the folder
/// may have been moved or deleted since Preferences chose it (`src/host.ts`). It tells nothing of
/// any other path, which gets the same `false` as a missing one: a window can't ask about the disk.
#[tauri::command(async)]
pub fn folder_exists(app: AppHandle, path: String) -> bool {
    let shown = app.state::<crate::project::Projects>().folders();
    let chosen = app.state::<ChosenFolders>().0.lock().clone();
    folder_known(&shown, &chosen, &path)
}

/// `folder_exists`, given the folders a sidebar shows and those the person chose.
fn folder_known(shown: &[PathBuf], chosen: &[String], path: &str) -> bool {
    let path = Path::new(path);
    if !path.is_absolute() {
        return false;
    }
    let Ok(real) = std::fs::canonicalize(path) else {
        return false;
    };
    real.is_dir()
        && shown
            .iter()
            .cloned()
            .chain(chosen.iter().map(PathBuf::from))
            // A folder that is no place, such as one that is empty, would hold every path.
            .filter(|base| base.is_absolute())
            .any(|base| {
                real.strip_prefix(file_scope::real(&base))
                    .is_ok_and(|below| !file_scope::is_hidden_below(below))
            })
}

/// `start`, where the folder panel opens, if it is a folder that is there.
fn panel_start(start: Option<String>) -> Option<PathBuf> {
    start.map(PathBuf::from).filter(|start| start.is_dir())
}

/// Asks for a folder with the system's panel, as a sheet of the window that asks, opening in
/// `start` when that is a folder: its full path, or nothing when the person cancels.
///
/// The app opens the panel, not the page through the dialog plugin, whose own command allows the
/// folder it returns in the file scope: this choice only says where Save starts, and gives the
/// window no right to read or write in it, which Preferences, with no file permission at all,
/// couldn't be given anyway.
#[tauri::command(async)]
pub fn choose_folder(
    app: AppHandle,
    window: WebviewWindow,
    start: Option<String>,
) -> Result<Option<String>, String> {
    let mut panel = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_can_create_directories(true);
    if let Some(start) = panel_start(start) {
        panel = panel.set_directory(start);
    }
    let chosen = panel
        .blocking_pick_folder()
        .map(|folder| {
            folder
                .into_path()
                .map(|path| path.to_string_lossy().into_owned())
                .map_err(|error| error.to_string())
        })
        .transpose()?;
    if let Some(folder) = &chosen {
        app.state::<ChosenFolders>().0.note(folder);
    }
    Ok(chosen)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("redlines-files-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_a_folder_the_person_chose_or_a_sidebar_shows_is_answered_of() {
        let dir = folder("folder-exists");
        for name in ["chosen/inner", "project/docs", "other", "project/.hidden"] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
        }
        std::fs::write(dir.join("chosen/plan.md"), "One").unwrap();
        let at = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let shown = [dir.join("project")];
        let chosen = [at("chosen")];
        let known = |path: String| folder_known(&shown, &chosen, &path);

        // Inside what the person chose or what a sidebar shows, and there.
        assert!(known(at("chosen")));
        assert!(known(at("chosen/inner")));
        assert!(known(at("project/docs")));
        // An arbitrary folder that is there, a path from nowhere and a way out through `..`:
        // refused as a missing path is.
        assert!(!known(at("other")));
        assert!(!known(dir.to_string_lossy().into_owned()));
        assert!(!known("/".to_owned()));
        assert!(!known(String::new()));
        assert!(!known("chosen".to_owned()));
        assert!(!known(at("chosen/../other")));
        // A hidden folder below one, a file, and a folder that isn't there.
        assert!(!known(at("project/.hidden")));
        assert!(!known(at("chosen/plan.md")));
        assert!(!known(at("chosen/gone")));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_followed_before_the_folder_is_judged() {
        use std::os::unix::fs::symlink;
        let dir = folder("folder-exists-link");
        for name in ["chosen", "other"] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
        }
        // A link in the chosen folder to another that is there: the folder it leads to is no
        // chosen one's.
        symlink(dir.join("other"), dir.join("chosen/out")).unwrap();
        // A link outside to the chosen folder, which is what it really is.
        symlink(dir.join("chosen"), dir.join("way-in")).unwrap();
        let chosen = [dir.join("chosen").to_string_lossy().into_owned()];
        let known = |name: &str| folder_known(&[], &chosen, &dir.join(name).to_string_lossy());
        assert!(!known("chosen/out"));
        assert!(known("way-in"));
        // And a chosen folder that is itself a link is judged by where it leads.
        let by_link = [dir.join("way-in").to_string_lossy().into_owned()];
        assert!(folder_known(
            &[],
            &by_link,
            &dir.join("chosen").to_string_lossy()
        ));
        assert!(!folder_known(
            &[],
            &by_link,
            &dir.join("other").to_string_lossy()
        ));
    }

    #[test]
    fn the_folder_panel_opens_in_the_folder_asked_for_only_while_it_is_there() {
        let dir = folder("panel-start");
        std::fs::write(dir.join("plan.md"), "One").unwrap();
        assert_eq!(
            panel_start(Some(dir.to_string_lossy().into_owned())),
            Some(dir.clone())
        );
        assert_eq!(
            panel_start(Some(dir.join("plan.md").to_string_lossy().into_owned())),
            None
        );
        assert_eq!(
            panel_start(Some(dir.join("gone").to_string_lossy().into_owned())),
            None
        );
        assert_eq!(panel_start(None), None);
    }

    #[test]
    fn renames_a_file_and_keeps_its_bytes() {
        let dir = folder("renames");
        std::fs::write(dir.join("plan.md"), b"One\r\n").unwrap();
        rename_without_replacing(&dir.join("plan.md"), &dir.join("outline.md")).unwrap();
        assert!(!dir.join("plan.md").exists());
        assert_eq!(std::fs::read(dir.join("outline.md")).unwrap(), b"One\r\n");
    }

    #[test]
    fn refuses_to_replace_a_file() {
        let dir = folder("refuses");
        std::fs::write(dir.join("plan.md"), "mine").unwrap();
        std::fs::write(dir.join("other.md"), "theirs").unwrap();
        let error = rename_without_replacing(&dir.join("plan.md"), &dir.join("other.md"));
        assert_eq!(error.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(dir.join("other.md")).unwrap(), b"theirs");
        assert_eq!(std::fs::read(dir.join("plan.md")).unwrap(), b"mine");
    }

    #[test]
    fn allows_a_change_of_case_alone() {
        let dir = folder("case");
        std::fs::write(dir.join("plan.md"), "mine").unwrap();
        rename_without_replacing(&dir.join("plan.md"), &dir.join("Plan.md")).unwrap();
        let names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["Plan.md"]);
    }

    #[test]
    #[cfg(unix)]
    fn a_link_to_the_file_is_another_file_and_is_not_replaced() {
        let dir = folder("link");
        std::fs::write(dir.join("plan.md"), "mine").unwrap();
        std::os::unix::fs::symlink(dir.join("plan.md"), dir.join("alias.md")).unwrap();
        let error = rename_without_replacing(&dir.join("plan.md"), &dir.join("alias.md"));
        assert_eq!(error.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert!(
            dir.join("alias.md")
                .symlink_metadata()
                .unwrap()
                .is_symlink()
        );
        assert_eq!(std::fs::read(dir.join("plan.md")).unwrap(), b"mine");
    }

    #[test]
    fn shows_in_finder_the_window_s_document_or_a_word_file_it_may_use() {
        let dir = folder("reveal");
        let (mine, other) = (dir.join("plan.md"), dir.join("other.md"));
        let (word, also) = (dir.join("plan.docx"), dir.join("Other.DOCX"));
        for file in [&mine, &other, &word, &also] {
            std::fs::write(file, "x").unwrap();
        }
        let windows = Windows::with_document("doc-1", mine.to_str().unwrap());
        assert!(may_reveal(&windows, "doc-1", &mine, |_| true).is_ok());
        // The Word file it exported, by the save panel's leave (#1337).
        assert!(may_reveal(&windows, "doc-1", &word, |_| true).is_ok());
        assert!(may_reveal(&windows, "doc-1", &also, |_| true).is_ok());
        // Not a Word file the window may not use, one that isn't there, a folder named like one, or
        // another document.
        assert!(may_reveal(&windows, "doc-1", &word, |_| false).is_err());
        assert!(may_reveal(&windows, "doc-1", &dir.join("gone.docx"), |_| true).is_err());
        std::fs::create_dir_all(dir.join("folder.docx")).unwrap();
        assert!(may_reveal(&windows, "doc-1", &dir.join("folder.docx"), |_| true).is_err());
        assert!(may_reveal(&windows, "doc-1", &other, |_| true).is_err());
    }

    #[test]
    fn moves_a_document_to_another_folder_and_never_over_a_file() {
        let (from_dir, to_dir) = (folder("move-from"), folder("move-to"));
        let (from, to) = (from_dir.join("plan.md"), to_dir.join("plan.md"));
        std::fs::write(&from, "mine").unwrap();
        assert!(check_move(&to, |_| true).is_ok());
        assert_eq!(move_without_replacing(&from, &to).unwrap(), Moved::Whole);
        assert!(!from.exists());
        assert_eq!(std::fs::read(&to).unwrap(), b"mine");
        // A name that is taken is refused, and both files stay as they were.
        std::fs::write(&from, "again").unwrap();
        let refused = move_without_replacing(&from, &to).unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&to).unwrap(), b"mine");
        assert_eq!(std::fs::read(&from).unwrap(), b"again");
        // Not to a name that isn't a document's, a hidden one, a folder that isn't there, or a
        // place the window may not use.
        assert!(check_move(&to_dir.join("plan.png"), |_| true).is_err());
        assert!(check_move(&to_dir.join(".plan.md"), |_| true).is_err());
        assert!(check_move(&to_dir.join("gone/plan.md"), |_| true).is_err());
        assert!(check_move(&to, |_| false).is_err());
    }

    #[test]
    fn a_copy_across_volumes_keeps_the_file_and_removes_the_original_only_once_whole() {
        let (from_dir, to_dir) = (folder("copy-from"), folder("copy-to"));
        let (from, to) = (from_dir.join("plan.md"), to_dir.join("plan.md"));
        std::fs::write(&from, "mine").unwrap();
        assert_eq!(copy_then_remove(&from, &to).unwrap(), Moved::Whole);
        assert_eq!(std::fs::read(&to).unwrap(), b"mine");
        assert!(!from.exists());
        // A copy that fails (a folder can't be read as a file) is taken away again.
        let not_a_file = from_dir.join("folder.md");
        std::fs::create_dir_all(&not_a_file).unwrap();
        let target = to_dir.join("folder.md");
        assert!(copy_then_remove(&not_a_file, &target).is_err());
        assert!(!target.exists());
        assert!(not_a_file.is_dir());
    }

    #[test]
    #[cfg(unix)]
    fn says_so_when_the_original_cant_be_removed_after_a_copy() {
        use std::os::unix::fs::PermissionsExt;
        let (from_dir, to_dir) = (folder("copy-locked-from"), folder("copy-locked-to"));
        let (from, to) = (from_dir.join("plan.md"), to_dir.join("plan.md"));
        std::fs::write(&from, "mine").unwrap();
        // Its folder can't be changed: the original can't be removed from it.
        std::fs::set_permissions(&from_dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        let moved = copy_then_remove(&from, &to);
        std::fs::set_permissions(&from_dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(moved.unwrap(), Moved::OriginalLeft);
        assert_eq!(std::fs::read(&to).unwrap(), b"mine");
        assert!(from.exists());
    }

    #[test]
    fn acts_only_on_the_file_the_window_holds() {
        let dir = folder("own");
        let (mine, other) = (dir.join("plan.md"), dir.join("other.md"));
        std::fs::write(&mine, "mine").unwrap();
        std::fs::write(&other, "other").unwrap();
        let windows = Windows::with_document("doc-1", mine.to_str().unwrap());
        assert!(check_own_file(&windows, "doc-1", &mine, true, |_| true).is_ok());
        // Another file of the folder, another window's file, a folder: refused.
        assert!(check_own_file(&windows, "doc-1", &other, true, |_| true).is_err());
        assert!(check_own_file(&windows, "doc-2", &mine, true, |_| true).is_err());
        assert!(check_own_file(&windows, "doc-1", &dir, false, |_| true).is_err());
        // A file the window may not use, though the page says the window holds it.
        assert!(check_own_file(&windows, "doc-1", &mine, true, |_| false).is_err());
        assert!(check_own_file(&windows, "doc-1", &mine, false, |_| false).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn will_not_rename_a_folder_or_a_link_the_window_holds() {
        let dir = folder("plain");
        let (file, link) = (dir.join("plan.md"), dir.join("link.md"));
        std::fs::write(&file, "mine").unwrap();
        std::os::unix::fs::symlink(&file, &link).unwrap();
        let windows = Windows::with_document("doc-1", link.to_str().unwrap());
        assert!(check_own_file(&windows, "doc-1", &link, true, |_| true).is_err());
        // Showing it in the file manager is no change to it.
        assert!(check_own_file(&windows, "doc-1", &link, false, |_| true).is_ok());
        let windows = Windows::with_document("doc-1", dir.to_str().unwrap());
        assert!(check_own_file(&windows, "doc-1", &dir, true, |_| true).is_err());
    }

    #[test]
    fn a_rename_is_noted_for_the_next() {
        let windows = Windows::with_document("doc-1", "/docs/plan.md");
        windows.renamed("doc-1", "/docs/outline.md");
        assert!(windows.holds("doc-1", "/docs/outline.md"));
        assert!(!windows.holds("doc-1", "/docs/plan.md"));
    }

    #[test]
    fn only_renames_within_a_folder_to_a_name_that_is_not_hidden() {
        let (from, folder) = (Path::new("/docs/plan.md"), Path::new("/docs"));
        assert!(check_names(from, &folder.join("outline.md")).is_ok());
        assert!(check_names(from, &folder.join(".zshenv")).is_err());
        assert!(check_names(from, Path::new("/etc/outline.md")).is_err());
        assert!(check_names(from, Path::new("/docs/")).is_err());
        assert!(check_names(from, Path::new("/docs/..")).is_err());
    }

    /// Every Rust source of the app, with its path.
    fn sources(folder: &Path, found: &mut Vec<(std::path::PathBuf, String)>) {
        for entry in std::fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|extension| extension == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                found.push((path, text));
            }
        }
    }

    // Finder's `open -R` is the Mac's alone. Every reveal of a file goes through `reveal`, which
    // gives each system its own program: the logs' too (#1390).
    #[test]
    fn only_reveal_shows_a_file_in_finder() {
        let mut found = Vec::new();
        sources(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut found,
        );
        let finder = format!("\"{}\"", "-R");
        let named: Vec<_> = found
            .iter()
            .filter(|(path, text)| text.contains(&finder) && !path.ends_with("src/files.rs"))
            .map(|(path, _)| path.display().to_string())
            .collect();
        assert!(
            named.is_empty(),
            "reveal a file with files::reveal: {named:?}"
        );
    }
}
