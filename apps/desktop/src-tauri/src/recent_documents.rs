//! The Dock icon's menu lists the recent files, as File › Open Recent does (#2353). Open Recent is
//! the page's (`src/recent.ts`); each window tells the app the list it shows, and the app hands it
//! to the Mac's own list of recent documents (`NSDocumentController`), which is what the Dock's
//! menu shows, also while the app isn't running. Choosing one opens it as a file from Finder does
//! (`RunEvent::Opened`, `lib.rs`), or starts the app with it.

use std::sync::Mutex;

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Listener, Manager, Runtime};

/// The event a window sends with the list Open Recent shows, newest first: a JSON array of paths.
pub const RECENT_EVENT: &str = "recent-documents";

/// The most files handed over; Open Recent keeps as many (`MAX_RECENT` in `src/recent.ts`).
const RECENT_MOST: usize = 10;

/// What the window said, newest first: absolute paths, each once, at most `RECENT_MOST`. Anything
/// else is no list.
fn parse_recent(payload: &str) -> Option<Vec<String>> {
    let paths: Vec<String> = serde_json::from_str(payload).ok()?;
    let mut list: Vec<String> = Vec::new();
    for path in paths {
        if path.starts_with('/') && !path.contains('\0') && !list.contains(&path) {
            list.push(path);
        }
    }
    list.truncate(RECENT_MOST);
    Some(list)
}

/// The order the Mac is told of them: each told file goes to the top, so the oldest goes first.
/// Only the Mac has such a list; elsewhere the tests still hold the order.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn told_order(list: &[String]) -> impl Iterator<Item = &String> {
    list.iter().rev()
}

/// The list the Mac has now, to tell it again only when it changes: every window sends it.
#[derive(Default)]
struct Told(Mutex<Option<Vec<String>>>);

impl Told {
    /// Keeps `list`, and says whether it differs from the one kept.
    fn changes_to(&self, list: &[String]) -> bool {
        let mut told = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if told.as_deref() == Some(list) {
            return false;
        }
        *told = Some(list.to_vec());
        true
    }
}

/// Puts `list` (newest first) in the place of the Mac's recent documents.
#[cfg(target_os = "macos")]
fn tell(list: &[String]) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSDocumentController;
    use objc2_foundation::{NSString, NSURL};
    let Some(main) = MainThreadMarker::new() else {
        return;
    };
    let documents = NSDocumentController::sharedDocumentController(main);
    // SAFETY: `clearRecentDocuments:` takes a sender, and nil is one.
    unsafe { documents.clearRecentDocuments(None) };
    for path in told_order(list) {
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        documents.noteNewRecentDocumentURL(&url);
    }
}

#[cfg(not(target_os = "macos"))]
fn tell(_list: &[String]) {}

/// The plugin that hands the recent files to the Mac, to register once with
/// `.plugin(recent_documents::init())`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("recent-documents")
        .setup(|app, _| {
            app.manage(Told::default());
            let handle = app.clone();
            app.listen_any(RECENT_EVENT, move |event| {
                let Some(list) = parse_recent(event.payload()) else {
                    // What the window sent could be anything or long: only its length is said.
                    eprintln!(
                        "Redlines ignores a recent-files list of {} bytes: it is not a list of paths",
                        event.payload().len()
                    );
                    return;
                };
                if !handle.state::<Told>().changes_to(&list) {
                    return;
                }
                // AppKit's document controller is the main thread's.
                let _ = handle.run_on_main_thread(move || tell(&list));
            });
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_sends_the_event_the_app_listens_for() {
        let window = include_str!("../../src/recent.ts");
        assert!(
            window.contains(&format!("'{RECENT_EVENT}'")),
            "src/recent.ts doesn't send {RECENT_EVENT:?}"
        );
    }

    #[test]
    fn as_many_as_open_recent_keeps() {
        let window = include_str!("../../src/recent.ts");
        assert!(
            window.contains(&format!("MAX_RECENT = {RECENT_MOST};")),
            "Open Recent keeps another number of files than the Dock's menu"
        );
    }

    #[test]
    fn the_list_is_absolute_paths_each_once_newest_first() {
        let list = parse_recent(r#"["/a/Plan.md","notes.md","/b/Log.md","/a/Plan.md",""]"#);
        assert_eq!(
            list,
            Some(vec!["/a/Plan.md".to_owned(), "/b/Log.md".to_owned()])
        );
        assert_eq!(parse_recent("[]"), Some(vec![]));
        for payload in ["", "null", "{}", "\"/a.md\"", "[1]", "[\"/a.md\""] {
            assert_eq!(parse_recent(payload), None, "{payload:?}");
        }
    }

    #[test]
    fn at_most_as_many_as_open_recent() {
        let paths: Vec<String> = (0..25).map(|n| format!("/f/{n}.md")).collect();
        let list = parse_recent(&serde_json::to_string(&paths).unwrap()).unwrap();
        assert_eq!(list.len(), RECENT_MOST);
        assert_eq!(list[0], "/f/0.md");
    }

    #[test]
    fn the_oldest_is_told_first_so_the_newest_ends_on_top() {
        let list = vec![
            "/new.md".to_owned(),
            "/mid.md".to_owned(),
            "/old.md".to_owned(),
        ];
        let told: Vec<&String> = told_order(&list).collect();
        assert_eq!(told, ["/old.md", "/mid.md", "/new.md"]);
    }

    #[test]
    fn the_mac_is_told_only_when_the_list_changes() {
        let told = Told::default();
        let one = vec!["/a.md".to_owned()];
        assert!(told.changes_to(&one));
        // Another window sends the same list.
        assert!(!told.changes_to(&one));
        let two = vec!["/b.md".to_owned(), "/a.md".to_owned()];
        assert!(told.changes_to(&two));
        // Clear Menu: the Mac's list is emptied too.
        assert!(told.changes_to(&[]));
        assert!(!told.changes_to(&[]));
    }
}
