//! The project around a document (v0.2 design: The file sidebar, and Scope): the folder an agent
//! may read, which the file sidebar shows. It is the repository root when the document is in a git
//! repository, and otherwise the document's own folder. Finding it, and listing it as git would,
//! with what `.gitignore` ignores left out, needs no git: the `ignore` crate reads the ignore files.
//!
//! The pictures a document shows come from further than its project (#1557): from anywhere in the
//! home folder, or for a document on another drive, anywhere on that drive (`reach_of`), with a
//! repository or without one, and never the whole disk. That reach is for pictures alone: no sidebar
//! lists it, no agent browses it (Alt Text and Crop read the one picture the person asks for), and
//! no window opens what is in it but an image.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

use crate::file_scope;

/// The folder an agent may read for a document. The window reads the fields by name.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRoot {
    folder: String,
    is_repo: bool,
    /// The home folder, a folder above it or the disk's root: not a project (#451). An agent gets
    /// only the document, and no sidebar shows a folder: the window never gets more of the disk
    /// than its sidebar shows.
    too_broad: bool,
}

impl ProjectRoot {
    /// Whether the project is the home folder, a folder above it or the disk's root: none is taken
    /// as a project, and nothing is shown (`Projects::show`).
    pub fn is_too_broad(&self) -> bool {
        self.too_broad
    }

    /// The project's folder, as the document's path gave it (`root_of`).
    pub fn folder(&self) -> PathBuf {
        PathBuf::from(&self.folder)
    }
}

/// A file or folder in the sidebar. The window reads the fields by name.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    name: String,
    path: String,
    is_dir: bool,
}

/// Whether `path` is one as a dialog gives it: absolute, and with no `..` in it. The search for a
/// `.git` follows the names a path holds, so one that leaves a repository on the way
/// (`repo/../elsewhere/x.md`) would find a repository the file is not in.
fn is_direct(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|part| part == std::path::Component::ParentDir)
}

/// The project folder of the file at `document`, given the home folder: the nearest folder above
/// it holding a `.git`, which is a file in a worktree, or else the document's own folder. A
/// repository that is the home folder or above (some keep their settings in one) is no project, so
/// the document's own folder is, unless that is too broad as well. The folder is one of the
/// document's path as given, so that the sidebar can find the document in it.
pub fn root_of(document: &Path, home: Option<&Path>) -> ProjectRoot {
    let own = document.parent().unwrap_or(document);
    let repo = own
        .ancestors()
        .find(|folder| folder.join(".git").symlink_metadata().is_ok())
        .filter(|repo| !too_broad(repo, home) || too_broad(own, home));
    let folder = repo.unwrap_or(own);
    ProjectRoot {
        folder: folder.to_string_lossy().into_owned(),
        is_repo: repo.is_some(),
        too_broad: too_broad(folder, home),
    }
}

/// How the disk is divided into drives, which the tests stand in for.
trait Drives {
    /// Whether the folders are on one drive.
    fn same(&self, a: &Path, b: &Path) -> bool;
    /// The root of the drive `folder` is on: the topmost folder, from `folder` up, that is on it.
    fn root(&self, folder: &Path) -> PathBuf;
}

/// The disk the app runs on.
struct Disk;

#[cfg(unix)]
impl Disk {
    /// The device a folder is on, which differs from its parent's where a drive is mounted.
    fn device(folder: &Path) -> Option<u64> {
        use std::os::unix::fs::MetadataExt;
        std::fs::metadata(folder)
            .ok()
            .map(|metadata| metadata.dev())
    }
}

/// Whether `path` is on a Mac's read-only system volume: the root itself, `/System`, `/bin`,
/// `/sbin` and `/usr` but for `/usr/local`. Firmlinks give it the device id of the data volume
/// (`/Users`, `/Applications`, `/opt`, `/usr/local`), so devices can't tell them apart: the names
/// do. Only on a Mac; elsewhere nothing is.
#[cfg(unix)]
fn on_system_volume(path: &Path) -> bool {
    on_system_volume_of(&std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()))
}

/// `on_system_volume`, for a path that is already as it really is.
#[cfg(unix)]
fn on_system_volume_of(real: &Path) -> bool {
    if !cfg!(target_os = "macos") {
        return false;
    }
    let mut parts = real.components().skip(1);
    match parts.next().and_then(|part| part.as_os_str().to_str()) {
        None => true,
        Some("System" | "bin" | "sbin") => true,
        Some("usr") => parts.next().and_then(|part| part.as_os_str().to_str()) != Some("local"),
        Some(_) => false,
    }
}

#[cfg(unix)]
impl Drives for Disk {
    fn same(&self, a: &Path, b: &Path) -> bool {
        // The system volume shares the data volume's device id on a Mac, and is no drive of the home folder's.
        if on_system_volume(a) || on_system_volume(b) {
            return false;
        }
        matches!((Self::device(a), Self::device(b)), (Some(a), Some(b)) if a == b)
    }

    fn root(&self, folder: &Path) -> PathBuf {
        let device = Self::device(folder);
        let mut top = folder;
        for above in folder.ancestors().skip(1) {
            if Self::device(above) != device {
                break;
            }
            top = above;
        }
        top.to_path_buf()
    }
}

#[cfg(not(unix))]
impl Drives for Disk {
    /// A drive is a letter, or a server's share: the prefix the path begins with.
    fn same(&self, a: &Path, b: &Path) -> bool {
        a.components().next() == b.components().next()
    }

    fn root(&self, folder: &Path) -> PathBuf {
        folder
            .components()
            .take_while(|part| {
                matches!(
                    part,
                    std::path::Component::Prefix(_) | std::path::Component::RootDir
                )
            })
            .collect()
    }
}

/// The folder a document's pictures may come from besides its project (#1557): the home folder,
/// wherever in it the document is, and for one on another drive than the home folder's, that
/// drive. The preview loads pictures from anywhere in it, with a repository or without, and the
/// person is asked before Save As or Move To copies one that is outside the project along
/// (`image_files::carry`). None where the home folder isn't known: then only the project is.
pub fn reach_of(document: &Path, home: Option<&Path>) -> Option<PathBuf> {
    reach_with(document, home, &Disk)
}

/// `reach_of`, on the drives `drives` tells of.
fn reach_with(document: &Path, home: Option<&Path>, drives: &dyn Drives) -> Option<PathBuf> {
    let home = home?;
    let own = document.parent().unwrap_or(document);
    let real = |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    // In the home folder, or on its drive: the home folder. A drive mounted inside it is still in it.
    if real(own).starts_with(real(home)) || drives.same(own, home) {
        return Some(home.to_path_buf());
    }
    // The drive's root, unless that is the disk's own root, which a document on the read-only
    // system volume (under `/usr/share`) is on: that would be the whole disk. Then the document's
    // own folder, not the home folder: the document isn't in the home folder, so its pictures
    // are by it, and the home folder's are none of its business. Where the folder is the root
    // itself, nothing is reached.
    let top = drives.root(own);
    if top.parent().is_none() {
        return own.parent().is_some().then(|| own.to_path_buf());
    }
    Some(top)
}

/// Whether a folder is too broad to be a project: the disk's root, by whatever name (such as
/// `/Volumes/Macintosh HD`), the home folder, or a folder above it, such as `/Users`. Folders are
/// compared as they really are, with every link followed.
fn too_broad(folder: &Path, home: Option<&Path>) -> bool {
    let real = |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let folder = real(folder);
    folder.parent().is_none() || home.is_some_and(|home| real(home).starts_with(&folder))
}

/// The entries of `folder`, if a sidebar shows it: `root` is the folder one of them shows (one of
/// `shown`, as given or as it really is), and `folder` is that folder or below it through folders
/// the sidebar lists, none hidden and none that git ignores (`shown_below`). The window names both,
/// so neither is taken as it comes: a window that names a folder as its own root lists nothing, and
/// no hidden or ignored folder is listed by name. The same line refuses every one of them, and says
/// nothing of whether the folder is there.
pub fn list_shown(shown: &[PathBuf], root: &Path, folder: &Path) -> Result<Vec<FileEntry>, String> {
    list_shown_with(shown, root, folder, true)
}

/// The folder `root` really is, if a sidebar shows it: `root` is one of `shown`, as given or as it
/// really is, which a project folder that is a link is both. The window names the root, so it is
/// not taken as it comes: a root that starts from wherever the app was started names no place the
/// window can tell, and a project folder that does isn't one a sidebar shows.
fn shown_root(shown: &[PathBuf], root: &Path) -> Option<PathBuf> {
    if !root.is_absolute() {
        return None;
    }
    let real_root = file_scope::real(root);
    shown
        .iter()
        .filter(|project| project.is_absolute())
        .any(|project| file_scope::real(project) == real_root)
        .then_some(real_root)
}

/// `list_shown`, with or without the excludes that the person's git config names for every
/// repository.
fn list_shown_with(
    shown: &[PathBuf],
    root: &Path,
    folder: &Path,
    global_excludes: bool,
) -> Result<Vec<FileEntry>, String> {
    let refused = || format!("Can’t read {}.", folder.display());
    let Some(real_root) = shown_root(shown, root) else {
        return Err(refused());
    };
    // As the window names them, or as they really are: a project folder may be a link.
    let real_folder = file_scope::real(folder);
    let tries = [(root, folder), (&real_root, &real_folder)];
    if !tries
        .into_iter()
        .any(|(root, folder)| shown_below(root, folder, global_excludes).is_ok())
    {
        return Err(refused());
    }
    list_with(root, folder, global_excludes)
}

#[cfg(test)]
thread_local! {
    /// How many folders `list_with` has listed on this thread, for the tests.
    static LISTINGS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// The entries of `folder`, which must be inside the project folder `root`, links followed: hidden
/// ones, and those that git ignores, left out, and, with `global_excludes`, those that the excludes
/// the person's git config names for every repository leave out. Only this one folder is read, so a
/// large folder further down costs nothing until it is opened.
fn list_with(root: &Path, folder: &Path, global_excludes: bool) -> Result<Vec<FileEntry>, String> {
    #[cfg(test)]
    LISTINGS.with(|count| count.set(count.get() + 1));
    let cannot = |error: std::io::Error| format!("Can’t read {}: {error}", folder.display());
    let real_root = std::fs::canonicalize(root).map_err(cannot)?;
    let real_folder = std::fs::canonicalize(folder).map_err(cannot)?;
    if !real_folder.starts_with(&real_root) {
        return Err(format!(
            "{} isn’t inside {}",
            folder.display(),
            root.display()
        ));
    }
    // Errors reading the folder itself say so; the walk below would only leave its entries out.
    std::fs::read_dir(&real_folder).map_err(cannot)?;
    let mut entries: Vec<FileEntry> = ignore::WalkBuilder::new(folder)
        .max_depth(Some(1))
        // Only git's own ignore files, not the `.ignore` files of other tools.
        .ignore(false)
        .git_global(global_excludes)
        .build()
        // An entry that can't be read, or an ignore file with a bad line, leaves out only itself.
        .filter_map(Result::ok)
        .filter(|entry| entry.depth() == 1)
        .map(|entry| FileEntry {
            name: entry.file_name().to_string_lossy().into_owned(),
            path: entry.path().to_string_lossy().into_owned(),
            // Through a link, as the folder it names; a link that goes nowhere is only a name.
            is_dir: std::fs::metadata(entry.path()).is_ok_and(|metadata| metadata.is_dir()),
        })
        .collect();
    entries.sort_by(|one, other| one.name.cmp(&other.name));
    Ok(entries)
}

/// `openable`, if a sidebar shows the project folder `root` (one of `shown`, `shown_root`). The
/// window names both the folder and the file, so it is not for the window to say which folder
/// holds the file: a window that names a folder as its own root opens nothing, and the line that
/// refuses it is that of any file that isn't inside a project, which says nothing of whether the
/// file is there.
fn openable_in(shown: &[PathBuf], root: &Path, path: &Path) -> Result<PathBuf, String> {
    let real_root = shown_root(shown, root).ok_or_else(|| cannot_open(path))?;
    openable(&real_root, path)
}

/// `openable_in` for a picture in the reach of a document (`reach_of`): the folders are not shown
/// by any sidebar, so no PDF opens from them, nor anything but an image.
fn openable_picture_in(reach: &[PathBuf], root: &Path, path: &Path) -> Result<PathBuf, String> {
    let real = openable_in(reach, root, path)?;
    let is_pdf = real
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"));
    if is_pdf {
        Err(cannot_open(path))
    } else {
        Ok(real)
    }
}

/// The extensions, lowercase, of the files a link in a document opens in another app: images and
/// PDFs, which open in Preview (`viewer`). Anything else may be something the system runs when it
/// is opened, such as Terminal's settings files, links to files or web pages, or scripts.
const IMAGES_AND_PDFS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "heic", "tiff", "bmp", "pdf",
];

/// The file at `path`, as it really is, if it may be opened in Preview: an image or a PDF by the
/// name of the file a link names, inside the project folder `root`, below no hidden name (as the
/// sidebar lists none), and neither a program, nor an alias, nor set to open in an app of its own.
/// Otherwise a line to show the person. The file is judged by what it really is, so a link in the
/// project that leads out of it is no more openable than the file it leads to; and a file that is
/// outside the folder, or hidden, gets the line of a file that isn't there, which says nothing of
/// whether it is: the window can't find out which files are on the disk.
fn openable(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let name = path
        .file_name()
        .map_or_else(|| path.to_string_lossy(), |name| name.to_string_lossy());
    let cannot = || cannot_open(path);
    if !path.is_absolute() {
        return Err(cannot());
    }
    let real = std::fs::canonicalize(path).map_err(|_| cannot())?;
    let real_root = std::fs::canonicalize(root).map_err(|_| cannot())?;
    let known = real
        .strip_prefix(&real_root)
        .is_ok_and(|below| !file_scope::is_hidden_below(below));
    if !known {
        return Err(cannot());
    }
    let image_or_pdf = real.extension().is_some_and(|extension| {
        let extension = extension.to_string_lossy().to_lowercase();
        IMAGES_AND_PDFS.contains(&extension.as_str())
    });
    if !image_or_pdf {
        return Err(format!(
            "“{name}” isn’t an image or a PDF, so Redlines doesn’t open it."
        ));
    }
    let metadata = std::fs::metadata(&real).map_err(|_| cannot())?;
    if !metadata.is_file() {
        return Err(cannot());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 != 0 {
            return Err(format!(
                "“{name}” is a program, so Redlines doesn’t open it."
            ));
        }
    }
    #[cfg(target_os = "macos")]
    finder::check(&real).map_err(|refusal| match refusal {
        finder::Refusal::Alias => format!("“{name}” is an alias, so Redlines doesn’t open it."),
        finder::Refusal::OwnApp => {
            format!("“{name}” is set to open in another app, so Redlines doesn’t open it.")
        }
        finder::Refusal::Unreadable => cannot(),
    })?;
    Ok(real)
}

/// What the Finder keeps about a file beside its name, which `open` would follow: an alias, a
/// regular file that opens what it points to (even an app), whatever its name; and Get Info's
/// Open With, the app this one file opens in. Archives made with `tar` or Archive Utility keep
/// both, though git doesn't.
#[cfg(target_os = "macos")]
mod finder {
    use std::ffi::{CStr, CString};
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;

    /// Why a file may not be opened.
    #[derive(Debug, PartialEq)]
    pub enum Refusal {
        Alias,
        OwnApp,
        /// Its attributes can't be read, so what it is can't be told.
        Unreadable,
    }

    /// The Finder's flag for an alias, in the flags of `com.apple.FinderInfo` (bytes 8 and 9, big
    /// endian).
    const IS_ALIAS: u16 = 0x8000;

    pub fn check(file: &Path) -> Result<(), Refusal> {
        let file = CString::new(file.as_os_str().as_bytes()).map_err(|_| Refusal::Unreadable)?;
        let mut info = [0u8; 32];
        let read = attribute(&file, c"com.apple.FinderInfo", Some(&mut info))?;
        if read.is_some_and(|read| read >= 10)
            && u16::from_be_bytes([info[8], info[9]]) & IS_ALIAS != 0
        {
            return Err(Refusal::Alias);
        }
        if attribute(&file, c"com.apple.LaunchServices.OpenWith", None)?.is_some() {
            return Err(Refusal::OwnApp);
        }
        Ok(())
    }

    /// Reads the extended attribute `name` into `value`, or only its size without one: None when
    /// the file has no such attribute, or its disk keeps none.
    fn attribute(
        file: &CStr,
        name: &CStr,
        value: Option<&mut [u8]>,
    ) -> Result<Option<usize>, Refusal> {
        let (buffer, size) = match value {
            Some(value) => (value.as_mut_ptr().cast(), value.len()),
            None => (std::ptr::null_mut(), 0),
        };
        // SAFETY: both names end in NUL, and the buffer is `size` bytes long, or null to ask for
        // the size alone.
        let read = unsafe { libc::getxattr(file.as_ptr(), name.as_ptr(), buffer, size, 0, 0) };
        if let Ok(read) = usize::try_from(read) {
            return Ok(Some(read));
        }
        match std::io::Error::last_os_error().raw_os_error() {
            Some(libc::ENOATTR | libc::ENOTSUP) => Ok(None),
            _ => Err(Refusal::Unreadable),
        }
    }
}

/// The command that opens an image or a PDF. On the Mac it names Preview, which opens images and
/// PDFs alone: not the app the file is set to open in, and not what an alias points to.
fn viewer(file: &Path) -> std::process::Command {
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("open");
        command.args(["-a", "Preview"]).arg(file);
        command
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(file);
        command
    }
}

/// The extensions, lowercase, of the Markdown documents: Markdown and its R Markdown and Quarto
/// dialects (format §9.1). `MARKDOWN_EXTENSIONS` in `src/file-names.ts` is the same table, and a
/// test says they agree (`document_types.rs`).
pub const MARKDOWN: &[(&str, &[&str])] =
    &[("gfm", &["md", "markdown"]), ("pandoc", &["qmd", "rmd"])];

/// The extensions, lowercase, of the Plain-only documents, by group: text and code, which open in
/// Plain with no ledger (format §9.1). `PLAIN_ONLY_EXTENSIONS` in `src/file-names.ts` is the same
/// table, and the bundle declares them in `document-types.plist`, for Finder's Open With.
pub const PLAIN_ONLY: &[(&str, &[&str])] = &[
    ("text", &["txt", "text", "log"]),
    (
        "data",
        &[
            "json", "jsonc", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "csv", "tsv",
            "xml", "plist",
        ],
    ),
    (
        "web",
        &[
            "html", "htm", "css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts",
            "tsx", "svg",
        ],
    ),
    (
        "code",
        &[
            "py", "rb", "go", "rs", "swift", "java", "kt", "c", "h", "cc", "cpp", "hpp", "cs",
            "php", "lua", "r", "sql", "sh", "bash", "zsh", "ps1",
        ],
    ),
];

/// Every extension, lowercase, of the documents Redlines opens and edits.
pub fn document_extensions() -> impl Iterator<Item = &'static str> {
    MARKDOWN
        .iter()
        .chain(PLAIN_ONLY)
        .flat_map(|(_, each)| each.iter().copied())
}

/// The folder the sidebar of a window shows for its document: the project folder, or none when
/// the project is too broad (`src/ui/sidebar.ts`): the file opens on its own (#451).
fn sidebar_folder(document: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let root = root_of(document, home);
    (!root.too_broad).then(|| PathBuf::from(root.folder))
}

/// What is done with a folder the first time it is shown, and whether its subfolders are shown
/// too (not when the project is too broad: then only the document's own folder).
type FolderShown = Box<dyn Fn(&Path, bool) + Send + Sync>;

/// The folders the sidebars show: that of each document a window showed that the person opened or
/// saved (`file_scope::held`, and the project a window asks for, `project_of`). The sidebar opens
/// documents in them, though the window names none: what it may use is decided by what the person
/// was shown. Kept until the app quits.
#[derive(Default)]
pub struct Projects {
    folders: Mutex<Vec<PathBuf>>,
    /// The own folders of documents whose project is too broad: the preview may load their images
    /// and nothing else there is shown (#451). Never listed, read or opened by a window.
    image_only: Mutex<Vec<PathBuf>>,
    /// The folders a document's pictures may come from besides its project (`reach_of`, #1557):
    /// the preview loads their images and nothing else there is shown, listed, read or opened.
    reach: Mutex<Vec<PathBuf>>,
    /// Told of each folder as it is first shown (`on_new_folder`).
    on_new: OnceLock<FolderShown>,
}

impl Projects {
    /// Calls `then` with each folder the first time it is shown, and whether all it holds is shown
    /// (`false` for the own folder of a document whose project is too broad: its files alone).
    /// The folders are the projects the sidebars show and, for pictures, the reach of each document
    /// (`reach_of`). The app uses it to let the preview load the images of those and of no other
    /// folder (`images`). Only the first call counts.
    pub fn on_new_folder(&self, then: impl Fn(&Path, bool) + Send + Sync + 'static) {
        let _ = self.on_new.set(Box::new(then));
    }

    /// Notes that a window shows the file at `file`, which the person opened: the sidebar shows its
    /// project.
    pub fn show(&self, file: &Path) {
        self.show_with(file, std::env::home_dir().as_deref());
    }

    /// `show`, with the home folder it works from given.
    pub(crate) fn show_with(&self, file: &Path, home: Option<&Path>) {
        if !is_direct(file) {
            return;
        }
        self.show_project(file, home);
        // Its pictures may come from further than its project (#1557), and from nothing else.
        if let Some(reach) = reach_of(file, home) {
            self.show_reach(reach);
        }
    }

    /// Tells of the folder the pictures of a document may come from, the first time.
    fn show_reach(&self, reach: PathBuf) {
        let mut shown = self
            .reach
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if shown.contains(&reach) {
            return;
        }
        shown.push(reach.clone());
        drop(shown);
        if let Some(then) = self.on_new.get() {
            then(&reach, true);
        }
    }

    /// The folders pictures may come from besides the projects: for the images alone.
    pub fn reach_folders(&self) -> Vec<PathBuf> {
        self.reach
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    fn show_project(&self, file: &Path, home: Option<&Path>) {
        // Where the project is too broad, no folder is shown: `list_folder`, `real_path` and
        // `open_default` give a window nothing of the home folder or what is above it. Only the
        // document's own folder, where paste and crop write its images, loads them in the preview.
        let Some(folder) = sidebar_folder(file, home) else {
            let own = file.parent().unwrap_or(file).to_path_buf();
            let mut only = self
                .image_only
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if only.contains(&own) {
                return;
            }
            only.push(own.clone());
            drop(only);
            if let Some(then) = self.on_new.get() {
                then(&own, false);
            }
            return;
        };
        let mut folders = self
            .folders
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if folders.contains(&folder) {
            return;
        }
        folders.push(folder.clone());
        // Not under the lock, which the callback has no business holding.
        drop(folders);
        if let Some(then) = self.on_new.get() {
            then(&folder, true);
        }
    }

    pub fn folders(&self) -> Vec<PathBuf> {
        self.folders
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }
}

/// The line to show the person for a file that can't be opened.
fn cannot_open(path: &Path) -> String {
    let name = path
        .file_name()
        .map_or_else(|| path.to_string_lossy(), |name| name.to_string_lossy());
    format!("Couldn’t open “{name}”.")
}

/// Whether the sidebar showing the folder `root` lists `path`, which is `root` itself or below it:
/// each name on the way is one that the folder before it lists as the sidebar lists it
/// (`list_with`), so none is hidden, and none is ignored by git.
fn shown_below(root: &Path, path: &Path, global_excludes: bool) -> Result<(), ()> {
    let below = path.strip_prefix(root).map_err(|_| ())?;
    let mut names = Vec::new();
    for name in below.components() {
        let std::path::Component::Normal(name) = name else {
            return Err(());
        };
        names.push(name);
    }
    // The last name is looked for in a listing of its folder, which is one listing however deep it
    // is. The folders above it are not listed again: none may be hidden (a string test), and none
    // may be ignored by git (`ignored_above`, which reads ignore files, not folders).
    let Some((last, above)) = names.split_last() else {
        return Ok(());
    };
    if above
        .iter()
        .any(|name| name.to_string_lossy().starts_with('.'))
        || ignored_above(root, above, global_excludes)
    {
        return Err(());
    }
    let folder = root.join(above.iter().collect::<PathBuf>());
    // A link on the way may lead out of the project and back in, to a hidden folder.
    let (Ok(real_root), Ok(real_folder)) =
        (std::fs::canonicalize(root), std::fs::canonicalize(&folder))
    else {
        return Err(());
    };
    if real_folder
        .strip_prefix(&real_root)
        .is_ok_and(file_scope::is_hidden_below)
    {
        return Err(());
    }
    let listed = list_with(root, &folder, global_excludes)
        .map_err(|_| ())?
        .into_iter()
        .any(|entry| entry.name == last.to_string_lossy());
    if listed { Ok(()) } else { Err(()) }
}

/// Whether git ignores one of the folders `above` that lead down from `root`, as `list_with`'s
/// walk would leave it out of its folder's listing: by the `.gitignore` files from the
/// repository's top down, the repository's `.git/info/exclude` and, with `global_excludes`, the
/// person's own. Without a repository, as for the walk, nothing is ignored.
fn ignored_above(root: &Path, above: &[&std::ffi::OsStr], global_excludes: bool) -> bool {
    use ignore::gitignore::{Gitignore, GitignoreBuilder};
    let Some(top) = root.ancestors().find(|folder| folder.join(".git").exists()) else {
        return false;
    };
    let with_ignore_file_of = |matchers: &mut Vec<Gitignore>, folder: &Path| {
        let mut builder = GitignoreBuilder::new(folder);
        if builder.add(folder.join(".gitignore")).is_none()
            && let Ok(built) = builder.build()
        {
            matchers.push(built);
        }
    };
    // Outermost first; the innermost match decides.
    let mut matchers: Vec<Gitignore> = Vec::new();
    if global_excludes {
        matchers.push(Gitignore::global().0);
    }
    let mut exclude = GitignoreBuilder::new(top);
    let _ = exclude.add(top.join(".git").join("info").join("exclude"));
    matchers.extend(exclude.build());
    // From the repository's top to the project folder, then down through the names.
    let mut folder = top.to_path_buf();
    with_ignore_file_of(&mut matchers, &folder);
    for part in root.strip_prefix(top).unwrap_or(Path::new("")).components() {
        folder.push(part);
        with_ignore_file_of(&mut matchers, &folder);
    }
    for name in above {
        folder.push(name);
        let ignored = matchers
            .iter()
            .rev()
            .map(|matcher| matcher.matched(&folder, true))
            .find(|found| !found.is_none())
            .is_some_and(|found| found.is_ignore());
        if ignored {
            return true;
        }
        with_ignore_file_of(&mut matchers, &folder);
    }
    false
}

/// The file at `path`, as it really is, if the sidebar showing the folder `root` lists it: below
/// the root through folders the sidebar lists, neither hidden nor ignored by git, and a plain file
/// inside the root, also when a link names it. Otherwise a line to show the person. Each folder on
/// the way is listed as the sidebar lists it (`shown_below`).
fn shown_file(root: &Path, path: &Path, global_excludes: bool) -> Result<PathBuf, String> {
    let cannot = || cannot_open(path);
    let below = path.strip_prefix(root).map_err(|_| cannot())?;
    if below.components().next().is_none() {
        return Err(cannot());
    }
    shown_below(root, path, global_excludes).map_err(|()| cannot())?;
    // A link the sidebar lists may name a file anywhere: what is read or written is that file.
    let real = std::fs::canonicalize(path).map_err(|_| cannot())?;
    let real_root = std::fs::canonicalize(root).map_err(|_| cannot())?;
    let inside = real.strip_prefix(&real_root).map_err(|_| cannot())?;
    let hidden = file_scope::is_hidden_below(inside);
    if hidden || !std::fs::metadata(&real).is_ok_and(|metadata| metadata.is_file()) {
        return Err(cannot());
    }
    Ok(real)
}

/// The file at `path`, as it really is, if the sidebar showing one of `folders` lists it
/// (`shown_file`), by the path as given or as it really is.
pub fn shown_in(
    folders: &[PathBuf],
    path: &Path,
    global_excludes: bool,
) -> Result<PathBuf, String> {
    let real_path = file_scope::real(path);
    for folder in folders {
        let real_folder = file_scope::real(folder);
        let tries = [(folder.as_path(), path), (&real_folder, &real_path)];
        for (folder, path) in tries {
            if path.starts_with(folder)
                && let Ok(real) = shown_file(folder, path, global_excludes)
            {
                return Ok(real);
            }
        }
    }
    Err(cannot_open(path))
}

/// What the window says of a file that isn't a document, which Redlines doesn't open, however it
/// is asked to (`NOT_A_DOCUMENT` in `src/host.ts`).
pub const NOT_A_DOCUMENT: &str = "Redlines opens Markdown and text files.";

/// Whether the file at `path` is a document, by its name (`document_extensions`).
pub fn is_document(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        let own = extension.to_string_lossy().to_lowercase();
        document_extensions().any(|each| each == own)
    })
}

/// `real`, the file at `path`, if it is a document by the name of the file a link names.
fn document(real: PathBuf, path: &Path) -> Result<PathBuf, String> {
    if is_document(&real) {
        Ok(real)
    } else {
        Err(cannot_open(path))
    }
}

/// `shown_file`, if it is a document.
#[cfg(test)]
fn document_file(root: &Path, path: &Path, global_excludes: bool) -> Result<PathBuf, String> {
    document(shown_file(root, path, global_excludes)?, path)
}

/// The project folder of the document at `path` (`root_of`), for a document the person opened or
/// saved and no other path (`project_of`). Asking for the project of such a document is what shows
/// it, so that the sidebar, which has the folder from this answer, can then list it
/// (`list_folder`) and the window can learn what is in it (`real_path`): no other call has to come
/// first.
#[tauri::command(async)]
pub fn project_root(app: AppHandle, path: String) -> Result<ProjectRoot, String> {
    project_of(
        &app.fs_scope(),
        &app.state::<Projects>(),
        &path,
        std::env::home_dir().as_deref(),
    )
}

/// `project_root`, with the app's parts: the project of the document at `path`, shown, if the scope
/// allows the document and the path is one as a dialog gives it (`is_direct`). The search for a
/// `.git` would tell a window which paths have a repository above them, and which folder holds it,
/// so for any other path one line refuses (`file_scope::refusal`), which says nothing of whether
/// the path is there (design, 6.5).
fn project_of(
    scope: &tauri::fs::Scope,
    projects: &Projects,
    path: &str,
    home: Option<&Path>,
) -> Result<ProjectRoot, String> {
    let file = Path::new(path);
    if is_direct(file) && file_scope::show(scope, projects, path) {
        Ok(root_of(file, home))
    } else {
        Err(file_scope::refusal(file))
    }
}

/// The entries of a folder that a sidebar shows, inside the project folder `root` that it shows
/// (`list_shown`).
#[tauri::command(async)]
pub fn list_folder(app: AppHandle, root: String, folder: String) -> Result<Vec<FileEntry>, String> {
    let shown = app.state::<Projects>().folders();
    list_shown(&shown, Path::new(&root), Path::new(&folder))
}

/// Lets the windows read and write a document that the sidebar of a project a window shows lists
/// (`shown_in`, `Projects`), as the open dialog does for a file the person picks there: the file it
/// really is, which is what the file system plugin asks about. Fails with a line to show the
/// person.
#[tauri::command(async)]
pub fn allow_document(app: AppHandle, path: String) -> Result<(), String> {
    let path = Path::new(&path);
    let folders = app.state::<Projects>().folders();
    let real = document(shown_in(&folders, path, true)?, path)?;
    app.fs_scope()
        .allow_file(&real)
        .map_err(|_| cannot_open(path))
}

/// The extensions, lowercase, of the files a document names to be read with it, and of no others:
/// a bibliography (BibTeX, or CSL JSON, which is also what Quarto's freeze file is), a CSL style,
/// and an include, a Markdown or Quarto document. Not every document: a `config.toml` or a
/// `prod.env` beside the document is no file it names.
const NAMED_EXTENSIONS: &[&str] = &[
    "bib", "bibtex", "json", "csl", "qmd", "rmd", "md", "markdown",
];

/// The most bytes of a named file a window is given: more than any bibliography or style.
const MAX_NAMED_BYTES: u64 = 16 * 1024 * 1024;

/// The line to show the person for a named file that can't be read.
fn cannot_read(path: &Path) -> String {
    let name = path
        .file_name()
        .map_or_else(|| path.to_string_lossy(), |name| name.to_string_lossy());
    format!("Couldn’t read “{name}”.")
}

/// The text of a file that a document names, inside a project a sidebar shows (`shown_in`: below
/// the folder, neither hidden nor ignored by git, and inside it as it really is, through any link),
/// by the extension of the file it really is: a bibliography, a style or an include
/// (`NAMED_EXTENSIONS`). It must be UTF-8 text with no NUL in it, no larger than
/// `MAX_NAMED_BYTES`. Otherwise the line to show the person.
fn named_text(folders: &[PathBuf], path: &Path) -> Result<String, String> {
    use std::io::Read;
    let cannot = || cannot_read(path);
    let real = shown_in(folders, path, true).map_err(|_| cannot())?;
    let named = real.extension().is_some_and(|extension| {
        let own = extension.to_string_lossy().to_lowercase();
        NAMED_EXTENSIONS.contains(&own.as_str())
    });
    if !named {
        return Err(cannot());
    }
    let file = crate::images::open(&real).map_err(|_| cannot())?;
    // Of the file opened, whatever is at its path by now: no pipe, folder or device.
    let metadata = file.metadata().map_err(|_| cannot())?;
    if !metadata.is_file() || metadata.len() > MAX_NAMED_BYTES {
        return Err(cannot());
    }
    let mut bytes = Vec::new();
    file.take(MAX_NAMED_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| cannot())?;
    if bytes.len() as u64 > MAX_NAMED_BYTES || bytes.contains(&0) {
        return Err(cannot());
    }
    String::from_utf8(bytes).map_err(|_| cannot())
}

/// The text of a file that a window's document names and reads with it: its bibliography, its CSL
/// style, or a file it includes (`named_text`), for the editor and for Export to Word. The window
/// is given the text only: the file isn't added to its scope, so it may not open or write it, as it
/// may a document the sidebar opens (`allow_document`). Fails with a line to show the person.
#[tauri::command(async)]
pub fn read_named_file(app: AppHandle, path: String) -> Result<String, String> {
    let folders = app.state::<Projects>().folders();
    named_text(&folders, Path::new(&path))
}

/// The most bytes one added entry may be (a BibTeX entry is far smaller).
const MAX_APPENDED_BYTES: usize = 64 * 1024;

/// Adds `text`, a BibTeX entry, to the end of the bibliography at `path`, which is made when it
/// isn't there: Insert Citation's write. The file must be a `.bib` or `.bibtex` one, as it really
/// is, inside a project a sidebar shows and neither hidden nor ignored (`shown_in`); a new one is
/// made in a folder that is. Nothing already in it is changed: the entry goes after a blank line.
fn append_bibliography(folders: &[PathBuf], path: &Path, text: &str) -> Result<(), String> {
    use std::io::{Read, Write};
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string());
    let cannot = || {
        format!(
            "Couldn’t add to “{}”.",
            name.clone()
                .unwrap_or_else(|| path.to_string_lossy().to_string())
        )
    };
    let bibliography = path.extension().is_some_and(|extension| {
        let own = extension.to_string_lossy().to_lowercase();
        own == "bib" || own == "bibtex"
    });
    if !bibliography || text.is_empty() || text.len() > MAX_APPENDED_BYTES || text.contains('\0') {
        return Err(cannot());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true).append(true);
    let (mut file, existing) = if std::fs::symlink_metadata(path).is_ok() {
        let real = shown_in(folders, path, true).map_err(|_| cannot())?;
        let file = options.open(&real).map_err(|_| cannot())?;
        (file, true)
    } else {
        // A new file: in a folder the sidebar shows, with a name that isn't hidden.
        let parent = path.parent().ok_or_else(cannot)?;
        let real_parent = std::fs::canonicalize(parent).map_err(|_| cannot())?;
        let hidden_name = name.as_deref().is_none_or(|name| name.starts_with('.'));
        let inside = folders.iter().any(|folder| {
            real_parent
                .strip_prefix(file_scope::real(folder))
                .is_ok_and(|below| !file_scope::is_hidden_below(below))
        });
        if hidden_name || !inside {
            return Err(cannot());
        }
        let file = options
            .create_new(true)
            .open(real_parent.join(name.as_deref().unwrap_or_default()))
            .map_err(|_| cannot())?;
        (file, false)
    };
    let mut before = Vec::new();
    if existing {
        let metadata = file.metadata().map_err(|_| cannot())?;
        if !metadata.is_file() || metadata.len() > MAX_NAMED_BYTES {
            return Err(cannot());
        }
        (&file)
            .take(MAX_NAMED_BYTES)
            .read_to_end(&mut before)
            .map_err(|_| cannot())?;
    }
    // A blank line between the entry before and this one.
    let gap = if before.iter().all(u8::is_ascii_whitespace) || before.ends_with(b"\n\n") {
        ""
    } else if before.ends_with(b"\n") {
        "\n"
    } else {
        "\n\n"
    };
    let mut entry = format!("{gap}{text}");
    if !entry.ends_with('\n') {
        entry.push('\n');
    }
    file.write_all(entry.as_bytes()).map_err(|_| cannot())
}

/// Adds a BibTeX entry to a document's bibliography (`append_bibliography`). Fails with a line to
/// show the person.
#[tauri::command(async)]
pub fn append_bibliography_entry(app: AppHandle, path: String, text: String) -> Result<(), String> {
    let folders = app.state::<Projects>().folders();
    append_bibliography(&folders, Path::new(&path), &text)
}

/// A window asks to load the images of its document's project, and of its reach (`reach_of`,
/// #1557): it may when it may use the document (`file_scope::held`), which shows both and lets the
/// page load their images (`images`). The page asks, and waits for the answer, so that the images
/// it draws next can load. The answer is the folder the pictures may come from besides the project,
/// which the page leaves to the preview; None for a document the window may not use. With no home
/// folder known it is the project's own folder.
#[tauri::command(async)]
pub fn show_images(app: AppHandle, path: String) -> Option<String> {
    if !file_scope::held(&app, &path) {
        return None;
    }
    let file = Path::new(&path);
    let home = std::env::home_dir();
    let reach =
        reach_of(file, home.as_deref()).unwrap_or_else(|| root_of(file, home.as_deref()).folder());
    Some(reach.to_string_lossy().into_owned())
}

/// Opens an image or a PDF inside the project folder `root` in Preview, or on other systems in its
/// default app (`openable_in`, `viewer`), if a sidebar shows that folder (`Projects`). A picture,
/// but no PDF, may also be in the reach of a document (`reach_of`, #1557): the `root` is that
/// folder then. Fails with a line to show the person.
#[tauri::command(async)]
pub fn open_default(app: AppHandle, root: String, path: String) -> Result<(), String> {
    let projects = app.state::<Projects>();
    let shown = projects.folders();
    // The file as it really is, so that what opens is what was checked.
    let real = openable_in(&shown, Path::new(&root), Path::new(&path)).or_else(|refusal| {
        openable_picture_in(
            &projects.reach_folders(),
            Path::new(&root),
            Path::new(&path),
        )
        .map_err(|_| refusal)
    })?;
    let opened = viewer(&real).status().is_ok_and(|status| status.success());
    if opened {
        Ok(())
    } else {
        Err(cannot_open(&real))
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{PermissionsExt, symlink};
    use std::path::PathBuf;

    /// A new empty folder for one test.
    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("redlines-project-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// Writes each file, making its folders; a name ending in `/` is an empty folder.
    fn make(at: &Path, files: &[&str]) {
        for file in files {
            let path = at.join(file);
            if file.ends_with('/') {
                fs::create_dir_all(&path).unwrap();
            } else {
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(&path, "").unwrap();
            }
        }
    }

    /// The file system plugin's scope, as the app starts with it: empty.
    fn scope() -> tauri::fs::Scope {
        let app = tauri::test::mock_app();
        tauri::fs::Scope::new(
            &app,
            &tauri::utils::config::FsScope::AllowedPaths(Vec::new()),
        )
        .inspect(file_scope::follow_links)
        .unwrap()
    }

    /// The path to `path` from wherever the app was started: up to the disk's root, and down
    /// again. It is relative, and it reaches the same place.
    fn from_the_app(path: &Path) -> PathBuf {
        let up: PathBuf = std::env::current_dir()
            .unwrap()
            .components()
            .skip(1)
            .map(|_| "..")
            .collect();
        let relative = up.join(path.strip_prefix("/").unwrap());
        assert!(relative.is_relative());
        assert_eq!(
            fs::canonicalize(&relative).unwrap(),
            fs::canonicalize(path).unwrap()
        );
        relative
    }

    #[test]
    fn a_path_with_a_way_out_in_it_shows_no_project() {
        let disk = folder("show-way-out");
        make(
            &disk,
            &[
                "other-repo/.git/",
                "other-repo/payroll/salaries.csv",
                "desktop/x.md",
            ],
        );
        let projects = Projects::default();
        // The file is on the desktop, but the folders the path names on the way to it include a
        // repository that the person never opened, and the search for a `.git` follows the names.
        projects.show(&disk.join("other-repo/../desktop/x.md"));
        assert!(projects.folders().is_empty());
        // As the person's own dialogs give it, the same file shows the project it is in.
        projects.show(&disk.join("desktop/x.md"));
        assert_eq!(projects.folders(), [disk.join("desktop")]);
        // A path that leads from wherever the app was started shows nothing either.
        let other = Projects::default();
        other.show(Path::new("x.md"));
        other.show(Path::new("desktop/x.md"));
        assert!(other.folders().is_empty());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn asking_for_the_project_of_a_document_the_person_opened_shows_it_and_no_other() {
        let disk = folder("project-of");
        make(
            &disk,
            &[
                "notes/.git/",
                "notes/plan.md",
                "other/.git/",
                "other/secret.md",
            ],
        );
        let (scope, projects) = (scope(), Projects::default());
        scope.allow_file(disk.join("notes/plan.md")).unwrap();
        let ask = |path: PathBuf| project_of(&scope, &projects, &path.to_string_lossy(), None);

        // A document the window wasn't given: refused, and nothing is shown.
        assert!(ask(disk.join("other/secret.md")).is_err());
        assert!(projects.folders().is_empty());
        // A document it was given, by a path that names another repository on the way and
        // leaves it: refused, and not the project of that repository.
        assert!(ask(disk.join("other/../notes/plan.md")).is_err());
        assert!(projects.folders().is_empty());
        // As the dialog gave it: the project is shown, which the sidebar, with the folder from this
        // answer, then lists, and no folder it doesn't show.
        let answer = ask(disk.join("notes/plan.md"));
        assert_eq!(answer, Ok(root(&disk.join("notes"), true, false)));
        let shown = projects.folders();
        assert_eq!(shown, [disk.join("notes")]);
        let notes = disk.join("notes");
        assert!(list_shown_with(&shown, &notes, &notes, false).is_ok());
        let other = disk.join("other");
        assert!(list_shown_with(&shown, &other, &other, false).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_window_learns_of_no_repository_by_asking_for_the_project_of_a_path_it_was_not_given() {
        let disk = folder("project-of-probe");
        make(
            &disk,
            &[
                "probe/.git/",
                "probe/payroll/salaries.csv",
                "plain/notes/draft.md",
                "notes/plan.md",
            ],
        );
        let (scope, projects) = (scope(), Projects::default());
        scope.allow_file(disk.join("notes/plan.md")).unwrap();
        let ask = |path: &Path| project_of(&scope, &projects, &path.to_string_lossy(), None);

        // Files, folders and names that aren't there, whether or not a repository is above them:
        // the answer was where the repository is, or that there is none.
        for name in [
            "probe/payroll/salaries.csv",
            "probe/payroll",
            "probe",
            "probe/payroll/none.csv",
            "plain/notes/draft.md",
            "plain/notes",
            "plain/notes/missing.md",
            "notes",
        ] {
            assert!(ask(&disk.join(name)).is_err(), "{name}");
        }
        // A file it was given, by a path through folders it wasn't: the search for a repository
        // follows the names, so it would find the one on the way.
        assert!(ask(&disk.join("probe/payroll/../../notes/plan.md")).is_err());
        assert!(ask(&disk.join("plain/../notes/plan.md")).is_err());
        // A path that starts from wherever the app was started says nothing of where that is, and
        // an empty one names no place.
        assert!(ask(Path::new("notes/plan.md")).is_err());
        assert!(ask(Path::new("")).is_err());
        // Nothing of all that was shown.
        assert!(projects.folders().is_empty());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_document_given_by_a_link_has_the_project_of_the_path_it_was_given_by() {
        let disk = folder("project-of-link");
        make(&disk, &["work/.git/", "work/real.md", "notes/.git/"]);
        symlink(disk.join("work/real.md"), disk.join("notes/plan.md")).unwrap();
        let (scope, projects) = (scope(), Projects::default());
        // As the open dialog gives it: the path the person went through.
        scope.allow_file(disk.join("notes/plan.md")).unwrap();
        let ask = |path: PathBuf| project_of(&scope, &projects, &path.to_string_lossy(), None);

        assert_eq!(
            ask(disk.join("notes/plan.md")),
            Ok(root(&disk.join("notes"), true, false))
        );
        assert_eq!(projects.folders(), [disk.join("notes")]);
        // The file it is a link to is the person's too (under the spelling the scope was told of:
        // a temp folder is itself spelled through a link on macOS), and has its own project.
        scope.allow_file(disk.join("work/real.md")).unwrap();
        assert_eq!(
            ask(disk.join("work/real.md")),
            Ok(root(&disk.join("work"), true, false))
        );
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn what_is_refused_of_a_project_reads_alike_whatever_is_there() {
        let disk = folder("project-of-alike");
        make(
            &disk,
            &[
                "probe/.git/",
                "probe/payroll/salaries.csv",
                "plain/draft.md",
            ],
        );
        let (scope, projects) = (scope(), Projects::default());
        for path in [
            // A file and a folder in a repository, and what isn't there.
            disk.join("probe/payroll/salaries.csv"),
            disk.join("probe/payroll"),
            disk.join("probe/payroll/none.csv"),
            disk.join("probe"),
            // With no repository above, and by a way out through `..`.
            disk.join("plain/draft.md"),
            disk.join("plain/none.md"),
            disk.join("plain/../probe/payroll/salaries.csv"),
            disk.join("plain/../probe/payroll/none.csv"),
            // From nowhere: no place at all, a name, and the way from where the app was started to
            // a file that is there.
            PathBuf::new(),
            PathBuf::from("draft.md"),
            from_the_app(&disk.join("plain/draft.md")),
        ] {
            let line = project_of(&scope, &projects, &path.to_string_lossy(), None).unwrap_err();
            // One line, which has none of the file system's own words and none of what is there.
            assert_eq!(
                line,
                format!("Redlines doesn’t look at {}.", path.display())
            );
        }
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_path_from_wherever_the_app_was_started_to_a_document_the_person_opened_is_refused() {
        // The tests run from the crate's folder, where its manifest is: a file the scope allows,
        // which a path with no `..` in it reaches from there.
        let manifest = std::env::current_dir().unwrap().join("Cargo.toml");
        assert!(manifest.is_file(), "{manifest:?}");
        let (scope, projects) = (scope(), Projects::default());
        scope.allow_file(&manifest).unwrap();
        for path in ["Cargo.toml", "./Cargo.toml"] {
            assert!(project_of(&scope, &projects, path, None).is_err(), "{path}");
        }
        assert!(projects.folders().is_empty());
        // As the person's dialog gives it, the same file has its project.
        let absolute = manifest.to_string_lossy();
        assert!(project_of(&scope, &projects, &absolute, None).is_ok());
    }

    #[test]
    fn a_folder_is_told_of_once_when_first_shown() {
        let repo = folder("images");
        let home = folder("images-elsewhere-home");
        make(&repo, &[".git/", "docs/plan.md"]);
        let told = std::sync::Arc::new(Mutex::new(Vec::<(PathBuf, bool)>::new()));
        let projects = Projects::default();
        let log = told.clone();
        projects.on_new_folder(move |folder, whole| {
            log.lock().unwrap().push((folder.to_path_buf(), whole))
        });
        projects.show_with(&repo.join("docs/plan.md"), Some(&home));
        projects.show_with(&repo.join("docs/other.md"), Some(&home));
        // The project, and the reach its pictures have besides it (#1557): each once.
        assert_eq!(
            *told.lock().unwrap(),
            [(repo.clone(), true), (home.clone(), true)]
        );
        // The reach is no folder a sidebar shows.
        assert_eq!(projects.folders(), std::slice::from_ref(&repo));
        assert_eq!(projects.reach_folders(), std::slice::from_ref(&home));
        fs::remove_dir_all(&repo).unwrap();
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_document_in_the_home_folder_shows_no_folder_and_a_window_learns_nothing_of_it() {
        let home = folder("images-home");
        let told = std::sync::Arc::new(Mutex::new(Vec::<(PathBuf, bool)>::new()));
        let projects = Projects::default();
        let log = told.clone();
        projects.on_new_folder(move |folder, whole| {
            log.lock().unwrap().push((folder.to_path_buf(), whole));
        });
        make(&home, &["note.md", "notes/plan.md", "Private/"]);
        projects.show_with(&home.join("note.md"), Some(&home));
        // Its own folder is told of, for its images alone; no sidebar has it. So is its reach, the
        // home folder with all it holds, for its pictures alone (#1557).
        assert_eq!(
            *told.lock().unwrap(),
            [(home.clone(), false), (home.clone(), true)]
        );
        assert!(projects.folders().is_empty());
        // So nothing of it is listed, read or opened, as no sidebar shows it.
        assert!(list_shown(&projects.folders(), &home, &home).is_err());
        assert!(openable_in(&projects.folders(), &home, &home.join("note.md")).is_err());
        // Nor a folder above it.
        projects.show_with(&home.join("notes/plan.md"), Some(&home.join("notes")));
        assert!(projects.folders().is_empty());
        // Shown twice, told of once.
        projects.show_with(&home.join("note.md"), Some(&home));
        assert_eq!(told.lock().unwrap().len(), 4);
        fs::remove_dir_all(&home).unwrap();
    }

    /// Drives the tests tell of: a folder is on the drive whose name its path starts with, one
    /// folder below the root `/disks`.
    struct Fake;
    impl Drives for Fake {
        fn same(&self, a: &Path, b: &Path) -> bool {
            self.root(a) == self.root(b)
        }
        fn root(&self, folder: &Path) -> PathBuf {
            let mut parts = folder.components();
            match (parts.next(), parts.next(), parts.next()) {
                (Some(root), Some(disks), Some(name)) if disks.as_os_str() == "disks" => {
                    PathBuf::from(root.as_os_str())
                        .join("disks")
                        .join(name.as_os_str())
                }
                _ => PathBuf::from("/"),
            }
        }
    }

    #[test]
    fn pictures_may_come_from_anywhere_in_the_home_folder_with_or_without_a_repository() {
        let disk = folder("reach-home");
        make(
            &disk,
            &[
                "ada/notes/plan.md",
                "ada/shared/map.png",
                "ada/repo/.git/",
                "ada/repo/doc.md",
            ],
        );
        let home = disk.join("ada");
        // A document in a plain folder, in a repository, and in the home folder itself: the home
        // folder, as given.
        for document in ["ada/notes/plan.md", "ada/repo/doc.md", "ada/plan.md"] {
            assert_eq!(
                reach_with(&disk.join(document), Some(&home), &Fake),
                Some(home.clone()),
                "{document}"
            );
        }
        // Where the home folder isn't known, the project alone has pictures.
        assert_eq!(
            reach_with(&disk.join("ada/notes/plan.md"), None, &Fake),
            None
        );
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn pictures_may_come_from_the_drive_of_a_document_that_is_not_on_the_home_folders() {
        let home = Path::new("/disks/main/Users/ada");
        // Another drive: all of it, wherever the document is on it.
        assert_eq!(
            reach_with(
                Path::new("/disks/usb/work/notes/plan.md"),
                Some(home),
                &Fake
            ),
            Some(PathBuf::from("/disks/usb"))
        );
        // The home folder's drive, outside the home folder: the home folder.
        assert_eq!(
            reach_with(
                Path::new("/disks/main/Users/Shared/plan.md"),
                Some(home),
                &Fake
            ),
            Some(home.to_path_buf())
        );
    }

    #[test]
    fn the_reach_is_never_the_whole_disk() {
        let home = Path::new("/disks/main/Users/ada");
        // A document on the system volume, outside the home folder's drive: its own folder.
        assert_eq!(
            reach_with(Path::new("/usr/share/doc/plan.md"), Some(home), &Fake),
            Some(PathBuf::from("/usr/share/doc"))
        );
        // One in the root itself: nothing.
        assert_eq!(reach_with(Path::new("/plan.md"), Some(home), &Fake), None);
    }

    #[test]
    fn the_system_volume_is_no_drive_of_the_home_folders_on_a_mac() {
        // Firmlinks give `/usr/share` and `/Users` one device id on a Mac, so the real disk
        // can't tell them apart, and this document's reach was the home folder.
        let home = std::env::temp_dir();
        for document in ["/usr/share/plan.md", "/System/plan.md", "/bin/plan.md"] {
            let reach = reach_of(Path::new(document), Some(&home));
            if cfg!(target_os = "macos") {
                assert_eq!(
                    reach,
                    Path::new(document).parent().map(Path::to_path_buf),
                    "{document}"
                );
            } else {
                assert!(reach.is_some());
            }
        }
        if cfg!(target_os = "macos") {
            assert_eq!(reach_of(Path::new("/plan.md"), Some(&home)), None);
            // The data volume's parts are the home folder's drive, as before.
            let opt = reach_of(Path::new("/opt/plan.md"), Some(&home));
            assert_eq!(opt, Some(home.clone()));
            assert_eq!(
                reach_of(Path::new("/usr/local/plan.md"), Some(&home)),
                Some(home.clone())
            );
        }
        assert!(!on_system_volume_of(&home));
    }

    #[test]
    fn the_reach_of_a_drive_on_this_disk_is_where_its_device_changes() {
        // The temp folder and the home folder given are on one device here: the home folder.
        let one = folder("reach-disk-one");
        let two = folder("reach-disk-two");
        make(&one, &["plan.md"]);
        assert_eq!(
            reach_of(&one.join("plan.md"), Some(&two)),
            Some(two.clone())
        );
        fs::remove_dir_all(&one).unwrap();
        fs::remove_dir_all(&two).unwrap();
    }

    #[test]
    fn the_preview_is_told_of_a_reach_once_and_no_sidebar_shows_it() {
        let disk = folder("reach-told");
        make(
            &disk,
            &["ada/notes/plan.md", "ada/other/b.md", "ada/shared/map.png"],
        );
        let home = disk.join("ada");
        let told = std::sync::Arc::new(Mutex::new(Vec::<(PathBuf, bool)>::new()));
        let projects = Projects::default();
        let log = told.clone();
        projects.on_new_folder(move |folder, whole| {
            log.lock().unwrap().push((folder.to_path_buf(), whole))
        });
        projects.show_with(&home.join("notes/plan.md"), Some(&home));
        projects.show_with(&home.join("other/b.md"), Some(&home));
        // Two projects, and the one reach, which holds all the home folder holds.
        assert_eq!(
            *told.lock().unwrap(),
            [
                (home.join("notes"), true),
                (home.clone(), true),
                (home.join("other"), true)
            ]
        );
        assert_eq!(projects.folders(), [home.join("notes"), home.join("other")]);
        assert_eq!(projects.reach_folders(), std::slice::from_ref(&home));
        // What the sidebars show is untouched: the reach is no folder a window may list or open.
        assert!(list_shown(&projects.folders(), &home, &home).is_err());
        assert!(openable_in(&projects.folders(), &home, &home.join("shared/map.png")).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn opens_a_picture_but_no_pdf_in_the_reach_of_a_document() {
        let disk = folder("open-reach");
        make(
            &disk,
            &[
                "ada/shared/map.png",
                "ada/shared/plan.pdf",
                "ada/.hidden/secret.png",
                "other/photo.png",
            ],
        );
        let (home, other) = (disk.join("ada"), disk.join("other"));
        let reach = [home.clone()];
        let open = |root: &Path, path: &Path| openable_picture_in(&reach, root, path);
        let map = home.join("shared/map.png");
        assert_eq!(open(&home, &map), Ok(fs::canonicalize(&map).unwrap()));
        // No PDF: nothing a sidebar doesn't show opens but an image.
        assert!(open(&home, &home.join("shared/plan.pdf")).is_err());
        // Nothing hidden, and nothing beside the reach, whatever the root says.
        assert!(open(&home, &home.join(".hidden/secret.png")).is_err());
        assert!(open(&home, &other.join("photo.png")).is_err());
        assert!(open(&other, &other.join("photo.png")).is_err());
        assert!(open(Path::new("/"), &map).is_err());
        // Where nothing is reached, nothing opens.
        assert!(openable_picture_in(&[], &home, &map).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    fn root(folder: &Path, is_repo: bool, too_broad: bool) -> ProjectRoot {
        ProjectRoot {
            folder: folder.to_string_lossy().into_owned(),
            is_repo,
            too_broad,
        }
    }

    /// The names `list` gives, each folder's with a `/` after it.
    /// They leave out what this machine's global git excludes say, which differ from machine to
    /// machine.
    fn names(root: &Path, folder: &Path) -> Vec<String> {
        list_with(root, folder, false)
            .unwrap()
            .into_iter()
            .map(|entry| {
                assert_eq!(Path::new(&entry.path), folder.join(&entry.name));
                if entry.is_dir {
                    format!("{}/", entry.name)
                } else {
                    entry.name
                }
            })
            .collect()
    }

    #[test]
    fn the_root_of_a_document_in_a_repository_is_the_repository() {
        let repo = folder("repo");
        make(&repo, &[".git/", "docs/notes/plan.md"]);
        let home = repo.parent().unwrap();
        assert_eq!(
            root_of(&repo.join("docs/notes/plan.md"), Some(home)),
            root(&repo, true, false)
        );
        // The root is found from the path as given, which the sidebar compares with the document's.
        assert_eq!(
            root_of(&repo.join("plan.md"), Some(home)).folder,
            repo.to_string_lossy()
        );
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn a_git_file_marks_a_repository_too_as_in_a_worktree() {
        let worktree = folder("worktree");
        fs::write(
            worktree.join(".git"),
            "gitdir: /elsewhere/.git/worktrees/w\n",
        )
        .unwrap();
        make(&worktree, &["docs/design.md"]);
        assert_eq!(
            root_of(&worktree.join("docs/design.md"), None),
            root(&worktree, true, false)
        );
        fs::remove_dir_all(&worktree).unwrap();
    }

    #[test]
    fn outside_a_repository_the_root_is_the_documents_own_folder() {
        let notes = folder("notes");
        make(&notes, &["trip/plan.md"]);
        assert_eq!(
            root_of(&notes.join("trip/plan.md"), None),
            root(&notes.join("trip"), false, false)
        );
        fs::remove_dir_all(&notes).unwrap();
    }

    #[test]
    fn the_home_folder_and_the_disks_root_are_too_broad() {
        let home = folder("home");
        make(&home, &["plan.md", "notes/plan.md"]);
        assert_eq!(
            root_of(&home.join("plan.md"), Some(&home)),
            root(&home, false, true)
        );
        // A repository at home, as some keep their settings in, is no project: the document's own
        // folder is, unless that is home itself.
        make(&home, &[".git/"]);
        assert_eq!(
            root_of(&home.join("notes/plan.md"), Some(&home)),
            root(&home.join("notes"), false, false)
        );
        assert_eq!(
            root_of(&home.join("plan.md"), Some(&home)),
            root(&home, true, true)
        );
        // The same folder by another path, here through a link, is still home.
        let link = folder("home-link").join("home");
        symlink(&home, &link).unwrap();
        assert!(root_of(&home.join("plan.md"), Some(&link)).too_broad);
        assert_eq!(
            root_of(Path::new("/plan.md"), None),
            root(Path::new("/"), false, true)
        );
        fs::remove_dir_all(&home).unwrap();
        fs::remove_dir_all(link.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_folder_above_home_and_the_disks_root_by_another_name_are_too_broad() {
        // As /Users is above /Users/ada.
        let users = folder("users");
        make(&users, &["plan.md", "ada/notes/"]);
        assert_eq!(
            root_of(&users.join("plan.md"), Some(&users.join("ada"))),
            root(&users, false, true)
        );
        // Below home is fine.
        assert!(!root_of(&users.join("ada/notes/plan.md"), Some(&users.join("ada"))).too_broad);
        // The disk's root through a link, as /Volumes/Macintosh HD is.
        symlink("/", users.join("disk")).unwrap();
        assert_eq!(
            root_of(&users.join("disk/plan.md"), None),
            root(&users.join("disk"), false, true)
        );
        fs::remove_dir_all(&users).unwrap();
    }

    #[test]
    fn list_leaves_out_hidden_files_and_what_git_ignores() {
        let repo = folder("list");
        make(
            &repo,
            &[
                ".git/",
                ".env",
                ".github/ci.yml",
                "README.md",
                "package.json",
                "docs/design.md",
                "docs/notes.log",
                "docs/node_modules/left-pad/index.js",
                "node_modules/left-pad/index.js",
                "dist/app.js",
                "src/target/",
            ],
        );
        fs::write(repo.join(".gitignore"), "node_modules/\n/dist\n").unwrap();
        fs::write(repo.join("docs/.gitignore"), "*.log\n").unwrap();
        assert_eq!(
            names(&repo, &repo),
            ["README.md", "docs/", "package.json", "src/"]
        );
        // The ignore files of the folders above count, up to the repository's root.
        assert_eq!(names(&repo, &repo.join("docs")), ["design.md"]);
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn list_shows_what_nothing_ignores() {
        let repo = folder("unignored");
        make(&repo, &[".git/", "vendor/left-pad/index.js", "plan.md"]);
        assert_eq!(names(&repo, &repo), ["plan.md", "vendor/"]);
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn list_refuses_a_folder_outside_the_root() {
        let outside = folder("outside");
        make(&outside, &["secret.md", "repo/.git/", "repo/docs/plan.md"]);
        let repo = outside.join("repo");
        assert!(list_with(&repo, &repo.join("docs/../.."), false).is_err());
        assert!(list_with(&repo, &outside, false).is_err());
        // A link inside the root to a folder outside it.
        symlink(&outside, repo.join("out")).unwrap();
        assert!(list_with(&repo, &repo.join("out"), false).is_err());
        // A link to a folder inside the root is listed.
        symlink(repo.join("docs"), repo.join("in")).unwrap();
        assert_eq!(names(&repo, &repo.join("in")), ["plan.md"]);
        // And a folder that isn't there can't be.
        assert!(list_with(&repo, &repo.join("missing"), false).is_err());
        fs::remove_dir_all(&outside).unwrap();
    }

    /// The names `list_shown_with` gives, as `names` gives them (a `/` after each folder).
    fn shown_names(shown: &[PathBuf], root: &Path, folder: &Path) -> Result<Vec<String>, String> {
        list_shown_with(shown, root, folder, false).map(|entries| {
            entries
                .into_iter()
                .map(|entry| {
                    if entry.is_dir {
                        format!("{}/", entry.name)
                    } else {
                        entry.name
                    }
                })
                .collect()
        })
    }

    /// How many folders `list_with` lists while `then` runs.
    fn listings(then: impl FnOnce()) -> usize {
        let before = LISTINGS.with(|count| count.get());
        then();
        LISTINGS.with(|count| count.get()) - before
    }

    #[test]
    fn a_deep_folder_costs_one_listing_and_hides_what_the_ways_above_hide() {
        let disk = folder("deep");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/.gitignore",
                "repo/a/b/c/d/e/f/note.md",
                "repo/a/b/c/d/e/f/g/",
                "repo/a/b/skip/inner/x.md",
                "repo/a/b/.dot/inner/x.md",
                "repo/a/b/c/.gitignore",
                "repo/a/b/c/d/own/inner/x.md",
            ],
        );
        fs::write(disk.join("repo/.gitignore"), "skip/\n").unwrap();
        fs::write(disk.join("repo/a/b/c/.gitignore"), "own/\n").unwrap();
        let repo = disk.join("repo");
        let deep = repo.join("a/b/c/d/e/f");
        let shown = [repo.clone()];
        let mut result = Ok(Vec::new());
        let count = listings(|| result = shown_names(&shown, &repo, &deep));
        assert_eq!(result.unwrap(), ["g/", "note.md"]);
        // One listing for the folder, one for the check of its own name: not one for each ancestor.
        assert_eq!(count, 2, "the ancestors are listed again");
        // A hidden or ignored folder on the way refuses everything below it.
        for way in ["a/b/skip/inner", "a/b/.dot/inner", "a/b/c/d/own/inner"] {
            assert!(
                shown_names(&shown, &repo, &repo.join(way)).is_err(),
                "{way}"
            );
        }
        // And the last name must be one the folder before it lists.
        assert!(shown_names(&shown, &repo, &repo.join("a/b/missing/x")).is_err());
        // A link out of the project and back in to a hidden folder is no way in.
        make(&disk, &["outside/", "repo/.secret/s/x.md"]);
        symlink(repo.join(".secret"), disk.join("outside/back")).unwrap();
        symlink(disk.join("outside"), repo.join("out")).unwrap();
        assert!(shown_names(&shown, &repo, &repo.join("out/back/s")).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_folder_is_listed_only_below_a_folder_a_sidebar_shows() {
        let disk = folder("shown");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/README.md",
                "repo/docs/plan.md",
                "elsewhere/secret.md",
                "elsewhere/sub/more.md",
            ],
        );
        let (repo, elsewhere) = (disk.join("repo"), disk.join("elsewhere"));
        let shown = [repo.clone()];
        // The folder the sidebar shows, and a folder in it.
        assert_eq!(
            shown_names(&shown, &repo, &repo).unwrap(),
            ["README.md", "docs/"]
        );
        assert_eq!(
            shown_names(&shown, &repo, &repo.join("docs")).unwrap(),
            ["plan.md"]
        );
        // Named as its own root, any folder on the disk was listed.
        assert!(shown_names(&shown, &elsewhere, &elsewhere).is_err());
        assert!(shown_names(&shown, &elsewhere, &elsewhere.join("sub")).is_err());
        // The project's root doesn't reach the folders around it either.
        assert!(shown_names(&shown, &repo, &elsewhere).is_err());
        assert!(shown_names(&shown, &repo, &repo.join("../elsewhere")).is_err());
        // Nor is a folder of the project, or the folder above it, a root of its own.
        let docs = repo.join("docs");
        assert!(shown_names(&shown, &docs, &docs).is_err());
        assert!(shown_names(&shown, &disk, &repo).is_err());
        assert!(shown_names(&shown, &disk, &disk).is_err());
        // Where no sidebar shows anything, nothing is listed.
        assert!(shown_names(&[], &repo, &repo).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_root_that_starts_from_wherever_the_app_was_started_lists_nothing() {
        let disk = folder("shown-relative");
        make(&disk, &["repo/.git/", "repo/docs/plan.md"]);
        let repo = disk.join("repo");
        let shown = [repo.clone()];
        assert_eq!(shown_names(&shown, &repo, &repo).unwrap(), ["docs/"]);
        // The project as a path from the app's own folder reaches it, and names no place the window
        // can tell: the folder it names as the root, or the one it lists, or both.
        let relative = from_the_app(&repo);
        assert!(shown_names(&shown, &relative, &relative).is_err());
        assert!(shown_names(&shown, &relative, &repo).is_err());
        assert!(shown_names(&shown, &relative, &repo.join("docs")).is_err());
        // Nor is a folder that is shown by such a path a project: no sidebar shows it so.
        assert!(shown_names(std::slice::from_ref(&relative), &repo, &repo).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_sidebar_lists_no_folder_it_hides() {
        let repo = folder("shown-hidden");
        make(
            &repo,
            &[
                ".git/config",
                ".ssh/id_ed25519",
                ".github/ci.yml",
                "dist/app.js",
                "docs/plan.md",
                "docs/.private/key",
            ],
        );
        fs::write(repo.join(".gitignore"), "/dist\n").unwrap();
        let shown = [repo.clone()];
        // A hidden folder, and one git ignores, is no part of what the sidebar shows, so it isn't
        // listed by name either.
        for name in [".git", ".ssh", ".github", "dist", "docs/.private"] {
            assert!(
                shown_names(&shown, &repo, &repo.join(name)).is_err(),
                "{name}"
            );
        }
        assert_eq!(
            shown_names(&shown, &repo, &repo.join("docs")).unwrap(),
            ["plan.md"]
        );
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn a_sidebar_lists_a_folder_through_a_link_only_if_it_stays_in_the_project() {
        let disk = folder("shown-link");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/docs/plan.md",
                "repo/.hidden/docs/note.md",
                "elsewhere/secret.md",
            ],
        );
        let repo = disk.join("repo");
        symlink(disk.join("elsewhere"), repo.join("out")).unwrap();
        symlink(repo.join("docs"), repo.join("in")).unwrap();
        symlink(repo.join(".hidden/docs"), repo.join("hidden-in")).unwrap();
        let shown = [repo.clone()];
        assert!(shown_names(&shown, &repo, &repo.join("out")).is_err());
        assert_eq!(
            shown_names(&shown, &repo, &repo.join("in")).unwrap(),
            ["plan.md"]
        );
        // The sidebar lists a link, by the name it has, and what it leads to inside the project,
        // though not that folder by its own name.
        assert_eq!(
            shown_names(&shown, &repo, &repo.join("hidden-in")).unwrap(),
            ["note.md"]
        );
        assert!(shown_names(&shown, &repo, &repo.join(".hidden/docs")).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_project_folder_that_is_a_link_is_a_root_as_it_is_given_or_as_it_really_is() {
        let disk = folder("shown-root-link");
        make(&disk, &["cloud/notes/.git/", "cloud/notes/docs/plan.md"]);
        let real = disk.join("cloud/notes");
        let link = disk.join("notes");
        symlink(&real, &link).unwrap();
        // The sidebar shows the folder by the path the window holds, which goes through the link.
        let shown = [link.clone()];
        for (root, below) in [
            (&link, link.join("docs")),
            (&real, real.join("docs")),
            // A root as the window holds it, and the folder as it really is.
            (&link, real.join("docs")),
        ] {
            assert_eq!(shown_names(&shown, root, &below).unwrap(), ["plan.md"]);
            assert!(shown_names(&shown, root, &disk).is_err());
        }
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_refusal_says_nothing_of_whether_the_folder_is_there() {
        let disk = folder("shown-alike");
        make(&disk, &["repo/.git/", "elsewhere/secret.md"]);
        let shown = [disk.join("repo")];
        let there = |name: &str| {
            let folder = disk.join(name);
            shown_names(&shown, &folder, &folder).unwrap_err()
        };
        // The same line for a folder that is there and one that isn't, but for the name.
        assert_eq!(
            there("elsewhere").replace("elsewhere", "X"),
            there("nowhere").replace("nowhere", "X")
        );
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_link_loop_lists_without_hanging() {
        let repo = folder("loop");
        make(&repo, &[".git/", "plan.md"]);
        symlink(".", repo.join("again")).unwrap();
        symlink("b", repo.join("a")).unwrap();
        symlink("a", repo.join("b")).unwrap();
        // A link to a folder is a folder; links that go round and round are names, and no more.
        assert_eq!(names(&repo, &repo), ["a", "again/", "b", "plan.md"]);
        assert_eq!(
            names(&repo, &repo.join("again")),
            ["a", "again/", "b", "plan.md"]
        );
        assert!(list_with(&repo, &repo.join("a"), false).is_err());
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn opens_only_images_and_pdfs_inside_the_project_in_their_default_app() {
        let outside = folder("open");
        let repo = outside.join("repo");
        make(
            &outside,
            &[
                "elsewhere.png",
                "repo/.git/",
                "repo/logo.png",
                "repo/Scan.PDF",
                "repo/photo.heic",
                "repo/app.app/Contents/",
                "repo/build.png",
                "repo/evil.terminal",
                "repo/run.command",
                "repo/home.webloc",
                "repo/notes.txt",
                "repo/script.py",
            ],
        );
        let open = |name: &str| openable(&repo, &repo.join(name));
        assert_eq!(
            open("logo.png"),
            Ok(fs::canonicalize(repo.join("logo.png")).unwrap())
        );
        assert!(open("Scan.PDF").is_ok());
        assert!(open("photo.heic").is_ok());
        // Nothing else: not what the Mac would run, a link, a script, nor text, which Redlines opens
        // itself, if at all.
        for name in [
            "evil.terminal",
            "run.command",
            "home.webloc",
            "notes.txt",
            "script.py",
        ] {
            assert!(open(name).is_err(), "{name}");
        }
        // The file a link names decides, not the link's name.
        symlink("evil.terminal", repo.join("screenshot.png")).unwrap();
        assert!(open("screenshot.png").is_err());
        // An image outside the project, through a link inside it.
        symlink(outside.join("elsewhere.png"), repo.join("linked.png")).unwrap();
        assert!(open("linked.png").is_err());
        // An app is a folder, and a program would run whatever its name.
        assert!(open("app.app").is_err());
        fs::set_permissions(repo.join("build.png"), fs::Permissions::from_mode(0o755)).unwrap();
        assert!(open("build.png").is_err());
        assert!(open("missing.png").is_err());
        // A `..` that leads out of the project, to a file that is there.
        assert!(open("../elsewhere.png").is_err());
        assert!(open("docs/../../elsewhere.png").is_err());
        assert!(openable(&repo, Path::new("logo.png")).is_err());
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn opens_an_image_only_in_a_project_a_sidebar_shows() {
        let disk = folder("open-shown");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/logo.png",
                "repo/docs/figure.pdf",
                "elsewhere/photo.png",
                "elsewhere/sub/scan.pdf",
            ],
        );
        let (repo, elsewhere) = (disk.join("repo"), disk.join("elsewhere"));
        let shown = [repo.clone()];
        let open = |root: &Path, path: &Path| openable_in(&shown, root, path);
        // The folder the sidebar shows, and an image and a PDF in it.
        assert_eq!(
            open(&repo, &repo.join("logo.png")),
            Ok(fs::canonicalize(repo.join("logo.png")).unwrap())
        );
        assert!(open(&repo, &repo.join("docs/figure.pdf")).is_ok());
        // Named as its own root, any folder on the disk opened its images and PDFs.
        assert!(open(&elsewhere, &elsewhere.join("photo.png")).is_err());
        assert!(open(&elsewhere, &elsewhere.join("sub/scan.pdf")).is_err());
        // Nor does a folder above the project, or the disk's root, serve as the root.
        assert!(open(&disk, &elsewhere.join("photo.png")).is_err());
        assert!(open(&disk, &repo.join("logo.png")).is_err());
        assert!(open(Path::new("/"), &elsewhere.join("photo.png")).is_err());
        // The project's root doesn't reach the folders around it, by name or through `..`.
        assert!(open(&repo, &elsewhere.join("photo.png")).is_err());
        assert!(open(&repo, &repo.join("../elsewhere/photo.png")).is_err());
        // Nor is a folder of the project a root of its own.
        let docs = repo.join("docs");
        assert!(open(&docs, &docs.join("figure.pdf")).is_err());
        // Where no sidebar shows anything, nothing is opened.
        assert!(openable_in(&[], &repo, &repo.join("logo.png")).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_root_that_starts_from_wherever_the_app_was_started_opens_nothing() {
        let disk = folder("open-relative");
        make(&disk, &["repo/.git/", "repo/logo.png"]);
        let repo = disk.join("repo");
        let shown = [repo.clone()];
        // The project as a path from the app's own folder reaches it.
        let relative = from_the_app(&repo);
        let logo = repo.join("logo.png");
        assert!(openable_in(&shown, &repo, &logo).is_ok());
        assert!(openable_in(&shown, &relative, &logo).is_err());
        // An empty root names no place.
        assert!(openable_in(&shown, Path::new(""), &logo).is_err());
        // Nor is a folder that is shown by such a path a project: no sidebar shows it so.
        assert!(openable_in(std::slice::from_ref(&relative), &repo, &logo).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_project_folder_that_is_a_link_opens_its_images_as_given_or_as_they_really_are() {
        let disk = folder("open-root-link");
        make(
            &disk,
            &[
                "cloud/notes/.git/",
                "cloud/notes/logo.png",
                "cloud/other.png",
            ],
        );
        let (real, link) = (disk.join("cloud/notes"), disk.join("notes"));
        symlink(&real, &link).unwrap();
        // The sidebar shows the folder by the path the window holds: through the link.
        let shown = [link.clone()];
        for (root, path) in [
            (&link, link.join("logo.png")),
            (&real, real.join("logo.png")),
            (&link, real.join("logo.png")),
            (&real, link.join("logo.png")),
        ] {
            assert!(
                openable_in(&shown, root, &path).is_ok(),
                "{root:?}, {path:?}"
            );
        }
        // The folders around it are not the project.
        let cloud = disk.join("cloud");
        assert!(openable_in(&shown, &cloud, &cloud.join("other.png")).is_err());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn a_window_opens_nothing_below_a_hidden_name_in_a_project() {
        let disk = folder("open-hidden");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/.github/logo.png",
                "repo/.hidden/pic.png",
                "repo/docs/.private/scan.pdf",
                "repo/docs/figure.png",
                ".notes/plan.png",
            ],
        );
        let repo = disk.join("repo");
        // A link the sidebar lists, to an image in a folder it doesn't.
        symlink(repo.join(".hidden/pic.png"), repo.join("pretty.png")).unwrap();
        let shown = [repo.clone()];
        let opens = |name: &str| openable_in(&shown, &repo, &repo.join(name)).is_ok();
        for name in [
            ".github/logo.png",
            ".hidden/pic.png",
            "docs/.private/scan.pdf",
            "pretty.png",
        ] {
            assert!(!opens(name), "{name}");
        }
        assert!(opens("docs/figure.png"));
        // A project that is hidden by its own name opens what is in it.
        let notes = disk.join(".notes");
        let shown = std::slice::from_ref(&notes);
        assert!(openable_in(shown, &notes, &notes.join("plan.png")).is_ok());
        fs::remove_dir_all(&disk).unwrap();
    }

    #[test]
    fn what_is_refused_to_open_reads_alike_whatever_is_there() {
        let disk = folder("open-alike");
        make(
            &disk,
            &[
                "repo/.git/",
                "repo/logo.png",
                "repo/.github/logo.png",
                "elsewhere/photo.png",
                "elsewhere/notes.txt",
            ],
        );
        let (repo, elsewhere) = (disk.join("repo"), disk.join("elsewhere"));
        // Links in the project that lead out of it: to an image, and to what isn't there.
        symlink(elsewhere.join("photo.png"), repo.join("out.png")).unwrap();
        symlink(elsewhere.join("none.png"), repo.join("dangling.png")).unwrap();
        let shown = [repo.clone()];
        for (root, path) in [
            // A root no sidebar shows, with the file there, and not.
            (&elsewhere, elsewhere.join("photo.png")),
            (&elsewhere, elsewhere.join("none.png")),
            // Outside the project: an image that is there, a file that isn't an image, what isn't
            // there, and the links that lead out.
            (&repo, elsewhere.join("photo.png")),
            (&repo, elsewhere.join("notes.txt")),
            (&repo, elsewhere.join("none.png")),
            (&repo, repo.join("out.png")),
            (&repo, repo.join("dangling.png")),
            // Below a hidden name, there or not.
            (&repo, repo.join(".github/logo.png")),
            (&repo, repo.join(".github/none.png")),
            // From nowhere.
            (&repo, PathBuf::from("logo.png")),
        ] {
            let line = openable_in(&shown, root, &path).unwrap_err();
            // One line, which has none of the file system's own words, and none of what is there:
            // only the name that was asked for.
            let name = path.file_name().unwrap().to_string_lossy();
            assert_eq!(line, format!("Couldn’t open “{name}”."), "{path:?}");
        }
        fs::remove_dir_all(&disk).unwrap();
    }

    /// Sets an extended attribute, as Finder, `tar` and Archive Utility do.
    #[cfg(target_os = "macos")]
    fn set_attribute(path: &Path, name: &str, value: &[u8]) {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let file = CString::new(path.as_os_str().as_bytes()).unwrap();
        let name = CString::new(name).unwrap();
        // SAFETY: both strings end in NUL, and the value is `value.len()` bytes long.
        let set = unsafe {
            libc::setxattr(
                file.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                0,
            )
        };
        assert_eq!(set, 0, "{}", std::io::Error::last_os_error());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn refuses_an_alias_and_a_file_set_to_open_in_another_app() {
        let repo = folder("finder");
        make(
            &repo,
            &[".git/", "alias-app.png", "bound.png", "labelled.png"],
        );
        // As a Finder alias carries it: type, creator, and the alias flag (0x8000) in the flags.
        let mut alias = [0u8; 32];
        alias[..8].copy_from_slice(b"alisMACS");
        alias[8] = 0x80;
        set_attribute(&repo.join("alias-app.png"), "com.apple.FinderInfo", &alias);
        // Get Info's Open With, for this file alone.
        set_attribute(
            &repo.join("bound.png"),
            "com.apple.LaunchServices.OpenWith",
            b"bplist00",
        );
        // A color label is Finder info too, and harmless.
        let mut labelled = [0u8; 32];
        labelled[9] = 0x0e;
        set_attribute(
            &repo.join("labelled.png"),
            "com.apple.FinderInfo",
            &labelled,
        );
        let open = |name: &str| openable(&repo, &repo.join(name));
        assert!(open("alias-app.png").is_err());
        assert!(open("bound.png").is_err());
        assert!(open("labelled.png").is_ok());
        // And through a link with a harmless name.
        symlink("alias-app.png", repo.join("pretty.png")).unwrap();
        assert!(open("pretty.png").is_err());
        fs::remove_dir_all(&repo).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn images_and_pdfs_open_in_preview_by_name() {
        // Not the app the file names for itself, nor what an alias points to.
        let command = viewer(Path::new("/repo/logo.png"));
        assert_eq!(command.get_program(), "open");
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            ["-a", "Preview", "/repo/logo.png"]
        );
    }

    #[test]
    fn a_document_in_the_home_folder_is_still_allowed_and_answered_but_shows_no_folder() {
        let home = folder("home-allowed");
        make(&home, &["note.md"]);
        let (scope, projects) = (scope(), Projects::default());
        scope.allow_file(home.join("note.md")).unwrap();
        // The window may use the file and learns that its project is too broad (the page then
        // shows the notice); the only things it loses are the project's folder and its pictures.
        let root = project_of(
            &scope,
            &projects,
            &home.join("note.md").to_string_lossy(),
            Some(&home),
        )
        .unwrap();
        assert!(root.is_too_broad());
        assert!(file_scope::allowed(&scope, &home.join("note.md")));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_sidebar_shows_the_project_and_for_one_too_broad_no_folder() {
        let repo = folder("sidebar-folder");
        make(&repo, &[".git/", "docs/plan.md"]);
        let document = repo.join("docs/plan.md");
        assert_eq!(sidebar_folder(&document, repo.parent()), Some(repo.clone()));
        // A repository at home is no project: the document's own folder is.
        assert_eq!(
            sidebar_folder(&document, Some(&repo)),
            Some(repo.join("docs"))
        );
        // The home folder and the disk's root are none.
        assert_eq!(sidebar_folder(&repo.join("README.md"), Some(&repo)), None);
        assert_eq!(sidebar_folder(Path::new("/plan.md"), None), None);
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn a_window_showing_a_file_shows_its_project_once() {
        let repo = folder("projects");
        make(&repo, &[".git/", "docs/plan.md", "README.md"]);
        let projects = Projects::default();
        assert!(projects.folders().is_empty());
        projects.show(&repo.join("docs/plan.md"));
        projects.show(&repo.join("README.md"));
        assert_eq!(projects.folders(), [repo.as_path()]);
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn opens_only_files_in_a_project_a_window_shows() {
        let outside = folder("shown-in");
        make(
            &outside,
            &[
                "repo/.git/",
                "repo/docs/plan.md",
                "repo/vendor/lib/.git/",
                "repo/vendor/lib/notes.md",
                "other/notes.md",
            ],
        );
        let repo = outside.join("repo");
        let shown = |folders: &[PathBuf], path: &Path| shown_in(folders, path, false);
        // No window shows anything yet.
        assert!(shown(&[], &repo.join("docs/plan.md")).is_err());
        let folders = [repo.clone()];
        assert!(shown(&folders, &repo.join("docs/plan.md")).is_ok());
        // A repository inside the project, which the sidebar lists as one of its folders.
        assert!(shown(&folders, &repo.join("vendor/lib/notes.md")).is_ok());
        // By another path to the same folder.
        symlink(&repo, outside.join("link")).unwrap();
        assert!(shown(&folders, &outside.join("link/docs/plan.md")).is_ok());
        // Another project, and what is above this one.
        assert!(shown(&folders, &outside.join("other/notes.md")).is_err());
        assert!(shown(&folders, &repo.join("../other/notes.md")).is_err());
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn allows_a_document_the_sidebar_shows() {
        let repo = folder("allow");
        let names = [
            "README.md",
            "docs/plan.MD",
            "docs/talk.qmd",
            "docs/analysis.Rmd",
            "docs/deep/er/notes.markdown",
            "notes.txt",
            "docs/TODO.TXT",
        ];
        make(&repo, &[".git/"]);
        make(&repo, &names);
        for name in names {
            assert_eq!(
                document_file(&repo, &repo.join(name), false),
                Ok(fs::canonicalize(repo.join(name)).unwrap()),
                "{name}"
            );
        }
        // Through a link inside the project to a Markdown file inside it, as the file it names.
        symlink(repo.join("docs/plan.MD"), repo.join("plan-link.md")).unwrap();
        assert_eq!(
            document_file(&repo, &repo.join("plan-link.md"), false),
            Ok(fs::canonicalize(repo.join("docs/plan.MD")).unwrap())
        );
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn allows_the_files_beside_a_document_in_a_folder_that_is_no_repository() {
        // A document in a folder of Downloads, with a space in the name of the folder above it, and
        // an included file beside it (#1175): the folder is the project, and the file is shown.
        let top = folder("include-beside");
        make(
            &top,
            &[
                "Test Drive/build-21/Build 21.qmd",
                "Test Drive/build-21/_method.qmd",
            ],
        );
        let project = top.join("Test Drive/build-21");
        assert!(
            shown_in(
                std::slice::from_ref(&project),
                &project.join("_method.qmd"),
                true
            )
            .is_ok()
        );
        // Not a file beside the project's folder, nor a hidden one in it.
        make(
            &top,
            &["Test Drive/other.qmd", "Test Drive/build-21/.hidden.qmd"],
        );
        assert!(
            shown_in(
                std::slice::from_ref(&project),
                &top.join("Test Drive/other.qmd"),
                true
            )
            .is_err()
        );
        assert!(
            shown_in(
                std::slice::from_ref(&project),
                &project.join(".hidden.qmd"),
                true
            )
            .is_err()
        );
        fs::remove_dir_all(&top).unwrap();
    }

    #[test]
    fn allow_document_refuses_a_path_outside_the_root() {
        let outside = folder("allow-outside");
        make(&outside, &["secret.md", "repo/.git/", "repo/docs/plan.md"]);
        let repo = outside.join("repo");
        let allow = |path: &Path| document_file(&repo, path, false);
        assert!(allow(&outside.join("secret.md")).is_err());
        assert!(allow(&repo.join("../secret.md")).is_err());
        assert!(allow(&repo.join("docs/../../secret.md")).is_err());
        // A link inside the project to a file outside it, and one to a folder outside it.
        symlink(outside.join("secret.md"), repo.join("linked.md")).unwrap();
        assert!(allow(&repo.join("linked.md")).is_err());
        symlink(&outside, repo.join("out")).unwrap();
        assert!(allow(&repo.join("out/secret.md")).is_err());
        // A path from nowhere, and the root itself.
        assert!(allow(Path::new("docs/plan.md")).is_err());
        assert!(allow(&repo).is_err());
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn allow_document_refuses_a_file_that_is_not_a_document() {
        let repo = folder("allow-kind");
        make(
            &repo,
            &[
                ".git/",
                "main.zig",
                "notes.docx",
                "package.lock",
                "folder.md/",
                "agent.bin",
            ],
        );
        for name in [
            "main.zig",
            "notes.docx",
            "package.lock",
            "folder.md",
            "agent.bin",
            "missing.md",
            "missing.txt",
        ] {
            assert!(
                document_file(&repo, &repo.join(name), false).is_err(),
                "{name}"
            );
        }
        // The file a link names decides, not the link's name.
        symlink("agent.plist", repo.join("readme.md")).unwrap();
        assert!(document_file(&repo, &repo.join("readme.md"), false).is_err());
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn allow_document_refuses_what_the_sidebar_hides() {
        let repo = folder("allow-hidden");
        let hidden = [
            ".notes.md",
            ".notes.txt",
            ".github/README.md",
            ".claude/commands/review.md",
            "dist/plan.md",
            "drafts/old.md",
            "drafts/old.txt",
        ];
        make(&repo, &[".git/", "plan.md", "notes.txt"]);
        make(&repo, &hidden);
        fs::write(repo.join(".gitignore"), "/dist\nold.md\nold.txt\n").unwrap();
        for name in hidden {
            assert!(
                document_file(&repo, &repo.join(name), false).is_err(),
                "{name}"
            );
        }
        assert!(document_file(&repo, &repo.join("plan.md"), false).is_ok());
        assert!(document_file(&repo, &repo.join("notes.txt"), false).is_ok());
        // A link that the sidebar shows, to a file it hides.
        symlink(".claude/commands/review.md", repo.join("review.md")).unwrap();
        assert!(document_file(&repo, &repo.join("review.md"), false).is_err());
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn a_named_file_is_read_inside_the_project_and_nowhere_else() {
        let outside = folder("named");
        make(&outside, &["secret.bib", "repo/.git/"]);
        let repo = outside.join("repo");
        fs::write(repo.join("refs.bib"), "@book{knuth1984, year = {1984}}").unwrap();
        fs::write(repo.join("refs.json"), "[]").unwrap();
        fs::write(repo.join("apa.csl"), "<style/>").unwrap();
        fs::write(repo.join("_part.qmd"), "Included.").unwrap();
        fs::write(repo.join("OTHER.BIB"), "@book{a}").unwrap();
        let folders = [repo.clone()];
        let read = |name: &str| named_text(&folders, &repo.join(name));
        assert_eq!(read("refs.bib").unwrap(), "@book{knuth1984, year = {1984}}");
        assert_eq!(read("refs.json").unwrap(), "[]");
        assert_eq!(read("apa.csl").unwrap(), "<style/>");
        assert_eq!(read("_part.qmd").unwrap(), "Included.");
        assert!(read("OTHER.BIB").is_ok());
        // Outside the project, by its path or by a link out of it.
        assert!(named_text(&folders, &outside.join("secret.bib")).is_err());
        assert!(read("../secret.bib").is_err());
        symlink(outside.join("secret.bib"), repo.join("linked.bib")).unwrap();
        assert!(read("linked.bib").is_err());
        // In no project a sidebar shows.
        assert!(named_text(&[], &repo.join("refs.bib")).is_err());
        // Missing, and what the sidebar hides.
        assert!(read("missing.bib").is_err());
        make(&repo, &[".hidden/refs.bib"]);
        assert!(read(".hidden/refs.bib").is_err());
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn a_named_file_is_text_of_a_kind_a_document_names() {
        let repo = folder("named-kind");
        make(&repo, &[".git/", "folder.bib/"]);
        fs::write(repo.join("sketch.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(repo.join("binary.bib"), b"@book{a,\0}").unwrap();
        fs::write(repo.join("latin1.bib"), b"@book{caf\xe9}").unwrap();
        fs::write(repo.join("notes.docx"), "PK").unwrap();
        fs::write(repo.join("agent.bin"), "text").unwrap();
        fs::write(repo.join("config.toml"), "key = 1").unwrap();
        fs::write(repo.join("prod.env"), "TOKEN=1").unwrap();
        fs::write(repo.join("notes.txt"), "notes").unwrap();
        let read = |name: &str| named_text(std::slice::from_ref(&repo), &repo.join(name));
        for name in [
            "sketch.png",
            "binary.bib",
            "latin1.bib",
            "notes.docx",
            "agent.bin",
            "folder.bib",
            // Documents, but none a document names to be read with it.
            "config.toml",
            "prod.env",
            "notes.txt",
        ] {
            assert!(read(name).is_err(), "{name}");
        }
        // The file a link names decides, not the link's name.
        symlink("agent.bin", repo.join("refs.bib")).unwrap();
        assert!(read("refs.bib").is_err());
        assert_eq!(
            read("sketch.png").unwrap_err(),
            "Couldn’t read “sketch.png”."
        );
        fs::remove_dir_all(&repo).unwrap();
    }

    #[test]
    fn a_root_and_an_entry_reach_the_window_by_name() {
        // src/host.ts reads these fields, as @redlines/plugin-api's ProjectRoot and FileEntry.
        assert_eq!(
            serde_json::to_value(root(Path::new("/repo"), true, false)).unwrap(),
            serde_json::json!({ "folder": "/repo", "isRepo": true, "tooBroad": false })
        );
        let entry = FileEntry {
            name: "docs".to_owned(),
            path: "/repo/docs".to_owned(),
            is_dir: true,
        };
        assert_eq!(
            serde_json::to_value(entry).unwrap(),
            serde_json::json!({ "name": "docs", "path": "/repo/docs", "isDir": true })
        );
    }

    #[test]
    fn adds_an_entry_to_a_bibliography_in_a_shown_project() {
        let disk = folder("append-bib");
        make(
            &disk,
            &[
                "proj/.git/",
                "proj/doc.qmd",
                "proj/refs.bib",
                "proj/.hidden/",
            ],
        );
        let root = disk.join("proj");
        let folders = vec![root.clone()];
        // Into a file that is there: after a blank line, the rest untouched.
        fs::write(root.join("refs.bib"), "@book{a,\n  title = {A}\n}\n").unwrap();
        append_bibliography(
            &folders,
            &root.join("refs.bib"),
            "@book{b,\n  title = {B}\n}\n",
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(root.join("refs.bib")).unwrap(),
            "@book{a,\n  title = {A}\n}\n\n@book{b,\n  title = {B}\n}\n"
        );
        // Into one that isn't: made, with the entry alone.
        append_bibliography(&folders, &root.join("references.bib"), "@book{c}").unwrap();
        assert_eq!(
            fs::read_to_string(root.join("references.bib")).unwrap(),
            "@book{c}\n"
        );
        // Not a bibliography, a hidden folder, a name that is hidden, a folder that isn't shown,
        // and a text that is empty or has a NUL.
        for (path, text) in [
            (root.join("doc.qmd"), "x"),
            (root.join(".hidden/refs.bib"), "x"),
            (root.join(".refs.bib"), "x"),
            (disk.join("elsewhere.bib"), "x"),
            (root.join("..").join("escape.bib"), "x"),
            (root.join("refs.bib"), ""),
            (root.join("refs.bib"), "a\0b"),
        ] {
            assert!(
                append_bibliography(&folders, &path, text).is_err(),
                "{path:?}"
            );
        }
        assert!(!disk.join("elsewhere.bib").exists());
        assert!(!disk.join("escape.bib").exists());
    }

    #[test]
    fn an_entry_goes_nowhere_a_link_leads_out_of_the_project() {
        let disk = folder("append-link");
        make(&disk, &["proj/.git/", "outside.bib"]);
        let root = disk.join("proj");
        symlink(disk.join("outside.bib"), root.join("refs.bib")).unwrap();
        let folders = vec![root.clone()];
        assert!(append_bibliography(&folders, &root.join("refs.bib"), "@book{c}").is_err());
        assert_eq!(fs::read_to_string(disk.join("outside.bib")).unwrap(), "");
    }
}
