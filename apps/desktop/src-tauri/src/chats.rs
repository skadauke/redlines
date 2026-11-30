//! Chat history (#1194). A document's chat is kept here, in the app's support folder and never in
//! the Markdown file: a chat is a private conversation, and a file is shared. The page names the
//! chat by its key, the document's path, and hands over its text, which is JSON that only the page
//! reads; the app turns the key into a file name, so that nothing the page says reaches another
//! path, and writes a whole file or none.
//!
//! A chat is also found by the identity of the file it is about (#1592, docs/research/chat-identity.md):
//! the inode and the birth time the file had when the chat was last written or looked at, kept
//! beside the path, never in the document. The path is the first key, and a rename or a move in
//! Finder is the case it can't find, which the identity does: the chat of the file that is now at
//! this path, when its old path holds no such file. An atomic save gives a file a new inode, so the
//! identity is written again whenever the chat is, and whenever the document is opened or saved.
//! A chat whose document can't be found is listed, never attached by a guess.

use std::fs;
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// The most a chat may hold, so that a page can't fill the disk through it.
const LIMIT: usize = 8 * 1024 * 1024;

/// What a file keeps of its identity through a rename or a move on its volume: its inode, its birth
/// time (in ns) and its size. Not the device number, which a restart changes (chat-identity.md). The
/// inode alone is not enough: Linux gives a freed inode to the next file at once, and a file system's
/// clock can be coarse, so a different file that takes the place of the one the chat was about can
/// have its inode and its birth time too. Its size is the third, which a rename or a move never
/// changes, and which the identity renews whenever the file is looked at.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
struct FileId {
    ino: u64,
    born: Option<i64>,
    /// What the file held when it was seen; absent in a chat of an earlier build.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    len: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct Kept {
    key: String,
    text: String,
    /// The file the chat is about, as it was last seen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file: Option<FileId>,
}

/// The identity of the file at `path`, or None when there is none, or none on this system (Windows
/// keeps no such number the same way: the path alone finds a chat there).
#[cfg(unix)]
fn identity_of(path: &Path) -> Option<FileId> {
    use std::os::unix::fs::MetadataExt;
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let born = meta
        .created()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|since| i64::try_from(since.as_nanos()).ok());
    Some(FileId {
        ino: meta.ino(),
        born,
        len: Some(meta.len()),
    })
}

#[cfg(not(unix))]
fn identity_of(_path: &Path) -> Option<FileId> {
    None
}

/// Whether two identities are of one file: the same inode, and the same birth time when both are
/// known (an inode alone is reused after a file is deleted).
fn same_file(a: FileId, b: FileId) -> bool {
    a.ino == b.ino
        && (a.born.is_none() || b.born.is_none() || a.born == b.born)
        && (a.len.is_none() || b.len.is_none() || a.len == b.len)
}

/// FNV-1a, which names a file the same way in every run.
fn hash(key: &str) -> u64 {
    key.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

fn file_of(folder: &Path, key: &str) -> PathBuf {
    folder.join(format!("{:016x}.json", hash(key)))
}

/// Makes the folder readable by this user only: a chat holds the document's path and the whole
/// conversation, which no other user of the Mac may read. Windows keeps a user's app data folder
/// to that user already.
fn make_private_folder(folder: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    builder.mode(0o700);
    match builder.create(folder) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    // Made earlier with another mode, by an earlier version: made private now.
    #[cfg(unix)]
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    Ok(())
}

/// Gives each write a temp name of its own, so that two writes never share one.
static WRITES: AtomicU64 = AtomicU64::new(0);

fn write(folder: &Path, key: &str, text: &str) -> std::io::Result<()> {
    if text.len() > LIMIT {
        return Err(std::io::Error::other("The chat is too long to keep."));
    }
    make_private_folder(folder)?;
    let file = file_of(folder, key);
    let temp = file.with_extension(format!(
        "{}-{}.tmp",
        std::process::id(),
        WRITES.fetch_add(1, Ordering::Relaxed)
    ));
    // The file as it is now; when there is none (not saved yet, or just moved away), what was seen
    // before stays.
    let seen = identity_of(Path::new(key)).or_else(|| load(folder, key).and_then(|had| had.file));
    let kept = Kept {
        key: key.to_owned(),
        text: text.to_owned(),
        file: seen,
    };
    let bytes = serde_json::to_vec(&kept).map_err(std::io::Error::other)?;
    // Made new, with the mode it keeps, and whole or not at all.
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let written = options.open(&temp).and_then(|mut out| {
        out.write_all(&bytes)?;
        out.sync_all()
    });
    match written.and_then(|()| fs::rename(&temp, file)) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = fs::remove_file(&temp);
            Err(error)
        }
    }
}

/// The chat kept under `key`.
fn load(folder: &Path, key: &str) -> Option<Kept> {
    let bytes = fs::read(file_of(folder, key)).ok()?;
    let found: Kept = serde_json::from_slice(&bytes).ok()?;
    // Two keys that hash alike are not one chat.
    (found.key == key).then_some(found)
}

fn read(folder: &Path, key: &str) -> Option<String> {
    load(folder, key).map(|found| found.text)
}

/// A chat kept under a name that isn't a document's path, which no list of moved chats shows.
fn is_aside(key: &str) -> bool {
    key.ends_with("#unreadable")
}

/// Every chat kept, with when it was written.
fn all(folder: &Path) -> Vec<(Kept, std::time::SystemTime)> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| {
            let modified = entry.metadata().ok()?.modified().ok()?;
            let bytes = fs::read(entry.path()).ok()?;
            let kept: Kept = serde_json::from_slice(&bytes).ok()?;
            Some((kept, modified))
        })
        .collect()
}

/// Whether the file at `key` is the file `id` names.
fn holds(key: &str, id: FileId) -> bool {
    identity_of(Path::new(key)).is_some_and(|now| same_file(now, id))
}

/// Writes the identity of the file at `key` into its chat, if it changed (an atomic save gave the
/// file a new inode, or the chat is of an earlier build, which kept none).
fn refresh(folder: &Path, key: &str) {
    let (Some(kept), Some(now)) = (load(folder, key), identity_of(Path::new(key))) else {
        return;
    };
    if kept.file != Some(now) {
        let _ = write(folder, key, &kept.text);
    }
}

/// The chat of the document at `key`: the chat kept under its path, else the chat of the file that
/// is now at `key` when that chat's own path holds no such file (the document was renamed or moved
/// in Finder), which is moved to `key`. A file nothing matches has none: never another document's.
fn find(folder: &Path, key: &str) -> Option<String> {
    if let Some(text) = read(folder, key) {
        refresh(folder, key);
        return Some(text);
    }
    let id = identity_of(Path::new(key))?;
    let (found, _) = all(folder)
        .into_iter()
        .filter(|(kept, _)| !is_aside(&kept.key) && kept.key != key)
        .filter(|(kept, _)| kept.file.is_some_and(|had| same_file(had, id)))
        // Its own path no longer holds that file: it was renamed or moved, not copied or linked.
        .filter(|(kept, _)| !kept.file.is_some_and(|had| holds(&kept.key, had)))
        .max_by_key(|(_, modified)| *modified)?;
    // If it can't be moved it is still this document's, for now.
    let _ = rekey(folder, &found.key, key);
    Some(found.text)
}

/// A chat whose document can't be found: its path holds no file.
#[derive(Serialize)]
pub struct Moved {
    key: String,
    text: String,
    /// When the chat was last written, in ms since 1970.
    modified: i64,
}

/// The chats whose path holds no file, the newest first. The person attaches one to the document
/// that is open; nothing is ever attached by a guess.
fn moved(folder: &Path) -> Vec<Moved> {
    let mut found: Vec<Moved> = all(folder)
        .into_iter()
        .filter(|(kept, _)| !is_aside(&kept.key) && !Path::new(&kept.key).exists())
        .map(|(kept, modified)| Moved {
            key: kept.key,
            text: kept.text,
            modified: modified
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .and_then(|since| i64::try_from(since.as_millis()).ok())
                .unwrap_or(0),
        })
        .collect();
    found.sort_by_key(|chat| std::cmp::Reverse(chat.modified));
    found
}

fn delete(folder: &Path, key: &str) {
    let _ = fs::remove_file(file_of(folder, key));
}

/// The chat of `from` becomes the chat of `to`. A chat already at `to` belonged to a document that
/// had that name before, and is replaced, so that no file is left that nothing will ever read.
fn rekey(folder: &Path, from: &str, to: &str) -> std::io::Result<()> {
    if from == to {
        return Ok(());
    }
    let Some(text) = read(folder, from) else {
        return Ok(());
    };
    write(folder, to, &text)?;
    delete(folder, from);
    Ok(())
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("chats"))
        .map_err(|e| e.to_string())
}

/// Keeps the chat of the document `key`.
#[tauri::command(async)]
pub fn chat_write(app: AppHandle, key: String, text: String) -> Result<(), String> {
    write(&folder(&app)?, &key, &text).map_err(|e| e.to_string())
}

/// What was kept of the chat of the document `key`, or None: by its path, else by the file's
/// identity (a rename or a move in Finder).
#[tauri::command(async)]
pub fn chat_read(app: AppHandle, key: String) -> Result<Option<String>, String> {
    Ok(find(&folder(&app)?, &key))
}

/// The document at `key` was opened or saved: the identity its chat keeps is the file's now.
#[tauri::command(async)]
pub fn chat_touch(app: AppHandle, key: String) -> Result<(), String> {
    refresh(&folder(&app)?, &key);
    Ok(())
}

/// The chats whose document can't be found, for the list of chats for documents that moved.
#[tauri::command(async)]
pub fn chat_moved(app: AppHandle) -> Result<Vec<Moved>, String> {
    Ok(moved(&folder(&app)?))
}

/// Deletes the chat of the document `key`.
#[tauri::command(async)]
pub fn chat_delete(app: AppHandle, key: String) -> Result<(), String> {
    delete(&folder(&app)?, &key);
    Ok(())
}

/// The document was moved or renamed in Redlines: its chat goes with it.
#[tauri::command(async)]
pub fn chat_move(app: AppHandle, from: String, to: String) -> Result<(), String> {
    rekey(&folder(&app)?, &from, &to).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("redlines-chats-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn a_chat_is_kept_whole_and_found_by_its_key() {
        let dir = temp("keep");
        assert_eq!(read(&dir, "/a.md"), None);
        write(&dir, "/a.md", "{\"turns\":[]}").unwrap();
        write(&dir, "/b.md", "other").unwrap();
        assert_eq!(read(&dir, "/a.md").as_deref(), Some("{\"turns\":[]}"));
        assert_eq!(read(&dir, "/b.md").as_deref(), Some("other"));
        delete(&dir, "/a.md");
        assert_eq!(read(&dir, "/a.md"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_move_carries_the_chat_and_leaves_no_file_behind() {
        let dir = temp("move");
        write(&dir, "/a.md", "mine").unwrap();
        rekey(&dir, "/a.md", "/c.md").unwrap();
        assert_eq!(read(&dir, "/a.md"), None);
        assert_eq!(read(&dir, "/c.md").as_deref(), Some("mine"));
        // A chat already at the new path is the old document's: it is replaced, not orphaned.
        write(&dir, "/d.md", "theirs").unwrap();
        rekey(&dir, "/c.md", "/d.md").unwrap();
        assert_eq!(read(&dir, "/d.md").as_deref(), Some("mine"));
        assert_eq!(read(&dir, "/c.md"), None);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_folder_and_its_files_are_for_this_user_only() {
        let dir = temp("modes");
        // A folder an earlier version made, open to others, is made private.
        fs::create_dir_all(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        write(&dir, "/a.md", "private").unwrap();
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&file_of(&dir, "/a.md")), 0o600);
        // No temp file is left, and a rewrite keeps the mode.
        write(&dir, "/a.md", "again").unwrap();
        assert_eq!(mode(&file_of(&dir, "/a.md")), 0o600);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_chat_over_the_limit_is_not_kept() {
        let dir = temp("limit");
        let big = "x".repeat(LIMIT + 1);
        assert!(write(&dir, "/a.md", &big).is_err());
        assert_eq!(read(&dir, "/a.md"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    /// A folder with a document's folder in it, and a folder for the chats.
    fn documents(name: &str) -> (PathBuf, PathBuf) {
        let dir = temp(name);
        let docs = dir.join("docs");
        fs::create_dir_all(&docs).unwrap();
        (docs, dir.join("chats"))
    }

    fn key(path: &Path) -> String {
        path.to_str().unwrap().to_owned()
    }

    #[test]
    fn a_rename_in_finder_finds_the_chat_again_by_the_files_identity() {
        let (docs, chats) = documents("rename");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        let new = docs.join("plan v2.md");
        fs::rename(&old, &new).unwrap();
        // The path holds nothing, and the file at the new path is the one the chat was about.
        assert_eq!(find(&chats, &key(&new)).as_deref(), Some("mine"));
        // It was moved to the new path, and nothing is left under the old one.
        assert_eq!(read(&chats, &key(&new)).as_deref(), Some("mine"));
        assert_eq!(read(&chats, &key(&old)), None);
        assert!(moved(&chats).is_empty());
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_file_that_took_the_inode_and_the_birth_time_of_another_is_told_by_its_size() {
        let one = FileId {
            ino: 7,
            born: Some(5),
            len: Some(6),
        };
        assert!(same_file(one, one));
        assert!(!same_file(one, FileId { ino: 8, ..one }));
        assert!(!same_file(
            one,
            FileId {
                born: Some(6),
                ..one
            }
        ));
        assert!(!same_file(
            one,
            FileId {
                len: Some(9),
                ..one
            }
        ));
        // What an earlier build kept, or a system that tells less, is not held against a file.
        assert!(same_file(
            one,
            FileId {
                born: None,
                len: None,
                ..one
            }
        ));
    }

    #[test]
    fn a_move_to_another_folder_finds_it_too() {
        let (docs, chats) = documents("move-folder");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        fs::create_dir_all(docs.join("later")).unwrap();
        let new = docs.join("later").join("plan.md");
        fs::rename(&old, &new).unwrap();
        assert_eq!(find(&chats, &key(&new)).as_deref(), Some("mine"));
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_copy_is_a_new_document_with_no_chat() {
        let (docs, chats) = documents("copy");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        let copy = docs.join("plan copy.md");
        fs::copy(&old, &copy).unwrap();
        assert_eq!(find(&chats, &key(&copy)), None);
        // The original still has its own.
        assert_eq!(find(&chats, &key(&old)).as_deref(), Some("mine"));
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_file_that_replaces_another_at_the_old_path_does_not_take_its_chat() {
        let (docs, chats) = documents("replaced");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        // Another file takes the path's place, and is moved: none of them is the chat's file.
        fs::remove_file(&old).unwrap();
        fs::write(&old, "# Another").unwrap();
        let other = docs.join("other.md");
        fs::rename(&old, &other).unwrap();
        assert_eq!(find(&chats, &key(&other)), None);
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn an_atomic_save_is_followed_by_the_identity_being_written_again() {
        let (docs, chats) = documents("atomic");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        let before = load(&chats, &key(&old)).unwrap().file;
        // A temp file renamed over the document, as the command line and most editors save.
        let temp = docs.join(".plan.md.tmp");
        fs::write(&temp, "# Plan, edited").unwrap();
        fs::rename(&temp, &old).unwrap();
        // The path still finds the chat, and looking at the file writes its identity again.
        assert_eq!(find(&chats, &key(&old)).as_deref(), Some("mine"));
        let after = load(&chats, &key(&old)).unwrap().file;
        assert_ne!(before, after);
        assert_eq!(after, identity_of(&old));
        // So that a rename now is found by it.
        let new = docs.join("plan v2.md");
        fs::rename(&old, &new).unwrap();
        assert_eq!(find(&chats, &key(&new)).as_deref(), Some("mine"));
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_rename_after_an_unseen_atomic_save_is_listed_as_moved_and_never_attached_by_a_guess() {
        let (docs, chats) = documents("unseen");
        let old = docs.join("plan.md");
        fs::write(&old, "# Plan").unwrap();
        write(&chats, &key(&old), "mine").unwrap();
        // Renamed, then saved atomically, before anyone looked: the identity is another's now.
        let new = docs.join("plan v2.md");
        fs::rename(&old, &new).unwrap();
        let temp = docs.join(".tmp");
        fs::write(&temp, "# Plan, edited").unwrap();
        fs::rename(&temp, &new).unwrap();
        assert_eq!(find(&chats, &key(&new)), None);
        let listed = moved(&chats);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].key, key(&old));
        assert_eq!(listed[0].text, "mine");
        // Attaching is the page's: it writes the chat under the open document's path and deletes it.
        write(&chats, &key(&new), "mine").unwrap();
        delete(&chats, &key(&old));
        assert!(moved(&chats).is_empty());
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn what_was_set_aside_is_not_listed_as_moved() {
        let (docs, chats) = documents("aside");
        let path = docs.join("plan.md");
        fs::write(&path, "# Plan").unwrap();
        write(&chats, &format!("{}#unreadable", key(&path)), "broken").unwrap();
        assert!(moved(&chats).is_empty());
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_write_with_no_file_keeps_the_identity_seen_before() {
        let (docs, chats) = documents("keep-id");
        let path = docs.join("plan.md");
        fs::write(&path, "# Plan").unwrap();
        write(&chats, &key(&path), "one").unwrap();
        let seen = identity_of(&path);
        assert!(seen.is_some());
        fs::remove_file(&path).unwrap();
        write(&chats, &key(&path), "two").unwrap();
        assert_eq!(load(&chats, &key(&path)).unwrap().file, seen);
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }

    #[test]
    fn a_chat_of_an_earlier_build_has_no_identity_until_it_is_looked_at() {
        let (docs, chats) = documents("earlier");
        let path = docs.join("plan.md");
        fs::write(&path, "# Plan").unwrap();
        // A file an earlier build wrote: a key and a text, no identity.
        make_private_folder(&chats).unwrap();
        let old =
            serde_json::to_vec(&serde_json::json!({"key": key(&path), "text": "old"})).unwrap();
        fs::write(file_of(&chats, &key(&path)), old).unwrap();
        assert_eq!(load(&chats, &key(&path)).unwrap().file, None);
        assert_eq!(find(&chats, &key(&path)).as_deref(), Some("old"));
        assert_eq!(load(&chats, &key(&path)).unwrap().file, identity_of(&path));
        let _ = fs::remove_dir_all(docs.parent().unwrap());
    }
}
