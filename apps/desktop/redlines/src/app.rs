//! The running Redlines, which a command asks about the file it edits (#1351): when a window holds
//! the file, the command reads what the window shows and hands it the edit, and the file is written
//! when it is saved there. The app listens on a socket of its own in its support folder
//! (`src-tauri/src/command_line/documents.rs`), and a command holds one connection while it runs.
//! Lines go both ways, one JSON object each, which the logic writes and reads
//! (`packages/cli/src/quickjs-entry.ts`); this file only carries them.
//!
//! `REDLINES_APP_SOCKET` names another socket, or none when it is empty: for tests, and for a
//! command that is to write the file whatever the app holds.

#[cfg(unix)]
use std::{
    io::{BufRead, BufReader, Write},
    os::unix::net::UnixStream,
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

/// The app's identifier (`tauri.conf.json`), the name of its support folder.
#[cfg(unix)]
const IDENTIFIER: &str = "md.redlines.editor";

/// Where in its support folder the app listens: a folder that only its user can enter, and the
/// socket in it, short, for a socket's path has to be.
#[cfg(unix)]
const SOCKET_IN_SUPPORT: &str = "cli/s";

/// How long the app may take to answer a line: a window may be busy, but a command doesn't wait
/// for ever. Longer than the app waits for a window to take an edit (`APPLY_PATIENCE`, 30 s, in
/// `src-tauri/src/command_line/documents.rs`), so that the app always answers first: a command that
/// says the edit wasn't taken never leaves it to land later, and twice once run again.
#[cfg(unix)]
const PATIENCE: Duration = Duration::from_secs(45);

/// The socket the app listens on, or none to ask.
#[cfg(unix)]
fn socket() -> Option<PathBuf> {
    if let Some(named) = std::env::var_os("REDLINES_APP_SOCKET") {
        return (!named.is_empty()).then(|| PathBuf::from(named));
    }
    let home = PathBuf::from(std::env::var_os("HOME").filter(|home| !home.is_empty())?);
    let support = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .filter(|folder| !folder.is_empty())
            .map_or_else(|| home.join(".local/share"), PathBuf::from)
    };
    Some(support.join(IDENTIFIER).join(SOCKET_IN_SUPPORT))
}

/// The connection of this command, once it has asked; `None` inside when the app can't be reached.
#[cfg(unix)]
static CONNECTION: Mutex<Option<Option<BufReader<UnixStream>>>> = Mutex::new(None);

/// Sends `line` to the app and gives its answer, or `None` when there is no app to ask or it stopped
/// answering, after which it isn't asked again.
#[cfg(unix)]
pub fn call(line: &str) -> Option<String> {
    let mut held = CONNECTION
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let connection = held.get_or_insert_with(connect);
    let reader = connection.as_mut()?;
    let answered = (|| {
        let stream = reader.get_mut();
        stream.write_all(line.as_bytes())?;
        stream.write_all(b"\n")?;
        stream.flush()?;
        let mut answer = String::new();
        if reader.read_line(&mut answer)? == 0 {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
        Ok::<_, std::io::Error>(answer.trim_end_matches('\n').to_owned())
    })();
    if answered.is_err() {
        *connection = None;
    }
    answered.ok()
}

#[cfg(unix)]
fn connect() -> Option<BufReader<UnixStream>> {
    let stream = UnixStream::connect(socket()?).ok()?;
    stream.set_read_timeout(Some(PATIENCE)).ok()?;
    stream.set_write_timeout(Some(PATIENCE)).ok()?;
    Some(BufReader::new(stream))
}

/// Off Unix there is no socket to the app: the file is written.
#[cfg(not(unix))]
pub fn call(_line: &str) -> Option<String> {
    None
}
