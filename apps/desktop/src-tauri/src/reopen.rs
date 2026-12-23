//! A new version opens the files that were open (#2352). As the app quits, after every window has
//! answered about its unsaved edits, it writes down the files its windows hold, with its own build
//! tag. The next launch reads the list and deletes it, so it is used once, and opens the files only
//! when that launch is another build: the first launch after an install over the app, from its disk
//! image's Quit and Install or by hand, or after an update. A launch of the same build keeps to
//! Preferences' "On launch" as before. An update's relaunch names the files too
//! (`updates::relaunch`); a file named both ways opens once.
//!
//! Only documents with a file are kept: an Untitled window was asked about at the quit, and its text
//! was saved to a file or given up.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// The file in the app's data folder.
const FILE: &str = "reopen.json";

/// This build's tag, as About shows it: two builds of one version differ in it.
const BUILD: &str = concat!(env!("REDLINES_VERSION"), " (", env!("REDLINES_BUILD"), ")");

/// What a quit leaves for the next launch.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Left {
    /// The build that quit.
    build: String,
    /// The windows' files, the frontmost first.
    files: Vec<PathBuf>,
}

/// The files to open at a launch of `build`, from what the last quit left: none when it was the same
/// build, or left nothing readable. In the order they open, the frontmost last, so that it ends up
/// in front; each once, and none that `given` (the files the launch was started with) has already.
fn to_open(left: Option<Left>, build: &str, given: &[PathBuf]) -> Vec<PathBuf> {
    let Some(left) = left.filter(|left| left.build != build) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = Vec::new();
    for file in left.files.into_iter().rev() {
        if !given.contains(&file) && !files.contains(&file) {
            files.push(file);
        }
    }
    files
}

fn read(path: &Path) -> Option<Left> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn place(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join(FILE))
}

/// Writes down the windows' files, `documents` (the frontmost first), as the app quits.
pub fn remember(app: &AppHandle, documents: Vec<String>) {
    let Some(path) = place(app) else {
        return;
    };
    let left = Left {
        build: BUILD.to_owned(),
        files: documents.into_iter().map(PathBuf::from).collect(),
    };
    let written = path
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| std::fs::write(&path, serde_json::to_vec(&left).unwrap_or_default()));
    if let Err(error) = written {
        eprintln!("Redlines couldn't keep the open files for the next version: {error}");
    }
}

/// Takes what the last quit left, once, and says which files this launch opens again for it.
pub fn take(app: &AppHandle, given: &[PathBuf]) -> Vec<PathBuf> {
    let Some(path) = place(app) else {
        return Vec::new();
    };
    let left = read(&path);
    let _ = std::fs::remove_file(&path);
    to_open(left, BUILD, given)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn left(build: &str, files: &[&str]) -> Left {
        Left {
            build: build.to_owned(),
            files: files.iter().map(PathBuf::from).collect(),
        }
    }

    fn paths(files: &[&str]) -> Vec<PathBuf> {
        files.iter().map(PathBuf::from).collect()
    }

    #[test]
    fn another_build_opens_the_files_the_frontmost_last() {
        let quit = left("0.2.0-dev (build 25)", &["/d/front.md", "/d/back.md"]);
        assert_eq!(
            to_open(Some(quit), "0.2.0-dev (build 26)", &[]),
            paths(&["/d/back.md", "/d/front.md"])
        );
    }

    #[test]
    fn the_same_build_opens_nothing() {
        let quit = left(BUILD, &["/d/plan.md"]);
        assert_eq!(to_open(Some(quit), BUILD, &[]), Vec::<PathBuf>::new());
    }

    #[test]
    fn nothing_left_opens_nothing() {
        assert_eq!(to_open(None, BUILD, &[]), Vec::<PathBuf>::new());
    }

    #[test]
    fn a_file_the_launch_was_given_or_two_windows_held_opens_once() {
        // An update's relaunch names the files on its command line too.
        let quit = left("old", &["/d/a.md", "/d/b.md", "/d/a.md"]);
        assert_eq!(
            to_open(Some(quit), "new", &paths(&["/d/b.md"])),
            paths(&["/d/a.md"])
        );
    }

    #[test]
    fn the_list_goes_to_the_file_and_back() {
        let folder = std::env::temp_dir().join(format!("redlines-reopen-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join(FILE);
        let quit = left(BUILD, &["/d/Plan with spaces.md", "/d/Notes.md"]);
        std::fs::write(&file, serde_json::to_vec(&quit).unwrap()).unwrap();
        assert_eq!(read(&file), Some(quit));
        std::fs::write(&file, b"not json").unwrap();
        assert_eq!(read(&file), None);
        assert_eq!(read(&folder.join("missing.json")), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_build_is_the_one_about_shows() {
        assert!(BUILD.contains(env!("REDLINES_BUILD")));
        assert!(BUILD.starts_with(env!("REDLINES_VERSION")));
    }
}
