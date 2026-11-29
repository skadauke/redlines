//! Starting an agent's program, following it, and stopping it.
//!
//! A program gets its own process group, so that stopping it reaches whatever it started. Its
//! stdin is closed, because with a piped stdin Codex reads it and adds it to the prompt, except for
//! an agent that takes its messages there (`start_with_input`, for the Agent Client Protocol). Its
//! lines reach the window that started it through a sink, and its log (`log.rs`) as they arrive.
//!
//! A run belongs to the window that started it: another window can't stop it, and the sink is that
//! window's own channel. The app can have any number of windows, each with its own runs.

use std::collections::{HashMap, HashSet, VecDeque};
use std::ffi::OsString;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, Once, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use super::log::{RunEnd, RunInfo, RunLog};

/// How long a program gets to end after SIGINT, and then after SIGTERM, before SIGKILL.
pub const STOP_GRACE: Duration = Duration::from_secs(3);

/// How much of a program's stderr is kept for the end of a run.
const STDERR_KEPT: usize = 8192;

/// How long what a program left behind gets to go, after SIGTERM and again after SIGKILL. Something
/// that has left the group can hold the program's pipes open forever, and this is as long as it can
/// hold back the end of the run.
const LEFTOVER_GRACE: Duration = Duration::from_millis(500);

/// Why nothing new starts once the app is on its way out.
const QUITTING: &str = "Redlines is quitting.";

/// A program to start: `ProcessSpec` from `@redlines/plugin-api`, whose other fields, if any, aren't
/// for this side.
#[derive(Debug, Deserialize)]
pub struct Spec {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub log: RunInfo,
}

/// What a window hears about its run. `src/agent-host.ts` reads these by name.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum RunMessage {
    Line { line: String },
    Ended { code: Option<i32>, stderr: String },
}

/// A run that has started. `src/agent-host.ts` reads these by name.
#[derive(Clone, Debug, Serialize)]
pub struct Started {
    pub id: u32,
    pub log_path: String,
}

/// What `exec` gives back. `src/agent-host.ts` reads these by name.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ExecOutput {
    pub code: Option<i32>,
    pub stdout: String,
}

/// The environment a program should get from `variables`. Started from inside a Claude Code
/// session the app inherits what turns off a plan's sign-in, such as `CLAUDE_CODE_SIMPLE`, so when
/// `CLAUDECODE` is set those go. Otherwise nothing does: the rest is the person's own.
pub fn clean_environment(
    variables: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let variables: Vec<_> = variables.into_iter().collect();
    if !variables.iter().any(|(name, _)| name == "CLAUDECODE") {
        return variables;
    }
    variables
        .into_iter()
        .filter(|(name, _)| {
            let name = name.to_string_lossy();
            !(name == "CLAUDECODE"
                || name == "ANTHROPIC_BASE_URL"
                || name.starts_with("CLAUDE_CODE_")
                || name.starts_with("CLAUDE_AGENT_SDK_"))
        })
        .collect()
}

/// A command for a program: in a group of its own, with stdin closed and only this environment.
pub(super) fn command_for(
    program: &str,
    args: &[String],
    environment: &[(OsString, OsString)],
) -> Command {
    let mut command = Command::new(program);
    command
        .args(args)
        .env_clear()
        .envs(environment.iter().map(|(name, value)| (name, value)))
        .stdin(Stdio::null())
        .process_group(0);
    // SIGINT is what a stop sends first. A signal ignored here stays ignored across `exec`, so an app
    // started in the background (`nohup`, a script's `&`, a service) would hand every agent a
    // SIGINT that does nothing, and the stop would wait out its grace and fall to SIGTERM (#929).
    // SAFETY: the closure only calls `signal`, which is async-signal-safe, between fork and exec.
    unsafe {
        command.pre_exec(|| {
            libc::signal(libc::SIGINT, libc::SIG_DFL);
            libc::signal(libc::SIGTERM, libc::SIG_DFL);
            Ok(())
        });
    }
    command
}

/// Starts a command that `command_for` made, once libnotify has been set up (#1336).
///
/// `command_for`'s `pre_exec` makes the start a `fork`, and on macOS the child of a fork runs
/// libSystem's fork handlers before anything else. One of them, `_notify_fork_child`, reads
/// libnotify's globals through their one-time setup, and if another thread was in the middle of
/// that setup as the fork happened, it finds the gate half open and kills the child: SIGKILL, before
/// the child gets to its `pre_exec` or its `exec`. The crash report says "BUG IN CLIENT OF
/// LIBPLATFORM: os_once_t is corrupt" and "crashed on child side of fork pre-exec". The first
/// `localtime_r` of a process does that setup (for the time zone), and every run's log reads the
/// local time (`log.rs`), so a run starting beside an exec killed the exec's child: about one run
/// in ten of this module's tests in parallel. So the setup is finished here, before the first fork;
/// a thread already in it is waited for.
pub(super) fn start(command: &mut Command) -> io::Result<Child> {
    static NOTIFY_SET_UP: Once = Once::new();
    NOTIFY_SET_UP.call_once(set_up_notify);
    command.spawn()
}

#[cfg(target_os = "macos")]
fn set_up_notify() {
    unsafe extern "C" {
        // libnotify, in libSystem. Every call goes through its globals' one-time setup, which is
        // what this call is for: an effect its header doesn't document.
        fn notify_is_valid_token(token: libc::c_int) -> bool;
    }
    // SAFETY: it takes a plain integer, and any value is a valid question.
    unsafe { notify_is_valid_token(0) };
}

#[cfg(not(target_os = "macos"))]
fn set_up_notify() {}

/// The short programs running for an answer: status commands and login shells. They hold nothing
/// worth finishing, so the app quitting kills them outright.
#[derive(Default)]
pub struct Execs {
    running: Mutex<HashSet<i32>>,
    closing: AtomicBool,
}

impl Execs {
    fn running(&self) -> MutexGuard<'_, HashSet<i32>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs a program to its end and gives back its stdout, in its own group with stdin closed. A
    /// program still going after `timeout` is killed, and has no exit code.
    pub fn run(
        &self,
        program: &str,
        args: &[String],
        environment: &[(OsString, OsString)],
        timeout: Duration,
    ) -> Result<ExecOutput, String> {
        if self.closing.load(Ordering::SeqCst) {
            return Err(QUITTING.to_owned());
        }
        let mut command = command_for(program, args, environment);
        command.stdout(Stdio::piped()).stderr(Stdio::null());
        let mut child =
            start(&mut command).map_err(|error| format!("Couldn't run {program}: {error}"))?;
        let group = group_of(&child);
        self.running().insert(group);
        // `stop_all` says it's closing before it looks, so it can't miss this and this not see that.
        if self.closing.load(Ordering::SeqCst) {
            signal_group(group, libc::SIGKILL);
        }

        let printed: Arc<Mutex<Vec<u8>>> = Arc::default();
        let (reader_ended, reader) = mpsc::channel::<()>();
        let mut stdout = child.stdout.take().expect("stdout is piped");
        let reading = Arc::clone(&printed);
        thread::spawn(move || {
            let _ended = reader_ended;
            let mut piece = [0; 8192];
            loop {
                match stdout.read(&mut piece) {
                    Ok(0) => return,
                    Ok(count) => reading
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .extend_from_slice(&piece[..count]),
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                    Err(_) => return,
                }
            }
        });

        let status = wait_until(&mut child, Instant::now() + timeout);
        if status.is_none() {
            signal_group(group, libc::SIGKILL);
            let _ = child.wait();
        }
        // Whatever it left behind goes too, so that nothing holds its stdout open.
        if group_is_alive(group) {
            signal_group(group, libc::SIGKILL);
        }
        self.running().remove(&group);
        // Something outside the group can hold the pipe forever, and what it printed still counts.
        let _ = reader.recv_timeout(LEFTOVER_GRACE);
        let stdout = printed.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(ExecOutput {
            code: status.and_then(|status| status.code()),
            stdout: String::from_utf8_lossy(&stdout).into_owned(),
        })
    }

    /// Kills everything running, and runs nothing more, for when the app quits.
    pub fn stop_all(&self) {
        self.closing.store(true, Ordering::SeqCst);
        for group in self.running().iter() {
            signal_group(*group, libc::SIGKILL);
        }
    }
}

/// A child's status, or `None` if it is still running at `deadline`.
fn wait_until(child: &mut Child, deadline: Instant) -> Option<ExitStatus> {
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) if Instant::now() >= deadline => return None,
            Ok(None) => thread::sleep(Duration::from_millis(5)),
            Err(_) => return None,
        }
    }
}

/// A started process leads its own group, so its id is the group's.
pub(super) fn group_of(child: &Child) -> i32 {
    i32::try_from(child.id()).expect("a process id fits an i32")
}

pub(super) fn signal_group(group: i32, signal: i32) {
    #[cfg(test)]
    tests::SENT
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push((group, signal));
    // SAFETY: `kill` has no memory effects. `group` is a group this module or `setup.rs` made, with
    // `command_for`, so the negative id reaches that group and no other, and never every process,
    // which is what -1 would mean.
    unsafe { libc::kill(-group, signal) };
}

/// Whether anything is left in a group. A member that has ended and not yet been collected may or
/// may not count, depending on the system.
pub(super) fn group_is_alive(group: i32) -> bool {
    // SAFETY: as above, and signal 0 only asks.
    unsafe { libc::kill(-group, 0) == 0 }
}

/// Waits for a group to empty, up to `grace`.
fn wait_for_group_to_empty(group: i32, grace: Duration) {
    let deadline = Instant::now() + grace;
    while group_is_alive(group) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(5));
    }
}

/// The runs of every window.
pub struct Runs {
    next_id: AtomicU32,
    running: Arc<Mutex<HashMap<u32, Arc<Run>>>>,
    grace: Duration,
    closing: AtomicBool,
}

/// A program that is running.
struct Run {
    /// The label of the window that started it.
    owner: String,
    /// The process group of the program; none for a run that is a thread (`start_thread`).
    group: Option<i32>,
    /// Someone has asked it to stop.
    stopping: AtomicBool,
    over: Over,
}

/// Whether a run is over, which can be waited for.
#[derive(Default)]
struct Over {
    over: Mutex<bool>,
    changed: Condvar,
}

impl Over {
    fn set(&self) {
        *self.over.lock().unwrap_or_else(PoisonError::into_inner) = true;
        self.changed.notify_all();
    }

    /// Whether it's over, waiting up to `timeout` for that.
    fn wait(&self, timeout: Duration) -> bool {
        let over = self.over.lock().unwrap_or_else(PoisonError::into_inner);
        let (over, _) = self
            .changed
            .wait_timeout_while(over, timeout, |over| !*over)
            .unwrap_or_else(PoisonError::into_inner);
        *over
    }
}

impl Run {
    /// SIGINT, which ends Claude's turn cleanly; then SIGTERM; then SIGKILL, to the whole group, on
    /// a thread of its own. Once is enough.
    fn stop(self: &Arc<Self>, grace: Duration) {
        if self.stopping.swap(true, Ordering::SeqCst) {
            return;
        }
        // A thread sees `stopping` for itself, and ends.
        let Some(group) = self.group else {
            return;
        };
        let run = Arc::clone(self);
        thread::spawn(move || {
            for signal in [libc::SIGINT, libc::SIGTERM] {
                signal_group(group, signal);
                if run.over.wait(grace) {
                    return;
                }
            }
            signal_group(group, libc::SIGKILL);
        });
    }
}

impl Default for Runs {
    fn default() -> Self {
        Runs::with_grace(STOP_GRACE)
    }
}

impl Runs {
    fn with_grace(grace: Duration) -> Self {
        Runs {
            next_id: AtomicU32::new(1),
            running: Arc::default(),
            grace,
            closing: AtomicBool::new(false),
        }
    }

    fn running(&self) -> MutexGuard<'_, HashMap<u32, Arc<Run>>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts a program for the window `owner`. `send` hears each line and then the end.
    pub fn start(
        &self,
        owner: &str,
        log_folder: &Path,
        spec: &Spec,
        environment: &[(OsString, OsString)],
        send: impl Fn(RunMessage) + Send + Sync + 'static,
    ) -> Result<Started, String> {
        self.launch(owner, log_folder, spec, environment, false, send)
            .map(|(started, _)| started)
    }

    /// Starts a program as `start` does, with its stdin open: what goes in is `Input`'s to send.
    pub fn start_with_input(
        &self,
        owner: &str,
        log_folder: &Path,
        spec: &Spec,
        environment: &[(OsString, OsString)],
        send: impl Fn(RunMessage) + Send + Sync + 'static,
    ) -> Result<(Started, Input), String> {
        let (started, input) = self.launch(owner, log_folder, spec, environment, true, send)?;
        Ok((started, input.expect("stdin is piped")))
    }

    fn launch(
        &self,
        owner: &str,
        log_folder: &Path,
        spec: &Spec,
        environment: &[(OsString, OsString)],
        with_input: bool,
        send: impl Fn(RunMessage) + Send + Sync + 'static,
    ) -> Result<(Started, Option<Input>), String> {
        if self.closing.load(Ordering::SeqCst) {
            return Err(QUITTING.to_owned());
        }
        let log =
            RunLog::create(log_folder, &spec.log.agent, SystemTime::now()).map_err(|error| {
                format!("Couldn't start a log in {}: {error}", log_folder.display())
            })?;
        log.started(&spec.log, &spec.program, &spec.args, spec.cwd.as_deref());

        let mut command = command_for(&spec.program, &spec.args, environment);
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
        if with_input {
            command.stdin(Stdio::piped());
        }
        if let Some(cwd) = &spec.cwd {
            command.current_dir(cwd);
        }
        let mut child = match start(&mut command) {
            Ok(child) => child,
            Err(error) => {
                log.stderr(&error.to_string());
                log.ended(RunEnd::default());
                return Err(format!("Couldn't start {}: {error}", spec.program));
            }
        };

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let group = group_of(&child);
        let run = Arc::new(Run {
            owner: owner.to_owned(),
            group: Some(group),
            stopping: AtomicBool::new(false),
            over: Over::default(),
        });
        self.running().insert(id, Arc::clone(&run));
        // `stop_all` says it's closing before it looks, so it can't miss this and this not see that.
        if self.closing.load(Ordering::SeqCst) {
            signal_group(group, libc::SIGKILL);
        }

        let started = Started {
            id,
            log_path: log.path().to_string_lossy().into_owned(),
        };
        let following = Following {
            log: Arc::new(log),
            send: Arc::new(send),
            finished: Arc::new(AtomicBool::new(false)),
            stderr: Arc::default(),
        };
        let ended = Arc::new(AtomicBool::new(false));
        let input = child.stdin.take().map(|stdin| Input {
            way: Way::Stdin(Mutex::new(stdin)),
            log: Arc::clone(&following.log),
            ended: Arc::clone(&ended),
        });
        let (reader_ended, readers) = mpsc::channel::<()>();
        following.read_stdout(
            child.stdout.take().expect("stdout is piped"),
            reader_ended.clone(),
        );
        following.read_stderr(child.stderr.take().expect("stderr is piped"), reader_ended);
        let running = Arc::clone(&self.running);
        thread::spawn(move || {
            let status = child.wait().ok();
            ended.store(true, Ordering::SeqCst);
            remove_what_is_left(group, &readers);
            following.finish(status, run.stopping.load(Ordering::SeqCst));
            running
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&id);
            run.over.set();
        });
        Ok((started, input))
    }

    /// Starts a run that is a thread of this program, not a program: an agent at a Gateway
    /// (`openclaw_chat.rs`), which speaks the Agent Client Protocol to the window as a program
    /// would. It has a log, an owner, a stop and an end like any run; the body gets the lines the
    /// window sends, and says its own with [`ThreadRun::say`], and when it returns the run is over.
    /// `program` is what the log names, in place of a program.
    pub fn start_thread(
        &self,
        owner: &str,
        log_folder: &Path,
        info: &RunInfo,
        program: &str,
        send: impl Fn(RunMessage) + Send + Sync + 'static,
        body: impl FnOnce(Receiver<String>, &ThreadRun) + Send + 'static,
    ) -> Result<(Started, Input), String> {
        if self.closing.load(Ordering::SeqCst) {
            return Err(QUITTING.to_owned());
        }
        let log = RunLog::create(log_folder, &info.agent, SystemTime::now()).map_err(|error| {
            format!("Couldn't start a log in {}: {error}", log_folder.display())
        })?;
        log.started(info, program, &[], None);
        let log = Arc::new(log);
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let run = Arc::new(Run {
            owner: owner.to_owned(),
            group: None,
            stopping: AtomicBool::new(false),
            over: Over::default(),
        });
        self.running().insert(id, Arc::clone(&run));
        // `stop_all` says it's closing before it looks, so it can't miss this and this not see that.
        if self.closing.load(Ordering::SeqCst) {
            run.stopping.store(true, Ordering::SeqCst);
        }
        let started = Started {
            id,
            log_path: log.path().to_string_lossy().into_owned(),
        };
        let (lines_in, lines) = mpsc::channel::<String>();
        let send: Arc<dyn Fn(RunMessage) + Send + Sync> = Arc::new(send);
        let input = Input {
            way: Way::Thread(Mutex::new(lines_in)),
            log: Arc::clone(&log),
            // A thread's lines go nowhere once it has returned, which the channel says.
            ended: Arc::new(AtomicBool::new(false)),
        };
        let ours = ThreadRun {
            log: Arc::clone(&log),
            send: Arc::clone(&send),
            run: Arc::clone(&run),
        };
        let running = Arc::clone(&self.running);
        thread::spawn(move || {
            body(lines, &ours);
            let stopped = run.stopping.load(Ordering::SeqCst);
            log.ended(RunEnd {
                code: Some(0),
                signal: None,
                stopped,
            });
            send(RunMessage::Ended {
                code: Some(0),
                stderr: String::new(),
            });
            running
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&id);
            run.over.set();
        });
        Ok((started, input))
    }

    /// Stops a run of the window `owner`, and returns at once. A run that has ended is stopped.
    pub fn stop(&self, owner: &str, id: u32) -> Result<(), String> {
        let Some(run) = self.running().get(&id).cloned() else {
            return Ok(());
        };
        if run.owner != owner {
            return Err("That run belongs to another window.".to_owned());
        }
        run.stop(self.grace);
        Ok(())
    }

    /// Stops the runs of a window that has closed, and returns at once.
    pub fn stop_owned_by(&self, owner: &str) {
        for run in self.running().values().filter(|run| run.owner == owner) {
            run.stop(self.grace);
        }
    }

    /// Stops every run and waits for them to end, for when the app quits.
    pub fn stop_all(&self) {
        self.closing.store(true, Ordering::SeqCst);
        let runs: Vec<_> = self.running().values().cloned().collect();
        for run in &runs {
            run.stop(self.grace);
        }
        // By then SIGKILL has gone out, and nothing can survive that but what has left the group.
        let patience = self.grace * 2 + LEFTOVER_GRACE * 4;
        let deadline = Instant::now() + patience;
        for run in &runs {
            run.over
                .wait(deadline.saturating_duration_since(Instant::now()));
        }
    }
}

/// The way in to a run started with its stdin open. What goes in goes in its log too, and dropping
/// this closes the program's stdin.
pub struct Input {
    way: Way,
    log: Arc<RunLog>,
    /// The program has ended: a line for it is an error, whoever else still holds its stdin's pipe
    /// (a program started at the same moment can inherit it before it is marked close-on-exec).
    ended: Arc<AtomicBool>,
}

/// Where a line goes: a program's stdin, or the thread that is the run.
enum Way {
    Stdin(Mutex<ChildStdin>),
    Thread(Mutex<mpsc::Sender<String>>),
}

impl Input {
    /// Writes a line to the program, and to its log.
    pub fn send(&self, line: &str) -> Result<(), String> {
        if self.ended.load(Ordering::SeqCst) {
            return Err("That agent has stopped.".to_owned());
        }
        match &self.way {
            Way::Stdin(stdin) => {
                let mut stdin = stdin.lock().unwrap_or_else(PoisonError::into_inner);
                stdin
                    .write_all(line.as_bytes())
                    .and_then(|()| stdin.write_all(b"\n"))
                    .and_then(|()| stdin.flush())
                    .map_err(|error| format!("Couldn't write to the program: {error}"))?;
            }
            Way::Thread(lines) => lines
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .send(line.to_owned())
                .map_err(|_| "That agent has stopped.".to_owned())?,
        }
        self.log.stdin(line);
        Ok(())
    }
}

/// What the thread of a run that is no program holds: a way to say something to the window, and
/// whether someone has stopped it. (The lines the window sends come apart from it, so that this can
/// be shared with the threads a run starts.)
pub struct ThreadRun {
    log: Arc<RunLog>,
    send: Arc<dyn Fn(RunMessage) + Send + Sync>,
    run: Arc<Run>,
}

impl ThreadRun {
    /// A line to the window, and to the log.
    pub fn say(&self, line: String) {
        self.log.stdout(&line);
        (self.send)(RunMessage::Line { line });
    }

    pub fn stopped(&self) -> bool {
        self.run.stopping.load(Ordering::SeqCst)
    }
}

/// When a program has ended, sends what it left behind in its group on its way, and then waits for
/// its pipes to close, which ends the threads reading them. The pipes closing says nothing about
/// the group: a member can let go of them and ignore SIGTERM, so it's the group that decides.
fn remove_what_is_left(group: i32, readers: &Receiver<()>) {
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        if group_is_alive(group) {
            signal_group(group, signal);
            wait_for_group_to_empty(group, LEFTOVER_GRACE);
        }
    }
    // Something that has left the group can hold the pipes forever. The readers send nothing, so
    // this ends as soon as they have all gone.
    let _ = readers.recv_timeout(LEFTOVER_GRACE);
}

/// What the threads following a program share.
struct Following {
    log: Arc<RunLog>,
    send: Arc<dyn Fn(RunMessage) + Send + Sync>,
    /// The end has gone out, and a later line, from something that got away, goes nowhere.
    finished: Arc<AtomicBool>,
    stderr: Arc<Mutex<VecDeque<u8>>>,
}

impl Following {
    fn read_stdout(&self, stdout: impl Read + Send + 'static, ended: mpsc::Sender<()>) {
        let (log, send, finished) = (
            Arc::clone(&self.log),
            Arc::clone(&self.send),
            Arc::clone(&self.finished),
        );
        thread::spawn(move || {
            let _ended = ended;
            for_each_line(stdout, |line| {
                if !finished.load(Ordering::SeqCst) {
                    log.stdout(&line);
                    send(RunMessage::Line { line });
                }
            });
        });
    }

    fn read_stderr(&self, stderr: impl Read + Send + 'static, ended: mpsc::Sender<()>) {
        let (log, kept, finished) = (
            Arc::clone(&self.log),
            Arc::clone(&self.stderr),
            Arc::clone(&self.finished),
        );
        thread::spawn(move || {
            let _ended = ended;
            for_each_line(stderr, |line| {
                if finished.load(Ordering::SeqCst) {
                    return;
                }
                log.stderr(&line);
                let mut kept = kept.lock().unwrap_or_else(PoisonError::into_inner);
                kept.extend(line.as_bytes());
                kept.push_back(b'\n');
                let over = kept.len().saturating_sub(STDERR_KEPT);
                kept.drain(..over);
            });
        });
    }

    /// Writes the end of the log and tells the window, last of all.
    fn finish(&self, status: Option<ExitStatus>, stopped: bool) {
        self.finished.store(true, Ordering::SeqCst);
        let code = status.and_then(|status| status.code());
        self.log.ended(RunEnd {
            code,
            signal: status.and_then(|status| status.signal()),
            stopped,
        });
        let stderr = {
            let mut kept = self.stderr.lock().unwrap_or_else(PoisonError::into_inner);
            let bytes: Vec<u8> = kept.drain(..).collect();
            String::from_utf8_lossy(&bytes).into_owned()
        };
        (self.send)(RunMessage::Ended { code, stderr });
    }
}

/// Calls `each` with every line of `reader`, however long, without its line ending. A last line
/// with no ending counts, and bytes that aren't UTF-8 don't end the stream.
pub(super) fn for_each_line(reader: impl Read, mut each: impl FnMut(String)) {
    let mut reader = BufReader::new(reader);
    let mut bytes = Vec::new();
    loop {
        bytes.clear();
        match reader.read_until(b'\n', &mut bytes) {
            Ok(0) | Err(_) => return,
            Ok(_) => {
                if bytes.last() == Some(&b'\n') {
                    bytes.pop();
                    if bytes.last() == Some(&b'\r') {
                        bytes.pop();
                    }
                }
                each(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::mpsc::{self, Receiver};
    use std::time::Instant;

    use super::*;
    use crate::agents::test_support::TempFolder;

    const WAIT: Duration = Duration::from_secs(20);

    /// Every signal `signal_group` has sent, to which group, in order: what a stop sends doesn't
    /// depend on how fast the program gets to run its traps.
    pub(super) static SENT: Mutex<Vec<(i32, i32)>> = Mutex::new(Vec::new());

    /// A program for tests: `/bin/sh` with a script, so nothing has to run a file just written.
    /// `$1` in the script is `arg`.
    fn script(body: &str, arg: &str) -> Spec {
        Spec {
            program: "/bin/sh".to_owned(),
            args: vec![
                "-c".to_owned(),
                body.to_owned(),
                "sh".to_owned(),
                arg.to_owned(),
            ],
            cwd: None,
            log: RunInfo {
                agent: "claude".to_owned(),
                thread: "c1".to_owned(),
                document: None,
                version: None,
            },
        }
    }

    fn plain_environment() -> Vec<(OsString, OsString)> {
        vec![(OsString::from("PATH"), OsString::from("/usr/bin:/bin"))]
    }

    fn start(runs: &Runs, folder: &Path, spec: &Spec) -> (Started, Receiver<RunMessage>) {
        start_as(runs, "main", folder, spec, &plain_environment())
    }

    fn start_as(
        runs: &Runs,
        owner: &str,
        folder: &Path,
        spec: &Spec,
        environment: &[(OsString, OsString)],
    ) -> (Started, Receiver<RunMessage>) {
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let started = runs
            .start(owner, folder, spec, environment, move |message| {
                let _ = sender.lock().unwrap().send(message);
            })
            .unwrap();
        (started, receiver)
    }

    /// Every message up to and including the end.
    fn to_the_end(receiver: &Receiver<RunMessage>) -> Vec<RunMessage> {
        let mut messages = Vec::new();
        loop {
            let message = receiver.recv_timeout(WAIT).expect("the run to end");
            let last = matches!(message, RunMessage::Ended { .. });
            messages.push(message);
            if last {
                return messages;
            }
        }
    }

    fn lines(messages: &[RunMessage]) -> Vec<String> {
        messages
            .iter()
            .filter_map(|message| match message {
                RunMessage::Line { line } => Some(line.clone()),
                RunMessage::Ended { .. } => None,
            })
            .collect()
    }

    fn next_line(receiver: &Receiver<RunMessage>) -> String {
        match receiver.recv_timeout(WAIT).expect("a line") {
            RunMessage::Line { line } => line,
            ended => panic!("expected a line, got {ended:?}"),
        }
    }

    /// Starts `sleep` in place of the shell: the shell says its pid
    /// and then `exec`s, so the stop that follows reaches one process, never a shell on its way to
    /// the program, which a stop that lands in between would find waiting for a child.
    fn start_sleeping(runs: &Runs, folder: &Path) -> (Started, Receiver<RunMessage>) {
        start(runs, folder, &script("echo $$; exec sleep 300", ""))
    }

    /// Waits until what `start_sleeping` started is `sleep`.
    fn wait_until_sleeping(receiver: &Receiver<RunMessage>) {
        let pid = next_line(receiver);
        let deadline = Instant::now() + WAIT;
        loop {
            let named = Command::new("ps")
                .args(["-o", "comm=", "-p", &pid])
                .output()
                .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned())
                .unwrap_or_default();
            if named.ends_with("sleep") {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "the shell never became sleep: {named:?}"
            );
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn is_alive(pid: i32) -> bool {
        // SAFETY: signal 0 only asks whether the process exists.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[test]
    fn a_program_starts_with_stdin_closed() {
        let folder = TempFolder::new("run-stdin");
        let runs = Runs::default();
        let spec = script(
            "if read line; then echo \"read: $line\"; else echo nothing; fi",
            "",
        );
        let (_, receiver) = start(&runs, folder.path(), &spec);
        assert_eq!(lines(&to_the_end(&receiver)), ["nothing"]);
    }

    #[test]
    fn a_run_with_input_hears_each_line_and_logs_it() {
        let folder = TempFolder::new("run-input");
        let runs = Runs::default();
        let spec = script(
            "while read line; do echo \"got $line\"; done; echo done",
            "",
        );
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let (started, input) = runs
            .start_with_input(
                "main",
                folder.path(),
                &spec,
                &plain_environment(),
                move |message| {
                    let _ = sender.lock().unwrap().send(message);
                },
            )
            .unwrap();
        input
            .send(r#"{"jsonrpc":"2.0","id":0,"method":"initialize"}"#)
            .unwrap();
        assert_eq!(
            next_line(&receiver),
            r#"got {"jsonrpc":"2.0","id":0,"method":"initialize"}"#
        );
        input.send("second").unwrap();
        assert_eq!(next_line(&receiver), "got second");
        // Letting go of the input ends the program's stdin.
        drop(input);
        assert_eq!(lines(&to_the_end(&receiver)), ["done"]);

        let log = fs::read_to_string(&started.log_path).unwrap();
        let sent: Vec<serde_json::Value> = log
            .lines()
            .map(|line| serde_json::from_str::<serde_json::Value>(line).unwrap())
            .filter(|entry| entry["redlines"] == "stdin")
            .collect();
        assert_eq!(sent.len(), 2, "{log}");
        assert_eq!(sent[0]["message"]["method"], "initialize");
        assert_eq!(sent[1]["text"], "second");
    }

    #[test]
    fn input_to_a_run_that_has_ended_is_an_error() {
        let folder = TempFolder::new("run-input-ended");
        let runs = Runs::default();
        let spec = script("exit 0", "");
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        let (_, input) = runs
            .start_with_input(
                "main",
                folder.path(),
                &spec,
                &plain_environment(),
                move |message| {
                    let _ = sender.lock().unwrap().send(message);
                },
            )
            .unwrap();
        to_the_end(&receiver);
        assert!(input.send("too late").is_err());
    }

    #[test]
    fn it_runs_in_the_folder_it_was_given() {
        let folder = TempFolder::new("run-cwd");
        let runs = Runs::default();
        let spec = Spec {
            cwd: Some(folder.path().to_str().unwrap().to_owned()),
            ..script("pwd -P", "")
        };
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let real = fs::canonicalize(folder.path()).unwrap();
        assert_eq!(
            lines(&to_the_end(&receiver)),
            [real.to_str().unwrap().to_owned()]
        );
    }

    #[test]
    fn it_runs_in_its_own_process_group() {
        let folder = TempFolder::new("run-group");
        let runs = Runs::default();
        let spec = script("ps -o pgid= -p $$; echo $$", "");
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let lines = lines(&to_the_end(&receiver));
        assert_eq!(lines[0].trim(), lines[1].trim());
    }

    #[test]
    fn lines_arrive_as_written_and_a_very_long_line_is_not_cut() {
        let folder = TempFolder::new("run-lines");
        let runs = Runs::default();
        // 2 MiB in one line, an empty line, bytes that aren't UTF-8, and a last line with no end.
        let spec = script(
            "echo first; head -c 2097152 /dev/zero | tr '\\0' x; echo; echo; \
             printf '\\377 not utf-8\\n'; printf '  spaces kept  \\n'; printf 'the last'",
            "",
        );
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let lines = lines(&to_the_end(&receiver));
        assert_eq!(lines.len(), 6, "{}", lines.len());
        assert_eq!(lines[0], "first");
        assert_eq!(lines[1].len(), 2_097_152);
        assert!(lines[1].bytes().all(|byte| byte == b'x'));
        assert_eq!(lines[2], "");
        assert!(lines[3].ends_with(" not utf-8"));
        assert_eq!(lines[4], "  spaces kept  ");
        assert_eq!(lines[5], "the last");
    }

    #[test]
    fn the_end_gives_the_code_and_the_end_of_stderr() {
        let folder = TempFolder::new("run-end");
        let runs = Runs::default();
        // Far more stderr than a pipe holds, and it can't block the program.
        let spec = script(
            "i=0; while [ $i -lt 4000 ]; do echo \"noise $i and some more words to fill it\" >&2; \
             i=$((i+1)); done; echo 'the last words' >&2; exit 3",
            "",
        );
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let messages = to_the_end(&receiver);
        let Some(RunMessage::Ended { code, stderr }) = messages.last() else {
            panic!("no end");
        };
        assert_eq!(*code, Some(3));
        assert!(stderr.ends_with("the last words\n"), "{stderr}");
        assert!(stderr.len() <= 8192, "{}", stderr.len());
    }

    #[test]
    fn a_program_that_cant_start_is_an_error_with_a_log() {
        let folder = TempFolder::new("run-missing");
        let runs = Runs::default();
        let spec = Spec {
            program: folder.path().join("missing").to_str().unwrap().to_owned(),
            ..script("", "")
        };
        let result = runs.start("main", folder.path(), &spec, &plain_environment(), |_| {});
        assert!(result.is_err());
        let logs = fs::read_dir(folder.path()).unwrap().count();
        assert_eq!(logs, 1);
    }

    #[test]
    fn stop_sends_sigint_then_kills_the_group() {
        let folder = TempFolder::new("run-stop");
        let runs = Runs::with_grace(Duration::from_millis(300));
        let marks = folder.path().join("marks");
        // It traps INT and TERM and carries on, and so does the child it started: only KILL works.
        let spec = script(
            "trap 'echo INT >> \"$1\"' INT; trap 'echo TERM >> \"$1\"' TERM; \
             (trap '' INT TERM; sleep 300) & echo $$; echo $!; \
             while :; do sleep 0.05; done",
            marks.to_str().unwrap(),
        );
        let (started, receiver) = start(&runs, folder.path(), &spec);
        let group: i32 = next_line(&receiver).parse().unwrap();
        let child: i32 = next_line(&receiver).parse().unwrap();
        assert!(is_alive(child));

        runs.stop("main", started.id).unwrap();
        let messages = to_the_end(&receiver);

        let Some(RunMessage::Ended { code, .. }) = messages.last() else {
            panic!("no end");
        };
        assert_eq!(*code, None, "killed by a signal");
        // What the stop sent the group, in order (#1469). The traps' lines in `marks` showed it only
        // as fast as the shell got to run them, which under load was after the next signal.
        let sent: Vec<i32> = SENT
            .lock()
            .unwrap()
            .iter()
            .filter(|(to, _)| *to == group)
            .map(|(_, signal)| *signal)
            .collect();
        assert_eq!(sent[..3], [libc::SIGINT, libc::SIGTERM, libc::SIGKILL]);
        // SIGKILL is sent, not waited for: the child goes a moment later, under load later still.
        assert_gone(child);
        // SAFETY: signal 0 only asks whether the group has anyone in it.
        assert_ne!(unsafe { libc::kill(-group, 0) }, 0, "the group is gone");
    }

    #[test]
    fn sigint_is_enough_for_a_program_that_listens() {
        let folder = TempFolder::new("run-int");
        let runs = Runs::default();
        let marks = folder.path().join("marks");
        let spec = script(
            "trap 'echo INT >> \"$1\"; exit 7' INT; trap 'echo TERM >> \"$1\"' TERM; echo up; \
             while :; do sleep 0.05; done",
            marks.to_str().unwrap(),
        );
        let (started, receiver) = start(&runs, folder.path(), &spec);
        assert_eq!(next_line(&receiver), "up");
        let began = Instant::now();
        runs.stop("main", started.id).unwrap();
        let messages = to_the_end(&receiver);
        let Some(RunMessage::Ended { code, .. }) = messages.last() else {
            panic!("no end");
        };
        assert_eq!(*code, Some(7));
        assert!(began.elapsed() < STOP_GRACE, "no wait for the next signal");
        assert_eq!(fs::read_to_string(&marks).unwrap(), "INT\n");
    }

    #[test]
    fn the_grace_between_signals_is_three_seconds() {
        assert_eq!(STOP_GRACE, Duration::from_secs(3));
    }

    #[test]
    fn stopping_a_run_that_ended_is_nothing() {
        let folder = TempFolder::new("run-stopped");
        let runs = Runs::default();
        let (started, receiver) = start(&runs, folder.path(), &script("exit 0", ""));
        to_the_end(&receiver);
        assert!(runs.stop("main", started.id).is_ok());
        assert!(runs.stop("main", 999_999).is_ok());
    }

    #[test]
    fn what_a_program_leaves_behind_goes_when_it_ends() {
        let folder = TempFolder::new("run-leftover");
        let runs = Runs::default();
        // The child holds the stdout pipe open, so without this the run would never seem to end.
        let spec = script("(trap '' TERM; sleep 300) & echo $!; exit 0", "");
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let child: i32 = next_line(&receiver).parse().unwrap();
        to_the_end(&receiver);
        assert_gone(child);
    }

    #[test]
    fn a_program_that_got_away_cant_hold_the_end_back() {
        let folder = TempFolder::new("run-escaped");
        let runs = Runs::default();
        // In a group of its own (job control) the signals don't reach it, and it keeps the pipes open.
        let spec = script("set -m; sleep 5 & echo $!; set +m; exit 0", "");
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let child: i32 = next_line(&receiver).parse().unwrap();
        let began = Instant::now();
        let messages = to_the_end(&receiver);
        assert!(began.elapsed() < Duration::from_secs(4));
        assert!(matches!(messages.last(), Some(RunMessage::Ended { .. })));
        // SAFETY: killing the test's own leftover child.
        unsafe { libc::kill(child, libc::SIGKILL) };
    }

    /// A child that has let go of the pipes and ignores everything it can: `$!` is its id.
    const STUBBORN_CHILD: &str =
        "(trap '' INT TERM; exec sleep 120) </dev/null >/dev/null 2>&1 & echo $!; ";

    /// Waits for a process to be really gone: one that was killed may stay a moment to be collected.
    fn assert_gone(pid: i32) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while is_alive(pid) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!is_alive(pid), "{pid} is still there");
    }

    #[test]
    fn stop_reaches_a_child_that_let_go_of_the_pipes_and_ignores_sigterm() {
        let folder = TempFolder::new("run-survivor-stop");
        let runs = Runs::default();
        let spec = script(&format!("{STUBBORN_CHILD}sleep 120"), "");
        let (started, receiver) = start(&runs, folder.path(), &spec);
        let child: i32 = next_line(&receiver).parse().unwrap();
        assert!(is_alive(child));
        runs.stop("main", started.id).unwrap();
        to_the_end(&receiver);
        assert_gone(child);
    }

    #[test]
    fn the_end_of_a_run_reaches_a_child_that_let_go_of_the_pipes_and_ignores_sigterm() {
        let folder = TempFolder::new("run-survivor-end");
        let runs = Runs::default();
        let spec = script(&format!("{STUBBORN_CHILD}exit 0"), "");
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let child: i32 = next_line(&receiver).parse().unwrap();
        let messages = to_the_end(&receiver);
        assert!(matches!(
            messages.last(),
            Some(RunMessage::Ended { code: Some(0), .. })
        ));
        assert_gone(child);
    }

    #[test]
    fn stop_all_reaches_a_child_that_let_go_of_the_pipes_and_ignores_sigterm() {
        let folder = TempFolder::new("run-survivor-all");
        let runs = Runs::default();
        let spec = script(&format!("{STUBBORN_CHILD}sleep 120"), "");
        let (_, receiver) = start(&runs, folder.path(), &spec);
        let child: i32 = next_line(&receiver).parse().unwrap();
        runs.stop_all();
        assert_gone(child);
    }

    #[test]
    fn nothing_starts_once_the_app_is_quitting() {
        let folder = TempFolder::new("run-quitting");
        let runs = Runs::default();
        runs.stop_all();
        let spec = script("echo should not run", "");
        let refused = runs.start("main", folder.path(), &spec, &plain_environment(), |_| {});
        assert!(refused.is_err());
        assert_eq!(
            fs::read_dir(folder.path()).unwrap().count(),
            0,
            "not even a log"
        );
    }

    #[test]
    fn stop_all_stops_every_run_and_waits() {
        let folder = TempFolder::new("run-all");
        let runs = Runs::with_grace(Duration::from_millis(200));
        let stubborn = script("trap '' INT; echo up; while :; do sleep 0.05; done", "");
        let plain = script("echo up; sleep 300", "");
        let (_, first) = start_as(
            &runs,
            "main",
            folder.path(),
            &stubborn,
            &plain_environment(),
        );
        let (_, second) = start_as(&runs, "doc-2", folder.path(), &plain, &plain_environment());
        assert_eq!(next_line(&first), "up");
        assert_eq!(next_line(&second), "up");

        runs.stop_all();

        assert!(runs.running.lock().unwrap().is_empty());
        assert!(matches!(
            to_the_end(&first).last(),
            Some(RunMessage::Ended { .. })
        ));
        assert!(matches!(
            to_the_end(&second).last(),
            Some(RunMessage::Ended { .. })
        ));
    }

    #[test]
    fn closing_a_window_stops_its_runs_and_no_others() {
        let folder = TempFolder::new("run-window");
        let runs = Runs::default();
        let long = script("echo up; sleep 300", "");
        let (_, mine) = start_as(&runs, "doc-2", folder.path(), &long, &plain_environment());
        let (other, others) = start_as(&runs, "main", folder.path(), &long, &plain_environment());
        assert_eq!(next_line(&mine), "up");
        assert_eq!(next_line(&others), "up");

        runs.stop_owned_by("doc-2");

        to_the_end(&mine);
        assert!(others.try_recv().is_err(), "the other window's run goes on");
        runs.stop("main", other.id).unwrap();
        to_the_end(&others);
    }

    #[test]
    fn one_run_cant_read_anothers_id() {
        let folder = TempFolder::new("run-ids");
        let runs = Runs::default();
        // Each program prints its environment, so what it could know of a run is in its lines.
        let spec = script("env; echo up; sleep 300", "");
        let (first, first_lines) =
            start_as(&runs, "main", folder.path(), &spec, &plain_environment());
        let (second, second_lines) =
            start_as(&runs, "doc-2", folder.path(), &spec, &plain_environment());
        assert_ne!(first.id, second.id);
        assert_ne!(first.log_path, second.log_path);

        // Nothing tells a program its own id, let alone another's.
        for lines in [&first_lines, &second_lines] {
            loop {
                let line = next_line(lines);
                if line == "up" {
                    break;
                }
                assert!(!line.contains("REDLINES"), "{line}");
            }
        }

        // One window can't stop another's run, by a guess at its id or at all.
        assert!(runs.stop("doc-2", first.id).is_err());
        assert!(runs.stop("main", second.id).is_err());
        assert!(first_lines.try_recv().is_err(), "it goes on");
        assert!(second_lines.try_recv().is_err(), "it goes on");

        // A run's messages reach only its own window, and each has its own log.
        runs.stop("main", first.id).unwrap();
        to_the_end(&first_lines);
        assert!(second_lines.try_recv().is_err());
        runs.stop("doc-2", second.id).unwrap();
        to_the_end(&second_lines);
        for log in [&first.log_path, &second.log_path] {
            let log = fs::read_to_string(log).unwrap();
            assert_eq!(log.matches("\"redlines\":\"end\"").count(), 1);
        }
    }

    #[test]
    fn log_has_the_start_lines_then_every_line_and_the_end() {
        let folder = TempFolder::new("run-log");
        let runs = Runs::default();
        let spec = Spec {
            cwd: Some(folder.path().to_str().unwrap().to_owned()),
            log: RunInfo {
                agent: "codex".to_owned(),
                thread: "c9".to_owned(),
                document: Some("/docs/plan.md".to_owned()),
                version: Some("0.166.0".to_owned()),
            },
            ..script(
                "echo '{\"type\":\"thread.started\"}'; echo 'plain words'; \
                 echo 'a warning' >&2; echo '{\"type\":\"turn.completed\"}'; exit 2",
                "",
            )
        };
        let (started, receiver) = start(&runs, folder.path(), &spec);
        to_the_end(&receiver);

        let log = fs::read_to_string(&started.log_path).unwrap();
        let lines: Vec<&str> = log.lines().collect();
        let parsed: Vec<serde_json::Value> = lines
            .iter()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let first = &parsed[0];
        assert_eq!(first["redlines"], "start");
        assert_eq!(first["agent"], "codex");
        assert_eq!(first["version"], "0.166.0");
        assert_eq!(first["thread"], "c9");
        assert_eq!(first["document"], "/docs/plan.md");
        assert_eq!(first["program"], "/bin/sh");
        assert_eq!(first["args"][0], "-c");
        assert_eq!(first["folder"], folder.path().to_str().unwrap());

        assert!(lines.contains(&"{\"type\":\"thread.started\"}"));
        assert!(lines.contains(&"{\"type\":\"turn.completed\"}"));
        let position = |wanted: &str| lines.iter().position(|line| *line == wanted).unwrap();
        assert!(
            position("{\"type\":\"thread.started\"}") < position("{\"type\":\"turn.completed\"}")
        );
        assert!(log.contains("plain words"));
        assert!(log.contains("a warning"));

        let last = parsed.last().unwrap();
        assert_eq!(last["redlines"], "end");
        assert_eq!(last["code"], 2);
        assert_eq!(last["stopped"], false);
    }

    #[test]
    fn the_logs_end_says_a_run_was_stopped() {
        let folder = TempFolder::new("run-log-stop");
        let runs = Runs::default();
        let (started, receiver) = start_sleeping(&runs, folder.path());
        wait_until_sleeping(&receiver);
        runs.stop("main", started.id).unwrap();
        to_the_end(&receiver);
        let log = fs::read_to_string(&started.log_path).unwrap();
        let last: serde_json::Value = serde_json::from_str(log.lines().last().unwrap()).unwrap();
        assert_eq!(last["redlines"], "end");
        assert_eq!(last["stopped"], true);
        assert_eq!(last["code"], serde_json::Value::Null);
        // A stop sends SIGINT first, and a program that doesn't ignore it ends by it. On Ubuntu 26.04
        // this was seen ending by SIGTERM: a SIGINT ignored by the app is inherited (#929).
        assert_eq!(last["signal"].as_i64(), Some(i64::from(libc::SIGINT)));
    }

    #[test]
    fn a_stop_ends_a_run_by_sigint_though_the_app_ignores_sigint() {
        // An app started in the background ignores SIGINT, and a program inherits that (#929).
        let folder = TempFolder::new("run-ignored-sigint");
        let runs = Runs::default();
        let before = unsafe { libc::signal(libc::SIGINT, libc::SIG_IGN) };
        let (started, receiver) = start_sleeping(&runs, folder.path());
        unsafe { libc::signal(libc::SIGINT, before) };
        wait_until_sleeping(&receiver);
        runs.stop("main", started.id).unwrap();
        to_the_end(&receiver);
        let log = fs::read_to_string(&started.log_path).unwrap();
        let last: serde_json::Value = serde_json::from_str(log.lines().last().unwrap()).unwrap();
        assert_eq!(last["signal"].as_i64(), Some(i64::from(libc::SIGINT)));
    }

    #[test]
    fn log_records_flags_but_never_the_environment() {
        let folder = TempFolder::new("run-secret");
        let runs = Runs::default();
        let mut spec = script("exit 0", "");
        spec.args.push("--strict-mcp-config".to_owned());
        let mut environment = plain_environment();
        environment.push((
            OsString::from("ANTHROPIC_API_KEY"),
            OsString::from("sk-the-secret-value"),
        ));
        environment.push((OsString::from("MY_TOKEN"), OsString::from("another-secret")));
        let (started, receiver) = start_as(&runs, "main", folder.path(), &spec, &environment);
        to_the_end(&receiver);
        let log = fs::read_to_string(&started.log_path).unwrap();
        assert!(log.contains("--strict-mcp-config"));
        assert!(!log.contains("the-secret-value"));
        assert!(!log.contains("another-secret"));
        assert!(!log.contains("ANTHROPIC_API_KEY"));
        assert!(!log.contains("MY_TOKEN"));
    }

    fn variables(names: &[&str]) -> Vec<(OsString, OsString)> {
        names
            .iter()
            .map(|name| (OsString::from(name), OsString::from("1")))
            .collect()
    }

    fn printed_names(lines: &[String]) -> Vec<String> {
        lines
            .iter()
            .filter_map(|line| line.split_once('=').map(|(name, _)| name.to_owned()))
            .collect()
    }

    #[test]
    fn started_inside_claude_code_it_drops_claude_code_s_environment() {
        let folder = TempFolder::new("run-env");
        let runs = Runs::default();
        let inside = variables(&[
            "CLAUDECODE",
            "CLAUDE_CODE_SIMPLE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_CODE_OAUTH_SCOPES",
            "CLAUDE_AGENT_SDK_VERSION",
            "ANTHROPIC_BASE_URL",
            "ANTHROPIC_API_KEY",
            "CLAUDE_CONFIG_DIR",
            "HOME",
            "PATH",
        ]);
        let spec = Spec {
            program: "/usr/bin/env".to_owned(),
            args: vec![],
            ..script("", "")
        };

        let (_, receiver) = start_as(
            &runs,
            "main",
            folder.path(),
            &spec,
            &clean_environment(inside.clone()),
        );
        let printed = lines(&to_the_end(&receiver));
        let names = printed_names(&printed);
        for gone in [
            "CLAUDECODE",
            "CLAUDE_CODE_SIMPLE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_CODE_OAUTH_SCOPES",
            "CLAUDE_AGENT_SDK_VERSION",
            "ANTHROPIC_BASE_URL",
        ] {
            assert!(!names.iter().any(|name| name == gone), "{gone} reached it");
        }
        for kept in ["ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR", "HOME", "PATH"] {
            assert!(names.iter().any(|name| name == kept), "{kept} didn't");
        }

        // Without `CLAUDECODE`, nothing is removed: these belong to the person.
        let outside: Vec<_> = inside
            .into_iter()
            .filter(|(name, _)| name != "CLAUDECODE")
            .collect();
        assert_eq!(clean_environment(outside.clone()), outside);
    }

    fn exec(
        program: &str,
        args: &[String],
        environment: &[(OsString, OsString)],
        timeout: Duration,
    ) -> Result<ExecOutput, String> {
        Execs::default().run(program, args, environment, timeout)
    }

    #[test]
    fn exec_gives_the_code_and_stdout_with_stdin_closed() {
        let output = exec(
            "/bin/sh",
            &[
                "-c".to_owned(),
                "if read line; then echo read; else echo nothing; fi; echo err >&2; exit 4"
                    .to_owned(),
            ],
            &plain_environment(),
            WAIT,
        )
        .unwrap();
        assert_eq!(
            output,
            ExecOutput {
                code: Some(4),
                stdout: "nothing\n".to_owned()
            }
        );
    }

    #[test]
    fn exec_passes_only_the_environment_it_was_given() {
        let output = exec("/usr/bin/env", &[], &variables(&["ONLY_THIS"]), WAIT).unwrap();
        assert_eq!(output.stdout, "ONLY_THIS=1\n");
    }

    #[test]
    fn exec_kills_what_runs_too_long() {
        let began = Instant::now();
        let output = exec(
            "/bin/sh",
            &["-c".to_owned(), "echo up; sleep 300 & wait".to_owned()],
            &plain_environment(),
            Duration::from_millis(200),
        )
        .unwrap();
        assert!(began.elapsed() < Duration::from_secs(10));
        assert_eq!(output.code, None);
        assert_eq!(output.stdout, "up\n");
    }

    #[test]
    fn exec_keeps_what_was_printed_when_something_else_holds_the_pipe() {
        // In a group of its own (job control), it outlives the program with stdout still open.
        let began = Instant::now();
        let output = exec(
            "/bin/sh",
            &[
                "-c".to_owned(),
                "set -m; sleep 5 & echo $!; set +m; echo printed; exit 0".to_owned(),
            ],
            &plain_environment(),
            WAIT,
        )
        .unwrap();
        assert!(began.elapsed() < Duration::from_secs(4));
        assert_eq!(output.code, Some(0));
        let (pid, rest) = output.stdout.split_once('\n').unwrap();
        assert_eq!(rest, "printed\n");
        // SAFETY: killing the test's own leftover child.
        unsafe { libc::kill(pid.parse().unwrap(), libc::SIGKILL) };
    }

    #[test]
    fn programs_started_from_many_threads_at_once_all_run() {
        // Before #1336, a child started beside others now and then died of SIGKILL before it ran:
        // a run's and an exec's, started at once from threads, as the tests in parallel start them.
        let folder = Arc::new(TempFolder::new("run-at-once"));
        let runs = Arc::new(Runs::default());
        let at_once = Arc::new(std::sync::Barrier::new(32));
        let threads: Vec<_> = (0..32)
            .map(|i| {
                let (folder, runs, at_once) =
                    (Arc::clone(&folder), Arc::clone(&runs), Arc::clone(&at_once));
                thread::spawn(move || {
                    at_once.wait();
                    match i % 4 {
                        0 => {
                            let missing = exec("/no/such/program", &[], &plain_environment(), WAIT);
                            assert!(missing.is_err(), "{missing:?}");
                        }
                        1 => {
                            let script = format!("echo {i}; exit 3");
                            let args = ["-c".to_owned(), script];
                            let output =
                                exec("/bin/sh", &args, &plain_environment(), WAIT).unwrap();
                            assert_eq!((output.code, output.stdout), (Some(3), format!("{i}\n")));
                        }
                        _ => {
                            let spec = script(&format!("echo {i}"), "");
                            let (_, receiver) = start(&runs, folder.path(), &spec);
                            let messages = to_the_end(&receiver);
                            assert_eq!(lines(&messages), [i.to_string()]);
                            let Some(RunMessage::Ended { code, .. }) = messages.last() else {
                                panic!("no end");
                            };
                            assert_eq!(*code, Some(0));
                        }
                    }
                })
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
    }

    #[test]
    fn exec_of_a_program_that_isnt_there_is_an_error() {
        let result = exec("/no/such/program", &[], &plain_environment(), WAIT);
        assert!(result.is_err());
    }

    #[test]
    fn stopping_execs_kills_what_is_running_and_runs_nothing_more() {
        let execs = Arc::new(Execs::default());
        let (started, up) = mpsc::channel();
        let running = {
            let execs = Arc::clone(&execs);
            thread::spawn(move || {
                let _ = started.send(());
                execs.run(
                    "/bin/sh",
                    &["-c".to_owned(), "echo up; sleep 60".to_owned()],
                    &plain_environment(),
                    WAIT,
                )
            })
        };
        up.recv_timeout(WAIT).unwrap();
        let deadline = Instant::now() + WAIT;
        while execs.running().is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let began = Instant::now();
        execs.stop_all();
        let output = running.join().unwrap().unwrap();
        assert!(began.elapsed() < Duration::from_secs(5));
        assert_eq!(output.code, None);
        assert!(
            execs
                .run("/bin/sh", &[], &plain_environment(), WAIT)
                .is_err()
        );
    }

    #[test]
    fn what_the_window_reads_keeps_its_names() {
        // src/agent-host.ts reads these by name.
        assert_eq!(
            serde_json::to_value(RunMessage::Line {
                line: "x".to_owned()
            })
            .unwrap(),
            serde_json::json!({ "kind": "line", "line": "x" })
        );
        assert_eq!(
            serde_json::to_value(RunMessage::Ended {
                code: None,
                stderr: "e".to_owned()
            })
            .unwrap(),
            serde_json::json!({ "kind": "ended", "code": null, "stderr": "e" })
        );
        assert_eq!(
            serde_json::to_value(Started {
                id: 3,
                log_path: "/l".to_owned()
            })
            .unwrap(),
            serde_json::json!({ "id": 3, "log_path": "/l" })
        );
        assert_eq!(
            serde_json::to_value(ExecOutput {
                code: Some(0),
                stdout: "s".to_owned()
            })
            .unwrap(),
            serde_json::json!({ "code": 0, "stdout": "s" })
        );
    }

    #[test]
    fn the_window_sends_a_spec_by_name_and_extra_fields_dont_matter() {
        let spec: Spec = serde_json::from_value(serde_json::json!({
            "program": "/bin/claude",
            "args": ["-p"],
            "cwd": "/docs",
            "somethingNew": { "for": "the other side" },
            "log": { "agent": "claude", "thread": "c1", "document": "/docs/a.md", "version": "2" },
        }))
        .unwrap();
        assert_eq!(spec.program, "/bin/claude");
        assert_eq!(spec.args, ["-p"]);
        assert_eq!(spec.cwd.as_deref(), Some("/docs"));
        assert_eq!(spec.log.agent, "claude");
        assert_eq!(spec.log.thread, "c1");
        assert_eq!(spec.log.document.as_deref(), Some("/docs/a.md"));
        assert_eq!(spec.log.version.as_deref(), Some("2"));

        let spec: Spec = serde_json::from_value(serde_json::json!({
            "program": "/bin/claude",
            "args": [],
            "log": { "agent": "claude", "thread": "c1" },
        }))
        .unwrap();
        assert_eq!(spec.cwd, None);
        assert_eq!(spec.log.document, None);
    }
}
