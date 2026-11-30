//! The documents open in the app, as the `redlines` command line reaches them (#1351). A command
//! run by an agent in a terminal edits a file; when a window holds that file, the command reads what
//! the window shows and hands it the edit, which lands there as the agent's step among the person's
//! unsaved edits, and the file is written when someone saves. Otherwise the command writes the file,
//! as it always did (`apps/desktop/redlines/src/app.rs`, the other end).
//!
//! The app listens on one socket for as long as it runs: `cli/s` in its support folder, `0600` in a
//! folder that only its user can enter, so that nobody else's program reaches it. A command holds
//! one connection, and the lines go both ways, one JSON object each:
//!
//! - `{"open": path}`: the app answers `{"text": …}`, what the window holding the file shows, or
//!   `{"open": false}` when none does (or the window doesn't answer in time);
//! - then, for a command that edits, `{"apply": next, "agent": name}`: the window takes `next`,
//!   made from the text it gave, and the app answers `{"ok": true, "dropped": n}` or
//!   `{"error": why}`.
//!
//! A window is asked by the event `command-line-document` and answers with `command_line_answer`
//! (`src/command-line-documents.ts`).

use std::collections::HashMap;
use std::fs::{self, DirBuilder};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::windows::Windows;

/// The event a window is asked by.
pub const ASKED_EVENT: &str = "command-line-document";

/// Where the app listens, in its support folder.
const FOLDER: &str = "cli";
const SOCKET: &str = "s";

/// A socket's path has to be shorter than this on macOS.
const SOCKET_PATH_LIMIT: usize = 104;

/// The longest line a command may send: the whole text of a document, with room to spare.
const MAX_LINE: u64 = 256 * 1024 * 1024;

/// How long a window may take to say what it shows, and to take an edit.
/// The program waits longer for each answer (`PATIENCE`, 45 s, in `redlines/src/app.rs`), so that
/// these always end first.
const READ_PATIENCE: Duration = Duration::from_secs(10);
const APPLY_PATIENCE: Duration = Duration::from_secs(30);

/// Why a command can't go on with a window that holds its file but doesn't answer: the file isn't
/// to be written behind it, so the command is to run again.
const BUSY: &str =
    "The window that has the file open in Redlines didn't answer: it may be opening or busy.";

/// How long a command may leave the app waiting for its next line.
const COMMAND_PATIENCE: Duration = Duration::from_secs(60);

/// What a window is asked. `src/command-line-documents.ts` reads these by name.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Asked {
    /// What the window shows, unsaved edits and all.
    Read { id: u64 },
    /// Take `next`, an agent's edit made from `base`, as `agent`'s step.
    Apply {
        id: u64,
        next: String,
        base: String,
        agent: String,
    },
}

/// A window's answer: the text it shows, or how an edit went.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
pub struct Answer {
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    dropped: Option<u32>,
    #[serde(default)]
    error: Option<String>,
}

/// The questions the windows haven't answered yet: for each, the window asked and where its answer
/// goes.
#[derive(Default)]
pub struct Pending {
    next_id: AtomicU64,
    waiting: Mutex<HashMap<u64, (String, Sender<Answer>)>>,
}

impl Pending {
    /// Asks the window `label`, through `send`, and waits up to `patience` for its answer.
    fn ask(
        &self,
        label: &str,
        patience: Duration,
        asked: impl FnOnce(u64) -> Asked,
        send: impl FnOnce(&str, Asked) -> bool,
    ) -> Option<Answer> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (answer, answered) = mpsc::channel();
        self.lock().insert(id, (label.to_owned(), answer));
        let got = if send(label, asked(id)) {
            answered.recv_timeout(patience).ok()
        } else {
            None
        };
        self.lock().remove(&id);
        got
    }

    /// Hands on the answer of the window `label` to question `id`. An answer from another window,
    /// or to a question nobody waits for, is dropped.
    fn answered(&self, label: &str, id: u64, answer: Answer) {
        let waiting = self.lock().remove(&id);
        match waiting {
            Some((asked, to)) if asked == label => {
                let _ = to.send(answer);
            }
            Some(other) => {
                self.lock().insert(id, other);
            }
            None => {}
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, (String, Sender<Answer>)>> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// A window's answer to a question it was asked.
#[tauri::command]
pub fn command_line_answer(
    window: WebviewWindow,
    pending: tauri::State<'_, Pending>,
    id: u64,
    answer: Answer,
) {
    pending.answered(window.label(), id, answer);
}

/// What a command sends.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Line {
    Open { open: String },
    Apply { apply: String, agent: String },
}

/// What the app does for a command: which window holds a file, and asking it.
pub trait Windowing {
    /// The label of the window that holds the file at `path`.
    fn holding(&self, path: &Path) -> Option<String>;
    /// Asks the window `label`, waiting up to `patience`.
    fn ask(&self, label: &str, patience: Duration, asked: &dyn Fn(u64) -> Asked) -> Option<Answer>;
}

/// Reads one line, of at most `MAX_LINE` bytes; None at the end, or for a line that isn't one.
fn read_line(reader: &mut impl BufRead) -> Option<Line> {
    let mut bytes = Vec::new();
    let read = reader.take(MAX_LINE).read_until(b'\n', &mut bytes).ok()?;
    if read == 0 || bytes.last() != Some(&b'\n') {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// Serves one command: the file it asks about, and its edit.
pub fn serve(stream: UnixStream, windows: &dyn Windowing) -> io::Result<()> {
    stream.set_read_timeout(Some(COMMAND_PATIENCE))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    let mut say = |value: serde_json::Value| -> io::Result<()> {
        writer.write_all(format!("{value}\n").as_bytes())?;
        writer.flush()
    };
    let Some(Line::Open { open }) = read_line(&mut reader) else {
        return Ok(());
    };
    let path = PathBuf::from(open);
    let Some(label) = windows.holding(&path) else {
        return say(json!({ "open": false }));
    };
    // A window that holds the file and doesn't say what it shows (it is opening, or busy) is no
    // reason to write the file behind it: the command fails, and runs again.
    let read = windows.ask(&label, READ_PATIENCE, &|id| Asked::Read { id });
    let Some(base) = read.and_then(|read| read.text) else {
        return say(json!({ "error": BUSY }));
    };
    say(json!({ "text": base }))?;
    let Some(Line::Apply { apply, agent }) = read_line(&mut reader) else {
        return Ok(());
    };
    // The window may have closed, or opened another file, while the command worked.
    if windows.holding(&path).as_deref() != Some(label.as_str()) {
        return say(json!({ "error": "The document is no longer open in that window." }));
    }
    let applied = windows.ask(&label, APPLY_PATIENCE, &|id| Asked::Apply {
        id,
        next: apply.clone(),
        base: base.clone(),
        agent: agent.clone(),
    });
    match applied {
        Some(Answer {
            error: Some(error), ..
        }) => say(json!({ "error": error })),
        Some(answer) => say(json!({ "ok": true, "dropped": answer.dropped.unwrap_or(0) })),
        None => say(json!({ "error": "The window didn't answer." })),
    }
}

/// Whether the program at the other end of `stream` runs as this app's user. The socket's folder
/// lets nobody else in already; this asks the system as well.
fn same_user(stream: &UnixStream) -> bool {
    use std::os::fd::AsRawFd;
    let fd = stream.as_raw_fd();
    #[cfg(target_os = "linux")]
    let peer = {
        let mut credentials = libc::ucred {
            pid: 0,
            uid: 0,
            gid: 0,
        };
        let mut length = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        // SAFETY: `credentials` and `length` are ours, of the size the call is told, and live
        // through it.
        let got = unsafe {
            libc::getsockopt(
                fd,
                libc::SOL_SOCKET,
                libc::SO_PEERCRED,
                std::ptr::from_mut(&mut credentials).cast(),
                &mut length,
            )
        };
        (got == 0).then_some(credentials.uid)
    };
    #[cfg(not(target_os = "linux"))]
    let peer = {
        let (mut uid, mut gid) = (0, 0);
        // SAFETY: `uid` and `gid` are ours, and live through the call.
        let got = unsafe { libc::getpeereid(fd, &mut uid, &mut gid) };
        (got == 0).then_some(uid)
    };
    // SAFETY: `geteuid` reads the process's own id, and can't fail.
    peer == Some(unsafe { libc::geteuid() })
}

/// The app's windows, as a command reaches them.
struct AppWindows(AppHandle);

impl Windowing for AppWindows {
    fn holding(&self, path: &Path) -> Option<String> {
        self.0.state::<Windows>().holding(path)
    }

    fn ask(&self, label: &str, patience: Duration, asked: &dyn Fn(u64) -> Asked) -> Option<Answer> {
        let app = &self.0;
        app.state::<Pending>()
            .ask(label, patience, asked, |label, asked| {
                app.emit_to(label, ASKED_EVENT, asked).is_ok()
            })
    }
}

/// Where the app listens, in its support folder `support`.
pub fn socket_in(support: &Path) -> PathBuf {
    support.join(FOLDER).join(SOCKET)
}

/// Listens at `socket`, in a folder of its own that only this user can enter, unless another copy
/// of the app listens there already. A socket left by a copy that is gone is replaced.
pub fn listen_at(socket: &Path) -> io::Result<UnixListener> {
    if socket.as_os_str().len() >= SOCKET_PATH_LIMIT {
        return Err(io::Error::other(
            "the support folder's path is too long for a socket",
        ));
    }
    let folder = socket
        .parent()
        .ok_or_else(|| io::Error::other("no folder"))?;
    DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(folder)?;
    fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    if socket.exists() {
        if UnixStream::connect(socket).is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AddrInUse,
                "another copy of Redlines listens there",
            ));
        }
        fs::remove_file(socket)?;
    }
    let listener = UnixListener::bind(socket)?;
    fs::set_permissions(socket, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

/// Starts listening for the command line, for as long as the app runs. Where it can't, a command
/// writes the file as it always did, and the app goes on.
pub fn set_up(app: &AppHandle) {
    // The windows' answers come through `command_line_answer`, which needs it whatever happens here.
    app.manage(Pending::default());
    let Ok(support) = app.path().app_data_dir() else {
        return;
    };
    let socket = socket_in(&support);
    let listener = match listen_at(&socket) {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!(
                "The command line can't reach this app's windows at {}: {error}",
                socket.display()
            );
            return;
        }
    };
    let app = app.clone();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            // Another user's program is never served.
            if !same_user(&stream) {
                continue;
            }
            let windows = AppWindows(app.clone());
            thread::spawn(move || {
                let _ = serve(stream, &windows);
            });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Windows that hold `plan.md` as `doc-1` and answer as told.
    struct Fake {
        held: RefCell<Option<String>>,
        answers: RefCell<Vec<Option<Answer>>>,
        asked: RefCell<Vec<Asked>>,
        /// Closes the window once it has said what it shows.
        closes: bool,
    }

    impl Fake {
        fn new(answers: Vec<Option<Answer>>) -> Self {
            Fake {
                held: RefCell::new(Some("doc-1".to_owned())),
                answers: RefCell::new(answers),
                asked: RefCell::default(),
                closes: false,
            }
        }
    }

    impl Windowing for Fake {
        fn holding(&self, path: &Path) -> Option<String> {
            (path == Path::new("/docs/plan.md"))
                .then(|| self.held.borrow().clone())
                .flatten()
        }

        fn ask(&self, _: &str, _: Duration, asked: &dyn Fn(u64) -> Asked) -> Option<Answer> {
            let id = self.asked.borrow().len() as u64;
            self.asked.borrow_mut().push(asked(id));
            if self.closes {
                *self.held.borrow_mut() = None;
            }
            self.answers.borrow_mut().remove(0)
        }
    }

    fn shown(text: &str) -> Option<Answer> {
        Some(Answer {
            text: Some(text.to_owned()),
            ..Answer::default()
        })
    }

    /// Runs a command's lines against `windows`, and gives the app's answers.
    fn talk(windows: &Fake, lines: &[&str]) -> Vec<String> {
        let (app, mut command) = UnixStream::pair().unwrap();
        for line in lines {
            command.write_all(format!("{line}\n").as_bytes()).unwrap();
        }
        command.shutdown(std::net::Shutdown::Write).unwrap();
        serve(app, windows).unwrap();
        let mut said = String::new();
        command.read_to_string(&mut said).unwrap();
        said.lines().map(str::to_owned).collect()
    }

    #[test]
    fn gives_what_the_window_shows_and_hands_it_the_edit() {
        let windows = Fake::new(vec![
            shown("Mine\n"),
            Some(Answer {
                dropped: Some(1),
                ..Answer::default()
            }),
        ]);
        let said = talk(
            &windows,
            &[
                r#"{"open":"/docs/plan.md"}"#,
                r#"{"apply":"Mine and Claude's\n","agent":"Claude"}"#,
            ],
        );
        assert_eq!(said, [r#"{"text":"Mine\n"}"#, r#"{"dropped":1,"ok":true}"#]);
        assert_eq!(
            *windows.asked.borrow(),
            [
                Asked::Read { id: 0 },
                Asked::Apply {
                    id: 1,
                    next: "Mine and Claude's\n".to_owned(),
                    base: "Mine\n".to_owned(),
                    agent: "Claude".to_owned(),
                }
            ]
        );
    }

    #[test]
    fn says_no_window_holds_a_file_that_none_does() {
        let windows = Fake::new(vec![]);
        let said = talk(&windows, &[r#"{"open":"/docs/other.md"}"#]);
        assert_eq!(said, [r#"{"open":false}"#]);
        assert!(windows.asked.borrow().is_empty());
    }

    #[test]
    fn says_a_window_that_holds_the_file_and_doesnt_answer_is_busy_never_that_none_holds_it() {
        // The command is not to write the file behind it.
        let silent = Fake::new(vec![None]);
        let said = talk(&silent, &[r#"{"open":"/docs/plan.md"}"#]);
        assert_eq!(said, [json!({ "error": BUSY }).to_string()]);
    }

    #[test]
    fn says_why_when_the_window_doesnt_take_the_edit() {
        let windows = Fake::new(vec![
            shown("Mine\n"),
            Some(Answer {
                error: Some("Another document is open.".to_owned()),
                ..Answer::default()
            }),
        ]);
        let said = talk(
            &windows,
            &[
                r#"{"open":"/docs/plan.md"}"#,
                r#"{"apply":"x","agent":"Claude"}"#,
            ],
        );
        assert_eq!(said[1], r#"{"error":"Another document is open."}"#);
        let quiet = Fake::new(vec![shown("Mine\n"), None]);
        let said = talk(
            &quiet,
            &[
                r#"{"open":"/docs/plan.md"}"#,
                r#"{"apply":"x","agent":"Claude"}"#,
            ],
        );
        assert_eq!(said[1], r#"{"error":"The window didn't answer."}"#);
    }

    #[test]
    fn hands_nothing_to_a_window_that_closed_meanwhile() {
        let mut windows = Fake::new(vec![shown("Mine\n")]);
        windows.closes = true;
        let said = talk(
            &windows,
            &[
                r#"{"open":"/docs/plan.md"}"#,
                r#"{"apply":"x","agent":"Claude"}"#,
            ],
        );
        assert_eq!(
            said[1],
            r#"{"error":"The document is no longer open in that window."}"#
        );
        assert_eq!(windows.asked.borrow().len(), 1);
    }

    #[test]
    fn ends_quietly_for_a_line_that_is_none_of_its() {
        let windows = Fake::new(vec![]);
        assert!(talk(&windows, &["hello"]).is_empty());
        assert!(talk(&windows, &[r#"{"apply":"x","agent":"y"}"#]).is_empty());
    }

    #[test]
    fn hands_an_answer_only_to_the_question_of_the_window_that_was_asked() {
        let pending = Pending::default();
        let got = pending.ask(
            "doc-1",
            Duration::from_millis(200),
            |id| Asked::Read { id },
            |_, asked| {
                let Asked::Read { id } = asked else {
                    unreachable!()
                };
                // Another window answers first, and is not heard; then the one asked.
                pending.answered("doc-2", id, Answer::default());
                pending.answered(
                    "doc-1",
                    id,
                    Answer {
                        text: Some("Mine".to_owned()),
                        ..Answer::default()
                    },
                );
                true
            },
        );
        assert_eq!(got.and_then(|answer| answer.text).as_deref(), Some("Mine"));
        assert!(pending.lock().is_empty());
    }

    #[test]
    fn serves_a_program_of_its_own_user() {
        let (app, _command) = UnixStream::pair().unwrap();
        assert!(same_user(&app));
    }

    #[test]
    fn listens_in_a_folder_only_its_user_enters_and_replaces_a_socket_left_behind() {
        let folder = std::env::temp_dir().join(format!("rl-cli-{}", std::process::id()));
        let socket = socket_in(&folder);
        let first = listen_at(&socket).unwrap();
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(socket.parent().unwrap()), 0o700);
        assert_eq!(mode(&socket), 0o600);
        // Another copy of the app, while this one listens, doesn't take it.
        assert_eq!(
            listen_at(&socket).unwrap_err().kind(),
            io::ErrorKind::AddrInUse
        );
        // Once it is gone, the socket it left is replaced.
        drop(first);
        assert!(socket.exists());
        assert!(listen_at(&socket).is_ok());
        fs::remove_dir_all(&folder).unwrap();
    }
}
