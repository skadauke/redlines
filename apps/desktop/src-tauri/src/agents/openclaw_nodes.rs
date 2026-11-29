//! The running nodes: one connection to a Gateway for each OpenClaw connection the person made
//! (`connections.rs`), started from Preferences with a setup code or when the app opens, and
//! stopped when the person removes the connection or the app quits (`node.rs` is the connection
//! itself).
//!
//! The page can say only *which* connection to start, and give the setup code the person pasted,
//! which goes to the node and nowhere else. It can't name a Gateway, a key or the tools: those are
//! the record's, the device key's, and `openclaw-tools.json`, which is a copy of the six tools of
//! `packages/agent-tools` that a test keeps equal.
//!
//! The same connection record also lets Redlines *ask* the agent (`openclaw_chat.rs`): the setup
//! code is first used to open an operator connection, whose token is kept beside the node's, and
//! an OpenClaw connection that holds one is an agent in the @ picker and in Ask (`chat_agents`,
//! `chat_for`).
//!
//! Calls are answered with a plain "not connected to documents yet": which document an agent's call
//! acts on is the next piece of work (the tool bridge), and until then the Gateway's agent can see
//! the tools and will be told so when it uses one.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use super::acp::{AcpAgent, Bridge};
use super::connections::{Connections, Kind, Secret};
use super::gateway::target;
use super::node::{
    Before, Config, Credential, Event, Failure, Identity, Running, Status, Timing, TokenStore,
    ToolHost, nap, start_after,
};
use super::openclaw_agent::Talk;
use super::openclaw_chat::{
    ChatError, Outcome, ask_seen, connect_operator, connect_operator_with, run_key,
};
use super::openclaw_protocol as protocol;
use super::openclaw_protocol::Refusal;
use super::openclaw_tools::RunTools;

/// The six tools, as `tools/list` says them.
const TOOLS: &str = include_str!("openclaw-tools.json");

/// The six tools, and the runs they answer (`openclaw_tools.rs`): a call acts on the document of
/// the run it was made from, and is refused when no live run is behind it.
struct Tools {
    runs: Arc<RunTools>,
}

impl ToolHost for Tools {
    fn mcp(&self, request: &str) -> Option<String> {
        self.mcp_in(request, None)
    }

    fn mcp_in(&self, request: &str, session: Option<&str>) -> Option<String> {
        let request: Value = serde_json::from_str(request).ok()?;
        let reply = match request["method"].as_str()? {
            "tools/list" => {
                let tools: Value = serde_json::from_str(TOOLS).ok()?;
                json!({"jsonrpc": "2.0", "id": 1, "result": {"tools": tools}})
            }
            "tools/call" => self.runs.call(session, &request),
            _ => return None,
        };
        Some(reply.to_string())
    }
}

/// The device's token, kept in the connection's folder.
struct Tokens {
    app: AppHandle,
    handle: String,
}

impl TokenStore for Tokens {
    fn keep(&mut self, token: Secret) {
        let _ = self
            .app
            .state::<Connections>()
            .keep(&self.handle, Kind::NodeDeviceToken, &token);
    }

    fn get(&self) -> Option<Secret> {
        self.app
            .state::<Connections>()
            .secret(&self.handle, Kind::NodeDeviceToken)
    }

    fn shared(&self, skip: usize) -> Option<Secret> {
        shared_tokens(&self.app.state::<Connections>(), &self.handle, Role::Node)
            .into_iter()
            .nth(skip)
    }
}

/// Which of the two connections of a device a token is for.
#[derive(Clone, Copy)]
pub(super) enum Role {
    Node,
    Operator,
}

impl Role {
    fn device(self) -> Kind {
        match self {
            Role::Node => Kind::NodeDeviceToken,
            Role::Operator => Kind::OperatorDeviceToken,
        }
    }

    fn legacy(self) -> Kind {
        match self {
            Role::Node => Kind::NodeToken,
            Role::Operator => Kind::OperatorToken,
        }
    }
}

/// The tokens that go in `auth.token`, in the order to try them: the one the person typed, then
/// what an older build kept without saying where it came from (as that build sent it). A typed
/// token that is wrong does not hide the older one.
fn shared_tokens(store: &Connections, handle: &str, role: Role) -> Vec<Secret> {
    let typed = store.secret(handle, Kind::SharedToken);
    let legacy = store.secret(handle, role.legacy()).filter(|legacy| {
        typed
            .as_ref()
            .is_none_or(|typed| typed.expose() != legacy.expose())
    });
    typed.into_iter().chain(legacy).collect()
}

/// What a connection can prove itself with, in the order to try them: the token the Gateway gave
/// this device (`true`, sent as `auth.deviceToken`), then a shared one (`false`, `auth.token`).
pub(super) fn stored_secrets(store: &Connections, handle: &str, role: Role) -> Vec<(bool, Secret)> {
    let device = store
        .secret(handle, role.device())
        .map(|token| (true, token));
    let shared = shared_tokens(store, handle, role)
        .into_iter()
        .map(|token| (false, token));
    device.into_iter().chain(shared).collect()
}

fn credential_of(device: bool, secret: Secret) -> Credential {
    if device {
        Credential::DeviceToken(secret)
    } else {
        Credential::Token(secret)
    }
}

/// What the node of a connection starts with: the setup code if there is one (a new code starts a
/// fresh pairing, and nothing is deleted for it: if it is refused, the token that worked is tried
/// next), else what it kept.
pub(super) fn first_credential(
    store: &Connections,
    handle: &str,
    setup_code: Option<Secret>,
) -> Result<Credential, String> {
    match setup_code {
        Some(code) => {
            let token = protocol::bootstrap_token(code.expose())
                .and_then(|token| Secret::new(&token).ok())
                .ok_or("That setup code has no token in it. Ask for a new one.")?;
            Ok(Credential::SetupCode(token))
        }
        None => stored_secrets(store, handle, Role::Node)
            .into_iter()
            .next()
            .map(|(device, secret)| credential_of(device, secret))
            .ok_or_else(|| "There is no setup code or token to connect with.".to_owned()),
    }
}

/// Keeps a token the person typed: a shared token, for both roles. It replaces nothing: what the
/// Gateway gave this device is tried first, and this one when that is refused.
pub(super) fn keep_typed_token(
    store: &Connections,
    handle: &str,
    token: &Secret,
) -> Result<(), String> {
    store.keep(handle, Kind::SharedToken, token)
}

struct Entry {
    running: Running,
    status: Arc<Mutex<Status>>,
}

/// The nodes that are running, by the connection's handle.
#[derive(Default)]
pub struct Nodes {
    running: Mutex<HashMap<String, Entry>>,
    /// The runs whose tools the nodes answer.
    tools: Arc<RunTools>,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Nodes {
    /// The runs that have tools, which a run at a Gateway registers with.
    pub fn tools(&self) -> Arc<RunTools> {
        Arc::clone(&self.tools)
    }

    /// Where a node is, or nothing if none runs for this connection.
    pub fn status(&self, handle: &str) -> Option<Status> {
        lock(&self.running)
            .get(handle)
            .map(|entry| lock(&entry.status).clone())
    }

    /// Stops the node of a connection, if one runs.
    pub fn stop(&self, handle: &str) {
        let entry = lock(&self.running).remove(handle);
        if let Some(entry) = entry {
            entry.running.stop();
        }
    }

    pub fn stop_all(&self) {
        let all: Vec<Entry> = lock(&self.running)
            .drain()
            .map(|(_, entry)| entry)
            .collect();
        // The app is quitting: each is told to stop and none is waited for, so that a connection
        // still waiting for a computer to answer doesn't hold the quit up.
        for entry in all {
            entry.running.signal();
        }
    }

    /// Starts the node of a connection that is in the records, with the setup code if there is one
    /// and else with the token it kept. Replaces a node already running for it.
    pub fn connect(
        &self,
        app: &AppHandle,
        handle: &str,
        setup_code: Option<Secret>,
        computer: &str,
    ) -> Result<(), String> {
        let store = app.state::<Connections>();
        let connection = store
            .get(handle)
            .ok_or("That connection isn’t there any more.")?;
        let gateway = target(&connection.url, None)?;
        let first = first_credential(&store, handle, setup_code)?;
        let seed = store.device_key(handle)?;
        let identity = Identity::from_seed(seed.expose()).ok_or("The device key is damaged.")?;
        // A new device pairs its two connections one after the other with one setup code (#1338):
        // a code is bound to the first role that offers it until a connect with it succeeds, and
        // a connect of the other role is refused meanwhile. So the operator (the chat) goes first
        // and waits in place for its approval, asking again every few seconds, which also keeps
        // its request alive at the Gateway; only once it is in and its token is kept does the node
        // offer the code, and wait for its own approval. A device whose operator is paired already
        // (a new code after the first ran out) skips straight to the node.
        let before: Option<Before> = match &first {
            Credential::SetupCode(code)
                if store.secret(handle, Kind::OperatorDeviceToken).is_none() =>
            {
                let operator = Config {
                    target: target(&connection.url, None)?,
                    identity: Identity::from_seed(seed.expose())
                        .ok_or("The device key is damaged.")?,
                    display_name: format!("Redlines on {computer}"),
                    version: env!("CARGO_PKG_VERSION").to_owned(),
                    timing: Timing::default(),
                };
                let offered = Credential::SetupCode(Secret::new(code.expose())?);
                let (owner, name) = (app.clone(), handle.to_owned());
                Some(operator_first(
                    operator,
                    offered,
                    Box::new(move |token: Secret| {
                        let _ = owner.state::<Connections>().keep(
                            &name,
                            Kind::OperatorDeviceToken,
                            &token,
                        );
                        let _ = owner.emit(super::ACP_AGENTS_CHANGED, ());
                    }),
                ))
            }
            _ => None,
        };
        let status = Arc::new(Mutex::new(Status::Connecting));
        let (shown, owner, name) = (Arc::clone(&status), app.clone(), handle.to_owned());
        let running = start_after(
            Config {
                target: gateway,
                identity,
                display_name: format!("Redlines on {computer}"),
                version: env!("CARGO_PKG_VERSION").to_owned(),
                timing: Timing::default(),
            },
            first,
            Arc::new(Tools {
                runs: Arc::clone(&self.tools),
            }),
            Box::new(Tokens {
                app: app.clone(),
                handle: handle.to_owned(),
            }),
            Box::new(move |event| match event {
                Event::Status(now) => *lock(&shown) = now,
                Event::Called { .. } => {
                    let _ = owner
                        .state::<Connections>()
                        .used(&name, crate::agents::now());
                }
            }),
            before,
        );
        // One node for a handle: whatever was running for it is stopped as the new one goes in, under
        // the one lock, so two connects at once leave one.
        let replaced = lock(&self.running).insert(handle.to_owned(), Entry { running, status });
        if let Some(old) = replaced {
            old.running.stop();
        }
        Ok(())
    }
}

/// What the sheet says when the Gateway stopped answering while the chat's request waited, and
/// did not come back before the pairing window closed.
const CHAT_APPROVAL_LOST: &str = "The approval of this Mac to chat didn’t arrive: the Gateway \
     stopped answering while the request waited. Ask your agent for a new setup code.";

/// Where the operator's own pairing with a setup code ended (`pair_operator`).
#[derive(Debug)]
enum Operator {
    /// In: the token the Gateway gave it, if it gave one. The node goes on.
    Paired(Option<Secret>),
    /// The pairing can't go on, and the node is not to start: why, for the sheet.
    Gave(Failure),
    Stopped,
}

/// The operator's connection with a setup code, until it is approved (#1338). A request that waits
/// for the Gateway's owner is said (`Status::Pairing` with `chat`, the first of two) and asked
/// again every `pairing_retry`, which keeps it alive at the Gateway, for at most the pairing
/// window. A code the Gateway refuses, or a Gateway too new, ends it. A Gateway out of reach once
/// the request waits is asked again in the window, and the node never starts while the request
/// holds the code; out of reach at the end of the window, the sheet says the approval didn't
/// arrive. Anything else, a first try that reaches no Gateway or a refusal the node will meet as
/// well, leaves the chat for later, and the node goes on with the code and says its own, as
/// before.
fn pair_operator(
    connect: &mut dyn FnMut(&AtomicBool) -> Result<Option<Secret>, ChatError>,
    timing: &Timing,
    short_code: &str,
    stop: &AtomicBool,
    emit: &mut dyn FnMut(Event),
) -> Operator {
    let began = Instant::now();
    // Whether the Gateway has said that this request waits: from then on the node must not offer
    // the code before the operator is in, whatever the network does.
    let mut pending = false;
    loop {
        if stop.load(Ordering::Relaxed) {
            return Operator::Stopped;
        }
        match connect(stop) {
            Ok(token) => return Operator::Paired(token),
            Err(ChatError::Refused(
                refusal @ (Refusal::PairingRequired { .. } | Refusal::ApproveAgain { .. }),
            )) => {
                pending = true;
                if began.elapsed() >= timing.pairing_window {
                    return Operator::Gave(Failure::NotApproved);
                }
                let again = matches!(refusal, Refusal::ApproveAgain { .. });
                let (Refusal::PairingRequired { request_id }
                | Refusal::ApproveAgain { request_id }) = refusal
                else {
                    unreachable!()
                };
                emit(Event::Status(Status::Pairing {
                    request_id,
                    code: short_code.to_owned(),
                    again,
                    chat: true,
                }));
                nap(stop, timing.pairing_retry);
            }
            Err(ChatError::Refused(Refusal::CodeUsed)) => return Operator::Gave(Failure::CodeUsed),
            Err(ChatError::Refused(Refusal::TooNew { protocol })) => {
                return Operator::Gave(Failure::TooNew { protocol });
            }
            // A blip once the request waits: asked again, in the window. The node starting now
            // would be refused the code the request holds (#1338).
            Err(ChatError::Unreachable(_)) if pending => {
                if began.elapsed() >= timing.pairing_window {
                    return Operator::Gave(Failure::Other {
                        message: CHAT_APPROVAL_LOST.to_owned(),
                    });
                }
                nap(stop, timing.pairing_retry);
            }
            Err(_) => return Operator::Paired(None),
        }
    }
}

/// What runs before a new device's node: its operator pairs with the setup code `offered`, and
/// `keep` keeps the token the Gateway gives it. The node starts only once that is done, or left for
/// later (`pair_operator`).
fn operator_first(
    operator: Config,
    offered: Credential,
    mut keep: Box<dyn FnMut(Secret) + Send>,
) -> Before {
    Box::new(move |stop: &AtomicBool, emit: &mut dyn FnMut(Event)| {
        let short = operator.identity.short_code();
        let mut connect = |stop: &AtomicBool| {
            connect_operator(&operator, &offered, stop).map(|(mut socket, token)| {
                let _ = socket.close(None);
                token
            })
        };
        match pair_operator(&mut connect, &operator.timing, &short, stop, emit) {
            Operator::Paired(token) => {
                if let Some(token) = token {
                    keep(token);
                }
                true
            }
            Operator::Gave(failure) => {
                emit(Event::Status(Status::Failed(failure)));
                false
            }
            Operator::Stopped => {
                emit(Event::Status(Status::Stopped));
                false
            }
        }
    })
}

/// The OpenClaw connections that can be asked, as the agents the window lists: the handle is what
/// people write after an @, and the OpenClaw agent the person named, if they did, is the bridge's.
pub fn chat_agents(app: &AppHandle) -> Vec<AcpAgent> {
    app.state::<Connections>()
        .views()
        .into_iter()
        .filter(|view| view.operator_token && view.device_key)
        .map(|view| AcpAgent {
            id: view.connection.handle,
            name: view.connection.name,
            program: String::new(),
            args: Vec::new(),
            bridge: Some(Bridge {
                agent: view.connection.agent,
            }),
        })
        .collect()
}

/// What a run of this connection as an agent needs: the OpenClaw agent it asks, and the way to
/// ask. Nothing for a connection that has no operator token.
pub fn chat_for(app: &AppHandle, handle: &str) -> Option<(Bridge, Talk)> {
    let store = app.state::<Connections>();
    let connection = store.get(handle)?;
    // The device's own operator token, then a shared one the person typed.
    let secrets = stored_secrets(&store, handle, Role::Operator);
    if secrets.is_empty() {
        return None;
    }
    let seed = store.device_key(handle).ok()?;
    let gateway = target(&connection.url, None).ok()?;
    let (owner, name) = (app.clone(), handle.to_owned());
    let talk: Talk = Arc::new(
        move |session: &str, text: &str, stop: &AtomicBool, seen: &dyn Fn(&str)| {
            let config = Config {
                target: gateway.clone(),
                identity: Identity::from_seed(seed.expose()).ok_or("The device key is damaged.")?,
                display_name: format!("Redlines on {}", this_mac()),
                version: env!("CARGO_PKG_VERSION").to_owned(),
                timing: Timing::default(),
            };
            let (mut socket, issued) =
                connect_operator_with(&config, &secrets, stop).map_err(|error| error.message())?;
            // A Gateway that rotates the device's token says so in the answer to connect.
            if let Some(fresh) = issued
                && !secrets
                    .iter()
                    .any(|(device, kept)| *device && kept.expose() == fresh.expose())
            {
                let _ = owner
                    .state::<Connections>()
                    .keep(&name, Kind::OperatorDeviceToken, &fresh);
            }
            let outcome = ask_seen(&mut socket, &config, session, text, &run_key(), stop, seen);
            let _ = socket.close(None);
            if matches!(outcome, Ok(Outcome::Done(_))) {
                let _ = owner.state::<Connections>().used(&name, super::now());
            }
            outcome
        },
    );
    Some((
        Bridge {
            agent: connection.agent,
        },
        talk,
    ))
}

/// This Mac's name for the Gateway's owner to read in a request.
fn this_mac() -> String {
    super::this_mac_name()
}

/// The name of this Mac as people know it, for what the Gateway's owner sees in a request.
pub fn computer_name(given: &str) -> Result<String, String> {
    let name = given.trim();
    let fine = !name.is_empty()
        && name.chars().count() <= 60
        && name.chars().all(|c| !c.is_control() && c != '\u{202e}');
    if fine {
        Ok(name.to_owned())
    } else {
        Err("Give this Mac a short name that shows as it is.".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tools_are_the_six_and_a_call_outside_a_live_run_is_refused() {
        let tools = || Tools {
            runs: Arc::default(),
        };
        let list: Value = serde_json::from_str(
            &tools()
                .mcp(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#)
                .unwrap(),
        )
        .unwrap();
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            names,
            [
                "view",
                "read_thread",
                "str_replace",
                "comment",
                "reply",
                "status"
            ]
        );
        let call: Value = serde_json::from_str(
            &tools()
                .mcp(r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"view"}}"#)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(call["result"]["isError"], true);
        assert!(tools().mcp("not json").is_none());
        assert!(tools().mcp(r#"{"method":"shutdown"}"#).is_none());
    }

    /// A store with one connection, in a folder of its own.
    fn store_with(name: &str) -> (Connections, std::path::PathBuf) {
        use super::super::connections::NewConnection;
        let root =
            std::env::temp_dir().join(format!("redlines-nodes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = Connections::new(root.join("openclaw"));
        store
            .add(
                NewConnection {
                    handle: "moby-ada".into(),
                    name: "Moby".into(),
                    computer: "studio-mini".into(),
                    url: "wss://studio-mini.example.ts.net".into(),
                    agent: None,
                    folders: Vec::new(),
                },
                1,
                |_| true,
            )
            .unwrap();
        (store, root)
    }

    fn kinds(store: &Connections, role: Role) -> Vec<(bool, String)> {
        stored_secrets(store, "moby-ada", role)
            .into_iter()
            .map(|(device, secret)| (device, secret.expose().to_owned()))
            .collect()
    }

    /// What `Nodes::connect` and chat start with: a new code first, and nothing deleted for it;
    /// else the device's token, then a shared one. What an older build kept, of unknown origin,
    /// is sent as `auth.token`, as that build sent it, until a `hello-ok` replaces it.
    #[test]
    fn what_a_connection_starts_with_and_what_it_keeps() {
        let (store, root) = store_with("starts");
        let handle = "moby-ada";
        assert!(first_credential(&store, handle, None).is_err());
        // A legacy file: origin unknown, sent as `auth.token`.
        store
            .keep(handle, Kind::NodeToken, &Secret::new("legacy").unwrap())
            .unwrap();
        store
            .keep(
                handle,
                Kind::OperatorToken,
                &Secret::new("legacy-op").unwrap(),
            )
            .unwrap();
        assert!(matches!(
            first_credential(&store, handle, None).unwrap(),
            Credential::Token(token) if token.expose() == "legacy"
        ));
        assert_eq!(
            kinds(&store, Role::Operator),
            [(false, "legacy-op".to_owned())]
        );
        // The Gateway's token (what `hello-ok` gives) goes in the new files and wins; the legacy
        // one is kept and is next.
        store
            .keep(
                handle,
                Kind::NodeDeviceToken,
                &Secret::new("dt-node").unwrap(),
            )
            .unwrap();
        store
            .keep(
                handle,
                Kind::OperatorDeviceToken,
                &Secret::new("dt-op").unwrap(),
            )
            .unwrap();
        assert!(matches!(
            first_credential(&store, handle, None).unwrap(),
            Credential::DeviceToken(token) if token.expose() == "dt-node"
        ));
        assert_eq!(
            kinds(&store, Role::Operator),
            [(true, "dt-op".to_owned()), (false, "legacy-op".to_owned())]
        );
        // A typed token (#1219): shared, kept beside the rest, and tried after the device's.
        keep_typed_token(&store, handle, &Secret::new("typed").unwrap()).unwrap();
        assert_eq!(
            kinds(&store, Role::Node),
            [
                (true, "dt-node".to_owned()),
                (false, "typed".to_owned()),
                (false, "legacy".to_owned())
            ]
        );
        assert!(store.views()[0].node_token && store.views()[0].operator_token);
        // A new code is the first thing sent, and nothing was deleted for it.
        let code = Secret::new("code-1").unwrap();
        assert!(matches!(
            first_credential(&store, handle, Some(code)).unwrap(),
            Credential::SetupCode(token) if token.expose() == "code-1"
        ));
        assert_eq!(kinds(&store, Role::Node).len(), 3);
        assert!(store.has(handle, Kind::NodeDeviceToken));
        assert!(store.has(handle, Kind::OperatorDeviceToken));
        // A code with no token in it is no code.
        assert!(first_credential(&store, handle, Some(Secret::new("e30").unwrap())).is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    /// A typed token alone is the whole of a connection that has no device token yet.
    #[test]
    fn a_typed_token_alone_is_a_shared_token_for_both_roles() {
        let (store, root) = store_with("typed");
        keep_typed_token(&store, "moby-ada", &Secret::new("typed-1").unwrap()).unwrap();
        assert_eq!(kinds(&store, Role::Node), [(false, "typed-1".to_owned())]);
        assert_eq!(
            kinds(&store, Role::Operator),
            [(false, "typed-1".to_owned())]
        );
        let _ = std::fs::remove_dir_all(root);
    }

    /// A typed token that is wrong does not hide what an older build kept: that is tried last.
    #[test]
    fn a_typed_token_does_not_hide_the_older_file() {
        let (store, root) = store_with("legacy-last");
        let handle = "moby-ada";
        store
            .keep(handle, Kind::NodeToken, &Secret::new("legacy").unwrap())
            .unwrap();
        keep_typed_token(&store, handle, &Secret::new("typed").unwrap()).unwrap();
        assert_eq!(
            kinds(&store, Role::Node),
            [(false, "typed".to_owned()), (false, "legacy".to_owned())]
        );
        // The same token twice is tried once.
        keep_typed_token(&store, handle, &Secret::new("legacy").unwrap()).unwrap();
        assert_eq!(kinds(&store, Role::Node), [(false, "legacy".to_owned())]);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_computer_name_shows_as_itself() {
        assert_eq!(computer_name("  Ada’s MacBook ").unwrap(), "Ada’s MacBook");
        for bad in ["", "   ", "a\nb", &"x".repeat(61), "evil\u{202e}name"] {
            assert!(computer_name(bad).is_err(), "{bad:?}");
        }
    }

    /// The live check of the tool bridge, by hand, against a throwaway Gateway with a stand-in
    /// model (docs/research/openclaw-connection.md, "The tool bridge"):
    /// `REDLINES_LIVE_GATEWAY=ws://127.0.0.1:PORT REDLINES_LIVE_CODE=<a new setup code>
    /// rtk proxy cargo test live_tools -- --ignored --nocapture`. The window is a stand-in: a
    /// document in memory that `str_replace` edits, behind a socket as a relay's.
    #[test]
    #[ignore = "needs a Gateway and a stand-in model, see REDLINES_LIVE_GATEWAY"]
    fn live_tools() {
        use std::io::{BufRead, BufReader, Write};
        use std::os::unix::net::UnixListener;
        use std::sync::atomic::AtomicBool;
        use std::time::Duration;

        use super::super::node::{now_ms, response_to, send};
        use super::super::openclaw_chat::{Outcome, ask, connect_operator, run_key};
        use super::super::openclaw_tools::NOT_LIVE;

        struct Memory(Arc<Mutex<Option<String>>>);
        impl TokenStore for Memory {
            fn keep(&mut self, token: Secret) {
                *self.0.lock().unwrap() = Some(token.expose().to_owned());
            }
            fn get(&self) -> Option<Secret> {
                self.0
                    .lock()
                    .unwrap()
                    .as_deref()
                    .and_then(|text| Secret::new(text).ok())
            }
        }
        let (Ok(address), Ok(code)) = (
            std::env::var("REDLINES_LIVE_GATEWAY"),
            std::env::var("REDLINES_LIVE_CODE"),
        ) else {
            return;
        };
        let setup = || {
            Credential::SetupCode(Secret::new(&protocol::bootstrap_token(&code).unwrap()).unwrap())
        };
        let seed = format!("{:016x}", now_ms()).repeat(4);
        let config = || Config {
            target: target(&address, None).unwrap(),
            identity: Identity::from_seed(&seed).unwrap(),
            display_name: "Redlines live tools test".into(),
            version: "0.2.0".into(),
            timing: Timing::default(),
        };
        let stop = AtomicBool::new(false);
        // The operator first, which takes the code, and then the node with the same code.
        let (socket, token) = connect_operator(&config(), &setup(), &stop).unwrap();
        drop(socket);
        let token = token.expect("an operator token");
        let runs = Arc::new(RunTools::default());
        let status: Arc<Mutex<Option<Status>>> = Arc::default();
        let shown = Arc::clone(&status);
        let node = crate::agents::node::start(
            config(),
            setup(),
            Arc::new(Tools {
                runs: Arc::clone(&runs),
            }),
            Box::new(Memory(Arc::default())),
            Box::new(move |event| {
                eprintln!("LIVE {event:?}");
                if let Event::Status(now) = event {
                    *shown.lock().unwrap() = Some(now);
                }
            }),
        );
        let until = std::time::Instant::now() + Duration::from_secs(30);
        while !matches!(*status.lock().unwrap(), Some(Status::Connected { .. })) {
            assert!(
                std::time::Instant::now() < until,
                "the node never connected"
            );
            std::thread::sleep(Duration::from_millis(100));
        }

        // The stand-in window of one run: a document, and what its tools were asked.
        let document = Arc::new(Mutex::new("A sentence with teh typo.".to_owned()));
        let asked: Arc<Mutex<Vec<String>>> = Arc::default();
        let window = |name: &str| {
            let folder =
                std::env::temp_dir().join(format!("rl-live-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(&folder).unwrap();
            let socket = folder.join("s");
            let listener = UnixListener::bind(&socket).unwrap();
            let (document, asked) = (Arc::clone(&document), Arc::clone(&asked));
            std::thread::spawn(move || {
                let Ok((stream, _)) = listener.accept() else {
                    return;
                };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut writer = stream;
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    let message: Value = serde_json::from_str(&line).unwrap();
                    line.clear();
                    let text = match message["method"].as_str() {
                        Some("initialize") => None,
                        Some("tools/call") => {
                            let name = message["params"]["name"].as_str().unwrap_or_default();
                            asked.lock().unwrap().push(name.to_owned());
                            let args = &message["params"]["arguments"];
                            let mut doc = document.lock().unwrap();
                            Some(match name {
                                "view" => format!("     1\t{doc}"),
                                "str_replace" => {
                                    let old = args["old_str"].as_str().unwrap_or_default();
                                    if doc.matches(old).count() == 1 {
                                        *doc = doc.replace(old, args["new_str"].as_str().unwrap());
                                        "Replaced.".to_owned()
                                    } else {
                                        "old_str must match exactly once.".to_owned()
                                    }
                                }
                                "comment" => {
                                    // A slow call: it waits on the window.
                                    drop(doc);
                                    std::thread::sleep(Duration::from_secs(4));
                                    "Commented.".to_owned()
                                }
                                _ => "ok".to_owned(),
                            })
                        }
                        _ => continue,
                    };
                    let result = match text {
                        None => json!({"protocolVersion": "2025-06-18"}),
                        Some(text) => json!({"content": [{"type": "text", "text": text}]}),
                    };
                    let _ = writeln!(
                        writer,
                        "{}",
                        json!({"jsonrpc": "2.0", "id": message["id"], "result": result})
                    );
                }
            });
            socket.to_str().unwrap().to_owned()
        };
        let open = |config: &Config| {
            connect_operator(
                config,
                &Credential::DeviceToken(Secret::new(token.expose()).unwrap()),
                &stop,
            )
            .unwrap()
            .0
        };
        let node_id = config().identity.id();
        // A call straight to the node, as `openclaw nodes invoke` or an operator makes it.
        let invoke = |socket: &mut super::super::gateway::Socket,
                      session: Option<&str>,
                      tool: &str|
         -> Value {
            let mut params = json!({
                "nodeId": node_id, "command": protocol::COMMAND,
                "params": {"server": protocol::SERVER, "tool": tool,
                           "arguments": {"old_str": "typo", "new_str": "mistake"}},
                "timeoutMs": 20000,
                "idempotencyKey": format!("live-{}-{:?}", now_ms(), session),
            });
            if let Some(session) = session {
                params["sessionKey"] = json!(session);
            }
            let sent = send(
                socket,
                json!({"type": "req", "id": "9", "method": "node.invoke", "params": params})
                    .to_string(),
            );
            assert!(sent.is_ok(), "the request wasn't sent");
            let until = std::time::Instant::now() + Duration::from_secs(30);
            let Ok(Some((ok, payload, error))) = response_to(socket, "9", until, &stop) else {
                panic!("no answer to node.invoke");
            };
            eprintln!("LIVE invoke ok={ok} payload={payload} error={error:?}");
            json!({"ok": ok, "payload": payload, "error": error.map(|e| e.message)})
        };

        // 1. A run that edits through the node: the stand-in model calls str_replace.
        let session = format!("agent:main:redlines-{:016x}", now_ms());
        let relay = window("edit");
        let registration = runs.register(&session, &relay, &|| false).unwrap();
        let mut socket = open(&config());
        let outcome = ask(
            &mut socket,
            &config(),
            &session,
            "EDIT: fix the typo in the document.",
            &run_key(),
            &stop,
        );
        eprintln!("LIVE run 1: {outcome:?}");
        eprintln!("LIVE tools asked: {:?}", asked.lock().unwrap());
        eprintln!("LIVE document: {:?}", document.lock().unwrap());
        assert!(matches!(outcome, Ok(Outcome::Done(_))));
        assert!(
            asked
                .lock()
                .unwrap()
                .iter()
                .any(|tool| tool == "str_replace")
        );
        assert_eq!(*document.lock().unwrap(), "A sentence with the typo.");
        // A call that names no session, or another run's, is refused.
        let outside = invoke(&mut socket, None, "str_replace");
        assert!(outside.to_string().contains(&NOT_LIVE[..30]));
        let other = invoke(
            &mut socket,
            Some("agent:main:redlines-0000000000000000"),
            "str_replace",
        );
        assert!(other.to_string().contains(&NOT_LIVE[..30]));
        assert_eq!(*document.lock().unwrap(), "A sentence with the typo.");
        drop(registration);

        // A session the person gave no agent for, which the Gateway files under its default agent:
        // the calls name it by that key, and still find the run.
        *document.lock().unwrap() = "Another teh typo.".to_owned();
        let bare = format!("redlines-{:016x}", now_ms() + 2);
        let relay = window("bare");
        let registration = runs.register(&bare, &relay, &|| false).unwrap();
        let mut again = open(&config());
        let outcome = ask(
            &mut again,
            &config(),
            &bare,
            "EDIT: fix it.",
            &run_key(),
            &stop,
        );
        eprintln!(
            "LIVE run with a bare key: {outcome:?}, document {:?}",
            document.lock().unwrap()
        );
        assert!(matches!(outcome, Ok(Outcome::Done(_))));
        assert_eq!(*document.lock().unwrap(), "Another the typo.");
        drop(registration);
        *document.lock().unwrap() = "A sentence with the typo.".to_owned();

        // 2. A run that is stopped: its next call is refused, and the document is not touched.
        let session = format!("agent:main:redlines-{:016x}", now_ms() + 1);
        let relay = window("stopped");
        let registration = runs.register(&session, &relay, &|| false).unwrap();
        let before = asked.lock().unwrap().len();
        let halt = Arc::new(AtomicBool::new(false));
        let waiting = {
            let (halt, session, config) = (Arc::clone(&halt), session.clone(), config());
            let mut socket = open(&config);
            std::thread::spawn(move || {
                ask(
                    &mut socket,
                    &config,
                    &session,
                    "SLOW: wait.",
                    &run_key(),
                    &halt,
                )
            })
        };
        std::thread::sleep(Duration::from_secs(3));
        // Stop: the run ends, and with it its tool access (as `serve` does at Stop or cancel).
        halt.store(true, std::sync::atomic::Ordering::Relaxed);
        registration.end();
        eprintln!("LIVE run 2: {:?}", waiting.join().unwrap());
        let refused = invoke(&mut socket, Some(&session), "str_replace");
        assert!(refused.to_string().contains(&NOT_LIVE[..30]));
        assert_eq!(
            asked.lock().unwrap().len(),
            before,
            "no call reached the window"
        );
        assert_eq!(*document.lock().unwrap(), "A sentence with the typo.");
        // 3. A follow-up prompt in the same session, with the registration held across both:
        // OpenClaw offers the node's tools to the second run of a session as to the first.
        *document.lock().unwrap() = "Third teh typo.".to_owned();
        let session = format!("agent:main:redlines-{:016x}", now_ms() + 3);
        let relay = window("follow-up");
        let registration = runs.register(&session, &relay, &|| false).unwrap();
        let mut socket_3 = open(&config());
        let first = ask(
            &mut socket_3,
            &config(),
            &session,
            "EDIT: fix it.",
            &run_key(),
            &stop,
        );
        assert!(matches!(first, Ok(Outcome::Done(_))), "{first:?}");
        assert_eq!(*document.lock().unwrap(), "Third the typo.");
        *document.lock().unwrap() = "Fourth teh typo.".to_owned();
        let second = ask(
            &mut socket_3,
            &config(),
            &session,
            "EDIT: and again.",
            &run_key(),
            &stop,
        );
        eprintln!(
            "LIVE follow-up: {second:?}, document {:?}",
            document.lock().unwrap()
        );
        assert!(matches!(second, Ok(Outcome::Done(_))), "{second:?}");
        assert_eq!(*document.lock().unwrap(), "Fourth the typo.");
        drop(registration);

        // 4. A slow call and a fast one at the same time: the fast one is answered first, and the
        // node's read loop keeps answering while the slow one waits.
        let session = format!("agent:main:redlines-{:016x}", now_ms() + 4);
        let relay = window("concurrent");
        let registration = runs.register(&session, &relay, &|| false).unwrap();
        // Another run's call, on its own line: one run's calls go one at a time, in order.
        let other_session = format!("agent:main:redlines-{:016x}", now_ms() + 5);
        let other_relay = window("concurrent-other");
        let other_registration = runs
            .register(&other_session, &other_relay, &|| false)
            .unwrap();
        let mut slow_socket = open(&config());
        let mut fast_socket = open(&config());
        let began = std::time::Instant::now();
        let (slow, fast) = std::thread::scope(|scope| {
            let slow = scope.spawn(|| {
                let reply = invoke(&mut slow_socket, Some(&session), "comment");
                (reply, began.elapsed())
            });
            std::thread::sleep(Duration::from_millis(500));
            let fast = invoke(&mut fast_socket, Some(&other_session), "view");
            let fast = (fast, began.elapsed());
            (slow.join().unwrap(), fast)
        });
        eprintln!(
            "LIVE concurrent: fast at {:?}, slow at {:?}",
            fast.1, slow.1
        );
        assert_eq!(fast.0["ok"], true);
        assert_eq!(slow.0["ok"], true);
        assert!(fast.1 < slow.1, "the fast call was answered first");
        assert!(fast.1 < Duration::from_secs(3));
        drop(other_registration);
        drop(registration);

        // 5. Stop while registering: a window that never answers the handshake.
        let silent = std::env::temp_dir().join(format!("rl-live-{}-silent", std::process::id()));
        let _ = std::fs::remove_dir_all(&silent);
        std::fs::create_dir_all(&silent).unwrap();
        let listener = UnixListener::bind(silent.join("s")).unwrap();
        std::thread::spawn(move || {
            let held = listener.accept();
            std::thread::sleep(Duration::from_secs(30));
            drop(held);
        });
        let stopped = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stopped);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            flag.store(true, std::sync::atomic::Ordering::Relaxed);
        });
        let began = std::time::Instant::now();
        let refused = runs.register("redlines-0123", silent.join("s").to_str().unwrap(), &|| {
            stopped.load(std::sync::atomic::Ordering::Relaxed)
        });
        eprintln!(
            "LIVE stop while registering: {:?} after {:?}",
            refused.is_err(),
            began.elapsed()
        );
        assert!(refused.is_err() && began.elapsed() < Duration::from_secs(3));
        node.stop();
    }

    // ---- A new device's pairing with one setup code (#1338)

    fn short_timing() -> Timing {
        Timing {
            open: std::time::Duration::from_secs(5),
            poll: std::time::Duration::from_millis(20),
            ping_every: std::time::Duration::from_secs(30),
            call: std::time::Duration::from_secs(5),
            pairing_retry: std::time::Duration::from_millis(20),
            pairing_window: std::time::Duration::from_secs(3),
            backoff_start: std::time::Duration::from_millis(20),
            backoff_max: std::time::Duration::from_millis(80),
        }
    }

    /// What `pair_operator` says, and where it ends, for connects that answer as `script` says.
    fn pair_with(
        script: Vec<Result<Option<&'static str>, ChatError>>,
        timing: Timing,
    ) -> (Operator, Vec<Event>, usize) {
        let mut script = script.into_iter();
        let mut tries = 0usize;
        let mut connect = |_: &AtomicBool| {
            tries += 1;
            match script.next() {
                Some(Ok(token)) => Ok(token.map(|text| Secret::new(text).unwrap())),
                Some(Err(error)) => Err(error),
                // Nobody ever approves.
                None => Err(ChatError::Refused(Refusal::PairingRequired {
                    request_id: Some("req-op".into()),
                })),
            }
        };
        let mut events = Vec::new();
        let ended = pair_operator(
            &mut connect,
            &timing,
            "7QF-2K9",
            &AtomicBool::new(false),
            &mut |event| events.push(event),
        );
        (ended, events, tries)
    }

    fn pending() -> Result<Option<&'static str>, ChatError> {
        Err(ChatError::Refused(Refusal::PairingRequired {
            request_id: Some("req-op".into()),
        }))
    }

    #[test]
    fn the_operator_waits_in_place_for_its_approval_and_asks_again_until_then() {
        let (ended, events, tries) = pair_with(
            vec![pending(), pending(), Ok(Some("dt-op"))],
            short_timing(),
        );
        assert!(matches!(ended, Operator::Paired(Some(token)) if token.expose() == "dt-op"));
        assert_eq!(tries, 3);
        // Each wait is said as the chat's request, the first of two, with the code to read.
        assert_eq!(
            events,
            vec![
                Event::Status(Status::Pairing {
                    request_id: Some("req-op".into()),
                    code: "7QF-2K9".into(),
                    again: false,
                    chat: true,
                });
                2
            ]
        );
    }

    #[test]
    fn an_operator_nobody_approves_in_the_window_ends_as_not_approved_and_the_node_never_starts() {
        let timing = Timing {
            pairing_window: std::time::Duration::from_millis(150),
            ..short_timing()
        };
        let (ended, _, tries) = pair_with(Vec::new(), timing);
        assert!(matches!(ended, Operator::Gave(Failure::NotApproved)));
        // It asked again and again meanwhile, which keeps the request alive at the Gateway.
        assert!(tries > 3, "{tries}");
    }

    #[test]
    fn a_code_the_gateway_refuses_ends_it_and_anything_else_leaves_the_chat_for_later() {
        let (ended, _, _) = pair_with(
            vec![Err(ChatError::Refused(Refusal::CodeUsed))],
            short_timing(),
        );
        assert!(matches!(ended, Operator::Gave(Failure::CodeUsed)));
        let (ended, _, _) = pair_with(
            vec![Err(ChatError::Refused(Refusal::TooNew {
                protocol: Some(9),
            }))],
            short_timing(),
        );
        assert!(matches!(
            ended,
            Operator::Gave(Failure::TooNew { protocol: Some(9) })
        ));
        // Out of reach, or refused for a reason the node will meet too: the node goes on.
        for error in [
            ChatError::Unreachable("no route".into()),
            ChatError::Refused(Refusal::BadToken),
            ChatError::Refused(Refusal::Other("busy".into())),
        ] {
            let (ended, _, _) = pair_with(vec![Err(error)], short_timing());
            assert!(matches!(ended, Operator::Paired(None)));
        }
    }

    #[test]
    fn a_blip_while_the_request_waits_is_asked_again_and_never_lets_the_node_go_first() {
        let unreachable = || Err(ChatError::Unreachable("dropped".into()));
        let (ended, _, tries) = pair_with(
            vec![pending(), unreachable(), pending(), Ok(Some("dt-op"))],
            short_timing(),
        );
        assert!(matches!(ended, Operator::Paired(Some(token)) if token.expose() == "dt-op"));
        assert_eq!(tries, 4);
        // Out of reach to the end of the window: the approval didn't arrive, and the node waits.
        let timing = Timing {
            pairing_window: std::time::Duration::from_millis(150),
            ..short_timing()
        };
        let mut script = vec![pending()];
        script.extend((0..200).map(|_| unreachable()));
        let (ended, _, _) = pair_with(script, timing);
        assert!(
            matches!(ended, Operator::Gave(Failure::Other { ref message }) if message == CHAT_APPROVAL_LOST)
        );
        // A first try that reaches nothing leaves the chat for later, as before.
        let (ended, _, _) = pair_with(vec![unreachable()], short_timing());
        assert!(matches!(ended, Operator::Paired(None)));
    }

    #[test]
    fn a_stop_ends_the_wait() {
        let stop = AtomicBool::new(true);
        let ended = pair_operator(
            &mut |_: &AtomicBool| {
                Err(ChatError::Refused(Refusal::PairingRequired {
                    request_id: None,
                }))
            },
            &short_timing(),
            "7QF-2K9",
            &stop,
            &mut |_| {},
        );
        assert!(matches!(ended, Operator::Stopped));
    }

    /// A Gateway as OpenClaw 2026.10.9 treats a setup code (`verifyDeviceBootstrapToken`): the code
    /// is bound to the first role that offers it until a connect with it succeeds, and a connect of
    /// the other role meanwhile is refused with `bootstrap_token_invalid`. Each role's request is
    /// approved after `approve_after` connects that wait. What happened to each connect is kept.
    mod pending_profile {
        use std::collections::HashSet;
        use std::net::TcpListener;
        use std::sync::{Arc, Mutex};

        use serde_json::{Value, json};
        use tungstenite::{Message, WebSocket};

        use super::super::super::gateway::{Target, target};

        pub(super) const CODE: &str = "bootstrap-code-1338";

        #[derive(Default)]
        struct State {
            pending: Option<String>,
            approved: HashSet<String>,
            waits: std::collections::HashMap<String, usize>,
        }

        pub(super) struct Gateway {
            pub(super) target: Target,
            pub(super) log: Arc<Mutex<Vec<String>>>,
        }

        fn read(socket: &mut WebSocket<std::net::TcpStream>) -> Option<Value> {
            loop {
                match socket.read() {
                    Ok(Message::Text(text)) => return serde_json::from_str(text.as_str()).ok(),
                    Ok(Message::Close(_)) | Err(_) => return None,
                    Ok(_) => {}
                }
            }
        }

        fn say(socket: &mut WebSocket<std::net::TcpStream>, value: Value) {
            let _ = socket.send(Message::text(value.to_string()));
        }

        pub(super) fn gateway(approve_after: usize) -> Gateway {
            gateway_dropping(approve_after, None)
        }

        /// The same, closing connection `drop` (counted from 0) without a word, as a network
        /// that blips does.
        pub(super) fn gateway_dropping(approve_after: usize, drop: Option<usize>) -> Gateway {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let log: Arc<Mutex<Vec<String>>> = Arc::default();
            let said = Arc::clone(&log);
            std::thread::spawn(move || {
                let mut state = State::default();
                for n in 0.. {
                    let Ok((stream, _)) = listener.accept() else {
                        return;
                    };
                    let Ok(mut socket) = tungstenite::accept(stream) else {
                        continue;
                    };
                    if drop == Some(n) {
                        let _ = socket.close(None);
                        said.lock().unwrap().push("dropped".to_owned());
                        continue;
                    }
                    say(
                        &mut socket,
                        json!({"type": "event", "event": "connect.challenge",
                            "payload": {"nonce": format!("n{n}")}}),
                    );
                    let Some(connect) = read(&mut socket) else {
                        continue;
                    };
                    let id = connect["id"].clone();
                    let params = &connect["params"];
                    let role = params["role"].as_str().unwrap_or_default().to_owned();
                    let code = params["auth"]["bootstrapToken"].as_str();
                    let refuse =
                        |socket: &mut WebSocket<_>, code: &str, message: &str, details: Value| {
                            say(
                                socket,
                                json!({"type": "res", "id": id, "ok": false,
                                "error": {"code": code, "message": message, "details": details}}),
                            );
                        };
                    let outcome = if code == Some(CODE) {
                        if state.pending.as_deref().is_some_and(|bound| bound != role) {
                            refuse(
                                &mut socket,
                                "UNAUTHORIZED",
                                "unauthorized: bootstrap_token_invalid",
                                json!({"code": "bootstrap_token_invalid"}),
                            );
                            "bootstrap_token_invalid"
                        } else if state.approved.contains(&role) {
                            // Redeemed: the profile it was bound to is cleared.
                            state.pending = None;
                            say(
                                &mut socket,
                                json!({"type": "res", "id": id, "ok": true, "payload": {
                                    "type": "hello-ok", "protocol": params["maxProtocol"],
                                    "auth": {"deviceToken": format!("dt-{role}")}}}),
                            );
                            "hello"
                        } else {
                            state.pending = Some(role.clone());
                            let waited = state.waits.entry(role.clone()).or_default();
                            *waited += 1;
                            if *waited >= approve_after {
                                // The owner says yes: the next connect of this role is let in.
                                state.approved.insert(role.clone());
                            }
                            refuse(
                                &mut socket,
                                "NOT_PAIRED",
                                "pairing required",
                                json!({"requestId": format!("req-{role}")}),
                            );
                            "pending"
                        }
                    } else {
                        refuse(&mut socket, "UNAUTHORIZED", "unauthorized", json!({}));
                        "refused"
                    };
                    said.lock().unwrap().push(format!("{role} {outcome}"));
                    // A node let in publishes its tools and stays: the rest is read until it goes.
                    if outcome == "hello" && role == "node" {
                        while read(&mut socket).is_some() {}
                    }
                }
            });
            Gateway {
                target: target(&format!("ws://127.0.0.1:{port}"), None).unwrap(),
                log,
            }
        }
    }

    /// The node's token, as the Gateway gave it.
    struct Kept(Arc<Mutex<Option<String>>>);
    impl TokenStore for Kept {
        fn keep(&mut self, token: Secret) {
            *self.0.lock().unwrap() = Some(token.expose().to_owned());
        }
        fn get(&self) -> Option<Secret> {
            self.0
                .lock()
                .unwrap()
                .as_deref()
                .and_then(|text| Secret::new(text).ok())
        }
    }

    /// #1338's "done when": a new device pairs with one code. The operator's request goes pending,
    /// is approved, and the operator connects and keeps its token; then the node's request goes
    /// pending, is approved, and the node connects. The Gateway never refuses the code as used.
    #[test]
    fn a_new_device_pairs_both_roles_with_one_setup_code_one_after_the_other() {
        let gateway = pending_profile::gateway(3);
        let config = || Config {
            target: gateway.target.clone(),
            identity: Identity::from_seed(&"03".repeat(32)).unwrap(),
            display_name: "Redlines on Ada's MacBook".into(),
            version: "0.2.0".into(),
            timing: short_timing(),
        };
        let code = || Credential::SetupCode(Secret::new(pending_profile::CODE).unwrap());
        let operator_token: Arc<Mutex<Option<String>>> = Arc::default();
        let kept = Arc::clone(&operator_token);
        let events: Arc<Mutex<Vec<Event>>> = Arc::default();
        let sink = Arc::clone(&events);
        let node = start_after(
            config(),
            code(),
            Arc::new(Tools {
                runs: Arc::default(),
            }),
            Box::new(Kept(Arc::default())),
            Box::new(move |event| sink.lock().unwrap().push(event)),
            Some(operator_first(
                config(),
                code(),
                Box::new(move |token| *kept.lock().unwrap() = Some(token.expose().to_owned())),
            )),
        );
        let began = Instant::now();
        while !events
            .lock()
            .unwrap()
            .iter()
            .any(|event| matches!(event, Event::Status(Status::Connected { .. })))
        {
            assert!(
                began.elapsed() < std::time::Duration::from_secs(10),
                "never connected: {:?} {:?}",
                events.lock().unwrap(),
                gateway.log.lock().unwrap()
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        node.stop();
        assert_eq!(
            operator_token.lock().unwrap().as_deref(),
            Some("dt-operator")
        );
        let log = gateway.log.lock().unwrap().clone();
        assert_eq!(
            log,
            [
                "operator pending",
                "operator pending",
                "operator pending",
                "operator hello",
                "node pending",
                "node pending",
                "node pending",
                "node hello"
            ],
        );
        // The sheet saw the chat's request, then the node's, and never a code that was used.
        let statuses: Vec<Status> = events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|event| match event {
                Event::Status(status) => Some(status.clone()),
                Event::Called { .. } => None,
            })
            .collect();
        let chat = statuses
            .iter()
            .position(|status| matches!(status, Status::Pairing { chat: true, .. }))
            .expect("the chat's request");
        let node_request = statuses
            .iter()
            .position(|status| matches!(status, Status::Pairing { chat: false, .. }))
            .expect("the node's request");
        assert!(chat < node_request);
        assert!(
            !statuses
                .iter()
                .any(|status| matches!(status, Status::Failed(_)))
        );
    }

    /// A connection the Gateway drops while the operator's request waits is asked again: the node
    /// still waits for the operator, and the code is never refused.
    #[test]
    fn a_dropped_poll_mid_wait_keeps_the_order() {
        let gateway = pending_profile::gateway_dropping(3, Some(1));
        let config = || Config {
            target: gateway.target.clone(),
            identity: Identity::from_seed(&"05".repeat(32)).unwrap(),
            display_name: "Redlines on Ada's MacBook".into(),
            version: "0.2.0".into(),
            timing: short_timing(),
        };
        let code = || Credential::SetupCode(Secret::new(pending_profile::CODE).unwrap());
        let events: Arc<Mutex<Vec<Event>>> = Arc::default();
        let sink = Arc::clone(&events);
        let node = start_after(
            config(),
            code(),
            Arc::new(Tools {
                runs: Arc::default(),
            }),
            Box::new(Kept(Arc::default())),
            Box::new(move |event| sink.lock().unwrap().push(event)),
            Some(operator_first(config(), code(), Box::new(|_| {}))),
        );
        let began = Instant::now();
        while !events
            .lock()
            .unwrap()
            .iter()
            .any(|event| matches!(event, Event::Status(Status::Connected { .. })))
        {
            assert!(
                began.elapsed() < std::time::Duration::from_secs(10),
                "never connected: {:?}",
                gateway.log.lock().unwrap()
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        node.stop();
        let log = gateway.log.lock().unwrap().clone();
        assert_eq!(log[..2], ["operator pending", "dropped"]);
        // No node connect came before the operator's hello, and none was refused the code.
        let hello = log
            .iter()
            .position(|line| line == "operator hello")
            .unwrap();
        assert!(log[..hello].iter().all(|line| !line.starts_with("node")));
        assert!(
            !log.iter()
                .any(|line| line.contains("bootstrap_token_invalid"))
        );
        assert_eq!(log.last().map(String::as_str), Some("node hello"));
    }

    /// Before #1338 the node offered the code while the operator's request still waited, and this
    /// Gateway refused it as `bootstrap_token_invalid`, which the sheet called a used code.
    #[test]
    fn the_node_offering_the_code_while_the_operator_waits_is_what_the_gateway_refuses() {
        let gateway = pending_profile::gateway(100);
        let config = Config {
            target: gateway.target.clone(),
            identity: Identity::from_seed(&"04".repeat(32)).unwrap(),
            display_name: "Redlines on Ada's MacBook".into(),
            version: "0.2.0".into(),
            timing: short_timing(),
        };
        let code = Credential::SetupCode(Secret::new(pending_profile::CODE).unwrap());
        let refused = connect_operator(&config, &code, &AtomicBool::new(false));
        assert!(matches!(
            refused,
            Err(ChatError::Refused(Refusal::PairingRequired { .. }))
        ));
        let events: Arc<Mutex<Vec<Event>>> = Arc::default();
        let sink = Arc::clone(&events);
        let node = start_after(
            config,
            code,
            Arc::new(Tools {
                runs: Arc::default(),
            }),
            Box::new(Kept(Arc::default())),
            Box::new(move |event| sink.lock().unwrap().push(event)),
            None,
        );
        let began = Instant::now();
        while !events
            .lock()
            .unwrap()
            .iter()
            .any(|event| matches!(event, Event::Status(Status::Failed(_))))
        {
            assert!(began.elapsed() < std::time::Duration::from_secs(10));
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        node.stop();
        assert!(
            gateway
                .log
                .lock()
                .unwrap()
                .contains(&"node bootstrap_token_invalid".to_owned())
        );
    }
}
