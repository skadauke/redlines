//! Images added to a document (#308, #523): files the person drops on its window or chooses in a
//! panel, and the data of an image pasted, saved in the project's one folder for images (`images`,
//! in the project folder the sidebar shows: the repository's root, else the document's own folder),
//! which the preview loads them from. The page links them, by a path relative to the document,
//! once they are there.
//!
//! The page never names a file to copy. The app knows the files dropped on a window from the
//! system's drop (`dropped`) and those chosen from the panel it shows itself (`pick_images`), and
//! keeps them for that window until it takes them by their id (`add_images`); pasted data comes
//! with the request, as bytes (`add_pasted_image`). So what a window can have copied is what the
//! person gave it, and a drop still lets the window read nothing it couldn't before.
//!
//! What goes in is an image, by its name and by its first bytes (`images::image_type`), no larger
//! than the preview serves, and only in the project's folder for images, one folder named in the
//! settings inside the project folder, where the preview loads from (`destination`); a document in
//! the home folder or at the disk's root, which is no project, has its images in its own folder. A
//! name that is taken gets a number, and nothing is ever replaced (`unique_file`); an image that is
//! there already, byte for byte, is linked and not copied again. A dropped or chosen file is
//! copied, never moved.

use std::collections::{HashMap, VecDeque};
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::http::HeaderMap;
use tauri::ipc::InvokeBody;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

use crate::file_scope;
use crate::files::check_own_file;
use crate::images::{HEAD, MAX_IMAGE_BYTES, has_image_name, image_extensions, image_type};
use crate::project;
use crate::windows::Windows;

/// The event that tells a window of images dropped on it (`dropped`).
const DROPPED_EVENT: &str = "images-dropped";

/// How many drops and choices a window may have waiting to be taken: the latest, and a few before.
const KEPT_PER_WINDOW: usize = 8;

/// What the page is told once the files are kept: the id to take them by, and how many there are.
/// The page reads the fields by name.
#[derive(Debug, PartialEq, Serialize)]
pub struct Given {
    id: u64,
    count: usize,
}

/// What adding images did: the paths the document links them by, relative to it, in order, and a
/// sentence to show the person for each that couldn't be added. The page reads the fields by name.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct AddedImages {
    paths: Vec<String>,
    refused: Vec<String>,
}

/// What a window is told of a drop of images: the id of the files, how many there are, and where
/// they landed, in points from the top left of the window's page. The page reads the fields by name.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct Dropped {
    id: u64,
    count: usize,
    x: f64,
    y: f64,
}

/// The image files the app has been given for each window, by the id it gave them: those dropped on
/// the window and those chosen for it, until the window takes them.
#[derive(Default)]
pub struct ImageSources {
    last: AtomicU64,
    kept: Mutex<HashMap<String, Waiting>>,
}

/// What a window has waiting to be taken, oldest first: each drop or choice by its id.
type Waiting = VecDeque<(u64, Vec<PathBuf>)>;

impl ImageSources {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Waiting>> {
        self.kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Keeps `files` for the window `label`, and says the id to take them by. The oldest kept for
    /// the window goes when it has more than a few waiting.
    pub fn keep(&self, label: &str, files: Vec<PathBuf>) -> u64 {
        let id = self.last.fetch_add(1, Ordering::Relaxed) + 1;
        let mut kept = self.lock();
        let waiting = kept.entry(label.to_owned()).or_default();
        waiting.push_back((id, files));
        while waiting.len() > KEPT_PER_WINDOW {
            waiting.pop_front();
        }
        id
    }

    /// Takes the files kept for the window `label` under `id`, which are its own and given out once.
    pub fn take(&self, label: &str, id: u64) -> Option<Vec<PathBuf>> {
        let mut kept = self.lock();
        let waiting = kept.get_mut(label)?;
        let at = waiting.iter().position(|(kept, _)| *kept == id)?;
        waiting.remove(at).map(|(_, files)| files)
    }

    /// Lets go of what is kept for a window that has closed.
    pub fn forget_window(&self, label: &str) {
        self.lock().remove(label);
    }
}

/// Why images aren't added to a folder that leads out of the project's folder.
const OUTSIDE: &str = "The folder for images leads outside the project’s folder, so Redlines doesn’t add images to it.";

/// Why images aren't added to a project whose folder isn't there: it was moved or deleted since,
/// and a folder made again for it would hold images that no document links to.
const MOVED: &str =
    "The project’s folder isn’t there any more, so Redlines doesn’t add images to it.";

fn not_an_image(name: &str) -> String {
    format!("“{name}” isn’t an image Redlines can show.")
}

fn too_large(name: &str) -> String {
    format!(
        "“{name}” is larger than {} MB, so Redlines doesn’t add it.",
        MAX_IMAGE_BYTES / (1024 * 1024)
    )
}

/// Whether `error` is the system refusing to open a link (`images::open` doesn't follow one): the
/// loop of links it names (`ELOOP`).
fn is_link_refusal(error: &io::Error) -> bool {
    #[cfg(unix)]
    {
        error.raw_os_error() == Some(libc::ELOOP)
    }
    #[cfg(not(unix))]
    {
        let _ = error;
        false
    }
}

fn is_a_link(name: &str) -> String {
    format!("“{name}” is a link, which Redlines doesn’t follow. Add the image itself.")
}

fn cannot_add(name: &str, error: &io::Error) -> String {
    format!("Couldn’t add “{name}”: {error}.")
}

/// The name of the project's folder for images when the settings give none.
const DEFAULT_FOLDER: &str = "images";

/// The folder for images that the settings name, which is one name with no slash that isn't hidden,
/// whose images the preview wouldn't load (`images::Images::allow_folder`); `images` for none.
fn folder_name(folder: &str) -> Result<&str, String> {
    if folder.is_empty() {
        return Ok(DEFAULT_FOLDER);
    }
    let plain = !folder.starts_with('.')
        && !folder.trim().is_empty()
        && !folder.contains(['/', '\\', ':'])
        && !folder.chars().any(char::is_control);
    if plain {
        Ok(folder)
    } else {
        Err(format!(
            "“{folder}” can’t be the folder for images: it is a name with no slash, and not a hidden one."
        ))
    }
}

/// Where the images of a document go: the folder, the folder it has to be inside of, and how a
/// document links to it.
#[derive(Debug, PartialEq)]
struct Place {
    /// The folder for images, which may not be made yet.
    target: PathBuf,
    /// The folder that has to be there already, and that `target` is, or is inside.
    bound: PathBuf,
    /// The path of `target` from the document's folder, written as a link: `images`, `../images`, or
    /// nothing for the document's own folder.
    link: String,
}

/// The place for the images of the document at `document`, in the project whose folder is `project`
/// (`project::root_of`): the folder named `folder` in it, the project's one folder for images, which
/// is the same for every document in it. Where the project is too broad to load images from but for
/// the document's own folder (the home folder, the disk's root), the document's own folder.
fn destination(
    document: &Path,
    folder: &str,
    project: &Path,
    too_broad: bool,
) -> Result<Place, String> {
    let own = document
        .parent()
        .filter(|own| !own.as_os_str().is_empty())
        .ok_or_else(|| "This document has no folder to add images to.".to_owned())?;
    let name = folder_name(folder)?;
    if too_broad {
        return Ok(Place {
            target: own.to_path_buf(),
            bound: own.to_path_buf(),
            link: String::new(),
        });
    }
    // The project folder is the document's folder or one above it.
    let depth = own
        .strip_prefix(project)
        .map_err(|_| "This document isn’t in the project folder.".to_owned())?
        .components()
        .count();
    Ok(Place {
        target: project.join(name),
        bound: project.to_path_buf(),
        link: format!("{}{name}", "../".repeat(depth)),
    })
}

/// Makes the folder `target`, in the folder `own` (the project's, or the document's where the
/// project is too broad) or that folder itself, and gives it as it really is, if it is inside `own`:
/// a folder that is a link to somewhere else holds no image the preview would load, and Redlines
/// doesn't write there. `own` has to be there already: only the one folder named in the settings is
/// made, never the way to it, so that a folder that was moved is not made again.
fn ensure_folder(own: &Path, target: &Path) -> Result<PathBuf, String> {
    let made = |error: io::Error| format!("Couldn’t make the folder for images: {error}.");
    let real_own = std::fs::canonicalize(own).map_err(|_| MOVED.to_owned())?;
    if target != own {
        match std::fs::create_dir(target) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(made(error)),
        }
    }
    let real = std::fs::canonicalize(target).map_err(made)?;
    if !real.starts_with(&real_own) {
        return Err(OUTSIDE.to_owned());
    }
    if !real.is_dir() {
        let name = target.file_name().unwrap_or_default().to_string_lossy();
        return Err(format!(
            "“{name}” is a file, so Redlines can’t keep images in it."
        ));
    }
    Ok(real)
}

/// Makes a new file in `folder` called `name`, or `name-2`, `name-3` and on before its extension
/// when that is taken, and gives it with the name it has. A file that is there is never opened, let
/// alone replaced: `create_new` sees to that even when another program makes the same name at the
/// same moment.
fn unique_file(folder: &Path, name: &str) -> io::Result<(File, String)> {
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    for number in 1..=10_000u32 {
        let candidate = if number == 1 {
            name.to_owned()
        } else {
            format!("{stem}-{number}{extension}")
        };
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(folder.join(&candidate))
        {
            Ok(file) => return Ok((file, candidate)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "there are too many files of that name",
    ))
}

/// A file name as a folder of images may hold it: the last name of a path, with a character that
/// controls the terminal made a hyphen, and no dots to begin it, which would hide the image from the
/// preview. `image` for a name that nothing is left of.
fn clean_name(name: &str) -> String {
    let own = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let tidy: String = own
        .chars()
        .map(|char| if char.is_control() { '-' } else { char })
        .collect();
    let tidy = tidy.trim().trim_start_matches('.').trim();
    if tidy.is_empty() {
        "image".to_owned()
    } else {
        tidy.to_owned()
    }
}

/// Removes a file that was made and couldn't be finished, and says why with `error`.
fn spoiled(folder: &Path, made: &str, name: &str, error: &io::Error) -> String {
    let _ = std::fs::remove_file(folder.join(made));
    cannot_add(name, error)
}

/// Whether the file at `path` holds exactly `bytes`, read in pieces and no further than they go, so
/// that a file that grew since its size was looked at is not read whole.
fn holds(path: &Path, bytes: &[u8]) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut piece = [0u8; 64 * 1024];
    let mut at = 0;
    loop {
        match file.read(&mut piece) {
            Ok(0) => return at == bytes.len(),
            Ok(n) if bytes.len() >= at + n && bytes[at..at + n] == piece[..n] => at += n,
            _ => return false,
        }
    }
}

/// The name of the file in `folder` that holds the same bytes as `file`, which is `len` bytes long
/// and begins with `head`, among those a copy of it would have been given: `name`, `name-2`, and so
/// on while there are files of those names. None when there is none, or `file` can't be read again.
fn identical_copy(
    folder: &Path,
    name: &str,
    head: &[u8],
    file: &mut File,
    len: u64,
) -> Option<String> {
    use std::io::{Seek, SeekFrom};
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    let mut whole: Option<Vec<u8>> = None;
    let mut misses = 0;
    for number in 1..=10_000u32 {
        let candidate = if number == 1 {
            name.to_owned()
        } else {
            format!("{stem}-{number}{extension}")
        };
        // A gap in the numbering (a copy that was deleted) doesn't end the search, a few do.
        let Ok(metadata) = std::fs::symlink_metadata(folder.join(&candidate)) else {
            misses += 1;
            if misses > 3 {
                return None;
            }
            continue;
        };
        misses = 0;
        if !metadata.is_file() || metadata.len() != len {
            continue;
        }
        if whole.is_none() {
            let mut bytes = head.to_vec();
            file.seek(SeekFrom::Start(head.len() as u64)).ok()?;
            (&mut *file).take(len).read_to_end(&mut bytes).ok()?;
            whole = Some(bytes);
        }
        if whole
            .as_deref()
            .is_some_and(|bytes| holds(&folder.join(&candidate), bytes))
        {
            // The copy goes on from where it was: the head and the rest are read again below.
            file.seek(SeekFrom::Start(head.len() as u64)).ok()?;
            return Some(candidate);
        }
    }
    None
}

/// Copies the image file `source` into `folder`, under its own name or a numbered one, and gives the
/// name it has there. The file stays where it is. An image that is in `folder` already is not
/// copied: the document links to it, and the name is its own. Refused with a sentence for a file
/// that isn't an image, by its name and by its bytes, or is larger than `max`.
fn copy_image(folder: &Path, source: &Path, max: u64) -> Result<String, String> {
    let name = source
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let cannot = |error: io::Error| cannot_add(&name, &error);
    // Never through a link put in the file's place since it was given (`images::open`), or one that
    // was given: the system's words for it (a loop of links) say nothing to the person.
    let mut file = crate::images::open(source).map_err(|error| {
        if is_link_refusal(&error) {
            is_a_link(&name)
        } else {
            cannot(error)
        }
    })?;
    let metadata = file.metadata().map_err(cannot)?;
    if !metadata.is_file() {
        return Err(not_an_image(&name));
    }
    if metadata.len() > max {
        return Err(too_large(&name));
    }
    let mut head = Vec::new();
    (&mut file)
        .take(HEAD as u64)
        .read_to_end(&mut head)
        .map_err(cannot)?;
    if image_type(source, &head).is_none() {
        return Err(not_an_image(&name));
    }
    // Already where it would go, under a name the preview loads: the document links to it.
    if let (Ok(here), Ok(there)) = (std::fs::canonicalize(source), std::fs::canonicalize(folder))
        && here.parent() == Some(there.as_path())
        && clean_name(&name) == name
    {
        return Ok(name);
    }
    // A copy of it is there already, under its name or a numbered one: the document links to that.
    let wanted = clean_name(&name);
    if let Some(same) = identical_copy(folder, &wanted, &head, &mut file, metadata.len()) {
        return Ok(same);
    }
    let (mut copy, made) = unique_file(folder, &wanted).map_err(cannot)?;
    // Back to where the head ended, whatever the search for a copy read.
    std::io::Seek::seek(&mut file, io::SeekFrom::Start(head.len() as u64)).map_err(cannot)?;
    // The head is read already; the rest follows, and never more than an image may be, should the
    // file have grown since it was looked at.
    let rest = (max + 1).saturating_sub(head.len() as u64);
    match copy
        .write_all(&head)
        .and_then(|()| io::copy(&mut (&mut file).take(rest), &mut copy))
    {
        Ok(copied) if head.len() as u64 + copied <= max => Ok(made),
        Ok(_) => {
            let _ = std::fs::remove_file(folder.join(&made));
            Err(too_large(&name))
        }
        Err(error) => Err(spoiled(folder, &made, &name, &error)),
    }
}

/// Writes the pasted image data `bytes` into `folder` as a file called `wanted`, or a numbered name
/// if that is taken, and gives the name it has. Refused with a sentence for data that is not the
/// image its name says (`images::image_type`), or larger than `max`.
fn write_image(folder: &Path, wanted: &str, bytes: &[u8], max: u64) -> Result<String, String> {
    let name = clean_name(wanted);
    if bytes.len() as u64 > max {
        return Err(too_large(&name));
    }
    if image_type(Path::new(&name), &bytes[..bytes.len().min(HEAD)]).is_none() {
        return Err(not_an_image(&name));
    }
    let (mut file, made) = unique_file(folder, &name).map_err(|error| cannot_add(&name, &error))?;
    file.write_all(bytes)
        .map_err(|error| spoiled(folder, &made, &name, &error))?;
    Ok(made)
}

/// The path a document links an image called `name` by, in the folder that `link` is the path of
/// from the document (`Place::link`).
fn link_path(link: &str, name: &str) -> String {
    if link.is_empty() {
        name.to_owned()
    } else {
        format!("{link}/{name}")
    }
}

/// The folder made for the images of a document, as it really is, how the document links to it,
/// and whether it was there before.
struct Prepared {
    real: PathBuf,
    link: String,
    existed: bool,
}

/// Makes the folder for the images of `document`, in the project at `project` (`destination`,
/// `ensure_folder`), or says why it can't be, before anything else is done.
fn prepare(
    document: &Path,
    folder: &str,
    project: &Path,
    too_broad: bool,
) -> Result<Prepared, String> {
    let place = destination(document, folder, project, too_broad)?;
    let existed = place.target.is_dir();
    let real = ensure_folder(&place.bound, &place.target)?;
    Ok(Prepared {
        real,
        link: place.link,
        existed,
    })
}

/// Takes the folder away again when it was made for this and nothing went in.
fn finish(prepared: &Prepared, added: &AddedImages) {
    if added.paths.is_empty() && !prepared.existed {
        let _ = std::fs::remove_dir(&prepared.real);
    }
}

/// Copies each of `files` into `prepared`'s folder: the paths to link, and a sentence for each file
/// that couldn't be added.
fn copy_all(prepared: &Prepared, files: &[PathBuf], max: u64) -> AddedImages {
    let mut added = AddedImages::default();
    for file in files {
        match copy_image(&prepared.real, file, max) {
            Ok(name) => added.paths.push(link_path(&prepared.link, &name)),
            Err(sentence) => added.refused.push(sentence),
        }
    }
    added
}

/// Adds the images kept for the window `label` under `id` to the document: the folder is made, or
/// refused, first, so that a refusal leaves the images with the window, which can ask again with
/// another folder; they are taken only then, and once.
#[allow(clippy::too_many_arguments)]
fn add_given(
    sources: &ImageSources,
    label: &str,
    id: u64,
    document: &Path,
    folder: &str,
    project: &Path,
    too_broad: bool,
    max: u64,
) -> Result<AddedImages, String> {
    let prepared = prepare(document, folder, project, too_broad)?;
    let Some(files) = sources.take(label, id) else {
        finish(&prepared, &AddedImages::default());
        return Err("Those images were added already, or weren’t given to this window.".to_owned());
    };
    let added = copy_all(&prepared, &files, max);
    finish(&prepared, &added);
    Ok(added)
}

/// Writes the pasted image `bytes` into the folder for the images of `document`.
fn add_data(
    document: &Path,
    folder: &str,
    project: &Path,
    too_broad: bool,
    name: &str,
    bytes: &[u8],
    max: u64,
) -> Result<AddedImages, String> {
    let prepared = prepare(document, folder, project, too_broad)?;
    let mut added = AddedImages::default();
    match write_image(&prepared.real, name, bytes, max) {
        Ok(made) => added.paths.push(link_path(&prepared.link, &made)),
        Err(sentence) => added.refused.push(sentence),
    }
    finish(&prepared, &added);
    Ok(added)
}

/// What a pasted image's request says: the document, the folder and the file name, which the page
/// writes as percent codes in headers, and the image's bytes, which are the request's body.
struct Pasted<'a> {
    document: String,
    folder: String,
    name: String,
    bytes: &'a [u8],
}

/// Reads a pasted image's request (`add_pasted_image`). The document and the name have to be there;
/// no folder is the document's own, which the page writes as an empty header and a client may leave
/// out. A header that isn't text, or whose codes aren't UTF-8, is refused, as is a body that isn't
/// the image's bytes.
fn pasted_request<'a>(headers: &HeaderMap, body: &'a InvokeBody) -> Result<Pasted<'a>, String> {
    let InvokeBody::Raw(bytes) = body else {
        return Err("The pasted image didn’t come as data.".to_owned());
    };
    let header = |name: &str, needed: bool| -> Result<String, String> {
        let Some(value) = headers.get(name) else {
            return if needed {
                Err(format!("The request has no {name}."))
            } else {
                Ok(String::new())
            };
        };
        let text = value
            .to_str()
            .map_err(|_| format!("The request’s {name} isn’t text."))?;
        percent_decode_str(text)
            .decode_utf8()
            .map(|decoded| decoded.into_owned())
            .map_err(|_| format!("The request’s {name} isn’t UTF-8."))
    };
    Ok(Pasted {
        document: header("x-redlines-document", true)?,
        folder: header("x-redlines-folder", false)?,
        name: header("x-redlines-name", true)?,
        bytes,
    })
}

/// Whether `files`, what was dropped, are image files and nothing else, which is the only drop that
/// adds images: one that holds anything more is offered as files to open, as it always was.
fn images_only(files: &[PathBuf]) -> bool {
    !files.is_empty()
        && files
            .iter()
            .all(|file| file.is_file() && has_image_name(file))
}

/// Where a drop landed, in points from the top left of the window's page. On the Mac the position
/// Tauri calls physical is the pasteboard's dragging location as wry has it, already in points
/// (wry, `wkwebview/drag_drop.rs`), so `in_points` is true there and the position is taken as it
/// is; elsewhere it is physical pixels, which the window's scale factor turns into points.
fn drop_points(position: PhysicalPosition<f64>, scale: f64, in_points: bool) -> (f64, f64) {
    if in_points || scale <= 0.0 {
        (position.x, position.y)
    } else {
        (position.x / scale, position.y / scale)
    }
}

/// `files`, dropped at `position` on the window `label`, if they are all images: they are kept for
/// the window, which is told where they landed (`DROPPED_EVENT`, in points of its page), and the app
/// does nothing else with them. Says whether it took them; any other drop is for the app to offer
/// as files to open.
pub fn dropped(
    app: &AppHandle,
    label: &str,
    files: &[PathBuf],
    position: PhysicalPosition<f64>,
) -> bool {
    if !images_only(files) {
        return false;
    }
    let scale = app
        .get_webview_window(label)
        .and_then(|window| window.scale_factor().ok())
        .unwrap_or(1.0);
    let id = app.state::<ImageSources>().keep(label, files.to_vec());
    let (x, y) = drop_points(position, scale, cfg!(target_os = "macos"));
    let event = Dropped {
        id,
        count: files.len(),
        x,
        y,
    };
    if let Err(error) = app.emit_to(label, DROPPED_EVENT, event) {
        eprintln!("Redlines can’t tell {label} of the images dropped on it: {error}");
    }
    true
}

/// What carrying a document's pictures to the place it was saved as did (#1350): the links whose
/// path had to change, how many pictures were copied, a sentence for each that couldn't be, and the
/// pictures outside the project that were not copied, which the person is asked about (#1557). The
/// page reads the fields by name.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Carried {
    relinked: Vec<Relinked>,
    copied: usize,
    refused: Vec<String>,
    /// Pictures the document links to that are outside its project, in the home folder or on its
    /// drive (`project::reach_of`), by folder: left where they are until the person says to copy
    /// them (`Outside::copy`).
    outside: Vec<OutsideIn>,
}

/// Pictures outside the project that a document links to, in one folder (#1557). The page reads
/// the fields by name, and gives the links back to have them copied.
#[derive(Debug, PartialEq, Serialize)]
pub struct OutsideIn {
    /// The folder, written from the home folder (`~/shared`) where it is in it.
    folder: String,
    /// The links, as the document writes them.
    links: Vec<String>,
}

/// What carrying does with a picture its link leads to outside the old project, but in the reach of
/// the old document (#1557): the preview showed it, and it is the person's to say whether it goes
/// along, for it may be a file of someone else's document that links anywhere on the Mac.
#[derive(Clone, Copy)]
struct Outside<'a> {
    /// The reach of the old document (`project::reach_of`): with none, such a picture is left alone.
    reach: Option<&'a Path>,
    /// The home folder, which the folders asked about are written from.
    home: Option<&'a Path>,
    /// The person said to copy them. Otherwise they are told of (`Carried::outside`) and left.
    copy: bool,
}

#[cfg(test)]
impl Outside<'_> {
    /// No reach: only the old project's pictures go along, as they did.
    const NONE: Outside<'static> = Outside {
        reach: None,
        home: None,
        copy: false,
    };
}

/// A link written anew: the path the document had, and the one it has now.
#[derive(Debug, PartialEq, Serialize)]
pub struct Relinked {
    from: String,
    to: String,
}

/// `link` written in a document in the folder `base`, as a path, with `.` and `..` folded; None
/// for a link that leads above the disk's root or is no path.
fn link_target(base: &Path, link: &str) -> Option<PathBuf> {
    let written = link.replace('\\', "/");
    let mut folded: Vec<String> = Vec::new();
    if !written.starts_with('/') {
        for part in base.to_string_lossy().split('/') {
            if !part.is_empty() {
                folded.push(part.to_owned());
            }
        }
    }
    for part in written.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                folded.pop()?;
            }
            _ => folded.push(part.to_owned()),
        }
    }
    (!folded.is_empty()).then(|| PathBuf::from(format!("/{}", folded.join("/"))))
}

/// Whether `link` stays inside the document's folder wherever the document is: relative, with no
/// step up. Such a picture goes to the same path beside the new document, and its link stays.
fn stays_inside(link: &str) -> bool {
    let written = link.replace('\\', "/");
    !written.starts_with('/') && !written.split('/').any(|part| part == "..")
}

/// The same file, as the disk has it: two paths that lead to one file.
fn same_file(a: &Path, b: &Path) -> bool {
    matches!((std::fs::canonicalize(a), std::fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

/// The folder a picture whose link stays inside the document's folder goes to beside the new
/// document `new_folder` (made if need be, never through a link that leads out of it), and the
/// link's folder part, which the new link keeps.
fn inside_target(
    new_folder: &Path,
    real_new_folder: &Path,
    link: &str,
) -> Result<(PathBuf, String), String> {
    let written = link.replace('\\', "/");
    let prefix = written
        .rsplit_once('/')
        .map(|(dir, _)| dir.to_owned())
        .unwrap_or_default();
    let target = new_folder.join(&prefix);
    // The deepest folder of the way that is there already has to be inside the new folder before
    // anything is made: a link in the way leads elsewhere, and no folder is made there.
    let there = target
        .ancestors()
        .find(|ancestor| ancestor.exists())
        .and_then(|ancestor| std::fs::canonicalize(ancestor).ok());
    if !there.is_some_and(|real| real.starts_with(real_new_folder)) {
        return Err(is_a_link(link));
    }
    std::fs::create_dir_all(&target).map_err(|error| cannot_add(link, &error))?;
    match std::fs::canonicalize(&target) {
        Ok(real) if real.starts_with(real_new_folder) => Ok((real, prefix)),
        _ => Err(is_a_link(link)),
    }
}

/// Copies the local pictures that `links` name, as written in the document `from`, to where the
/// document `to` finds them (#1350). A picture its link reaches from the new place already stays.
/// One whose link stays inside the document's folder (`stays_inside`) is copied to the same path
/// beside the new document, so that its link doesn't change. One whose link leads out of the
/// folder (`..`, or a path from the root) is copied into the new place's folder for images
/// (`destination`), and its link is written anew. A picture is copied, never moved: another
/// document may show it. Pictures inside the old document's project (`old_project`) go along as
/// they are. One outside it, in the reach of the old document (`outside`, #1557), which the preview
/// showed, goes along only when the person has said to: until then it is told of (`Carried::outside`)
/// and left where it is. A link to anything else is left as it is.
#[allow(clippy::too_many_arguments)]
fn carry(
    from: &Path,
    to: &Path,
    links: &[String],
    folder: &str,
    old_project: &Path,
    new_project: &Path,
    too_broad: bool,
    max: u64,
    outside: Outside,
) -> Carried {
    let mut carried = Carried::default();
    let (Some(old_folder), Some(new_folder)) = (from.parent(), to.parent()) else {
        return carried;
    };
    let (Ok(real_old_project), Ok(real_new_folder)) = (
        std::fs::canonicalize(old_project),
        std::fs::canonicalize(new_folder),
    ) else {
        return carried;
    };
    let real_reach = outside
        .reach
        .and_then(|reach| std::fs::canonicalize(reach).ok());
    // The folders are told as they really are, so the home folder is too.
    let real_home = outside
        .home
        .and_then(|home| std::fs::canonicalize(home).ok());
    let mut prepared: Option<Result<Prepared, String>> = None;
    let mut seen = std::collections::HashSet::new();
    let mut held: HashMap<PathBuf, std::collections::HashSet<std::ffi::OsString>> = HashMap::new();
    for written in links {
        if !seen.insert(written.as_str()) {
            continue;
        }
        // A link writes a space and the like as percent codes; the file has the characters.
        let decoded = percent_decode_str(written).decode_utf8_lossy();
        let link = decoded.as_ref();
        // Only a picture of the old project, or one in its reach (`outside`), which is there, and
        // which the new place doesn't reach.
        let Some(source) = link_target(old_folder, link) else {
            continue;
        };
        let Ok(real_source) = std::fs::canonicalize(&source) else {
            continue;
        };
        if !real_source.is_file() {
            continue;
        }
        let in_project = real_source.starts_with(&real_old_project);
        let in_reach = real_reach.as_ref().is_some_and(|reach| {
            real_source
                .strip_prefix(reach)
                .is_ok_and(|below| !file_scope::is_hidden_below(below))
        });
        if !in_project && !(in_reach && is_picture(&real_source)) {
            continue;
        }
        if link_target(new_folder, link).is_some_and(|there| same_file(&there, &source)) {
            continue;
        }
        // Outside the project: the person says whether it goes along (#1557).
        if !in_project && !outside.copy {
            let shown = folder_shown(
                real_source.parent().unwrap_or(&real_source),
                real_home.as_deref(),
            );
            match carried.outside.iter_mut().find(|each| each.folder == shown) {
                Some(each) => each.links.push(written.clone()),
                None => carried.outside.push(OutsideIn {
                    folder: shown,
                    links: vec![written.clone()],
                }),
            }
            continue;
        }
        let place = if stays_inside(link) {
            inside_target(new_folder, &real_new_folder, link)
        } else {
            match prepared.get_or_insert_with(|| prepare(to, folder, new_project, too_broad)) {
                Ok(place) => Ok((place.real.clone(), place.link.clone())),
                Err(sentence) => Err(sentence.clone()),
            }
        };
        let (target, prefix) = match place {
            Ok(place) => place,
            Err(sentence) => {
                carried.refused.push(sentence);
                continue;
            }
        };
        // What each folder held, read once: a picture whose copy was there already isn't counted.
        let before = held.entry(target.clone()).or_insert_with(|| {
            std::fs::read_dir(&target)
                .map(|entries| entries.flatten().map(|entry| entry.file_name()).collect())
                .unwrap_or_default()
        });
        match copy_image(&target, &source, max) {
            Ok(made) => {
                if before.insert(std::ffi::OsString::from(&made)) {
                    carried.copied += 1;
                }
                let new_link = link_path(&prefix, &made);
                if new_link != link.replace('\\', "/") {
                    carried.relinked.push(Relinked {
                        from: written.clone(),
                        to: new_link,
                    });
                }
            }
            Err(sentence) => carried.refused.push(sentence),
        }
    }
    // The folder for images, made for this, goes again when nothing went in.
    if let Some(Ok(place)) = &prepared
        && carried.copied == 0
        && carried.relinked.is_empty()
    {
        finish(place, &AddedImages::default());
    }
    carried
}

/// Save As put the document `from` at `to`, in another folder: its local pictures go along, as
/// `carry` says, into `folder` (the settings' folder for images, `images` for ''). Both are files
/// the window may use; the page names the links, as its document writes them. Pictures outside the
/// project are told of and left, unless `outside` says the person wants them copied (#1557).
#[tauri::command(async)]
pub fn carry_images(
    app: AppHandle,
    from: String,
    to: String,
    links: Vec<String>,
    folder: String,
    outside: Option<bool>,
) -> Result<Carried, String> {
    let scope = app.fs_scope();
    let (from, to) = (Path::new(&from), Path::new(&to));
    for path in [from, to] {
        if !file_scope::allowed(&scope, path) {
            return Err(format!(
                "{}: not a file this window may use",
                path.display()
            ));
        }
    }
    let home = std::env::home_dir();
    let old_root = project::root_of(from, home.as_deref());
    let new_root = project::root_of(to, home.as_deref());
    let reach = project::reach_of(from, home.as_deref());
    Ok(carry(
        from,
        to,
        &links,
        &folder,
        &old_root.folder(),
        &new_root.folder(),
        new_root.is_too_broad(),
        MAX_IMAGE_BYTES,
        Outside {
            reach: reach.as_deref(),
            home: home.as_deref(),
            copy: outside == Some(true),
        },
    ))
}

/// The most files and folders Find Pictures looks at, in all, before it stops and says so.
const SEARCH_LIMIT: usize = 20_000;

/// The longest Find Pictures looks, before it stops and says so.
const SEARCH_TIME: std::time::Duration = std::time::Duration::from_secs(5);

/// A folder pictures were found in, and how many (#1350). The page reads the fields by name.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FoundIn {
    /// The folder, written from the home folder (`~/old/project`) where it is in it.
    folder: String,
    count: usize,
}

/// What Find Pictures did (#1350). The page reads the fields by name.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Found {
    /// The links written anew.
    relinked: Vec<Relinked>,
    /// How many pictures were copied beside the document.
    copied: usize,
    /// How many of the missing pictures it found and linked or copied.
    found: usize,
    /// How many pictures were missing.
    missing: usize,
    /// It stopped looking before it had looked everywhere (too many files, too long, or the
    /// window closed).
    stopped: bool,
    /// Missing pictures whose name was found more than once, in files that differ: there's no
    /// telling which, so they stay missing.
    ambiguous: usize,
    /// Where the pictures found came from, by folder.
    from: Vec<FoundIn>,
    /// Pictures found outside the project and not copied yet, by folder: copying them is asked
    /// first (`copy`).
    outside: Vec<FoundIn>,
    /// A sentence for each picture that couldn't be copied.
    refused: Vec<String>,
}

/// The links of `links`, as the document at `document` writes them, whose picture isn't where they
/// lead: a local path to no file.
fn missing_links(document: &Path, links: &[String]) -> Vec<String> {
    let Some(own) = document.parent() else {
        return Vec::new();
    };
    let mut seen = std::collections::HashSet::new();
    links
        .iter()
        .filter(|written| seen.insert(written.as_str()))
        .filter(|written| {
            let link = percent_decode_str(written).decode_utf8_lossy();
            link_target(own, &link).is_some_and(|target| !target.is_file())
        })
        .cloned()
        .collect()
}

/// How far a search may go: a count of what it looked at, a time, and a flag set when the window
/// it looks for closes.
struct Budget<'a> {
    deadline: std::time::Instant,
    stop: &'a AtomicBool,
    looked: usize,
    limit: usize,
}

impl Budget<'_> {
    /// Counts one more thing looked at, and says whether to go on.
    fn go_on(&mut self) -> bool {
        self.looked += 1;
        self.looked <= self.limit
            && std::time::Instant::now() < self.deadline
            && !self.stop.load(Ordering::Relaxed)
    }
}

/// Whether a folder or file of this name is one Find Pictures passes over: a hidden one, or
/// `node_modules`.
fn passed_over(name: &str) -> bool {
    (name.starts_with('.') && name != "." && name != "..") || name == "node_modules"
}

/// The files with one of the names in `names` under `roots`, in order, one level after another,
/// passing over hidden folders, `node_modules` and links: what Find Pictures matches by name, in
/// one walk for every name. Says whether it stopped before it was through (`budget`).
fn files_named(
    roots: &[PathBuf],
    names: &std::collections::HashSet<String>,
    budget: &mut Budget,
) -> (HashMap<String, Vec<PathBuf>>, bool) {
    let mut found: HashMap<String, Vec<PathBuf>> = HashMap::new();
    let mut queue: VecDeque<PathBuf> = roots.iter().cloned().collect();
    let mut seen = std::collections::HashSet::new();
    while let Some(folder) = queue.pop_front() {
        let Ok(real) = std::fs::canonicalize(&folder) else {
            continue;
        };
        if !seen.insert(real) {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries.flatten() {
            if !budget.go_on() {
                return (found, true);
            }
            let entry_name = entry.file_name();
            let Some(entry_name) = entry_name.to_str() else {
                continue;
            };
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() && !passed_over(entry_name) {
                queue.push_back(entry.path());
            } else if kind.is_file() && names.contains(entry_name) {
                found
                    .entry(entry_name.to_owned())
                    .or_default()
                    .push(entry.path());
            }
        }
    }
    (found, false)
}

/// Whether the file at `path` is a picture, by its name and by its first bytes.
fn is_picture(path: &Path) -> bool {
    if !has_image_name(path) {
        return false;
    }
    let mut head = Vec::new();
    match File::open(path) {
        Ok(file) => {
            if file.take(HEAD as u64).read_to_end(&mut head).is_err() {
                return false;
            }
        }
        Err(_) => return false,
    }
    image_type(path, &head).is_some()
}

/// Whether two files hold the same bytes: their sizes first, then their bytes in pieces, no
/// further than the first that differs.
fn same_content(a: &Path, b: &Path) -> bool {
    let (Ok(meta_a), Ok(meta_b)) = (std::fs::metadata(a), std::fs::metadata(b)) else {
        return false;
    };
    if meta_a.len() != meta_b.len() {
        return false;
    }
    let (Ok(mut a), Ok(mut b)) = (File::open(a), File::open(b)) else {
        return false;
    };
    let (mut piece_a, mut piece_b) = ([0u8; 64 * 1024], [0u8; 64 * 1024]);
    loop {
        let Ok(n) = a.read(&mut piece_a) else {
            return false;
        };
        if n == 0 {
            return true;
        }
        if b.read_exact(&mut piece_b[..n]).is_err() || piece_a[..n] != piece_b[..n] {
            return false;
        }
    }
}

/// The path of `file` from the folder `from`, as a link writes it (`../images/a.png`).
fn relative_link(from: &Path, file: &Path) -> Option<String> {
    let from: Vec<_> = from.components().collect();
    let to: Vec<_> = file.components().collect();
    let shared = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    if shared == 0 {
        return None;
    }
    let mut parts: Vec<String> = vec!["..".to_owned(); from.len() - shared];
    parts.extend(
        to[shared..]
            .iter()
            .map(|part| part.as_os_str().to_string_lossy().into_owned()),
    );
    Some(parts.join("/"))
}

/// A folder as the person reads it: from the home folder (`~/old/project`) where it is in it.
fn folder_shown(folder: &Path, home: Option<&Path>) -> String {
    match home.and_then(|home| folder.strip_prefix(home).ok()) {
        Some(rest) if rest.as_os_str().is_empty() => "~".to_owned(),
        Some(rest) => format!("~/{}", rest.display()),
        None => folder.display().to_string(),
    }
}

/// Adds one picture from `folder` to `counts`.
fn count_in(counts: &mut Vec<FoundIn>, folder: String) {
    match counts.iter_mut().find(|each| each.folder == folder) {
        Some(each) => each.count += 1,
        None => counts.push(FoundIn { folder, count: 1 }),
    }
}

/// Where Find Pictures looks, and what it may do (#1350).
struct Looking<'a> {
    /// The folders the document was in before (`old_folders`).
    old_folders: &'a [PathBuf],
    /// The settings' folder for images.
    folder: &'a str,
    /// The document's project, and whether it is too broad for a folder for images.
    project: &'a Path,
    too_broad: bool,
    /// The largest picture it copies.
    max: u64,
    /// Whether to copy what it finds outside the project; without it, it says where.
    copy: bool,
    home: Option<&'a Path>,
}

/// Finds the pictures the document at `document` links that aren't where their links lead, after
/// a move made outside Redlines (#1350): first at the link's own path from each folder the
/// document was in before, then by the picture's name in those folders and in the project, in one
/// walk for every name, within `budget`. Only pictures count, by name and by bytes. A name found
/// more than once is taken only when the files are the same, byte for byte; otherwise the picture
/// stays missing, and is counted as `ambiguous`. A picture found inside the project is linked where
/// it is. One found outside it is, with `copy`, copied beside the document, to the link's own path
/// when the link stays inside the document's folder (so that the link stays as it is), or else
/// into the project's folder for images; without `copy`, its folder is said (`outside`), for the
/// person to be asked. A picture counts as found once it is linked or copied.
fn find(document: &Path, links: &[String], looking: &Looking, budget: &mut Budget) -> Found {
    let mut found = Found::default();
    let Some(own) = document.parent() else {
        return found;
    };
    let (Ok(real_own), Ok(real_project)) = (
        std::fs::canonicalize(own),
        std::fs::canonicalize(looking.project),
    ) else {
        return found;
    };
    let missing = missing_links(document, links);
    found.missing = missing.len();
    // Each missing link, decoded, and its picture at its own path from where the document was.
    let mut sources: Vec<(String, String, Option<PathBuf>)> = Vec::new();
    for written in &missing {
        let link = percent_decode_str(written).decode_utf8_lossy().into_owned();
        let hidden = link.split(['/', '\\']).any(passed_over);
        let at_old_place = if hidden {
            None
        } else {
            looking
                .old_folders
                .iter()
                .filter_map(|old| link_target(old, &link))
                .find(|candidate| candidate.is_file() && is_picture(candidate))
        };
        sources.push((written.clone(), link, at_old_place));
    }
    // The rest by name, in one walk.
    let name_of = |link: &str| link.rsplit(['/', '\\']).next().map(str::to_owned);
    let names: std::collections::HashSet<String> = sources
        .iter()
        .filter(|(_, _, source)| source.is_none())
        .filter_map(|(_, link, _)| name_of(link))
        .filter(|name| !name.is_empty())
        .collect();
    let mut named = HashMap::new();
    if !names.is_empty() {
        let mut roots: Vec<PathBuf> = looking.old_folders.to_vec();
        roots.push(looking.project.to_path_buf());
        let (walked, stopped) = files_named(&roots, &names, budget);
        named = walked;
        found.stopped = stopped;
    }
    let mut prepared: Option<Result<Prepared, String>> = None;
    for (written, link, at_old_place) in sources {
        let source = match at_old_place {
            Some(source) => source,
            None => {
                let candidates: Vec<&PathBuf> = name_of(&link)
                    .and_then(|name| named.get(&name))
                    .map(|all| all.iter().filter(|each| is_picture(each)).collect())
                    .unwrap_or_default();
                let Some(first) = candidates.first() else {
                    continue;
                };
                if candidates.iter().any(|other| !same_content(first, other)) {
                    found.ambiguous += 1;
                    continue;
                }
                (*first).clone()
            }
        };
        let Ok(real_source) = std::fs::canonicalize(&source) else {
            continue;
        };
        let shown = folder_shown(source.parent().unwrap_or(&source), looking.home);
        // In the project already: linked where it is.
        if real_source.starts_with(&real_project) {
            if let Some(to) = relative_link(&real_own, &real_source)
                && to != link
            {
                found.relinked.push(Relinked {
                    from: written.clone(),
                    to,
                });
            }
            found.found += 1;
            count_in(&mut found.from, shown);
            continue;
        }
        if !looking.copy {
            count_in(&mut found.outside, shown);
            continue;
        }
        let place = if stays_inside(&link) {
            inside_target(own, &real_own, &link)
        } else {
            match prepared.get_or_insert_with(|| {
                prepare(document, looking.folder, looking.project, looking.too_broad)
            }) {
                Ok(place) => Ok((place.real.clone(), place.link.clone())),
                Err(sentence) => Err(sentence.clone()),
            }
        };
        let (target, prefix) = match place {
            Ok(place) => place,
            Err(sentence) => {
                found.refused.push(sentence);
                continue;
            }
        };
        match copy_image(&target, &source, looking.max) {
            Ok(made) => {
                found.copied += 1;
                found.found += 1;
                count_in(&mut found.from, shown);
                let new_link = link_path(&prefix, &made);
                if new_link != link.replace('\\', "/") {
                    found.relinked.push(Relinked {
                        from: written.clone(),
                        to: new_link,
                    });
                }
            }
            Err(sentence) => found.refused.push(sentence),
        }
    }
    if let Some(Ok(place)) = &prepared
        && found.copied == 0
    {
        finish(place, &AddedImages::default());
    }
    found
}

/// The folders the window's document at `document` was in before, as the app remembers the
/// documents the windows held: those of a document of the same name elsewhere, newest first. Not
/// a folder too broad to look through (the home folder, the disk's root, `project::root_of`'s
/// rule), nor one whose document the window may no longer use (`allowed`), so that an unrelated
/// document of the same name in some other place is no reason to look there.
fn old_folders(
    remembered: &[String],
    document: &Path,
    home: Option<&Path>,
    allowed: impl Fn(&Path) -> bool,
) -> Vec<PathBuf> {
    let name = document.file_name();
    let own = document.parent();
    let mut folders: Vec<PathBuf> = Vec::new();
    for path in remembered.iter().map(Path::new) {
        let Some(folder) = path.parent() else {
            continue;
        };
        let too_broad = folder.parent().is_none()
            || home.is_some_and(|home| home.starts_with(folder))
            || project::root_of(path, home).is_too_broad();
        if path.file_name() == name
            && Some(folder) != own
            && !too_broad
            && folder.is_dir()
            && allowed(path)
            && !folders.iter().any(|known| known == folder)
        {
            folders.push(folder.to_path_buf());
        }
    }
    folders
}

/// The searches under way, by the window they look for: a window that closes stops its own.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, std::sync::Arc<AtomicBool>>>);

impl Searches {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, std::sync::Arc<AtomicBool>>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// How many of the pictures the window's document links (`links`, as it writes them) aren't where
/// their links lead: a moved document's, whose pictures stayed behind (#1350).
#[tauri::command(async)]
pub fn missing_pictures(
    app: AppHandle,
    window: WebviewWindow,
    document: String,
    links: Vec<String>,
) -> Result<usize, String> {
    let (document, _, _) = own_document(&app, &window, &document)?;
    Ok(missing_links(&document, &links).len())
}

/// Find Pictures… (#1350): looks for the pictures the window's document links that aren't where
/// their links lead (`find`), in the folders the document was in before and in its project, links
/// what it finds in the project where it is, and copies what it finds outside beside the document
/// with `copy`, into `folder` (the settings' folder for images, `images` for ''), or else says where
/// it is. It stops when the window closes.
#[tauri::command(async)]
pub fn find_pictures(
    app: AppHandle,
    window: WebviewWindow,
    document: String,
    links: Vec<String>,
    folder: String,
    copy: bool,
) -> Result<Found, String> {
    let (document, project, too_broad) = own_document(&app, &window, &document)?;
    let remembered = app.state::<file_scope::Remembered>().lock().clone();
    let home = std::env::home_dir();
    let scope = app.fs_scope();
    let old = old_folders(&remembered, &document, home.as_deref(), |path| {
        file_scope::allowed(&scope, path)
    });
    let stop = std::sync::Arc::new(AtomicBool::new(false));
    let searches = app.state::<Searches>();
    searches
        .lock()
        .insert(window.label().to_owned(), stop.clone());
    let looking = Looking {
        old_folders: &old,
        folder: &folder,
        project: &project,
        too_broad,
        max: MAX_IMAGE_BYTES,
        copy,
        home: home.as_deref(),
    };
    let mut budget = Budget {
        deadline: std::time::Instant::now() + SEARCH_TIME,
        stop: &stop,
        looked: 0,
        limit: SEARCH_LIMIT,
    };
    let found = find(&document, &links, &looking, &mut budget);
    searches.lock().remove(window.label());
    Ok(found)
}

/// A window has closed: what it was given and hasn't taken goes.
pub fn window_closed(app: &AppHandle, label: &str) {
    app.state::<ImageSources>().forget_window(label);
    // A search for its pictures stops.
    if let Some(stop) = app.state::<Searches>().lock().get(label) {
        stop.store(true, Ordering::Relaxed);
    }
}

/// The window's own document at `document`, which the window may use (`files::check_own_file`), the
/// folder of its project, and whether that is too broad to load images from but for the document's
/// own folder.
fn own_document(
    app: &AppHandle,
    window: &WebviewWindow,
    document: &str,
) -> Result<(PathBuf, PathBuf, bool), String> {
    let scope = app.fs_scope();
    let path = Path::new(document);
    check_own_file(
        &app.state::<Windows>(),
        window.label(),
        path,
        false,
        |path| file_scope::allowed(&scope, path),
    )?;
    let root = project::root_of(path, std::env::home_dir().as_deref());
    Ok((path.to_path_buf(), root.folder(), root.is_too_broad()))
}

/// Shows the system's panel for image files, a sheet of the window that asks, and keeps what is
/// chosen for that window: the id to take it by and how many files, or nothing when the person
/// cancels. The app shows the panel, not the page through the dialog plugin, whose own command would
/// let the window read what it picks: this only gives the window files to add as images.
#[tauri::command(async)]
pub fn pick_images(app: AppHandle, window: WebviewWindow) -> Result<Option<Given>, String> {
    let chosen = app
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Images", &image_extensions())
        .blocking_pick_files();
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    let files: Vec<PathBuf> = chosen
        .into_iter()
        .filter_map(|file| file.into_path().ok())
        .filter_map(|file| std::fs::canonicalize(file).ok())
        .filter(|file| has_image_name(file))
        .collect();
    if files.is_empty() {
        return Ok(None);
    }
    let count = files.len();
    let id = app.state::<ImageSources>().keep(window.label(), files);
    Ok(Some(Given { id, count }))
}

/// Copies the image files the window was given under `id` (`dropped`, `pick_images`) into the
/// project's folder for images, which is `folder` inside the project folder (`images` for ''): the
/// paths to link, relative to the document, and a sentence for each file that couldn't be added.
#[tauri::command(async)]
pub fn add_images(
    app: AppHandle,
    window: WebviewWindow,
    id: u64,
    document: String,
    folder: String,
) -> Result<AddedImages, String> {
    let (document, project, too_broad) = own_document(&app, &window, &document)?;
    add_given(
        &app.state::<ImageSources>(),
        window.label(),
        id,
        &document,
        &folder,
        &project,
        too_broad,
        MAX_IMAGE_BYTES,
    )
}

/// Writes a pasted image into the project's folder for images, as
/// `add_images` does for files. The request's body is the image data, and its headers say, written
/// as percent codes, the document (`x-redlines-document`), the folder (`x-redlines-folder`) and the
/// file name the image should have (`x-redlines-name`).
#[tauri::command(async)]
pub fn add_pasted_image(
    app: AppHandle,
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<AddedImages, String> {
    let read = pasted_request(request.headers(), request.body())?;
    let (document, project, too_broad) = own_document(&app, &window, &read.document)?;
    add_data(
        &document,
        &read.folder,
        &project,
        too_broad,
        &read.name,
        read.bytes,
        MAX_IMAGE_BYTES,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The start of a PNG, which is all the app looks at to tell one.
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

    /// A new empty folder for one test.
    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!(
            "redlines-image-files-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// Adds `files`, which the window was given, to the document as the command does.
    fn add_files(
        document: &Path,
        folder: &str,
        too_broad: bool,
        files: &[PathBuf],
        max: u64,
    ) -> Result<AddedImages, String> {
        add_files_in(
            document,
            document.parent().unwrap(),
            folder,
            too_broad,
            files,
            max,
        )
    }

    /// `add_files` for a document in the project whose folder is `project`.
    fn add_files_in(
        document: &Path,
        project: &Path,
        folder: &str,
        too_broad: bool,
        files: &[PathBuf],
        max: u64,
    ) -> Result<AddedImages, String> {
        let sources = ImageSources::default();
        let id = sources.keep("main", files.to_vec());
        add_given(
            &sources, "main", id, document, folder, project, too_broad, max,
        )
    }

    /// Pastes `bytes` into a document whose own folder is its project's, as the command does.
    fn put(
        document: &Path,
        folder: &str,
        too_broad: bool,
        name: &str,
        bytes: &[u8],
        max: u64,
    ) -> Result<AddedImages, String> {
        add_data(
            document,
            folder,
            document.parent().unwrap(),
            too_broad,
            name,
            bytes,
            max,
        )
    }

    /// A document in a new folder, and the folder.
    fn document(name: &str) -> (PathBuf, PathBuf) {
        let own = folder(name);
        let document = own.join("plan.md");
        std::fs::write(&document, "# Plan\n").unwrap();
        (own, document)
    }

    #[test]
    fn the_folder_for_images_is_a_plain_name_and_images_for_none() {
        assert_eq!(folder_name(""), Ok("images"));
        for name in ["images", "plan.assets", "my images", "Bilder 1"] {
            assert_eq!(folder_name(name), Ok(name), "{name}");
        }
        // No way out of the project's folder, and no hidden name, which the preview doesn't load.
        for name in [
            "../images",
            "a/b",
            "/images",
            ".images",
            "..",
            ".",
            "a\\b",
            " ",
            "a\nb",
            "a:b",
        ] {
            assert!(folder_name(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn images_go_in_the_one_folder_of_the_project_whatever_folder_the_document_is_in() {
        let place = |document: &str| {
            destination(Path::new(document), "images", Path::new("/repo"), false).unwrap()
        };
        let at_root = place("/repo/plan.md");
        assert_eq!(at_root.target, PathBuf::from("/repo/images"));
        assert_eq!(at_root.bound, PathBuf::from("/repo"));
        assert_eq!(at_root.link, "images");
        // From a folder below, the same folder is reached from above, hidden folders included.
        assert_eq!(place("/repo/docs/plan.md").target, at_root.target);
        assert_eq!(place("/repo/docs/plan.md").link, "../images");
        assert_eq!(place("/repo/.github/docs/plan.md").link, "../../images");
        assert!(destination(Path::new("/repo/p.md"), "../x", Path::new("/repo"), false).is_err());
        assert!(destination(Path::new("plan.md"), "images", Path::new("/repo"), false).is_err());
        // A document that is not in the project folder has no folder for images in it.
        assert!(destination(Path::new("/else/p.md"), "images", Path::new("/repo"), false).is_err());
    }

    #[test]
    fn a_document_that_is_in_no_project_keeps_its_images_folder_beside_it() {
        // With no repository the project is the document's own folder (`project::root_of`).
        let place = destination(
            Path::new("/docs/plan.md"),
            "images",
            Path::new("/docs"),
            false,
        )
        .unwrap();
        assert_eq!(place.target, PathBuf::from("/docs/images"));
        assert_eq!(place.link, "images");
    }

    #[test]
    fn a_project_too_broad_takes_images_in_its_documents_own_folder_alone() {
        let place = destination(
            Path::new("/Users/ada/plan.md"),
            "images",
            Path::new("/Users/ada"),
            true,
        )
        .unwrap();
        assert_eq!(place.target, PathBuf::from("/Users/ada"));
        assert_eq!(place.link, "");
    }

    #[test]
    fn a_new_file_never_takes_the_name_of_one_that_is_there() {
        let dir = folder("unique");
        std::fs::write(dir.join("shot.png"), "mine").unwrap();
        let (_, made) = unique_file(&dir, "shot.png").unwrap();
        assert_eq!(made, "shot-2.png");
        let (_, made) = unique_file(&dir, "shot.png").unwrap();
        assert_eq!(made, "shot-3.png");
        assert_eq!(std::fs::read(dir.join("shot.png")).unwrap(), b"mine");
        // A name of no extension, and one of several dots, are numbered before the last.
        std::fs::write(dir.join("README"), "").unwrap();
        std::fs::write(dir.join("a.b.png"), "").unwrap();
        assert_eq!(unique_file(&dir, "README").unwrap().1, "README-2");
        assert_eq!(unique_file(&dir, "a.b.png").unwrap().1, "a.b-2.png");
    }

    #[test]
    fn a_name_is_made_one_a_folder_holds_and_the_preview_loads() {
        assert_eq!(
            clean_name("Screenshot 2026-11-12.png"),
            "Screenshot 2026-11-12.png"
        );
        assert_eq!(clean_name("café 日本.png"), "café 日本.png");
        // Never a hidden name, and never a path.
        assert_eq!(clean_name(".hidden.png"), "hidden.png");
        assert_eq!(clean_name("../../etc/shot.png"), "shot.png");
        assert_eq!(clean_name("a\\b\\shot.png"), "shot.png");
        assert_eq!(clean_name("a\u{7}b.png"), "a-b.png");
        assert_eq!(clean_name(""), "image");
        assert_eq!(clean_name("..."), "image");
        assert_eq!(clean_name("  "), "image");
    }

    #[test]
    fn copies_an_image_and_leaves_the_original_where_it_is() {
        let (own, _) = document("copies");
        let source = folder("copies-from").join("Photo 1.png");
        std::fs::write(&source, PNG).unwrap();
        let images = own.join("images");
        std::fs::create_dir_all(&images).unwrap();
        assert_eq!(
            copy_image(&images, &source, 1000),
            Ok("Photo 1.png".to_owned())
        );
        assert_eq!(std::fs::read(images.join("Photo 1.png")).unwrap(), PNG);
        // Copied, never moved.
        assert_eq!(std::fs::read(&source).unwrap(), PNG);
    }

    #[test]
    fn copies_to_a_numbered_name_when_the_name_is_taken_and_replaces_nothing() {
        let (own, _) = document("numbered");
        let source = folder("numbered-from").join("shot.png");
        std::fs::write(&source, PNG).unwrap();
        std::fs::write(own.join("shot.png"), "someone else's").unwrap();
        assert_eq!(copy_image(&own, &source, 1000), Ok("shot-2.png".to_owned()));
        // The same bytes again are linked, not copied again.
        assert_eq!(copy_image(&own, &source, 1000), Ok("shot-2.png".to_owned()));
        // Other bytes under the name are another file, numbered on.
        let other = folder("numbered-other").join("shot.png");
        std::fs::write(&other, b"\x89PNG\r\n\x1a\nother").unwrap();
        assert_eq!(copy_image(&own, &other, 1000), Ok("shot-3.png".to_owned()));
        assert_eq!(
            std::fs::read(own.join("shot.png")).unwrap(),
            b"someone else's"
        );
        assert_eq!(std::fs::read(own.join("shot-2.png")).unwrap(), PNG);
    }

    #[test]
    fn links_an_image_that_is_in_the_folder_already_without_copying_it() {
        let (own, _) = document("already");
        std::fs::write(own.join("shot.png"), PNG).unwrap();
        assert_eq!(
            copy_image(&own, &own.join("shot.png"), 1000),
            Ok("shot.png".to_owned())
        );
        assert!(!own.join("shot-2.png").exists());
    }

    #[test]
    fn refuses_what_is_not_an_image_by_its_name_or_by_its_bytes() {
        let (own, _) = document("refuses");
        let from = folder("refuses-from");
        std::fs::write(from.join("notes.txt"), PNG).unwrap();
        std::fs::write(from.join("fake.png"), "not an image at all").unwrap();
        std::fs::create_dir_all(from.join("folder.png")).unwrap();
        for name in ["notes.txt", "fake.png", "folder.png", "gone.png"] {
            let refused = copy_image(&own, &from.join(name), 1000);
            assert!(refused.is_err(), "{name}: {refused:?}");
        }
        assert_eq!(
            copy_image(&own, &from.join("fake.png"), 1000),
            Err("“fake.png” isn’t an image Redlines can show.".to_owned())
        );
        // Nothing was made.
        assert_eq!(std::fs::read_dir(&own).unwrap().count(), 1);
    }

    #[test]
    fn refuses_an_image_larger_than_the_preview_serves_and_leaves_no_file() {
        let (own, _) = document("large");
        let source = folder("large-from").join("big.png");
        let mut bytes = PNG.to_vec();
        bytes.resize(2000, 0);
        std::fs::write(&source, &bytes).unwrap();
        assert_eq!(
            copy_image(&own, &source, 1000),
            Err("“big.png” is larger than 50 MB, so Redlines doesn’t add it.".to_owned())
        );
        assert!(!own.join("big.png").exists());
        assert_eq!(copy_image(&own, &source, 2000), Ok("big.png".to_owned()));
    }

    #[test]
    fn writes_pasted_data_under_the_name_it_is_given_and_never_over_a_file() {
        let (own, _) = document("pasted");
        assert_eq!(
            write_image(&own, "image-2026-11-12-153012.png", PNG, 1000),
            Ok("image-2026-11-12-153012.png".to_owned())
        );
        assert_eq!(
            write_image(&own, "image-2026-11-12-153012.png", PNG, 1000),
            Ok("image-2026-11-12-153012-2.png".to_owned())
        );
        assert_eq!(
            std::fs::read(own.join("image-2026-11-12-153012.png")).unwrap(),
            PNG
        );
    }

    #[test]
    fn refuses_pasted_data_that_is_not_the_image_its_name_says() {
        let (own, _) = document("pasted-bad");
        assert!(write_image(&own, "shot.png", b"text", 1000).is_err());
        assert!(write_image(&own, "shot.txt", PNG, 1000).is_err());
        assert!(write_image(&own, "shot.png", PNG, 5).is_err());
        assert_eq!(std::fs::read_dir(&own).unwrap().count(), 1);
    }

    #[test]
    fn adds_the_images_it_can_and_says_why_for_the_others() {
        let (own, document) = document("adds");
        let from = folder("adds-from");
        std::fs::write(from.join("a.png"), PNG).unwrap();
        std::fs::write(from.join("b.txt"), "no").unwrap();
        std::fs::write(from.join("c.png"), PNG).unwrap();
        let files = ["a.png", "b.txt", "c.png"].map(|name| from.join(name));
        let added = add_files(&document, "images", false, &files, 1000).unwrap();
        assert_eq!(added.paths, ["images/a.png", "images/c.png"]);
        assert_eq!(added.refused, ["“b.txt” isn’t an image Redlines can show."]);
        assert!(own.join("images/a.png").is_file());
        // The folder the settings name is the one folder, wherever the document is.
        let named = add_files(&document, "pictures", false, &files[..1], 1000).unwrap();
        assert_eq!(named.paths, ["pictures/a.png"]);
        assert!(own.join("pictures/a.png").is_file());
    }

    #[test]
    fn makes_the_folder_for_images_and_takes_it_away_when_nothing_went_in() {
        let (own, document) = document("empty");
        let from = folder("empty-from");
        std::fs::write(from.join("b.txt"), "no").unwrap();
        let added = add_files(&document, "images", false, &[from.join("b.txt")], 1000).unwrap();
        assert!(added.paths.is_empty());
        assert!(!own.join("images").exists());
        // A folder that was there stays, empty or not.
        std::fs::create_dir_all(own.join("images")).unwrap();
        add_files(&document, "images", false, &[from.join("b.txt")], 1000).unwrap();
        assert!(own.join("images").is_dir());
    }

    #[test]
    fn adds_pasted_data_to_the_folder_the_settings_name() {
        let (own, document) = document("adds-data");
        let added = put(&document, "plan.assets", false, "image.png", PNG, 1000).unwrap();
        assert_eq!(added.paths, ["plan.assets/image.png"]);
        assert_eq!(
            std::fs::read(own.join("plan.assets/image.png")).unwrap(),
            PNG
        );
        let refused = put(&document, "plan.assets", false, "image.png", b"no", 1000).unwrap();
        assert!(refused.paths.is_empty());
        assert_eq!(
            refused.refused,
            ["“image.png” isn’t an image Redlines can show."]
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_folder_that_leads_out_of_the_projects_folder() {
        let (own, document) = document("outside");
        let elsewhere = folder("outside-elsewhere");
        std::os::unix::fs::symlink(&elsewhere, own.join("images")).unwrap();
        let from = folder("outside-from");
        std::fs::write(from.join("a.png"), PNG).unwrap();
        let refused = add_files(&document, "images", false, &[from.join("a.png")], 1000);
        assert_eq!(refused, Err(OUTSIDE.to_owned()));
        assert_eq!(std::fs::read_dir(&elsewhere).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn follows_a_folder_that_is_a_link_to_one_inside_the_documents_folder() {
        let (own, document) = document("inside");
        std::fs::create_dir_all(own.join("real")).unwrap();
        std::os::unix::fs::symlink(own.join("real"), own.join("images")).unwrap();
        let added = put(&document, "images", false, "a.png", PNG, 1000).unwrap();
        assert_eq!(added.paths, ["images/a.png"]);
        assert!(own.join("real/a.png").is_file());
    }

    #[test]
    fn a_drop_adds_images_only_when_every_file_is_one() {
        let dir = folder("drop");
        std::fs::write(dir.join("a.png"), PNG).unwrap();
        std::fs::write(dir.join("b.JPG"), PNG).unwrap();
        std::fs::write(dir.join("c.svg"), "<svg/>").unwrap();
        std::fs::write(dir.join("plan.md"), "# Plan").unwrap();
        std::fs::create_dir_all(dir.join("folder.png")).unwrap();
        let at = |names: &[&str]| names.iter().map(|name| dir.join(name)).collect::<Vec<_>>();
        assert!(images_only(&at(&["a.png"])));
        assert!(images_only(&at(&["a.png", "b.JPG", "c.svg"])));
        assert!(!images_only(&[]));
        assert!(!images_only(&at(&["a.png", "plan.md"])));
        assert!(!images_only(&at(&["plan.md"])));
        // A folder named like an image is no image.
        assert!(!images_only(&at(&["folder.png"])));
        assert!(!images_only(&at(&["missing.png"])));
    }

    #[test]
    fn a_document_folder_that_is_gone_is_not_made_again() {
        let (own, document) = document("moved");
        std::fs::remove_dir_all(&own).unwrap();
        let refused = put(&document, "images", false, "a.png", PNG, 1000);
        assert_eq!(refused, Err(MOVED.to_owned()));
        // Not even its parents: images no document links to would be all that was there.
        assert!(!own.exists());
    }

    #[test]
    fn a_file_that_has_the_name_of_the_folder_is_no_folder_for_images() {
        let (own, document) = document("file-named");
        std::fs::write(own.join("images"), "not a folder").unwrap();
        let refused = put(&document, "images", false, "a.png", PNG, 1000).unwrap_err();
        assert!(refused.contains("is a file"), "{refused}");
        assert_eq!(std::fs::read(own.join("images")).unwrap(), b"not a folder");
    }

    #[test]
    fn a_refusal_of_the_folder_leaves_the_images_with_the_window_to_ask_again() {
        let (own, document) = document("kept");
        let from = folder("kept-from");
        std::fs::write(from.join("a.png"), PNG).unwrap();
        let sources = ImageSources::default();
        let id = sources.keep("main", vec![from.join("a.png")]);
        // A file has the name of the folder: refused, and nothing taken.
        std::fs::write(own.join("images"), "not a folder").unwrap();
        let project = own.clone();
        let refused = add_given(
            &sources, "main", id, &document, "images", &project, false, 1000,
        );
        assert!(refused.unwrap_err().contains("is a file"));
        // The person names another folder, and the same images go in, once.
        let added = add_given(
            &sources, "main", id, &document, "pictures", &project, false, 1000,
        )
        .unwrap();
        assert_eq!(added.paths, ["pictures/a.png"]);
        assert!(own.join("pictures/a.png").is_file());
        assert!(
            add_given(
                &sources, "main", id, &document, "pictures", &project, false, 1000
            )
            .is_err()
        );
    }

    #[test]
    fn images_that_were_not_given_to_the_window_are_refused_and_leave_no_folder() {
        let (own, document) = document("not-given");
        let sources = ImageSources::default();
        let other = sources.keep("doc-1", vec![PathBuf::from("/a.png")]);
        // Another window's, and ones nobody was given.
        for id in [other, other + 100] {
            let refused = add_given(
                &sources,
                "main",
                id,
                &document,
                "images",
                own.as_path(),
                false,
                1000,
            );
            assert!(refused.is_err(), "{id}");
        }
        assert!(!own.join("images").exists());
        // The other window's are still its own.
        assert!(sources.take("doc-1", other).is_some());
    }

    #[test]
    fn a_pasted_request_is_read_from_its_headers_as_percent_codes() {
        use tauri::http::HeaderValue;
        let mut headers = HeaderMap::new();
        for (name, value) in [
            (
                "x-redlines-document",
                "%2FUsers%2Fada%2FMy%20Notes%2Fplan.md",
            ),
            ("x-redlines-folder", "Bilder"),
            ("x-redlines-name", "%C3%9Cber%20uns.png"),
        ] {
            headers.insert(name, HeaderValue::from_static(value));
        }
        let body = InvokeBody::Raw(PNG.to_vec());
        let read = pasted_request(&headers, &body).unwrap();
        assert_eq!(read.document, "/Users/ada/My Notes/plan.md");
        assert_eq!(read.folder, "Bilder");
        assert_eq!(read.name, "Über uns.png");
        assert_eq!(read.bytes, PNG);
    }

    #[test]
    fn a_pasted_request_with_no_folder_means_the_default_one() {
        use tauri::http::HeaderValue;
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-redlines-document",
            HeaderValue::from_static("%2Fa%2Fplan.md"),
        );
        headers.insert("x-redlines-name", HeaderValue::from_static("a.png"));
        let body = InvokeBody::Raw(PNG.to_vec());
        assert_eq!(pasted_request(&headers, &body).unwrap().folder, "");
    }

    #[test]
    fn a_pasted_request_that_is_incomplete_or_broken_is_refused() {
        use tauri::http::HeaderValue;
        let raw = InvokeBody::Raw(PNG.to_vec());
        let with = |pairs: &[(&'static str, &'static str)]| {
            let mut headers = HeaderMap::new();
            for (name, value) in pairs {
                headers.insert(*name, HeaderValue::from_static(value));
            }
            headers
        };
        // No document, and no name.
        assert!(pasted_request(&with(&[("x-redlines-name", "a.png")]), &raw).is_err());
        assert!(pasted_request(&with(&[("x-redlines-document", "%2Fa.md")]), &raw).is_err());
        // Codes that aren't UTF-8.
        let broken = with(&[("x-redlines-document", "%FF"), ("x-redlines-name", "a.png")]);
        assert!(pasted_request(&broken, &raw).is_err());
        // A body that isn't the image's bytes.
        let whole = with(&[
            ("x-redlines-document", "%2Fa.md"),
            ("x-redlines-name", "a.png"),
        ]);
        let json = InvokeBody::Json(serde_json::json!({ "bytes": [1, 2, 3] }));
        assert!(pasted_request(&whole, &json).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_put_in_place_of_a_file_to_copy_is_not_followed() {
        let (own, _) = document("source-link");
        let from = folder("source-link-from");
        std::fs::write(from.join("real.png"), PNG).unwrap();
        std::os::unix::fs::symlink(from.join("real.png"), from.join("link.png")).unwrap();
        // Said in our words, not the system's ("Too many levels of symbolic links").
        assert_eq!(
            copy_image(&own, &from.join("link.png"), 1000),
            Err(is_a_link("link.png"))
        );
        assert_eq!(std::fs::read_dir(&own).unwrap().count(), 1);
    }

    #[test]
    fn an_image_already_in_the_folder_under_a_name_the_preview_wouldnt_load_is_copied_to_one_it_would()
     {
        let (own, _) = document("hidden-in-folder");
        std::fs::write(own.join(".hidden.png"), PNG).unwrap();
        assert_eq!(
            copy_image(&own, &own.join(".hidden.png"), 1000),
            Ok("hidden.png".to_owned())
        );
        assert!(own.join("hidden.png").is_file());
    }

    #[test]
    fn a_drops_position_is_in_points_of_the_page_whatever_the_system_calls_it() {
        // The Mac's drop position is the pasteboard's dragging location, in points from the top
        // left of the web view, though Tauri calls it physical (wry, wkwebview/drag_drop.rs): it is
        // taken as it is. Elsewhere it is physical pixels, which the scale factor turns into points.
        let position = PhysicalPosition::new(100.0, 40.0);
        assert_eq!(drop_points(position, 2.0, true), (100.0, 40.0));
        assert_eq!(drop_points(position, 2.0, false), (50.0, 20.0));
        assert_eq!(drop_points(position, 1.0, false), (100.0, 40.0));
        // A window that can't say its scale is at 1.
        assert_eq!(drop_points(position, 0.0, false), (100.0, 40.0));
    }

    #[test]
    fn keeps_each_drop_for_its_window_until_it_is_taken_once() {
        let sources = ImageSources::default();
        let one = sources.keep("main", vec![PathBuf::from("/a.png")]);
        let two = sources.keep("main", vec![PathBuf::from("/b.png")]);
        let other = sources.keep("doc-1", vec![PathBuf::from("/c.png")]);
        assert!(one < two && two < other);
        // Another window's files are not this one's.
        assert_eq!(sources.take("doc-1", one), None);
        assert_eq!(
            sources.take("main", two),
            Some(vec![PathBuf::from("/b.png")])
        );
        assert_eq!(sources.take("main", two), None);
        assert_eq!(
            sources.take("main", one),
            Some(vec![PathBuf::from("/a.png")])
        );
        sources.forget_window("doc-1");
        assert_eq!(sources.take("doc-1", other), None);
    }

    #[test]
    fn keeps_a_few_drops_for_a_window_and_lets_the_oldest_go() {
        let sources = ImageSources::default();
        let ids: Vec<u64> = (0..KEPT_PER_WINDOW + 2)
            .map(|n| sources.keep("main", vec![PathBuf::from(format!("/{n}.png"))]))
            .collect();
        assert_eq!(sources.take("main", ids[0]), None);
        assert_eq!(sources.take("main", ids[1]), None);
        assert!(sources.take("main", ids[2]).is_some());
        assert!(sources.take("main", *ids.last().unwrap()).is_some());
    }

    /// A repository with `.git` in it, a document at `relative` in it, and the folder.
    fn in_repo(name: &str, relative: &str) -> (PathBuf, PathBuf) {
        let repo = folder(name);
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let document = repo.join(relative);
        std::fs::create_dir_all(document.parent().unwrap()).unwrap();
        std::fs::write(&document, "# Plan\n").unwrap();
        (repo, document)
    }

    #[test]
    fn every_document_of_a_repository_adds_images_to_its_one_folder_and_links_it_from_where_it_is()
    {
        let (repo, deep) = in_repo("repo", ".github/docs/plan.md");
        let top = repo.join("README.md");
        std::fs::write(&top, "# Read\n").unwrap();
        let from = folder("repo-from");
        std::fs::write(from.join("a.png"), PNG).unwrap();
        let root = project::root_of(&deep, None);
        assert_eq!(root.folder(), repo);
        let added = add_files_in(
            &deep,
            &root.folder(),
            "images",
            false,
            &[from.join("a.png")],
            1000,
        )
        .unwrap();
        // From a hidden folder below the project's, up to its folder for images.
        assert_eq!(added.paths, ["../../images/a.png"]);
        assert!(repo.join("images/a.png").is_file());
        assert!(!repo.join(".github").join("images").exists());
        // The same file from the top is linked from there; it is already in the folder.
        let again =
            add_files_in(&top, &repo, "images", false, &[from.join("a.png")], 1000).unwrap();
        assert_eq!(again.paths, ["images/a.png"]);
        assert_eq!(std::fs::read_dir(repo.join("images")).unwrap().count(), 1);
    }

    #[test]
    fn an_image_dragged_in_from_elsewhere_is_copied_and_never_over_a_file() {
        let (repo, document) = in_repo("repo-copy", "docs/plan.md");
        let elsewhere = folder("repo-copy-from");
        std::fs::write(elsewhere.join("shot.png"), PNG).unwrap();
        std::fs::create_dir_all(repo.join("images")).unwrap();
        std::fs::write(repo.join("images/shot.png"), b"\x89PNG\r\n\x1a\nother").unwrap();
        let added = add_files_in(
            &document,
            &repo,
            "images",
            false,
            &[elsewhere.join("shot.png")],
            1000,
        )
        .unwrap();
        assert_eq!(added.paths, ["../images/shot-2.png"]);
        // The original stays where it was, and the file that was there is as it was.
        assert_eq!(std::fs::read(elsewhere.join("shot.png")).unwrap(), PNG);
        assert_eq!(
            std::fs::read(repo.join("images/shot.png")).unwrap(),
            b"\x89PNG\r\n\x1a\nother"
        );
    }

    #[test]
    fn an_image_that_is_in_the_folder_byte_for_byte_is_linked_and_not_copied_again() {
        let (repo, document) = in_repo("repo-same", "docs/plan.md");
        let elsewhere = folder("repo-same-from");
        std::fs::write(elsewhere.join("shot.png"), PNG).unwrap();
        let drop = |files: &[PathBuf]| {
            add_files_in(&document, &repo, "images", false, files, 1000).unwrap()
        };
        assert_eq!(
            drop(&[elsewhere.join("shot.png")]).paths,
            ["../images/shot.png"]
        );
        // Dragged again: the same bytes are there, so the document links to them.
        assert_eq!(
            drop(&[elsewhere.join("shot.png")]).paths,
            ["../images/shot.png"]
        );
        // Other bytes under the name get a number; those, dragged again, link to the numbered one.
        let other = elsewhere.join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("shot.png"), b"\x89PNG\r\n\x1a\nother").unwrap();
        assert_eq!(
            drop(&[other.join("shot.png")]).paths,
            ["../images/shot-2.png"]
        );
        assert_eq!(
            drop(&[other.join("shot.png")]).paths,
            ["../images/shot-2.png"]
        );
        assert_eq!(
            drop(&[elsewhere.join("shot.png")]).paths,
            ["../images/shot.png"]
        );
        assert_eq!(std::fs::read_dir(repo.join("images")).unwrap().count(), 2);
    }

    #[test]
    fn a_pasted_image_goes_in_the_projects_folder_too() {
        let (repo, document) = in_repo("repo-paste", "a/b/plan.md");
        let added = add_data(&document, "images", &repo, false, "image.png", PNG, 1000).unwrap();
        assert_eq!(added.paths, ["../../images/image.png"]);
        assert!(repo.join("images/image.png").is_file());
    }

    #[test]
    fn a_document_in_no_project_has_the_folder_for_images_beside_it() {
        let (own, document) = document("no-project");
        let root = project::root_of(&document, None);
        assert_eq!(root.folder(), own);
        let added = add_data(
            &document,
            "images",
            &root.folder(),
            false,
            "a.png",
            PNG,
            1000,
        )
        .unwrap();
        assert_eq!(added.paths, ["images/a.png"]);
        assert!(own.join("images/a.png").is_file());
    }

    #[test]
    fn a_gap_in_the_numbering_does_not_hide_a_copy_that_is_there() {
        let (own, _) = document("gap");
        let source = folder("gap-from").join("shot.png");
        std::fs::write(&source, PNG).unwrap();
        // `shot.png` was deleted since, and `shot-2.png` holds the same bytes.
        std::fs::write(own.join("shot-2.png"), PNG).unwrap();
        assert_eq!(copy_image(&own, &source, 1000), Ok("shot-2.png".to_owned()));
        // Bytes that differ in the last byte, the same size, are another file.
        std::fs::write(own.join("shot-2.png"), b"\x89PNG\r\n\x1a\n0001").unwrap();
        assert_eq!(copy_image(&own, &source, 1000), Ok("shot.png".to_owned()));
    }

    /// Carries the pictures of `from` to `to` as the command does, each in a project that is its
    /// own folder.
    fn carry_to(from: &Path, to: &Path, links: &[&str]) -> Carried {
        let links: Vec<String> = links.iter().map(|link| (*link).to_owned()).collect();
        carry(
            from,
            to,
            &links,
            "images",
            from.parent().unwrap(),
            to.parent().unwrap(),
            false,
            1000,
            Outside::NONE,
        )
    }

    #[test]
    fn save_as_copies_pictures_to_the_same_path_beside_the_new_document() {
        let (old, from) = document("carry-inside-from");
        let (new, _) = document("carry-inside-to");
        let to = new.join("copy.md");
        std::fs::create_dir_all(old.join("images/sub")).unwrap();
        std::fs::write(old.join("images/a.png"), PNG).unwrap();
        std::fs::write(old.join("images/sub/b.png"), PNG).unwrap();
        std::fs::write(old.join("c.png"), PNG).unwrap();
        let carried = carry_to(
            &from,
            &to,
            &["images/a.png", "images/sub/b.png", "c.png", "c.png"],
        );
        // Every link stays as it is: the pictures are where it leads from the new place.
        assert_eq!(carried.relinked, []);
        assert_eq!(carried.copied, 3);
        assert_eq!(carried.refused, Vec::<String>::new());
        for picture in ["images/a.png", "images/sub/b.png", "c.png"] {
            assert_eq!(std::fs::read(new.join(picture)).unwrap(), PNG, "{picture}");
            // Copied, never moved: the old document still shows them.
            assert!(old.join(picture).is_file(), "{picture}");
        }
        // Again: they are there already, byte for byte, and nothing is copied.
        assert_eq!(carry_to(&from, &to, &["images/a.png"]).copied, 0);
    }

    #[test]
    fn save_as_relinks_a_picture_whose_link_leads_out_of_the_folder() {
        // The old document is in a folder of its project, and links the project's images above it.
        let project = folder("carry-out-project");
        std::fs::create_dir_all(project.join("docs")).unwrap();
        std::fs::create_dir_all(project.join("images")).unwrap();
        let from = project.join("docs/plan.md");
        std::fs::write(&from, "# Plan\n").unwrap();
        std::fs::write(project.join("images/a.png"), PNG).unwrap();
        let (new, _) = document("carry-out-to");
        let to = new.join("plan.md");
        let links = ["../images/a.png".to_owned()];
        let carried = carry(
            &from,
            &to,
            &links,
            "images",
            &project,
            &new,
            false,
            1000,
            Outside::NONE,
        );
        // Into the new project's folder for images, linked from there.
        assert_eq!(
            carried.relinked,
            [Relinked {
                from: "../images/a.png".to_owned(),
                to: "images/a.png".to_owned(),
            }]
        );
        assert_eq!(carried.copied, 1);
        assert!(new.join("images/a.png").is_file());
        assert!(project.join("images/a.png").is_file());
    }

    #[test]
    fn save_as_leaves_alone_what_the_new_place_reaches_or_isnt_the_projects() {
        let project = folder("carry-same-project");
        for dir in ["a", "b", "images"] {
            std::fs::create_dir_all(project.join(dir)).unwrap();
        }
        std::fs::write(project.join("images/a.png"), PNG).unwrap();
        let (from, to) = (project.join("a/plan.md"), project.join("b/plan.md"));
        std::fs::write(&from, "# Plan\n").unwrap();
        let elsewhere = folder("carry-elsewhere").join("x.png");
        std::fs::write(&elsewhere, PNG).unwrap();
        let links = [
            // The same folder of the same project: the link reaches it from the new place too.
            "../images/a.png".to_owned(),
            // Not in the old project: no picture the preview showed, and not the app's to copy.
            elsewhere.to_string_lossy().into_owned(),
            // Not there.
            "../images/gone.png".to_owned(),
        ];
        let carried = carry(
            &from,
            &to,
            &links,
            "images",
            &project,
            &project,
            false,
            1000,
            Outside::NONE,
        );
        assert_eq!(carried, Carried::default());
        assert!(!project.join("b/images").exists());
    }

    /// A home folder `base` with a plain folder of documents and a folder of pictures beside it
    /// that no project holds, and the picture's link from the document (#1557).
    fn plain_home(name: &str) -> (PathBuf, PathBuf) {
        let base = folder(name);
        std::fs::create_dir_all(base.join("docs")).unwrap();
        std::fs::create_dir_all(base.join("shared")).unwrap();
        std::fs::create_dir_all(base.join(".hidden")).unwrap();
        std::fs::write(base.join("docs/plan.md"), "# Plan\n").unwrap();
        std::fs::write(base.join("shared/map.png"), PNG).unwrap();
        std::fs::write(base.join("shared/notes.pdf"), b"%PDF-1.4").unwrap();
        std::fs::write(base.join(".hidden/secret.png"), PNG).unwrap();
        (base.clone(), base.join("docs/plan.md"))
    }

    /// Carries a plain folder's document to `to` as the command does, with `base` as the home
    /// folder and so the reach, and `copy` as the person's answer.
    fn carry_outside(base: &Path, from: &Path, to: &Path, links: &[&str], copy: bool) -> Carried {
        let links: Vec<String> = links.iter().map(|link| (*link).to_owned()).collect();
        carry(
            from,
            to,
            &links,
            "images",
            from.parent().unwrap(),
            to.parent().unwrap(),
            false,
            1000,
            Outside {
                reach: Some(base),
                home: Some(base),
                copy,
            },
        )
    }

    #[test]
    fn save_as_asks_before_it_copies_a_picture_from_outside_the_documents_folder() {
        let (base, from) = plain_home("carry-ask");
        let (new, _) = document("carry-ask-to");
        let to = new.join("plan.md");
        // In a plain folder the project is the document's own folder, so `../shared` is outside it.
        let carried = carry_outside(
            &base,
            &from,
            &to,
            &["../shared/map.png", "../shared/map.png"],
            false,
        );
        assert_eq!(
            carried.outside,
            [OutsideIn {
                folder: "~/shared".to_owned(),
                links: vec!["../shared/map.png".to_owned()],
            }]
        );
        // Nothing was copied or linked anew, and no folder was made for it.
        assert_eq!((carried.copied, carried.relinked.len()), (0, 0));
        assert!(!new.join("images").exists());
        assert!(base.join("shared/map.png").is_file());
    }

    #[test]
    fn save_as_does_not_copy_a_file_named_like_a_picture_that_is_not_one() {
        let (base, from) = plain_home("carry-fake");
        std::fs::write(base.join("shared/x.png"), b"not an image at all").unwrap();
        let (new, _) = document("carry-fake-to");
        let to = new.join("plan.md");
        for copy in [false, true] {
            let carried = carry_outside(&base, &from, &to, &["../shared/x.png"], copy);
            assert_eq!(carried, Carried::default(), "copy {copy}");
        }
        assert!(!new.join("images/x.png").exists());
    }

    #[test]
    fn save_as_copies_what_the_person_said_to_and_links_the_copy() {
        let (base, from) = plain_home("carry-answer");
        let (new, _) = document("carry-answer-to");
        let to = new.join("plan.md");
        let carried = carry_outside(&base, &from, &to, &["../shared/map.png"], true);
        assert_eq!(carried.outside, []);
        assert_eq!(carried.copied, 1);
        assert_eq!(
            carried.relinked,
            [Relinked {
                from: "../shared/map.png".to_owned(),
                to: "images/map.png".to_owned(),
            }]
        );
        assert_eq!(std::fs::read(new.join("images/map.png")).unwrap(), PNG);
        // Copied, never moved.
        assert!(base.join("shared/map.png").is_file());
    }

    #[test]
    fn save_as_leaves_a_picture_written_as_a_path_from_the_root_where_the_link_reaches_it() {
        let (base, from) = plain_home("carry-root-path");
        let (new, _) = document("carry-root-path-to");
        let to = new.join("plan.md");
        // The link leads to the same file from the new place: there is nothing to copy or to ask.
        let link = base.join("shared/map.png").to_string_lossy().into_owned();
        for copy in [false, true] {
            let carried = carry_outside(&base, &from, &to, &[&link], copy);
            assert_eq!(carried, Carried::default(), "copy {copy}");
        }
    }

    #[test]
    fn save_as_copies_a_picture_from_outside_the_folder_without_asking_inside_a_repository() {
        // The repository is the project: `../shared` is in it, and goes along as it did.
        let repo = folder("carry-repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join("docs")).unwrap();
        std::fs::create_dir_all(repo.join("shared")).unwrap();
        std::fs::write(repo.join("docs/plan.md"), "# Plan\n").unwrap();
        std::fs::write(repo.join("shared/map.png"), PNG).unwrap();
        let (new, _) = document("carry-repo-to");
        let links = ["../shared/map.png".to_owned()];
        let from = repo.join("docs/plan.md");
        let carried = carry(
            &from,
            &new.join("plan.md"),
            &links,
            "images",
            &repo,
            &new,
            false,
            1000,
            Outside {
                reach: Some(repo.parent().unwrap()),
                home: Some(repo.parent().unwrap()),
                copy: false,
            },
        );
        assert_eq!(carried.outside, []);
        assert_eq!(carried.copied, 1);
        assert!(new.join("images/map.png").is_file());
    }

    #[test]
    fn save_as_does_not_ask_about_what_the_preview_never_showed() {
        let (base, from) = plain_home("carry-never");
        let (new, _) = document("carry-never-to");
        let to = new.join("plan.md");
        // Hidden, not a picture, gone, and outside the reach altogether.
        let beside = folder("carry-never-beside").join("owl.png");
        std::fs::write(&beside, PNG).unwrap();
        let beside = beside.to_string_lossy().into_owned();
        for copy in [false, true] {
            let carried = carry_outside(
                &base,
                &from,
                &to,
                &[
                    "../.hidden/secret.png",
                    "../shared/notes.pdf",
                    "../shared/gone.png",
                    &beside,
                ],
                copy,
            );
            assert_eq!(carried, Carried::default(), "copy {copy}");
        }
        assert!(!new.join("images").exists());
    }

    #[test]
    fn save_as_does_not_ask_about_a_picture_the_new_place_reaches_already() {
        let (base, from) = plain_home("carry-reaches");
        // Saved as into another folder of the same home folder: `../shared/map.png` leads to the
        // same file from there.
        std::fs::create_dir_all(base.join("other")).unwrap();
        let to = base.join("other/plan.md");
        let carried = carry_outside(&base, &from, &to, &["../shared/map.png"], false);
        assert_eq!(carried, Carried::default());
    }

    #[test]
    fn save_as_keeps_a_different_picture_of_the_same_name_and_links_the_copy() {
        let (old, from) = document("carry-clash-from");
        let (new, _) = document("carry-clash-to");
        let to = new.join("plan.md");
        std::fs::create_dir_all(old.join("images")).unwrap();
        std::fs::create_dir_all(new.join("images")).unwrap();
        std::fs::write(old.join("images/a.png"), PNG).unwrap();
        // Another picture of that name is there already: it stays, and the copy gets a number.
        std::fs::write(new.join("images/a.png"), b"\x89PNG\r\n\x1a\nOTHER").unwrap();
        let carried = carry_to(&from, &to, &["images/a.png"]);
        assert_eq!(
            carried.relinked,
            [Relinked {
                from: "images/a.png".to_owned(),
                to: "images/a-2.png".to_owned(),
            }]
        );
        assert_eq!(
            std::fs::read(new.join("images/a.png")).unwrap(),
            b"\x89PNG\r\n\x1a\nOTHER"
        );
        assert_eq!(std::fs::read(new.join("images/a-2.png")).unwrap(), PNG);
    }

    #[test]
    #[cfg(unix)]
    fn save_as_makes_no_folder_through_a_link_that_leads_out_of_the_new_folder() {
        let (old, from) = document("carry-link-from");
        let (new, _) = document("carry-link-to");
        let outside = folder("carry-link-outside");
        std::fs::create_dir_all(old.join("images/sub")).unwrap();
        std::fs::write(old.join("images/sub/a.png"), PNG).unwrap();
        std::os::unix::fs::symlink(&outside, new.join("images")).unwrap();
        let carried = carry_to(&from, &new.join("plan.md"), &["images/sub/a.png"]);
        assert_eq!(carried.copied, 0);
        assert_eq!(carried.refused.len(), 1);
        // Nothing was made where the link leads.
        assert!(!outside.join("sub").exists());
    }

    #[test]
    fn save_as_reads_a_link_s_percent_codes_as_the_file_s_characters() {
        let (old, from) = document("carry-space-from");
        let (new, _) = document("carry-space-to");
        std::fs::create_dir_all(old.join("images")).unwrap();
        std::fs::write(old.join("images/my cat.png"), PNG).unwrap();
        let carried = carry_to(&from, &new.join("plan.md"), &["images/my%20cat.png"]);
        // The same file name beside the new document: the link stays as it is written.
        assert_eq!(carried.relinked, []);
        assert_eq!(carried.copied, 1);
        assert!(new.join("images/my cat.png").is_file());
    }

    #[test]
    fn reads_a_link_as_a_path_from_the_document_s_folder() {
        let base = Path::new("/repo/docs");
        assert_eq!(
            link_target(base, "a.png"),
            Some(PathBuf::from("/repo/docs/a.png"))
        );
        assert_eq!(
            link_target(base, "./img/a.png"),
            Some(PathBuf::from("/repo/docs/img/a.png"))
        );
        assert_eq!(
            link_target(base, "../a.png"),
            Some(PathBuf::from("/repo/a.png"))
        );
        assert_eq!(
            link_target(base, "/x/a.png"),
            Some(PathBuf::from("/x/a.png"))
        );
        assert_eq!(link_target(base, "../../../a.png"), None);
        assert!(stays_inside("images/a.png") && stays_inside("./a.png"));
        assert!(!stays_inside("../a.png") && !stays_inside("/a.png") && !stays_inside("a/../../b"));
    }

    /// A document moved in Finder from `old` to `new`, its pictures left behind in `old`.
    fn moved(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let old = folder(&format!("{name}-old"));
        let new = folder(&format!("{name}-new"));
        let document = new.join("plan.md");
        std::fs::write(&document, "# Plan\n").unwrap();
        (old, new, document)
    }

    fn links(of: &[&str]) -> Vec<String> {
        of.iter().map(|link| (*link).to_owned()).collect()
    }

    /// What the command looks with, in the project `project`, looking before in `old`.
    fn looking<'a>(old: &'a [PathBuf], project: &'a Path, copy: bool) -> Looking<'a> {
        Looking {
            old_folders: old,
            folder: "images",
            project,
            too_broad: false,
            max: 1000,
            copy,
            home: None,
        }
    }

    /// Finds as the command does, with time and room to spare.
    fn find_in(document: &Path, of: &[&str], old: &[PathBuf], project: &Path, copy: bool) -> Found {
        let stop = AtomicBool::new(false);
        let mut budget = Budget {
            deadline: std::time::Instant::now() + SEARCH_TIME,
            stop: &stop,
            looked: 0,
            limit: SEARCH_LIMIT,
        };
        find(
            document,
            &links(of),
            &looking(old, project, copy),
            &mut budget,
        )
    }

    #[test]
    fn says_which_pictures_are_missing() {
        let (_, new, document) = moved("find-missing");
        std::fs::write(new.join("here.png"), PNG).unwrap();
        let missing = missing_links(&document, &links(&["here.png", "gone.png", "gone.png"]));
        assert_eq!(missing, ["gone.png"]);
    }

    #[test]
    fn finds_a_picture_at_its_old_path_says_where_and_copies_it_when_asked() {
        let (old, new, document) = moved("find-old-path");
        std::fs::create_dir_all(old.join("images")).unwrap();
        std::fs::write(old.join("images/a.png"), PNG).unwrap();
        let old_folders = [old.clone()];
        // First it says where, and copies nothing.
        let asked = find_in(&document, &["images/a.png"], &old_folders, &new, false);
        assert_eq!((asked.missing, asked.found, asked.copied), (1, 0, 0));
        assert_eq!(asked.outside.len(), 1);
        assert_eq!(asked.outside[0].count, 1);
        assert!(asked.outside[0].folder.ends_with("images"));
        assert!(!new.join("images").exists());
        // Then, with the person's yes, copies it beside the document, at the link's own path.
        let found = find_in(&document, &["images/a.png"], &old_folders, &new, true);
        assert_eq!((found.missing, found.found, found.copied), (1, 1, 1));
        assert_eq!(found.relinked, []);
        assert_eq!(found.from.len(), 1);
        assert!(new.join("images/a.png").is_file());
        assert!(old.join("images/a.png").is_file());
        assert!(!found.stopped);
    }

    #[test]
    fn finds_a_picture_by_name_in_the_project_and_links_it_where_it_is() {
        let (_, new, document) = moved("find-by-name");
        std::fs::create_dir_all(new.join("assets/shots")).unwrap();
        std::fs::write(new.join("assets/shots/a.png"), PNG).unwrap();
        // A file of the name that isn't a picture is passed over.
        std::fs::write(new.join("assets/b.png"), b"not a picture").unwrap();
        let found = find_in(&document, &["images/a.png", "b.png"], &[], &new, false);
        assert_eq!((found.found, found.copied), (1, 0));
        assert_eq!(
            found.relinked,
            [Relinked {
                from: "images/a.png".to_owned(),
                to: "assets/shots/a.png".to_owned(),
            }]
        );
    }

    #[test]
    fn takes_a_name_found_twice_only_when_the_pictures_are_the_same() {
        let (old, new, document) = moved("find-twice");
        for dir in ["x", "y"] {
            std::fs::create_dir_all(old.join(dir)).unwrap();
        }
        // The same picture twice, by content: found.
        std::fs::write(old.join("x/a.png"), PNG).unwrap();
        std::fs::write(old.join("y/a.png"), PNG).unwrap();
        // Two different pictures of one name: no telling which, so it stays missing, and is said.
        std::fs::write(old.join("x/b.png"), PNG).unwrap();
        std::fs::write(old.join("y/b.png"), b"\x89PNG\r\n\x1a\nOTHER").unwrap();
        let found = find_in(
            &document,
            &["a.png", "b.png", "nowhere.png"],
            std::slice::from_ref(&old),
            &new,
            true,
        );
        assert_eq!((found.missing, found.found, found.copied), (3, 1, 1));
        assert_eq!(found.ambiguous, 1);
        assert!(new.join("a.png").is_file());
        assert!(!new.join("b.png").exists());
    }

    #[test]
    fn a_link_out_of_the_folder_is_copied_into_the_folder_for_images() {
        let (old, new, document) = moved("find-out");
        std::fs::write(old.join("a.png"), PNG).unwrap();
        let found = find_in(
            &document,
            &["../pictures/a.png"],
            std::slice::from_ref(&old),
            &new,
            true,
        );
        assert_eq!((found.found, found.copied), (1, 1));
        assert_eq!(
            found.relinked,
            [Relinked {
                from: "../pictures/a.png".to_owned(),
                to: "images/a.png".to_owned(),
            }]
        );
    }

    #[test]
    fn counts_a_picture_as_found_only_once_it_is_copied() {
        let (old, new, document) = moved("find-refused");
        // Larger than may be copied.
        std::fs::write(old.join("a.png"), [PNG, &[0u8; 2000]].concat()).unwrap();
        let found = find_in(
            &document,
            &["a.png"],
            std::slice::from_ref(&old),
            &new,
            true,
        );
        assert_eq!((found.found, found.copied), (0, 0));
        assert_eq!(found.refused.len(), 1);
    }

    #[test]
    fn stops_when_its_window_closes_or_past_its_limit_and_says_so() {
        let (old, new, document) = moved("find-stop");
        std::fs::create_dir_all(old.join("deep")).unwrap();
        std::fs::write(old.join("deep/a.png"), PNG).unwrap();
        let old_folders = [old];
        let looking = looking(&old_folders, &new, true);
        let closed = AtomicBool::new(true);
        let mut budget = Budget {
            deadline: std::time::Instant::now() + SEARCH_TIME,
            stop: &closed,
            looked: 0,
            limit: SEARCH_LIMIT,
        };
        let found = find(&document, &links(&["a.png"]), &looking, &mut budget);
        assert!(found.stopped);
        assert_eq!(found.found, 0);
        let open = AtomicBool::new(false);
        let mut small = Budget {
            deadline: std::time::Instant::now() + SEARCH_TIME,
            stop: &open,
            looked: 0,
            limit: 1,
        };
        assert!(find(&document, &links(&["a.png"]), &looking, &mut small).stopped);
    }

    #[test]
    fn looks_only_in_old_folders_that_are_narrow_and_allowed() {
        let before = folder("find-old-before");
        let elsewhere = folder("find-old-elsewhere");
        let home = folder("find-old-home");
        let path = |folder: &Path, name: &str| folder.join(name).to_string_lossy().into_owned();
        let remembered = [
            "/now/plan.md".to_owned(),
            path(&before, "plan.md"),
            path(&before, "other.md"),
            // In the home folder itself: too broad to look through.
            path(&home, "plan.md"),
            // At the disk's root.
            "/plan.md".to_owned(),
            // Somewhere the window may no longer use, such as another client's folder.
            path(&elsewhere, "plan.md"),
            path(&before, "plan.md"),
        ];
        let allowed = |file: &Path| !file.starts_with(&elsewhere);
        assert_eq!(
            old_folders(&remembered, Path::new("/now/plan.md"), Some(&home), allowed),
            [before]
        );
    }

    #[test]
    fn passes_over_a_hidden_folder_in_a_link_s_old_path() {
        let (old, new, document) = moved("find-hidden");
        std::fs::create_dir_all(old.join(".secret")).unwrap();
        std::fs::write(old.join(".secret/a.png"), PNG).unwrap();
        let found = find_in(&document, &[".secret/a.png"], &[old], &new, true);
        assert_eq!(found.found, 0);
    }

    #[test]
    fn writes_a_path_from_one_folder_to_a_file() {
        assert_eq!(
            relative_link(Path::new("/p/docs"), Path::new("/p/images/a.png")).as_deref(),
            Some("../images/a.png")
        );
        assert_eq!(
            relative_link(Path::new("/p"), Path::new("/p/a.png")).as_deref(),
            Some("a.png")
        );
        let home = Some(Path::new("/u/ada"));
        assert_eq!(folder_shown(Path::new("/u/ada/old"), home), "~/old");
    }
}
