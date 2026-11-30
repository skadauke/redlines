//! The default app for Markdown files and for `.qmd` files: which app opens them, and making
//! Redlines that app, from Preferences › General › Make Redlines the Default. macOS keeps the
//! choice by the app's identifier, so it holds for every copy of Redlines, and Finder's Get Info
//! changes it too.
//!
//! An app opens a type of file, not an extension. `.md` files have Apple's Markdown type, which no
//! app's claim beats. `.qmd` has no type of Apple's: the type macOS gives it on this Mac is
//! Quarto's own where no app claims the extension, another app's where one does, or one made from
//! the extension alone where nobody declares it, and another app's type covers its other
//! extensions too (`.rmd` and `.mdx`, say). So the button asks for `.qmd` files by whichever type
//! macOS gives them when it runs, which names no other app in the code, and the row says which
//! extensions come with it (#1559).
//!
//! This module decides from facts that the caller gathers, so that the decisions can be tested on
//! any system; `macos` gathers them from LaunchServices (`NSWorkspace`, macOS 12 and later) and
//! asks it to make the change. Nothing changes the default but the button.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

/// The type macOS gives Markdown files, which the bundle declares that Redlines opens
/// (`document-types.plist`).
pub const MARKDOWN: &str = "net.daringfireball.markdown";

/// What the system does about the default app.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum System {
    /// macOS 12 or later, which says which app opens a type and changes it when asked.
    Mac,
    /// An older macOS, where the person changes it in Finder.
    OlderMac,
    /// Windows or Linux, where Redlines doesn't change it.
    #[default]
    Other,
}

/// An app that opens Markdown files: its name, as Finder shows it, and the identifier it says it
/// has, if it says.
#[derive(Clone, Debug, PartialEq)]
pub struct Handler {
    pub name: String,
    pub identifier: Option<String>,
}

/// What the decisions go by.
#[derive(Debug, Default)]
pub struct Facts {
    pub system: System,
    /// The app bundle this copy of Redlines runs from, if it runs from one (`tauri dev` doesn't).
    pub bundle: Option<PathBuf>,
    /// Where the app really is, when macOS runs a translocated copy of it.
    pub original: Option<PathBuf>,
    /// The app that opens Markdown files now, if macOS says.
    pub handler: Option<Handler>,
    /// What macOS says of the type that `.qmd` files have, if it says.
    pub qmd: Option<QmdType>,
}

/// The type that `.qmd` files have on this Mac, and who opens it. An app opens a type, so the app
/// that opens it opens every extension that has it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct QmdType {
    /// The app that opens files of that type now, if macOS says.
    pub handler: Option<Handler>,
    /// The other filename extensions that have this type, in lower case and in order: making
    /// Redlines the app that opens it takes those files too. Empty where only `.qmd` files have it.
    pub also: Vec<String>,
}

/// A kind of file that the button asks macOS to open in Redlines.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// Markdown files, by Markdown's type (`MARKDOWN`).
    Markdown,
    /// `.qmd` files, by the type this Mac gives them.
    Qmd,
}

/// Which app opens Markdown files, as Preferences says. The window tells them by `status`.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DefaultApp {
    /// Redlines does: whichever copy macOS opens.
    Redlines,
    /// Another app does, by its name, or none does.
    Other { app: Option<String> },
    /// Nobody can say here: an older macOS, Windows or Linux.
    Unknown,
}

/// Which app opens `.qmd` files, as Preferences says. The window tells them by `status`.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum QmdOpens {
    /// Redlines does: whichever copy macOS opens.
    Redlines,
    /// Another app does, by its name, or none does. `also` lists the other extensions that have the
    /// same type, which making Redlines the default takes too.
    Other {
        app: Option<String>,
        also: Vec<String>,
    },
}

/// What Preferences is told when it opens: which app opens Markdown files, and, where macOS says,
/// which app opens `.qmd` files.
#[derive(Debug, PartialEq, Serialize)]
pub struct DefaultApps {
    #[serde(flatten)]
    pub markdown: DefaultApp,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qmd: Option<QmdOpens>,
}

/// What making Redlines the default app did. The window tells them by `outcome`.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum Changed {
    /// Markdown files open in Redlines now, or did already.
    Made,
    /// macOS kept the app that opens them, by its name, if any: the person said no, where macOS
    /// asked them.
    Kept { app: Option<String> },
}

/// What the button did: for Markdown files, and for `.qmd` files where it asked for them.
#[derive(Debug, PartialEq, Serialize)]
pub struct Made {
    #[serde(flatten)]
    pub markdown: Changed,
    /// Nothing of `.qmd` files where they weren't asked for: Redlines opens them already, macOS
    /// says nothing of their type, or the person said no to Markdown first.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qmd: Option<Changed>,
}

/// What pressing the button does, when it doesn't refuse.
#[derive(Debug, PartialEq)]
pub enum Plan {
    /// Nothing: Redlines opens Markdown files and `.qmd` files already.
    Already,
    /// Asks macOS to open the kinds of file named in the app at this path, the one that runs:
    /// those that another app opens.
    Ask {
        bundle: PathBuf,
        markdown: bool,
        qmd: bool,
    },
}

/// What macOS answered when it was asked.
#[derive(Debug, PartialEq)]
pub enum Answer {
    /// It made the change.
    Done,
    /// The person cancelled, where macOS asked them.
    Cancelled,
    /// It couldn't, as it says.
    Failed(String),
}

/// What the button says off the Mac.
const MAC_ONLY: &str = "Redlines can be made the default app for Markdown only on the Mac.";

/// What it says on a macOS that can't be asked: the way to do it in Finder.
const IN_FINDER: &str = "On this version of macOS, choose Redlines in a Markdown file’s Get Info \
                         window, under Open With, then click Change All.";

/// What it says to a program that runs outside an app bundle, as `tauri dev` runs it.
const OUTSIDE_A_BUNDLE: &str =
    "Redlines wasn’t made the default app: this copy of Redlines runs outside an app bundle.";

/// What it says to a copy of the app that won't stay where it runs.
const MOVE_FIRST: &str = "Redlines wasn’t made the default app: this copy of Redlines won’t stay \
                          where it is. Move Redlines to your Applications folder, and open it \
                          from there.";

/// Whether `handler` is a copy of the app whose identifier is `identifier`: macOS keeps the default
/// by identifier, whatever the copy is called or wherever it is.
fn is_this_app(handler: Option<&Handler>, identifier: &str) -> bool {
    handler.and_then(|handler| handler.identifier.as_deref()) == Some(identifier)
}

/// Which app opens Markdown files, as the app whose identifier is `identifier` says.
pub fn state(facts: &Facts, identifier: &str) -> DefaultApp {
    if facts.system != System::Mac {
        return DefaultApp::Unknown;
    }
    if is_this_app(facts.handler.as_ref(), identifier) {
        return DefaultApp::Redlines;
    }
    DefaultApp::Other {
        app: facts.handler.as_ref().map(|handler| handler.name.clone()),
    }
}

/// Which app opens `.qmd` files, as the app whose identifier is `identifier` says: none where macOS
/// says nothing of their type, or can't be asked.
pub fn qmd_state(facts: &Facts, identifier: &str) -> Option<QmdOpens> {
    if facts.system != System::Mac {
        return None;
    }
    let qmd = facts.qmd.as_ref()?;
    Some(if is_this_app(qmd.handler.as_ref(), identifier) {
        QmdOpens::Redlines
    } else {
        QmdOpens::Other {
            app: qmd.handler.as_ref().map(|handler| handler.name.clone()),
            also: qmd.also.clone(),
        }
    })
}

/// What pressing the button does, or the sentence it refuses with. A kind of file is asked for when
/// another app opens it, or none: Markdown files, and `.qmd` files where macOS gives them a type.
/// Nothing is asked when Redlines opens both already, whichever copy runs. A copy that won't stay
/// where it runs is refused before anything is asked, as the command line refuses it
/// (`command_line.rs`): one on its disk image or another disk in /Volumes, or one that macOS runs
/// translocated, which would leave macOS no copy to open the files in once it is gone.
pub fn plan(facts: &Facts, identifier: &str) -> Result<Plan, String> {
    match facts.system {
        System::Mac => {}
        System::OlderMac => return Err(IN_FINDER.to_owned()),
        System::Other => return Err(MAC_ONLY.to_owned()),
    }
    let markdown = !is_this_app(facts.handler.as_ref(), identifier);
    let qmd = facts
        .qmd
        .as_ref()
        .is_some_and(|qmd| !is_this_app(qmd.handler.as_ref(), identifier));
    if !markdown && !qmd {
        return Ok(Plan::Already);
    }
    let Some(bundle) = &facts.bundle else {
        return Err(OUTSIDE_A_BUNDLE.to_owned());
    };
    if crate::install::may_be_on_image(bundle, facts.original.as_deref()) {
        return Err(MOVE_FIRST.to_owned());
    }
    Ok(Plan::Ask {
        bundle: bundle.clone(),
        markdown,
        qmd,
    })
}

/// What the pane is told once macOS has answered: `after`, the app that opens Markdown files then,
/// decides, and a failure is said only when Redlines doesn't open them.
pub fn outcome(
    answer: Answer,
    after: Option<&Handler>,
    identifier: &str,
) -> Result<Changed, String> {
    if is_this_app(after, identifier) {
        return Ok(Changed::Made);
    }
    match answer {
        Answer::Failed(why) => Err(format!("Redlines wasn’t made the default app: {why}")),
        Answer::Done | Answer::Cancelled => Ok(Changed::Kept {
            app: after.map(|handler| handler.name.clone()),
        }),
    }
}

/// How many times the app reads which app opens Markdown files after macOS says it made the change,
/// and the pause between reads: the change can take a moment to reach the app.
const READS_AFTER: u32 = 10;
const READ_PAUSE: Duration = Duration::from_millis(100);

/// The app that opens Markdown files once macOS has answered, by `read`. After a change macOS says
/// it made, a read can come too soon to see it, so the app reads again after `pause` until it sees
/// Redlines, `reads` times in all. Any other answer is read once.
pub fn read_after(
    answer: &Answer,
    identifier: &str,
    reads: u32,
    mut read: impl FnMut() -> Option<Handler>,
    mut pause: impl FnMut(),
) -> Option<Handler> {
    let mut after = read();
    for _ in 1..reads {
        if *answer != Answer::Done || is_this_app(after.as_ref(), identifier) {
            break;
        }
        pause();
        after = read();
    }
    after
}

/// Makes Redlines the default app for the kinds of file that `plan` names, asking macOS for each in
/// turn, Markdown first, with `ask`, which waits for macOS and the person, and reading who opens
/// it afterwards with `read`, as `read_after` does. Each kind is told by what opens it after the
/// change, as `outcome` says. If the person says no where macOS asks, or macOS refuses with an
/// error, no more is asked: what they declined stays declined, and an answer that comes later would
/// only be lost behind the failure. So `.qmd` files are left out of the answer. A failure macOS
/// reports is the answer, with its reason, unless Redlines opens the files all the same; but one
/// for `.qmd` files after Markdown files were asked for is told as the files still not opening in
/// Redlines, so that it hides nothing that was made.
pub fn make(
    plan: &Plan,
    identifier: &str,
    mut ask: impl FnMut(&Path, Kind) -> Answer,
    mut read: impl FnMut(Kind) -> Option<Handler>,
    mut pause: impl FnMut(),
) -> Result<Made, String> {
    let Plan::Ask {
        bundle,
        markdown: ask_markdown,
        qmd: ask_qmd,
    } = plan
    else {
        return Ok(Made {
            markdown: Changed::Made,
            qmd: None,
        });
    };
    let mut stopped = false;
    let mut one = |kind: Kind| -> Option<Result<Changed, String>> {
        if stopped {
            return None;
        }
        let answer = ask(bundle, kind);
        stopped = answer != Answer::Done;
        let after = read_after(&answer, identifier, READS_AFTER, || read(kind), &mut pause);
        Some(outcome(answer, after.as_ref(), identifier))
    };
    // Redlines opens what isn't asked for: it was so already.
    let markdown = if *ask_markdown {
        one(Kind::Markdown).unwrap_or(Ok(Changed::Made))
    } else {
        Ok(Changed::Made)
    };
    let qmd = if *ask_qmd { one(Kind::Qmd) } else { None };
    match (markdown, qmd) {
        (Err(why), _) => Err(why),
        (Ok(markdown), None) => Ok(Made {
            markdown,
            qmd: None,
        }),
        (Ok(markdown), Some(Ok(qmd))) => Ok(Made {
            markdown,
            qmd: Some(qmd),
        }),
        (Ok(markdown), Some(Err(_))) if *ask_markdown => Ok(Made {
            markdown,
            qmd: Some(Changed::Kept { app: None }),
        }),
        (Ok(_), Some(Err(why))) => Err(why),
    }
}

/// The app at `bundle`, as Preferences names it: as Finder does, without `.app`, and by the
/// identifier in its `Info.plist`.
pub fn handler_at(bundle: &Path) -> Handler {
    let name = bundle.file_stem().unwrap_or(bundle.as_os_str());
    Handler {
        name: name.to_string_lossy().into_owned(),
        identifier: crate::install::bundle_identifier(bundle),
    }
}

/// Which app opens Markdown files now, and `.qmd` files where macOS says, for Preferences ›
/// General, which asks when it opens.
#[tauri::command(async)]
pub fn default_app(app: AppHandle) -> DefaultApps {
    let facts = facts();
    let identifier = &app.config().identifier;
    DefaultApps {
        markdown: state(&facts, identifier),
        qmd: qmd_state(&facts, identifier),
    }
}

/// Makes Redlines the default app for Markdown files and `.qmd` files, when the person presses Make
/// Redlines the Default: says what macOS did, or refuses with the sentence that says why it wasn't
/// asked or couldn't. macOS may ask the person first, so the wait is on a thread of its own.
#[tauri::command]
pub async fn make_default_app(app: AppHandle) -> Result<Made, String> {
    let identifier = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plan = plan(&facts(), &identifier)?;
        make(&plan, &identifier, ask, handler, || {
            std::thread::sleep(READ_PAUSE)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The facts on this Mac: what it can be asked, the copy that runs, and the app that opens Markdown
/// files now.
#[cfg(target_os = "macos")]
fn facts() -> Facts {
    use crate::install::macos::{running_bundle, translocated_original};

    let bundle = running_bundle();
    let original = bundle.as_deref().and_then(translocated_original);
    Facts {
        system: macos::system(),
        bundle,
        original,
        handler: macos::handler(Kind::Markdown),
        qmd: macos::qmd(),
    }
}

#[cfg(target_os = "macos")]
use macos::{ask, handler};

/// Off the Mac, nothing can be told or asked.
#[cfg(not(target_os = "macos"))]
fn facts() -> Facts {
    Facts::default()
}

#[cfg(not(target_os = "macos"))]
fn handler(_kind: Kind) -> Option<Handler> {
    None
}

#[cfg(not(target_os = "macos"))]
fn ask(_bundle: &Path, _kind: Kind) -> Answer {
    Answer::Failed(MAC_ONLY.to_owned())
}

#[cfg(target_os = "macos")]
mod macos {
    use std::path::Path;
    use std::sync::mpsc;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
    use objc2::{msg_send, sel};
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{
        NSArray, NSCocoaErrorDomain, NSDictionary, NSError, NSString, NSURL, NSUserCancelledError,
    };

    use super::{Answer, Handler, Kind, MARKDOWN, QmdType, System, handler_at};

    /// Markdown's type, a `UTType`. The class is looked up when the app runs rather than linked:
    /// macOS 11 brought it, and an older macOS must still start the app.
    fn markdown() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"UTType")?;
        let identifier = NSString::from_str(MARKDOWN);
        // SAFETY: `+[UTType typeWithIdentifier:]` takes a string, and gives a type or nil.
        unsafe { msg_send![class, typeWithIdentifier: &*identifier] }
    }

    /// Whether macOS says which app opens a type, and changes it when asked: macOS 12 and later.
    pub fn system() -> System {
        let workspace = NSWorkspace::sharedWorkspace();
        let answers = workspace.respondsToSelector(sel!(URLForApplicationToOpenContentType:))
            && workspace.respondsToSelector(sel!(
                setDefaultApplicationAtURL:toOpenContentType:completionHandler:
            ));
        if answers && markdown().is_some() {
            System::Mac
        } else {
            System::OlderMac
        }
    }

    /// The type `.qmd` files have on this Mac, a `UTType`: Quarto's, another app's, or one made from
    /// the extension where nobody declares it. It is read each time it is needed, since an app
    /// installed meanwhile can change it.
    fn qmd_type() -> Option<Retained<AnyObject>> {
        file_type("qmd")
    }

    /// The type that files with this extension have, a `UTType`.
    fn file_type(extension: &str) -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"UTType")?;
        let extension = NSString::from_str(extension);
        // SAFETY: `+[UTType typeWithFilenameExtension:]` takes a string, and gives a type or nil.
        unsafe { msg_send![class, typeWithFilenameExtension: &*extension] }
    }

    /// The type of a kind of file, if macOS has one.
    fn type_of(kind: Kind) -> Option<Retained<AnyObject>> {
        match kind {
            Kind::Markdown => markdown(),
            Kind::Qmd => qmd_type(),
        }
    }

    /// What macOS says of the type `.qmd` files have, and who opens it: None where macOS has no type
    /// for the extension.
    pub fn qmd() -> Option<QmdType> {
        let found = qmd_type()?;
        Some(QmdType {
            handler: handler(Kind::Qmd),
            also: also_with(&found),
        })
    }

    /// The other filename extensions that have the type `found`, as the type itself lists them
    /// (`UTType.tags`), in lower case and in order. A type lists extensions that another type wins:
    /// another app's Markdown type lists `md`, and `.md` files have Apple's, which no app's claim
    /// beats. So each extension is asked what type its files have, and counts only if it is this one.
    fn also_with(found: &AnyObject) -> Vec<String> {
        // SAFETY: a type has tags, a dictionary of arrays of strings, by class of tag.
        let tags: Option<Retained<NSDictionary<NSString, NSArray<NSString>>>> =
            unsafe { msg_send![found, tags] };
        let extensions = tags.and_then(|tags| {
            let class = NSString::from_str("public.filename-extension");
            tags.objectForKey(&class)
        });
        let mut also: Vec<String> = extensions
            .map(|names| {
                names
                    .iter()
                    .map(|name| name.to_string().to_lowercase())
                    .collect()
            })
            .unwrap_or_default();
        also.retain(|extension| {
            extension != "qmd"
                && file_type(extension).is_some_and(|other| {
                    // SAFETY: `-[NSObject isEqual:]` takes an object, and says yes or no.
                    unsafe { msg_send![&*other, isEqual: found] }
                })
        });
        also.sort();
        also.dedup();
        also
    }

    /// The app that opens files of this kind now, if macOS says.
    pub fn handler(kind: Kind) -> Option<Handler> {
        let workspace = NSWorkspace::sharedWorkspace();
        if !workspace.respondsToSelector(sel!(URLForApplicationToOpenContentType:)) {
            return None;
        }
        let found = type_of(kind)?;
        // SAFETY: the method is there (above); it takes a type, and gives an app's URL or nil.
        let url: Option<Retained<NSURL>> =
            unsafe { msg_send![&*workspace, URLForApplicationToOpenContentType: &*found] };
        Some(handler_at(&url?.to_file_path()?))
    }

    /// Asks macOS to open files of this kind in the app at `bundle`, and waits for its answer, which
    /// may wait for the person: never on the main thread. Only `system` says it can be asked.
    pub fn ask(bundle: &Path, kind: Kind) -> Answer {
        let Some(found) = type_of(kind) else {
            return Answer::Failed(match kind {
                Kind::Markdown => "macOS doesn’t know what Markdown is".to_owned(),
                Kind::Qmd => "macOS doesn’t know what .qmd files are".to_owned(),
            });
        };
        let Some(url) = NSURL::from_directory_path(bundle) else {
            return Answer::Failed(format!("macOS can’t find {}", bundle.display()));
        };
        let (sender, answer) = mpsc::channel();
        let answered = RcBlock::new(move |error: *mut NSError| {
            // SAFETY: macOS gives nil or an error that lives through the call.
            let error = unsafe { error.as_ref() };
            let _ = sender.send(error.map_or(Answer::Done, answer_to));
        });
        let workspace = NSWorkspace::sharedWorkspace();
        // SAFETY: macOS 12 and later have the method (`system`). It takes the app's URL, a type and
        // a block, which it keeps until it calls it, once, with nil or an error.
        let _: () = unsafe {
            msg_send![
                &*workspace,
                setDefaultApplicationAtURL: &*url,
                toOpenContentType: &*found,
                completionHandler: &*answered
            ]
        };
        // macOS has its own copy of the block. One it lets go of without calling drops the sender.
        drop(answered);
        answer
            .recv()
            .unwrap_or_else(|_| Answer::Failed("macOS didn’t answer".to_owned()))
    }

    /// The person cancelled, where macOS asked them, or what macOS said went wrong.
    fn answer_to(error: &NSError) -> Answer {
        // SAFETY: a constant string of Foundation's.
        let cocoa = unsafe { NSCocoaErrorDomain };
        if error.code() == NSUserCancelledError && error.domain().isEqualToString(cocoa) {
            Answer::Cancelled
        } else {
            Answer::Failed(error.localizedDescription().to_string())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REDLINES: &str = "md.redlines.editor";
    const INSTALLED: &str = "/Applications/Redlines.app";

    fn app(name: &str, identifier: &str) -> Handler {
        Handler {
            name: name.to_owned(),
            identifier: Some(identifier.to_owned()),
        }
    }

    fn text_edit() -> Handler {
        app("TextEdit", "com.apple.TextEdit")
    }

    /// A Mac that can be asked, with this copy of the app at `bundle`, and `handler` opening
    /// Markdown files.
    fn mac(bundle: Option<&str>, handler: Option<Handler>) -> Facts {
        Facts {
            system: System::Mac,
            bundle: bundle.map(PathBuf::from),
            original: None,
            handler,
            qmd: None,
        }
    }

    #[test]
    fn preferences_says_which_app_opens_markdown_files() {
        assert_eq!(
            state(&mac(Some(INSTALLED), Some(text_edit())), REDLINES),
            DefaultApp::Other {
                app: Some("TextEdit".to_owned())
            }
        );
        assert_eq!(
            state(&mac(Some(INSTALLED), None), REDLINES),
            DefaultApp::Other { app: None }
        );
        // Redlines by its identifier, whichever copy macOS opens, and whatever it is called.
        for copy in [app("Redlines", REDLINES), app("Redlines 0.1", REDLINES)] {
            assert_eq!(
                state(&mac(Some(INSTALLED), Some(copy)), REDLINES),
                DefaultApp::Redlines
            );
        }
        // An app called Redlines with another identifier, or none, is another app.
        let named = Handler {
            name: "Redlines".to_owned(),
            identifier: None,
        };
        for other in [named, app("Redlines", "com.example.redlines")] {
            assert_eq!(
                state(&mac(Some(INSTALLED), Some(other)), REDLINES),
                DefaultApp::Other {
                    app: Some("Redlines".to_owned())
                }
            );
        }
    }

    #[test]
    fn nobody_can_say_on_an_older_macos_or_off_the_mac() {
        for system in [System::OlderMac, System::Other] {
            let facts = Facts {
                system,
                ..mac(Some(INSTALLED), Some(text_edit()))
            };
            assert_eq!(state(&facts, REDLINES), DefaultApp::Unknown, "{system:?}");
        }
    }

    #[test]
    fn the_button_asks_macos_to_open_markdown_files_in_the_copy_that_runs() {
        for bundle in [INSTALLED, "/Users/ada/Applications/Redlines.app"] {
            assert_eq!(
                plan(&mac(Some(bundle), Some(text_edit())), REDLINES),
                Ok(asks(bundle, true, false))
            );
            assert_eq!(
                plan(&mac(Some(bundle), None), REDLINES),
                Ok(asks(bundle, true, false))
            );
        }
    }

    #[test]
    fn nothing_is_asked_when_redlines_opens_markdown_files_already() {
        // Whichever copy runs, and wherever: there is nothing to change.
        for bundle in [
            Some(INSTALLED),
            Some("/Volumes/Redlines/Redlines.app"),
            None,
        ] {
            assert_eq!(
                plan(&mac(bundle, Some(app("Redlines", REDLINES))), REDLINES),
                Ok(Plan::Already),
                "{bundle:?}"
            );
        }
    }

    #[test]
    fn a_copy_that_wont_stay_where_it_runs_is_refused_before_anything_is_asked() {
        // On its disk image, or another disk in /Volumes: the copy goes when the disk does.
        for bundle in [
            "/Volumes/Redlines/Redlines.app",
            "/Volumes/Backup/Applications/Redlines.app",
        ] {
            assert_eq!(
                plan(&mac(Some(bundle), Some(text_edit())), REDLINES),
                Err(MOVE_FIRST.to_owned()),
                "{bundle}"
            );
        }
        // Translocated by macOS, from wherever it really is.
        let translocated = Facts {
            original: Some(PathBuf::from("/Users/ada/Downloads/Redlines.app")),
            ..mac(
                Some("/private/var/folders/x/T/AppTranslocation/1/d/Redlines.app"),
                Some(text_edit()),
            )
        };
        assert_eq!(plan(&translocated, REDLINES), Err(MOVE_FIRST.to_owned()));
    }

    #[test]
    fn a_program_outside_an_app_bundle_is_refused() {
        assert_eq!(
            plan(&mac(None, Some(text_edit())), REDLINES),
            Err(OUTSIDE_A_BUNDLE.to_owned())
        );
    }

    #[test]
    fn an_older_macos_is_shown_the_way_in_finder_and_elsewhere_the_mac_is_named() {
        let older = Facts {
            system: System::OlderMac,
            ..mac(Some(INSTALLED), None)
        };
        assert_eq!(plan(&older, REDLINES), Err(IN_FINDER.to_owned()));
        let elsewhere = Facts {
            system: System::Other,
            ..mac(Some(INSTALLED), None)
        };
        assert_eq!(plan(&elsewhere, REDLINES), Err(MAC_ONLY.to_owned()));
    }

    #[test]
    fn what_macos_says_afterwards_decides_what_the_pane_is_told() {
        let redlines = app("Redlines", REDLINES);
        assert_eq!(
            outcome(Answer::Done, Some(&redlines), REDLINES),
            Ok(Changed::Made)
        );
        // Done, but another app opens them still, or the person kept it where macOS asked.
        for answer in [Answer::Done, Answer::Cancelled] {
            assert_eq!(
                outcome(answer, Some(&text_edit()), REDLINES),
                Ok(Changed::Kept {
                    app: Some("TextEdit".to_owned())
                })
            );
        }
        assert_eq!(
            outcome(Answer::Cancelled, None, REDLINES),
            Ok(Changed::Kept { app: None })
        );
        // A failure says what macOS said, unless Redlines opens them all the same.
        assert_eq!(
            outcome(
                Answer::Failed("The operation couldn’t be completed. (OSStatus error -54.)".into()),
                Some(&text_edit()),
                REDLINES
            ),
            Err(
                "Redlines wasn’t made the default app: The operation couldn’t be completed. \
                 (OSStatus error -54.)"
                    .to_owned()
            )
        );
        assert_eq!(
            outcome(Answer::Failed("no".into()), Some(&redlines), REDLINES),
            Ok(Changed::Made)
        );
    }

    fn json(value: impl Serialize) -> serde_json::Value {
        serde_json::to_value(value).unwrap()
    }

    #[test]
    fn the_window_reads_the_state_and_the_outcome_by_name() {
        // src/preferences/panes.ts reads these fields.
        assert_eq!(
            json(&DefaultApp::Redlines),
            serde_json::json!({ "status": "redlines" })
        );
        assert_eq!(
            json(&DefaultApp::Other {
                app: Some("TextEdit".to_owned())
            }),
            serde_json::json!({ "status": "other", "app": "TextEdit" })
        );
        assert_eq!(
            json(&DefaultApp::Other { app: None }),
            serde_json::json!({ "status": "other", "app": null })
        );
        assert_eq!(
            json(&DefaultApp::Unknown),
            serde_json::json!({ "status": "unknown" })
        );
        assert_eq!(
            json(&Changed::Made),
            serde_json::json!({ "outcome": "made" })
        );
        assert_eq!(
            json(&Changed::Kept {
                app: Some("TextEdit".to_owned())
            }),
            serde_json::json!({ "outcome": "kept", "app": "TextEdit" })
        );
    }

    // ---- `.qmd` files (#1559) ----

    /// A Plan that asks for the app at `bundle`, for the kinds of file named.
    fn asks(bundle: &str, markdown: bool, qmd: bool) -> Plan {
        Plan::Ask {
            bundle: PathBuf::from(bundle),
            markdown,
            qmd,
        }
    }

    fn example_editor() -> Handler {
        app("Example Editor", "com.example.editor")
    }

    /// The type `.qmd` files have, opened by `handler`, and shared with the extensions `also`.
    fn qmd_type(handler: Option<Handler>, also: &[&str]) -> QmdType {
        QmdType {
            handler,
            also: also.iter().map(|each| (*each).to_owned()).collect(),
        }
    }

    /// `facts`, on a Mac whose `.qmd` files have `found`.
    fn with_qmd(facts: Facts, found: QmdType) -> Facts {
        Facts {
            qmd: Some(found),
            ..facts
        }
    }

    #[test]
    fn preferences_says_which_app_opens_qmd_files_and_what_shares_their_type() {
        let on = |found: QmdType| {
            qmd_state(
                &with_qmd(mac(Some(INSTALLED), Some(text_edit())), found),
                REDLINES,
            )
        };
        // Another app's type, which `.rmd` and `.mdx` files have too: Make Redlines the Default
        // would take them as well, and the line says which.
        assert_eq!(
            on(qmd_type(Some(example_editor()), &["mdx", "rmd"])),
            Some(QmdOpens::Other {
                app: Some("Example Editor".to_owned()),
                also: vec!["mdx".to_owned(), "rmd".to_owned()],
            })
        );
        // Quarto's own type, which only `.qmd` files have, and which no app opens yet.
        assert_eq!(
            on(qmd_type(None, &[])),
            Some(QmdOpens::Other {
                app: None,
                also: vec![]
            })
        );
        // Redlines by its identifier, whichever copy macOS opens, and whatever it is called.
        for copy in [app("Redlines", REDLINES), app("Redlines 0.1", REDLINES)] {
            assert_eq!(on(qmd_type(Some(copy), &["rmd"])), Some(QmdOpens::Redlines));
        }
        // An app called Redlines with another identifier is another app.
        assert_eq!(
            on(qmd_type(Some(app("Redlines", "com.example.redlines")), &[])),
            Some(QmdOpens::Other {
                app: Some("Redlines".to_owned()),
                also: vec![]
            })
        );
    }

    #[test]
    fn nothing_is_said_of_qmd_files_where_macos_has_no_type_for_them_or_cannot_be_asked() {
        // The Mac gives them no type, or none that it says anything of.
        assert_eq!(qmd_state(&mac(Some(INSTALLED), None), REDLINES), None);
        // An older macOS, Windows or Linux.
        for system in [System::OlderMac, System::Other] {
            let facts = Facts {
                system,
                ..with_qmd(
                    mac(Some(INSTALLED), None),
                    qmd_type(Some(example_editor()), &[]),
                )
            };
            assert_eq!(qmd_state(&facts, REDLINES), None, "{system:?}");
        }
    }

    #[test]
    fn the_button_asks_for_qmd_files_too_where_another_app_opens_them() {
        let bundle = Some(INSTALLED);
        let other = || qmd_type(Some(example_editor()), &["rmd"]);
        let ours = || qmd_type(Some(app("Redlines", REDLINES)), &[]);
        // Both are another app's: both are asked for.
        assert_eq!(
            plan(&with_qmd(mac(bundle, Some(text_edit())), other()), REDLINES),
            Ok(asks(INSTALLED, true, true))
        );
        // Only one of them is: only that one.
        assert_eq!(
            plan(&with_qmd(mac(bundle, Some(text_edit())), ours()), REDLINES),
            Ok(asks(INSTALLED, true, false))
        );
        assert_eq!(
            plan(
                &with_qmd(mac(bundle, Some(app("Redlines", REDLINES))), other()),
                REDLINES
            ),
            Ok(asks(INSTALLED, false, true))
        );
        // No app opens `.qmd` files: Redlines is asked to, as for Markdown.
        assert_eq!(
            plan(
                &with_qmd(
                    mac(bundle, Some(app("Redlines", REDLINES))),
                    qmd_type(None, &[])
                ),
                REDLINES
            ),
            Ok(asks(INSTALLED, false, true))
        );
        // Where macOS says nothing of them, only Markdown is asked for, as before.
        assert_eq!(
            plan(&mac(bundle, Some(text_edit())), REDLINES),
            Ok(asks(INSTALLED, true, false))
        );
    }

    #[test]
    fn nothing_is_asked_when_redlines_opens_markdown_and_qmd_files_already() {
        for bundle in [
            Some(INSTALLED),
            Some("/Volumes/Redlines/Redlines.app"),
            None,
        ] {
            for qmd in [
                None,
                Some(qmd_type(Some(app("Redlines", REDLINES)), &["rmd", "mdx"])),
            ] {
                let facts = Facts {
                    qmd,
                    ..mac(bundle, Some(app("Redlines", REDLINES)))
                };
                assert_eq!(plan(&facts, REDLINES), Ok(Plan::Already), "{bundle:?}");
            }
        }
    }

    #[test]
    fn a_copy_that_wont_stay_is_refused_for_qmd_files_too() {
        let other = || qmd_type(Some(example_editor()), &[]);
        // Redlines opens Markdown files, `.qmd` files are another app's, and the copy is on its
        // disk image, or runs outside a bundle: nothing is asked.
        let redlines = Some(app("Redlines", REDLINES));
        assert_eq!(
            plan(
                &with_qmd(
                    mac(Some("/Volumes/Redlines/Redlines.app"), redlines.clone()),
                    other()
                ),
                REDLINES
            ),
            Err(MOVE_FIRST.to_owned())
        );
        assert_eq!(
            plan(&with_qmd(mac(None, redlines), other()), REDLINES),
            Err(OUTSIDE_A_BUNDLE.to_owned())
        );
    }

    /// The asks and reads that `make` makes, in order, with the answers it is given.
    struct Macos {
        answers: Vec<(Kind, Answer)>,
        /// What opens each kind after its ask, in the order they are read.
        after: Vec<(Kind, Vec<Option<Handler>>)>,
        asked: Vec<(PathBuf, Kind)>,
        reads: Vec<Kind>,
    }

    impl Macos {
        fn new(answers: Vec<(Kind, Answer)>, after: Vec<(Kind, Vec<Option<Handler>>)>) -> Self {
            Macos {
                answers,
                after,
                asked: Vec::new(),
                reads: Vec::new(),
            }
        }

        fn run(&mut self, plan: &Plan) -> Result<Made, String> {
            let asked = std::cell::RefCell::new(Vec::new());
            let reads = std::cell::RefCell::new(Vec::new());
            let answers = std::cell::RefCell::new(std::mem::take(&mut self.answers));
            let after = std::cell::RefCell::new(std::mem::take(&mut self.after));
            let made = make(
                plan,
                REDLINES,
                |bundle, kind| {
                    asked.borrow_mut().push((bundle.to_owned(), kind));
                    let mut answers = answers.borrow_mut();
                    let at = answers.iter().position(|(each, _)| *each == kind);
                    at.map(|at| answers.remove(at).1)
                        .unwrap_or(Answer::Failed("not asked for".to_owned()))
                },
                |kind| {
                    reads.borrow_mut().push(kind);
                    let mut after = after.borrow_mut();
                    let reads = after.iter_mut().find(|(each, _)| *each == kind)?;
                    if reads.1.len() > 1 {
                        reads.1.remove(0)
                    } else {
                        reads.1.first().cloned().flatten()
                    }
                },
                || {},
            );
            self.asked = asked.into_inner();
            self.reads = reads.into_inner();
            made
        }
    }

    #[test]
    fn the_button_asks_for_each_kind_in_the_plan_and_says_what_became_of_each() {
        let redlines = || Some(app("Redlines", REDLINES));
        let mut macos = Macos::new(
            vec![(Kind::Markdown, Answer::Done), (Kind::Qmd, Answer::Done)],
            vec![
                (Kind::Markdown, vec![redlines()]),
                (Kind::Qmd, vec![redlines()]),
            ],
        );
        let made = macos.run(&asks(INSTALLED, true, true));
        assert_eq!(
            made,
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Made)
            })
        );
        // Markdown first, then `.qmd`, each of them in the copy that runs.
        assert_eq!(
            macos.asked,
            [
                (PathBuf::from(INSTALLED), Kind::Markdown),
                (PathBuf::from(INSTALLED), Kind::Qmd)
            ]
        );
    }

    #[test]
    fn a_kind_that_is_not_in_the_plan_is_not_asked_for_and_not_reported() {
        let redlines = || Some(app("Redlines", REDLINES));
        let mut macos = Macos::new(
            vec![(Kind::Qmd, Answer::Done)],
            vec![(Kind::Qmd, vec![redlines()])],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, false, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Made)
            })
        );
        assert_eq!(macos.asked, [(PathBuf::from(INSTALLED), Kind::Qmd)]);
        // Markdown only, as before: nothing is said of `.qmd` files.
        let mut macos = Macos::new(
            vec![(Kind::Markdown, Answer::Done)],
            vec![(Kind::Markdown, vec![redlines()])],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, false)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: None
            })
        );
        assert_eq!(macos.asked, [(PathBuf::from(INSTALLED), Kind::Markdown)]);
        // Nothing to ask: Redlines opens them.
        let mut macos = Macos::new(vec![], vec![]);
        assert_eq!(
            macos.run(&Plan::Already),
            Ok(Made {
                markdown: Changed::Made,
                qmd: None
            })
        );
        assert!(macos.asked.is_empty() && macos.reads.is_empty());
    }

    #[test]
    fn one_kind_kept_by_macos_is_said_beside_the_other_that_was_made() {
        // The person said no to `.qmd` files where macOS asked; Markdown went through.
        let redlines = || Some(app("Redlines", REDLINES));
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Done),
                (Kind::Qmd, Answer::Cancelled),
            ],
            vec![
                (Kind::Markdown, vec![redlines()]),
                (Kind::Qmd, vec![Some(example_editor())]),
            ],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Kept {
                    app: Some("Example Editor".to_owned())
                })
            })
        );
    }

    #[test]
    fn a_failure_is_said_unless_redlines_opens_the_files_all_the_same_and_hides_nothing_made() {
        let redlines = || Some(app("Redlines", REDLINES));
        let why = "The operation couldn’t be completed. (OSStatus error -54.)";
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Done),
                (Kind::Qmd, Answer::Failed(why.to_owned())),
            ],
            vec![
                (Kind::Markdown, vec![redlines()]),
                (Kind::Qmd, vec![Some(example_editor())]),
            ],
        );
        // Markdown went through, and macOS refused `.qmd` files with an error: the answer says both,
        // not the failure alone, which would hide what was made. The reason isn't kept for it.
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Kept { app: None })
            })
        );
        // Nothing was made before it, so the failure is the answer, with its reason.
        let mut macos = Macos::new(
            vec![(Kind::Qmd, Answer::Failed(why.to_owned()))],
            vec![(Kind::Qmd, vec![Some(example_editor())])],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, false, true)),
            Err(format!("Redlines wasn’t made the default app: {why}"))
        );
        // Redlines opens them after all, whatever macOS said.
        let mut macos = Macos::new(
            vec![(Kind::Qmd, Answer::Failed("no".to_owned()))],
            vec![(Kind::Qmd, vec![redlines()])],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, false, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Made)
            })
        );
    }

    #[test]
    fn a_no_from_the_person_ends_the_asking_and_leaves_qmd_files_out_of_the_answer() {
        // macOS asked about Markdown, and the person declined: they are not asked about `.qmd`.
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Cancelled),
                (Kind::Qmd, Answer::Done),
            ],
            vec![
                (Kind::Markdown, vec![Some(text_edit())]),
                (Kind::Qmd, vec![Some(example_editor())]),
            ],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Ok(Made {
                markdown: Changed::Kept {
                    app: Some("TextEdit".to_owned())
                },
                qmd: None
            })
        );
        assert_eq!(macos.asked, [(PathBuf::from(INSTALLED), Kind::Markdown)]);
        // Said no to `.qmd` after Markdown went through: that is all there is to ask.
        let redlines = || Some(app("Redlines", REDLINES));
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Done),
                (Kind::Qmd, Answer::Cancelled),
            ],
            vec![
                (Kind::Markdown, vec![redlines()]),
                (Kind::Qmd, vec![Some(example_editor())]),
            ],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Kept {
                    app: Some("Example Editor".to_owned())
                })
            })
        );
    }

    #[test]
    fn an_error_from_macos_ends_the_asking_too() {
        // macOS refuses the first ask with an error: the person isn't asked about `.qmd` files, so
        // nothing is changed behind an answer that says only the failure.
        let redlines = || Some(app("Redlines", REDLINES));
        let why = "The operation couldn’t be completed. (OSStatus error -54.)";
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Failed(why.to_owned())),
                (Kind::Qmd, Answer::Done),
            ],
            vec![
                (Kind::Markdown, vec![Some(text_edit())]),
                (Kind::Qmd, vec![redlines()]),
            ],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Err(format!("Redlines wasn’t made the default app: {why}"))
        );
        assert_eq!(macos.asked, [(PathBuf::from(INSTALLED), Kind::Markdown)]);
        // Redlines opens Markdown files all the same: that is the answer, and `.qmd` files are
        // left out of it, not asked for.
        let mut macos = Macos::new(
            vec![
                (Kind::Markdown, Answer::Failed("no".to_owned())),
                (Kind::Qmd, Answer::Done),
            ],
            vec![
                (Kind::Markdown, vec![redlines()]),
                (Kind::Qmd, vec![redlines()]),
            ],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, true, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: None
            })
        );
        assert_eq!(macos.asked, [(PathBuf::from(INSTALLED), Kind::Markdown)]);
    }

    #[test]
    fn after_a_change_macos_made_each_kind_is_read_again_until_redlines_shows() {
        let redlines = || Some(app("Redlines", REDLINES));
        let mut macos = Macos::new(
            vec![(Kind::Qmd, Answer::Done)],
            vec![(
                Kind::Qmd,
                vec![Some(example_editor()), Some(example_editor()), redlines()],
            )],
        );
        assert_eq!(
            macos.run(&asks(INSTALLED, false, true)),
            Ok(Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Made)
            })
        );
        assert_eq!(macos.reads, [Kind::Qmd, Kind::Qmd, Kind::Qmd]);
    }

    #[test]
    fn the_window_reads_the_qmd_lines_by_name_too() {
        // src/preferences/panes.ts reads these fields, beside the Markdown ones.
        assert_eq!(
            json(&DefaultApps {
                markdown: DefaultApp::Other {
                    app: Some("TextEdit".to_owned())
                },
                qmd: Some(QmdOpens::Other {
                    app: Some("Example Editor".to_owned()),
                    also: vec!["mdx".to_owned(), "rmd".to_owned()]
                })
            }),
            serde_json::json!({
                "status": "other",
                "app": "TextEdit",
                "qmd": { "status": "other", "app": "Example Editor", "also": ["mdx", "rmd"] }
            })
        );
        assert_eq!(
            json(&DefaultApps {
                markdown: DefaultApp::Redlines,
                qmd: Some(QmdOpens::Redlines)
            }),
            serde_json::json!({ "status": "redlines", "qmd": { "status": "redlines" } })
        );
        // Nothing of `.qmd` files: the answer is what it was.
        assert_eq!(
            json(&DefaultApps {
                markdown: DefaultApp::Unknown,
                qmd: None
            }),
            serde_json::json!({ "status": "unknown" })
        );
        assert_eq!(
            json(&Made {
                markdown: Changed::Made,
                qmd: Some(Changed::Kept {
                    app: Some("Example Editor".to_owned())
                })
            }),
            serde_json::json!({
                "outcome": "made",
                "qmd": { "outcome": "kept", "app": "Example Editor" }
            })
        );
        assert_eq!(
            json(&Made {
                markdown: Changed::Made,
                qmd: None
            }),
            serde_json::json!({ "outcome": "made" })
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_says_which_type_qmd_files_have_and_what_else_has_it() {
        // It only reads, as Preferences does when it opens.
        let found = macos::qmd().expect("macOS gives .qmd files a type");
        // `.qmd` itself is the type's own, and Apple's Markdown type, which `.md` files keep
        // whoever claims the extension, never counts as shared.
        for each in &found.also {
            assert!(
                !["qmd", "md", "markdown"].contains(&each.as_str()),
                "{each}"
            );
            assert_eq!(*each, each.to_lowercase());
        }
        let mut sorted = found.also.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(found.also, sorted);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_qmd_calls_take_and_give_what_the_app_passes_them() {
        // Checked against the methods' own types, without calling them for a change.
        use objc2::runtime::AnyObject;
        use objc2::{class, sel};
        use objc2_foundation::{NSDictionary, NSString};

        let ut_type = class!(UTType);
        let by_extension = ut_type
            .metaclass()
            .verify_sel::<(&NSString,), Option<&AnyObject>>(sel!(typeWithFilenameExtension:));
        assert!(by_extension.is_ok(), "{by_extension:?}");
        let tags = ut_type.verify_sel::<(), &NSDictionary<NSString, AnyObject>>(sel!(tags));
        assert!(tags.is_ok(), "{tags:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_says_which_app_opens_markdown_files() {
        // It only reads, as Preferences does when it opens: no test asks macOS for a change.
        assert_eq!(macos::system(), System::Mac);
        // Every Mac has one: TextEdit opens plain text, and Markdown is plain text.
        let handler =
            macos::handler(Kind::Markdown).expect("macOS names an app that opens Markdown files");
        assert!(!handler.name.is_empty(), "{handler:?}");
        assert!(handler.identifier.is_some(), "{handler:?}");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_calls_take_and_give_what_the_app_passes_them() {
        // Checked against the methods' own types, without calling them: no test makes the change.
        use objc2::runtime::AnyObject;
        use objc2::{class, sel};
        use objc2_foundation::{NSError, NSURL};

        let workspace = class!(NSWorkspace);
        let set = workspace
            .verify_sel::<(&NSURL, &AnyObject, &block2::Block<dyn Fn(*mut NSError)>), ()>(sel!(
                setDefaultApplicationAtURL:toOpenContentType:completionHandler:
            ));
        assert!(set.is_ok(), "{set:?}");
        // The check isn't vacuous: a number for the block is no block.
        let wrong = workspace.verify_sel::<(&NSURL, &AnyObject, isize), ()>(sel!(
            setDefaultApplicationAtURL:toOpenContentType:completionHandler:
        ));
        assert!(wrong.is_err());
        let read = workspace
            .verify_sel::<(&AnyObject,), Option<&NSURL>>(sel!(URLForApplicationToOpenContentType:));
        assert!(read.is_ok(), "{read:?}");
    }

    /// Reads from `reads` in turn, and counts the pauses between them.
    fn reading<'a>(
        reads: &'a [Option<Handler>],
        made: &'a std::cell::Cell<usize>,
    ) -> impl FnMut() -> Option<Handler> + 'a {
        move || {
            let next = reads.get(made.get()).cloned().flatten();
            made.set(made.get() + 1);
            next
        }
    }

    #[test]
    fn after_a_change_macos_made_the_app_reads_again_until_it_sees_it() {
        let redlines = app("Redlines", REDLINES);
        let made = std::cell::Cell::new(0);
        let mut pauses = 0;
        // The first reads can come before the change reaches the app.
        let reads = [Some(text_edit()), Some(text_edit()), Some(redlines.clone())];
        let after = read_after(&Answer::Done, REDLINES, 10, reading(&reads, &made), || {
            pauses += 1
        });
        assert_eq!(after, Some(redlines));
        assert_eq!((made.get(), pauses), (3, 2));

        // A change it never sees ends with what it read last, after every read.
        made.set(0);
        pauses = 0;
        let reads = vec![Some(text_edit()); 10];
        let after = read_after(&Answer::Done, REDLINES, 4, reading(&reads, &made), || {
            pauses += 1
        });
        assert_eq!(after, Some(text_edit()));
        assert_eq!((made.get(), pauses), (4, 3));
    }

    #[test]
    fn with_no_change_or_one_already_seen_the_app_reads_once() {
        let made = std::cell::Cell::new(0);
        let reads = [Some(text_edit())];
        for answer in [Answer::Cancelled, Answer::Failed("no".to_owned())] {
            made.set(0);
            let after = read_after(&answer, REDLINES, 10, reading(&reads, &made), || {
                panic!("no pause")
            });
            assert_eq!((after, made.get()), (Some(text_edit()), 1));
        }
        made.set(0);
        let reads = [Some(app("Redlines", REDLINES))];
        let after = read_after(&Answer::Done, REDLINES, 10, reading(&reads, &made), || {
            panic!("no pause")
        });
        assert_eq!((after, made.get()), (Some(app("Redlines", REDLINES)), 1));
    }

    #[test]
    fn an_app_is_named_as_finder_names_it_and_by_the_identifier_it_says_it_has() {
        let folder = std::env::temp_dir().join(format!("redlines-default-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let contents = folder.join("TextEdit.app/Contents");
        std::fs::create_dir_all(&contents).unwrap();
        std::fs::write(
            contents.join("Info.plist"),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.apple.TextEdit</string></dict></plist>"#,
        )
        .unwrap();
        assert_eq!(handler_at(&folder.join("TextEdit.app")), text_edit());
        // One that doesn't say who it is is named all the same.
        std::fs::create_dir_all(folder.join("Text Editor.app")).unwrap();
        assert_eq!(
            handler_at(&folder.join("Text Editor.app")),
            Handler {
                name: "Text Editor".to_owned(),
                identifier: None
            }
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
