//! The documents open when the app was asked to quit, for the copy that replaces it (#2352).
//!
//! Installing from a disk image over a Redlines that is open quits that Redlines first
//! (`install::macos`), and starts the installed copy. The copy started with nothing, so the
//! documents that were open had to be found again. Now the app that is asked to quit writes the
//! documents its windows hold, and the installer, once that app is gone, reads the list it wrote for
//! that quit, removes it, and starts the installed copy with those files. The copy opens them as it
//! opens any file it is started with. Only a list written after the installer asked is used, so a
//! list left by an ordinary quit long ago opens nothing; and the list is read once.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

/// The file in the app's data folder.
pub const LEFT_OPEN_FILE: &str = "left-open.json";

#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct LeftOpen {
    /// The documents, in the order of their windows.
    files: Vec<PathBuf>,
}

/// The list as it is written: the documents, each once, in the order given.
pub fn to_json(documents: &[String]) -> Vec<u8> {
    let mut files: Vec<PathBuf> = Vec::new();
    for document in documents {
        let file = PathBuf::from(document);
        if !files.contains(&file) {
            files.push(file);
        }
    }
    serde_json::to_vec(&LeftOpen { files }).unwrap_or_default()
}

/// The documents of a list, when it was written at `written` and the quit was asked at `asked`: none
/// for a list from before, or one that can't be read.
pub fn from_json(bytes: &[u8], written: SystemTime, asked: SystemTime) -> Vec<PathBuf> {
    if written < asked {
        return Vec::new();
    }
    serde_json::from_slice::<LeftOpen>(bytes).map_or_else(|_| Vec::new(), |list| list.files)
}

/// Writes the list in `folder`, replacing the one there.
pub fn write(folder: &Path, documents: &[String]) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let file = folder.join(LEFT_OPEN_FILE);
    let partial = folder.join(format!("{LEFT_OPEN_FILE}.partial"));
    fs::write(&partial, to_json(documents))?;
    fs::rename(partial, file)
}

/// Takes the list in `folder` written since `asked`: reads it and removes it, so that it opens its
/// documents once. Only the documents that are still there.
pub fn take_since(folder: &Path, asked: SystemTime) -> Vec<PathBuf> {
    let file = folder.join(LEFT_OPEN_FILE);
    let Ok(bytes) = fs::read(&file) else {
        return Vec::new();
    };
    let written = fs::metadata(&file)
        .and_then(|meta| meta.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let _ = fs::remove_file(&file);
    from_json(&bytes, written, asked)
        .into_iter()
        .filter(|path| path.is_file())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!(
            "redlines-left-open-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn the_list_goes_round_once_with_each_document_once() {
        let dir = folder("round");
        let (a, b) = (dir.join("plan.md"), dir.join("notes é.md"));
        fs::write(&a, "One.\n").unwrap();
        fs::write(&b, "Two.\n").unwrap();
        let documents = [a.clone(), b.clone(), a.clone()].map(|p| p.to_string_lossy().into_owned());
        let asked = SystemTime::now() - Duration::from_secs(1);
        write(&dir, &documents).unwrap();
        assert_eq!(take_since(&dir, asked), vec![a, b]);
        // Read once: the next start opens nothing.
        assert!(take_since(&dir, asked).is_empty());
        assert!(!dir.join(LEFT_OPEN_FILE).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_list_from_before_the_quit_was_asked_opens_nothing() {
        let now = SystemTime::now();
        let bytes = to_json(&["/Users/ada/plan.md".to_owned()]);
        assert!(from_json(&bytes, now - Duration::from_secs(60), now).is_empty());
        assert_eq!(
            from_json(&bytes, now, now),
            vec![PathBuf::from("/Users/ada/plan.md")]
        );
    }

    #[test]
    fn a_document_gone_since_or_a_list_that_cant_be_read_opens_nothing() {
        let dir = folder("gone");
        let asked = SystemTime::now() - Duration::from_secs(1);
        write(&dir, &[dir.join("gone.md").to_string_lossy().into_owned()]).unwrap();
        assert!(take_since(&dir, asked).is_empty());
        fs::write(dir.join(LEFT_OPEN_FILE), b"not json").unwrap();
        assert!(take_since(&dir, asked).is_empty());
        assert!(take_since(&dir, asked).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
