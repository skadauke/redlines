//! Agents' own programs: finding them (`which.rs`), starting and stopping them (`process.rs`) and
//! logging every run (`log.rs`); updating them and signing them in, each with its own command, from
//! Preferences (`setup.rs`); installing the Redlines skill in the folder each reads skills from
//! (`skills.rs`); and the private line from a run back to the document (`relay.rs`).
//!
//! The window may start only an agent that `agent_which` found this session, and only as a provider
//! starts it (`allowed.rs`), or an Agent Client Protocol agent that the person added and allowed
//! in a native question (`acp.rs`), by its id, as exactly its line (`acp_runs.rs`), saying to it
//! only what `acp_gate.rs` lets through. Redlines never reads, stores or passes a credential: it
//! runs the agents' own programs, and their own status commands say whether they are signed in. An
//! update or a sign-in is a fixed line the app makes (`setup.rs`), for an agent the window names and
//! nothing more. Runs belong to the window that started them, and there may be any number of
//! windows.

mod acp;
mod acp_gate;
mod acp_runs;
mod allowed;
pub mod connections;
pub mod gateway;
mod latest;
mod log;
pub mod node;
mod openclaw_agent;
mod openclaw_chat;
mod openclaw_nodes;
mod openclaw_protocol;
mod openclaw_tools;
mod process;
mod question;
mod reach;
pub mod relay;
mod setup;
mod skills;
// What Start as a New Install sets aside (new_install.rs): the skills the app installed.
pub(crate) use skills::{Kind as SkillKind, is_ours_at as skill_is_ours};
#[cfg(test)]
pub(crate) use skills::copy_of as skill_copy;
pub mod tailscale;
pub mod tailscale_setup;
mod which;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime};

use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview};

pub use process::Runs;
pub use which::Programs;

use acp::{AcpAgent, AcpAgents, Found};
use acp_runs::AcpRuns;
use allowed::Agent;
use connections::{Change, Connections, NewConnection, Secret, View};
use log::RunInfo;
use openclaw_nodes::Nodes;
use process::{ExecOutput, RunMessage, Spec, Started};
use relay::Relays;
use setup::{Outcome, Setups};

/// What the windows hear when the list of ACP agents changes, to look for agents again.
pub(crate) const ACP_AGENTS_CHANGED: &str = "acp-agents-changed";

/// What the windows hear when an OpenClaw connection is added, changed or removed.
const OPENCLAW_CHANGED: &str = "openclaw-connections-changed";

/// Puts what the commands below use in the app's state, and clears out old logs.
pub fn set_up(app: &AppHandle) {
    app.manage(Programs::for_this_machine());
    app.manage(Runs::default());
    app.manage(Setups::default());
    app.manage(Relays::default());
    // With no folder of its own, the app has no list: nothing is added, and nothing runs.
    let list = app
        .path()
        .app_config_dir()
        .map(|folder| folder.join("acp-agents.json"))
        .unwrap_or_default();
    app.manage(AcpAgents::new(list));
    app.manage(AcpRuns::default());
    // The OpenClaw connections and what their Gateways gave (connections.rs). With no folder of the
    // app's own, nothing is kept.
    let root = app
        .path()
        .app_config_dir()
        .map(|folder| folder.join("openclaw"))
        .unwrap_or_default();
    app.manage(Connections::new(root));
    app.manage(Nodes::default());
    // A connection that was set up connects again when the app opens, and keeps trying by itself.
    let starting = app.clone();
    std::thread::spawn(move || {
        let computer = this_mac_name();
        let connections = starting.state::<Connections>();
        for view in connections.views() {
            if view.node_token {
                let _ = starting.state::<Nodes>().connect(
                    &starting,
                    &view.connection.handle,
                    None,
                    &computer,
                );
            }
        }
    });
    if let Ok(folder) = log_folder(app) {
        std::thread::spawn(move || log::delete_old_logs(&folder, SystemTime::now()));
    }
    // A sign-in script that Terminal never opened stays in its folder: it goes after a day.
    if let Ok(folder) = terminal_folder(app) {
        std::thread::spawn(move || setup::delete_old_terminal_scripts(&folder, SystemTime::now()));
    }
}

/// A window has closed: its runs stop, and their relays close. Preferences closing stops the
/// updates and sign-ins it asked for, which have nowhere left to report.
pub fn window_closed(app: &AppHandle, window: &str) {
    app.state::<Runs>().stop_owned_by(window);
    app.state::<Relays>().close_owned_by(window);
    if window == crate::windows::PREFERENCES_WINDOW {
        app.state::<Setups>().stop_running();
    }
}

/// The app is quitting: every status command is killed, and every run, update and sign-in stops,
/// which this waits for. Then every relay closes, which leaves no socket behind.
pub fn quitting(app: &AppHandle) {
    app.state::<Programs>().stop_execs();
    app.state::<Runs>().stop_all();
    app.state::<Setups>().stop_all();
    app.state::<Relays>().close_all();
    app.state::<Nodes>().stop_all();
}

/// Whether this machine has an agent's program: its path, or null. Only what this returns can run.
#[tauri::command(async)]
pub fn agent_which(app: AppHandle, program: String) -> Option<String> {
    app.state::<Programs>().which(&program)
}

/// Runs an agent's program to its end, for its version or sign-in status.
#[tauri::command(async)]
pub fn agent_exec(
    app: AppHandle,
    program: String,
    args: Vec<String>,
) -> Result<ExecOutput, String> {
    app.state::<Programs>().exec(&program, &args)
}

/// Starts an agent's program. Its lines and its end reach `on_line`, which is the calling window's.
#[tauri::command(async)]
pub fn agent_start(
    app: AppHandle,
    webview: Webview,
    spec: Spec,
    on_line: Channel<RunMessage>,
) -> Result<Started, String> {
    let owner = webview.label();
    app.state::<Programs>().may_start(
        &spec.program,
        &spec.args,
        &app.state::<Relays>().sockets_of(owner),
    )?;
    start_for_window(
        &app.state::<Programs>(),
        &app.state::<Runs>(),
        owner,
        &log_folder(&app)?,
        &spec,
        || app.get_webview_window(owner).is_some(),
        move |message| {
            // The window may be gone. The program is still drained, and its log still written.
            let _ = on_line.send(message);
        },
    )
}

/// Stops a run that the calling window started: SIGINT, then SIGTERM, then SIGKILL.
#[tauri::command]
pub fn agent_stop(app: AppHandle, webview: Webview, id: u32) -> Result<(), String> {
    app.state::<Runs>().stop(webview.label(), id)
}

/// The Agent Client Protocol agents the person added.
#[tauri::command(async)]
pub fn acp_agents(app: AppHandle) -> Vec<openclaw_agent::Listed> {
    let mut listed: Vec<openclaw_agent::Listed> = app
        .state::<AcpAgents>()
        .list()
        .into_iter()
        .map(|agent| openclaw_agent::Listed {
            agent,
            gateway: false,
        })
        .collect();
    // An OpenClaw connection that can chat is an agent too: it answers from its Gateway.
    let taken: Vec<String> = listed.iter().map(|one| one.agent.id.clone()).collect();
    listed.extend(
        openclaw_nodes::chat_agents(&app)
            .into_iter()
            .filter(|agent| !taken.contains(&agent.id))
            .map(|agent| openclaw_agent::Listed {
                agent,
                gateway: true,
            }),
    );
    listed
}

/// Adds an Agent Client Protocol agent, as a name and a command, or changes the one of that name,
/// once the person has allowed exactly the program and arguments it resolves to, in a question of
/// the system's (`question.rs`). Only Preferences is granted the command (`capabilities/`),
/// so that a document's page, which a document's contents could have turned, may not even ask.
/// Returns the list as it then is.
#[tauri::command(async)]
pub fn acp_agent_add(
    app: AppHandle,
    name: String,
    command: String,
) -> Result<Vec<AcpAgent>, String> {
    let list = app.state::<AcpAgents>().add(
        &name,
        &command,
        |word| app.state::<Programs>().find_program(word).map(Found::at),
        |asked| question::ask(&app, asked),
    )?;
    let _ = app.emit(ACP_AGENTS_CHANGED, ());
    Ok(list)
}

/// The OpenClaw connections, and for each a flag that says which secrets are kept. No secret is
/// ever returned.
#[tauri::command(async)]
pub fn openclaw_connections(app: AppHandle) -> Vec<View> {
    app.state::<Connections>().views()
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// Adds an OpenClaw connection, once the person has allowed it in a question of the system's. Only
/// Preferences is granted the command. Returns the list as it then is.
#[tauri::command(async)]
pub fn openclaw_connection_add(app: AppHandle, new: NewConnection) -> Result<Vec<View>, String> {
    let list = app
        .state::<Connections>()
        .add(new, now(), |asked| question::ask(&app, asked))?;
    let _ = app.emit(OPENCLAW_CHANGED, ());
    Ok(list)
}

/// Changes a connection's level or folders; giving it more asks the person.
#[tauri::command(async)]
pub fn openclaw_connection_change(
    app: AppHandle,
    handle: String,
    change: Change,
) -> Result<Vec<View>, String> {
    let list = app
        .state::<Connections>()
        .update(&handle, change, |asked| question::ask(&app, asked))?;
    let _ = app.emit(OPENCLAW_CHANGED, ());
    Ok(list)
}

/// Removes a connection and every secret it kept.
#[tauri::command(async)]
pub fn openclaw_connection_remove(app: AppHandle, handle: String) -> Result<Vec<View>, String> {
    app.state::<Nodes>().stop(&handle);
    let list = app.state::<Connections>().remove(&handle)?;
    let _ = app.emit(OPENCLAW_CHANGED, ());
    Ok(list)
}

/// Keeps a token the person typed, for a Gateway where they can't make a setup code: for the
/// connection's node and its operator both. It is a shared Gateway token, sent as `auth.token`;
/// what the Gateway gives this device in return is kept apart and sent as `auth.deviceToken`.
/// It is written to files only this user can read and never shown or returned.
#[tauri::command(async)]
pub fn openclaw_use_token(
    app: AppHandle,
    handle: String,
    token: String,
) -> Result<Vec<View>, String> {
    let secret = Secret::new(&token)?;
    let store = app.state::<Connections>();
    openclaw_nodes::keep_typed_token(&store, &handle, &secret)?;
    let _ = app.emit(OPENCLAW_CHANGED, ());
    Ok(store.views())
}

/// The name of this Mac as its owner knows it (System Settings › General › About), for what the
/// Gateway's owner sees in a request: "Redlines on Ada’s MacBook".
fn this_mac_name() -> String {
    Command::new("/usr/sbin/scutil")
        .args(["--get", "ComputerName"])
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .and_then(|name| openclaw_nodes::computer_name(&name).ok())
        .unwrap_or_else(|| "this Mac".to_owned())
}

/// This Mac's name, for the prompt the person sends their agent.
#[tauri::command(async)]
pub fn openclaw_this_mac() -> String {
    this_mac_name()
}

/// Connects an OpenClaw connection to its Gateway, with the setup code the person pasted (which goes
/// to the connection and is never kept) or else the token it kept. Only Preferences may ask.
#[tauri::command(async)]
pub fn openclaw_node_connect(
    app: AppHandle,
    handle: String,
    setup_code: Option<String>,
) -> Result<(), String> {
    let code = setup_code
        .as_deref()
        .filter(|code| !code.trim().is_empty())
        .map(Secret::new)
        .transpose()
        .map_err(|_| {
            "That doesn’t look like a setup code: it is one line with no spaces.".to_owned()
        })?;
    app.state::<Nodes>()
        .connect(&app, &handle, code, &this_mac_name())
}

/// Where a connection is: connecting, waiting for approval (with the code to compare), connected,
/// trying again, failed and why, or stopped. Nothing when none is running.
#[tauri::command(async)]
pub fn openclaw_node_status(app: AppHandle, handle: String) -> Option<node::Status> {
    app.state::<Nodes>().status(&handle)
}

/// Disconnects a connection, which stays in the list.
#[tauri::command(async)]
pub fn openclaw_node_stop(app: AppHandle, handle: String) {
    app.state::<Nodes>().stop(&handle);
}

/// Removes an Agent Client Protocol agent, once the person has said so in a question of the
/// system's. Only Preferences is granted the command (`capabilities/`),
/// so that a document's page, which a document's contents could have turned, may not even ask.
/// Returns the list as it then is.
#[tauri::command(async)]
pub fn acp_agent_remove(app: AppHandle, id: String) -> Result<Vec<AcpAgent>, String> {
    let list = app
        .state::<AcpAgents>()
        .remove(&id, |asked| question::ask(&app, asked))?;
    let _ = app.emit(ACP_AGENTS_CHANGED, ());
    Ok(list)
}

/// Starts an Agent Client Protocol agent the person added, by its id, for a session in `cwd`. The
/// program itself starts in an empty folder of the app's (`acp_runs.rs`). Its lines and its end
/// reach `on_line`, which is the calling window's, and `acp_send` is the way in.
#[tauri::command(async)]
pub fn acp_start(
    app: AppHandle,
    webview: Webview,
    agent: String,
    cwd: String,
    log: RunInfo,
    on_line: Channel<RunMessage>,
) -> Result<Started, String> {
    let owner = webview.label();
    let programs = app.state::<Programs>();
    let bundled = programs.bundled().ok_or_else(|| {
        "Redlines won't start an agent: it can't find its own program.".to_owned()
    })?;
    // An agent of the person's own list is a program; failing that, an OpenClaw connection that
    // can chat is a Gateway.
    if app.state::<AcpAgents>().get(&agent).is_none()
        && let Some((bridge, talk)) = openclaw_nodes::chat_for(&app, &agent)
    {
        return app.state::<AcpRuns>().start_gateway(
            &app.state::<Runs>(),
            owner,
            &log_folder(&app)?,
            &log,
            &cwd,
            bridge,
            bundled,
            talk,
            app.state::<Nodes>().tools(),
            || app.get_webview_window(owner).is_some(),
            move |message| {
                let _ = on_line.send(message);
            },
        );
    }
    let launch = acp_runs::spec_for(&app.state::<AcpAgents>(), &agent, &cwd, log)?;
    // The token file is looked at again: it may have been swapped since the agent was added.
    if launch.bridge.is_some()
        && let Some(problem) = acp::bridge_token_problem(&launch.spec.args)
    {
        return Err(problem);
    }
    let environment = for_bridge(
        programs.environment_for(Path::new(&launch.spec.program)),
        launch.bridge.is_some(),
    );
    app.state::<AcpRuns>().start(
        &app.state::<Runs>(),
        owner,
        &log_folder(&app)?,
        &std::env::temp_dir(),
        launch,
        &environment,
        bundled,
        || app.get_webview_window(owner).is_some(),
        move |message| {
            // The window may be gone. The program is still drained, and its log still written.
            let _ = on_line.send(message);
        },
    )
}

/// What OpenClaw's bridge is told for a clean stream, which its docs give for this: no banner and
/// no notes on its output, so that the last line of its error stream (the run's failure line) is
/// what failed and not a note. The held command can't carry environment variables, so the host
/// adds them, for a bridge and for nothing else.
fn for_bridge(
    mut environment: Vec<(std::ffi::OsString, std::ffi::OsString)>,
    bridge: bool,
) -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    if bridge {
        environment.push(("OPENCLAW_HIDE_BANNER".into(), "1".into()));
        environment.push(("OPENCLAW_SUPPRESS_NOTES".into(), "1".into()));
    }
    environment
}

/// Sends a JSON-RPC message to an Agent Client Protocol agent the calling window started, if
/// `acp_gate.rs` lets it through.
#[tauri::command(async)]
pub fn acp_send(app: AppHandle, webview: Webview, id: u32, line: String) -> Result<(), String> {
    let owner = webview.label();
    let relays = app.state::<Relays>();
    // A run names a relay no other run has claimed, and a run at a Gateway claims the one it names.
    let sockets = relays.sockets_for(owner, id);
    app.state::<AcpRuns>()
        .send(owner, id, &line, &sockets, &|socket| {
            relays.claim(owner, socket, id)
        })
}

/// How long an update may take: a package manager downloads the program.
const UPDATE_TIME: Duration = Duration::from_secs(20 * 60);

/// How long a login may wait for the person in their browser.
const SIGN_IN_TIME: Duration = Duration::from_secs(10 * 60);

/// The agent a window named, and the program `which` finds for it. A window names an agent and
/// nothing more: no program, no argument.
fn named_agent(programs: &Programs, name: &str) -> Result<(Agent, String), String> {
    let agent = Agent::named(name).ok_or_else(|| "Redlines doesn't know that agent.".to_owned())?;
    let program = programs
        .which(name)
        .ok_or_else(|| format!("Redlines can't find {} on this Mac.", agent.title()))?;
    Ok((agent, program))
}

/// What an agent may read at This folder and my home folder (`reach.rs`): the home folder and the
/// folders of it to grant. The page builds the agent's command line from it, and the app checks
/// that line against the same when the agent starts. Nothing where there is none to give.
#[tauri::command(async)]
pub fn agent_home_reach(app: AppHandle) -> Option<reach::HomeReach> {
    app.state::<Programs>().home_reach()
}

/// The protected folders among those an agent may read at This folder and my home folder (Desktop,
/// Documents, Downloads, iCloud Drive, cloud folders, volumes) that macOS isn't letting Redlines
/// read: each is listed from here, which is what makes macOS ask the person, once, for Redlines,
/// which the agents' reads are counted as. A window asks before a run, and Preferences when the
/// person picks that scope. Nothing is returned for a folder that is allowed.
#[tauri::command(async)]
pub fn agent_home_access(app: AppHandle) -> Vec<reach::Protected> {
    app.state::<Programs>().home_refused()
}

/// Updates an agent with its own updater, for the way it was installed, which its path says
/// (`setup.rs`): `brew upgrade` for a Homebrew install, `npm install -g` for a global npm install,
/// and its own `update` for any other. Waits for it to end. Only Preferences is granted the command
/// (`capabilities/`). Any runtime's handle, so that a test can call it as the window does.
#[tauri::command(async)]
pub fn agent_update<R: Runtime>(app: AppHandle<R>, agent: String) -> Result<Outcome, String> {
    let (agent, program) = named_agent(&app.state::<Programs>(), &agent)?;
    let programs = app.state::<Programs>();
    let line = setup::update_line_for(&programs, agent, &program)?;
    let environment = programs.environment_for(Path::new(&line.program));
    let mut outcome = app
        .state::<Setups>()
        .run(agent, &line, &environment, UPDATE_TIME)?;
    // What it printed goes to the agent logs, so that a failure can offer Show Log (#1889). A log
    // that can't be written changes nothing else.
    if !outcome.stopped {
        let end = log::RunEnd {
            code: outcome.code,
            signal: None,
            stopped: false,
        };
        outcome.logged = log_folder(&app)
            .and_then(|folder| {
                log::write_update_log(
                    &folder,
                    agent.name(),
                    &outcome.ran,
                    &outcome.printed,
                    end,
                    outcome.timed_out,
                )
                .map_err(|error| error.to_string())
            })
            .is_ok();
    }
    Ok(outcome)
}

/// The newest version of an agent's program, for Preferences' Update button: the version npm's
/// registry lists for its package (`latest.rs`), which is what its own updater installs; `fresh`
/// skips what was kept from an earlier look. Only
/// Preferences is granted the command (`capabilities/`).
#[tauri::command(async)]
pub fn agent_latest_version(agent: String, fresh: Option<bool>) -> Result<String, String> {
    let agent =
        Agent::named(&agent).ok_or_else(|| "Redlines doesn't know that agent.".to_owned())?;
    latest::latest_version(agent, fresh.unwrap_or(false))
}

/// Signs an agent in with its own login (`claude auth login`, `codex login`), which opens the
/// browser; waits for it to end. Redlines never sees what the login stores. Only Preferences is
/// granted the command (`capabilities/`).
#[tauri::command(async)]
pub fn agent_sign_in(app: AppHandle, agent: String) -> Result<Outcome, String> {
    let (agent, program) = named_agent(&app.state::<Programs>(), &agent)?;
    let line = setup::sign_in_line(agent, &program);
    let environment = app
        .state::<Programs>()
        .environment_for(Path::new(&line.program));
    app.state::<Setups>()
        .run(agent, &line, &environment, SIGN_IN_TIME)
}

/// Stops the update or sign-in under way for an agent: SIGINT, then SIGTERM, then SIGKILL, as
/// quitting does. It returns at once, and what was under way ends as stopped. Only Preferences is
/// granted the command (`capabilities/`). Any runtime's handle, as for `agent_update`.
#[tauri::command]
pub fn agent_setup_stop<R: Runtime>(app: AppHandle<R>, agent: String) -> Result<(), String> {
    let agent =
        Agent::named(&agent).ok_or_else(|| "Redlines doesn't know that agent.".to_owned())?;
    app.state::<Setups>().stop(agent);
    Ok(())
}

/// Where the sign-in's scripts for Terminal are written.
fn terminal_folder(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("terminal"))
}

/// Opens Terminal with an agent's own login command, for a login that needs a terminal. Only
/// Preferences is granted the command (`capabilities/`).
#[tauri::command(async)]
pub fn agent_terminal_sign_in(app: AppHandle, agent: String) -> Result<(), String> {
    terminal_sign_in(
        &app.state::<Programs>(),
        &agent,
        &terminal_folder(&app)?,
        setup::open_in_terminal,
    )
}

/// `agent_terminal_sign_in` with the folder its script goes in and what opens it in Terminal,
/// which a test gives in place of Terminal's.
fn terminal_sign_in(
    programs: &Programs,
    agent: &str,
    folder: &Path,
    open: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let (agent, program) = named_agent(programs, agent)?;
    let line = setup::sign_in_line(agent, &program);
    let script = setup::terminal_script(&line, agent.title());
    let path = setup::write_terminal_script(folder, agent, &script)
        .map_err(|error| format!("Couldn't make what Terminal runs: {error}"))?;
    open(&path).inspect_err(|_| {
        let _ = std::fs::remove_file(&path);
    })
}

/// Where an agent's copy of the Redlines skill is, and whether it is this app's, an older one, a
/// newer one, or something that isn't the skill's to replace (`skills.rs`). It only looks. Only
/// Preferences is granted the command (`capabilities/`).
#[tauri::command(async)]
pub fn skill_status(agent: String) -> Result<skills::Status, String> {
    let kind = skills::Kind::named(&agent)
        .ok_or_else(|| "Redlines doesn't know that agent.".to_owned())?;
    Ok(skills::status(kind, &skills::home()?))
}

/// Installs, or brings up to date, the copy of the Redlines skill for an agent, in the folder the
/// agent reads skills from, and says where the `redlines` command is, which the skill needs: the
/// page says what is left to do (`skills.rs`). The text is the app's own; nothing of the page's is
/// written. Only Preferences is granted the command (`capabilities/`).
#[tauri::command(async)]
pub fn skill_install(app: AppHandle, agent: String) -> Result<skills::Installed, String> {
    let kind = skills::Kind::named(&agent)
        .ok_or_else(|| "Redlines doesn't know that agent.".to_owned())?;
    let home = skills::home()?;
    let written = skills::install(kind, &home)?;
    let on_path = app.state::<Programs>().on_login_path("redlines");
    Ok(skills::installed(
        written,
        skills::command_line(on_path.as_deref(), &home),
    ))
}

/// Where System Settings shows which apps may read the folders macOS protects (Privacy & Security,
/// Files and Folders), which is where the person lets Redlines read a folder an agent needs.
const FILES_AND_FOLDERS_SETTINGS: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders";

/// Opens System Settings at Privacy & Security › Files and Folders: what a message about a read
/// macOS refused offers, so that the person can turn Redlines on there. A fixed address; nothing of
/// the page's goes in it.
#[tauri::command(async)]
pub fn open_files_and_folders_settings() -> Result<(), String> {
    let status = Command::new(setup::OPEN)
        .arg(FILES_AND_FOLDERS_SETTINGS)
        .status()
        .map_err(|error| format!("Couldn't open System Settings: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Couldn't open System Settings.".to_owned())
    }
}

/// Opens the folder of agent logs in Finder.
#[tauri::command(async)]
pub fn agent_logs_open(app: AppHandle) -> Result<(), String> {
    let folder = log_folder(&app)?;
    log::make_private_folder(&folder).map_err(|error| error.to_string())?;
    let opener = if cfg!(target_os = "macos") {
        setup::OPEN
    } else {
        "xdg-open"
    };
    let status = Command::new(opener)
        .arg(&folder)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Couldn't open {}", folder.display()))
    }
}

fn log_folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let logs = app
        .path()
        .app_log_dir()
        .map_err(|error| error.to_string())?;
    Ok(logs.join("agents"))
}

/// Starts what the window asked for, if the window is still there. A window closing looks for its
/// runs only after Tauri has forgotten it, so a run that starts too late for that to see it finds
/// the window gone.
fn start_for_window(
    programs: &Programs,
    runs: &Runs,
    owner: &str,
    log_folder: &Path,
    spec: &Spec,
    window_open: impl Fn() -> bool,
    send: impl Fn(RunMessage) + Send + Sync + 'static,
) -> Result<Started, String> {
    let environment = programs.environment_for(Path::new(&spec.program));
    let started = runs.start(owner, log_folder, spec, &environment, send)?;
    if !window_open() {
        runs.stop_owned_by(owner);
        return Err("The window has closed.".to_owned());
    }
    Ok(started)
}

#[cfg(test)]
pub mod test_support {
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// A folder of a test's own, gone when the test is.
    pub struct TempFolder(PathBuf);

    impl TempFolder {
        pub fn new(name: &str) -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let unique = NEXT.fetch_add(1, Ordering::Relaxed);
            let folder = std::env::temp_dir()
                .join(format!("redlines-{name}-{}-{unique}", std::process::id()));
            std::fs::create_dir_all(&folder).unwrap();
            TempFolder(folder)
        }

        pub fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempFolder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Mutex;
    use std::sync::mpsc;
    use std::time::Duration;

    use super::allowed::tests::provider_lines;
    use super::log::RunInfo;
    use super::test_support::TempFolder;
    use super::*;

    /// OpenClaw's bridge is run with a clean stream, so that its last line of stderr is the
    /// failure and not a banner or a note; no other agent is given those.
    #[test]
    fn a_bridge_is_run_with_no_banner_and_no_notes_and_no_other_agent_is() {
        let base: Vec<(OsString, OsString)> = vec![("PATH".into(), "/usr/bin".into())];
        let bridged = for_bridge(base.clone(), true);
        for name in ["OPENCLAW_HIDE_BANNER", "OPENCLAW_SUPPRESS_NOTES"] {
            assert!(
                bridged
                    .iter()
                    .any(|(key, value)| key == name && value == "1"),
                "{name}"
            );
        }
        assert_eq!(for_bridge(base.clone(), false), base);
    }

    /// Programs with `claude` in a known place, as a script that runs `target`. Not a link: a
    /// multicall binary (uutils' coreutils, on Ubuntu 26.04) picks its utility by the name it was
    /// started as, and refuses `claude`.
    fn programs_with_claude(temp: &Path, target: &str) -> (Programs, String) {
        let known = temp.join("known");
        std::fs::create_dir_all(&known).unwrap();
        let claude = known.join("claude");
        std::fs::write(&claude, format!("#!/bin/sh\nexec '{target}' \"$@\"\n")).unwrap();
        std::fs::set_permissions(&claude, std::fs::Permissions::from_mode(0o755)).unwrap();
        let environment = vec![(OsString::from("PATH"), OsString::from("/usr/bin:/bin"))];
        let programs = Programs::new(
            vec![known],
            PathBuf::from("/bin/sh"),
            environment,
            PathBuf::from(provider_lines().bundled),
        );
        (programs, claude.to_str().unwrap().to_owned())
    }

    fn spec_of(program: &str, args: Vec<String>) -> Spec {
        Spec {
            program: program.to_owned(),
            args,
            cwd: None,
            log: RunInfo {
                agent: "claude".to_owned(),
                thread: "c1".to_owned(),
                document: None,
                version: None,
            },
        }
    }

    /// Programs with an agent's program in a known place, as a shell script of `body`.
    fn programs_with(temp: &Path, agent: &str, body: &str) -> (Programs, String) {
        let known = temp.join("known");
        std::fs::create_dir_all(&known).unwrap();
        let program = known.join(agent);
        std::fs::write(&program, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let environment = vec![(OsString::from("PATH"), OsString::from("/usr/bin:/bin"))];
        let programs = Programs::new(
            vec![known],
            PathBuf::from("/bin/sh"),
            environment,
            PathBuf::from(provider_lines().bundled),
        );
        (programs, program.to_str().unwrap().to_owned())
    }

    /// The app as the commands see it, with these programs, and the window's handle to it.
    fn app_with(
        programs: Programs,
    ) -> (
        tauri::App<tauri::test::MockRuntime>,
        AppHandle<tauri::test::MockRuntime>,
    ) {
        let app = tauri::test::mock_app();
        app.manage(programs);
        app.manage(Setups::default());
        let handle = app.handle().clone();
        (app, handle)
    }

    /// #357: the update command runs the agent's own updater, which its path says, and gives
    /// back how it ended; it names nothing but an agent.
    #[test]
    fn the_update_command_runs_the_agents_updater_and_says_how_it_ended() {
        let temp = TempFolder::new("agents-update-command");
        let (programs, _) = programs_with(temp.path(), "claude", r#"echo "updated by $*""#);
        let (_app, handle) = app_with(programs);
        let outcome = agent_update(handle.clone(), "claude".to_owned()).unwrap();
        assert!(outcome.ok, "{outcome:?}");
        assert_eq!(outcome.code, Some(0));
        // A program of no package manager's is updated by its own `update`.
        assert_eq!(outcome.ran, "claude update");
        assert_eq!(outcome.last_line, "updated by update");
        assert!(!outcome.stopped && !outcome.timed_out);
        assert_eq!(
            agent_update(handle.clone(), "gemini".to_owned()).unwrap_err(),
            "Redlines doesn't know that agent."
        );
        assert_eq!(
            agent_update(handle, "codex".to_owned()).unwrap_err(),
            "Redlines can't find Codex on this Mac."
        );

        // A failed update says its last line and its code.
        let failing = TempFolder::new("agents-update-command-fails");
        let (programs, _) = programs_with(
            failing.path(),
            "claude",
            "echo 'npm error code EACCES' >&2; exit 243",
        );
        let (_app, handle) = app_with(programs);
        let outcome = agent_update(handle, "claude".to_owned()).unwrap();
        assert!(!outcome.ok);
        assert_eq!(outcome.code, Some(243));
        assert_eq!(outcome.last_line, "npm error code EACCES");
    }

    /// #357: Stop ends the agent's update under way, which says it was stopped, and no other's.
    /// It waits on what happens, never on the clock: the stub has started, and a signal ended it
    /// (its own end, ten minutes on, would give a code).
    #[test]
    fn the_stop_command_stops_that_agents_update_and_nothing_more() {
        let temp = TempFolder::new("agents-stop-command");
        let started = temp.path().join("started");
        let (programs, _) = programs_with(
            temp.path(),
            "claude",
            &format!("echo going; : > '{}'; exec sleep 600", started.display()),
        );
        let (_app, handle) = app_with(programs);
        // Nothing under way: nothing to stop, and no error.
        agent_setup_stop(handle.clone(), "claude".to_owned()).unwrap();
        assert_eq!(
            agent_setup_stop(handle.clone(), "gemini".to_owned()).unwrap_err(),
            "Redlines doesn't know that agent."
        );

        let update = {
            let handle = handle.clone();
            std::thread::spawn(move || agent_update(handle, "claude".to_owned()))
        };
        // Until the stub has started; an update that ended first never ran it.
        while !started.exists() {
            if update.is_finished() {
                panic!("it never started: {:?}", update.join().unwrap());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        // Another agent's Stop leaves it running.
        agent_setup_stop(handle.clone(), "codex".to_owned()).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert!(
            !update.is_finished(),
            "Codex's Stop stopped Claude's update"
        );

        agent_setup_stop(handle, "claude".to_owned()).unwrap();
        let outcome = update.join().unwrap().unwrap();
        assert!(outcome.stopped, "{outcome:?}");
        assert!(!outcome.ok && !outcome.timed_out);
        // Ended by the signal, not by its own end.
        assert_eq!(outcome.code, None, "{outcome:?}");
        assert_eq!(outcome.last_line, "going");
    }

    /// #357: the sign-in in Terminal writes the agent's own login into a script of the person's
    /// alone and opens that; a script Terminal couldn't open is deleted, and a name that is no
    /// agent's, or an agent that isn't here, opens nothing.
    #[test]
    fn the_terminal_sign_in_opens_the_agents_own_login_and_leaves_nothing_behind_on_failure() {
        let temp = TempFolder::new("agents-terminal-sign-in");
        let (programs, claude) = programs_with(temp.path(), "claude", "exit 0");
        let folder = temp.path().join("terminal");
        let mut opened = None;
        terminal_sign_in(&programs, "claude", &folder, |script| {
            opened = Some(script.to_owned());
            Ok(())
        })
        .unwrap();
        let script = opened.unwrap();
        assert_eq!(script.parent(), Some(folder.as_path()));
        assert_eq!(script.extension().unwrap(), "command");
        let mode = std::fs::metadata(&script).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700, "the person's alone, and runnable");
        let text = std::fs::read_to_string(&script).unwrap();
        assert!(text.starts_with("#!/bin/zsh -l\n"), "{text}");
        // The program by its whole path, and its own login, each word quoted.
        assert!(
            text.contains(&format!("\n'{claude}' 'auth' 'login'\n")),
            "{text}"
        );

        // Terminal couldn't open it: the error is said, and the script goes.
        let failed = terminal_sign_in(&programs, "claude", &folder, |_| {
            Err("Couldn't open Terminal.".to_owned())
        });
        assert_eq!(failed.unwrap_err(), "Couldn't open Terminal.");
        let left: Vec<_> = std::fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(left, [script], "only the first, which Terminal was given");

        for (name, error) in [
            ("gemini", "Redlines doesn't know that agent."),
            ("codex", "Redlines can't find Codex on this Mac."),
        ] {
            let refused = terminal_sign_in(&programs, name, &folder, |_| {
                panic!("{name}: nothing is opened")
            });
            assert_eq!(refused.unwrap_err(), error);
        }
    }

    #[test]
    fn a_window_names_an_agent_and_gets_the_program_which_finds() {
        let temp = TempFolder::new("agents-named");
        let (programs, claude) = programs_with_claude(temp.path(), "/bin/echo");
        assert_eq!(
            named_agent(&programs, "claude").unwrap(),
            (Agent::Claude, claude)
        );
        // Not an agent Redlines knows, and not a program: nothing a window names but a name.
        assert_eq!(
            named_agent(&programs, "/bin/sh").unwrap_err(),
            "Redlines doesn't know that agent."
        );
        assert_eq!(
            named_agent(&programs, "codex").unwrap_err(),
            "Redlines can't find Codex on this Mac."
        );
    }

    #[test]
    fn a_line_that_is_allowed_really_runs_as_it_was_given() {
        let temp = TempFolder::new("agents-start");
        let (programs, claude) = programs_with_claude(temp.path(), "/bin/echo");
        let runs = Runs::default();
        let lines = provider_lines();
        let line = lines.lines["claude at a folder"].clone();
        let sockets = [lines.socket.clone()];

        assert!(
            programs.may_start(&claude, &line, &sockets).is_err(),
            "not before which"
        );
        programs.which("claude").unwrap();
        programs.may_start(&claude, &line, &sockets).unwrap();

        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        start_for_window(
            &programs,
            &runs,
            "main",
            &temp.path().join("logs"),
            &spec_of(&claude, line.clone()),
            || true,
            move |message| {
                let _ = sender.lock().unwrap().send(message);
            },
        )
        .unwrap();
        let printed = receiver.recv_timeout(Duration::from_secs(20)).unwrap();
        // `echo` prints the system prompt's own line breaks.
        let RunMessage::Line { line: first } = printed else {
            panic!("{printed:?}");
        };
        assert!(
            first.starts_with("-p --output-format stream-json --verbose --restricted"),
            "{first}"
        );
    }

    #[test]
    fn a_run_started_as_its_window_closes_is_stopped() {
        let temp = TempFolder::new("agents-closing");
        let (programs, claude) = programs_with_claude(temp.path(), "/bin/sh");
        let runs = Runs::default();
        let (sender, receiver) = mpsc::channel();
        let sender = Mutex::new(sender);
        // The window's gate has passed by now: this is about what happens next.
        let spec = spec_of(
            &claude,
            ["-c", "echo up; exec sleep 60"].map(str::to_owned).to_vec(),
        );
        let started = start_for_window(
            &programs,
            &runs,
            "doc-2",
            &temp.path().join("logs"),
            &spec,
            || false,
            move |message| {
                let _ = sender.lock().unwrap().send(message);
            },
        );
        assert!(started.is_err());
        // Well before the minute is up.
        loop {
            match receiver.recv_timeout(Duration::from_secs(20)).unwrap() {
                RunMessage::Line { line } => assert_eq!(line, "up"),
                RunMessage::Ended { code, .. } => {
                    assert_eq!(code, None, "ended by a signal");
                    break;
                }
            }
        }
    }

    #[test]
    fn the_window_can_exec_only_what_which_returned() {
        let temp = TempFolder::new("agents-exec");
        let (programs, claude) = programs_with_claude(temp.path(), "/bin/echo");
        // `auth status`, not `--version`, because GNU's `echo` takes that for its own.
        let args = ["auth".to_owned(), "status".to_owned()];
        assert!(programs.exec("/bin/echo", &args).is_err());
        assert!(programs.exec(&claude, &args).is_err());
        programs.which("claude").unwrap();
        let output = programs.exec(&claude, &args).unwrap();
        assert_eq!(output.code, Some(0));
        assert_eq!(output.stdout, "auth status\n");
    }

    #[test]
    fn the_window_can_exec_only_the_status_lines() {
        let temp = TempFolder::new("agents-exec-line");
        let (programs, claude) = programs_with_claude(temp.path(), "/bin/echo");
        programs.which("claude").unwrap();
        let args = ["-p".to_owned(), "hello".to_owned()];
        assert!(programs.exec(&claude, &args).is_err());
    }
}
