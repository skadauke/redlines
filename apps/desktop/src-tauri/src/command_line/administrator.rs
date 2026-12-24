//! Linking the command line as an administrator, where `/usr/local/bin` needs one. macOS asks for
//! the password in its own dialog, through `osascript` and `do shell script … with administrator
//! privileges`; the app never sees it.
//!
//! What runs as an administrator is fixed: `SCRIPT`, inside a fixed AppleScript, both in this file.
//! Nothing the app is given, finds or reads becomes part of either. The program and the link reach
//! `osascript` as arguments of their own, and the AppleScript hands them to the shell with `quoted
//! form of`, which makes each a single-quoted word the shell takes as it is, whatever it holds;
//! the script reads them as `"$1"` and `"$2"`, and only ever as data. `osascript` starts with
//! nothing in its environment, from the root folder, and the script calls every program by its
//! full path.

#[cfg(target_os = "macos")]
use std::path::Path;

use super::Privileged;

/// The shell script that runs as an administrator, with the program as `$1` and the link as `$2`.
/// It does what `link_in` does, deciding by the same rule (`found`), so that the look and the
/// change happen in the one privileged step and nothing can come in between:
///
/// - it takes only a full path to the program of a copy of the app, and only the link
///   `/usr/local/bin/redlines` (`ONLY_THE_SHARED_LINK`);
/// - it makes the link's folder if it isn't there (`/usr/local/bin` is missing on some Macs), open
///   to all to read, as macOS's own are;
/// - a link to the program already: nothing to do;
/// - a link to the program of some copy of the app, by the same rule as `is_app_program`: it is
///   replaced, and the link itself, never what it points to (`rm` and `ln -n` don't follow it);
/// - anything else there, a file, a folder or another link, is left as it is;
/// - nothing there: the link is made.
///
/// Between its look and its link, only someone who may write the folder could put something
/// there. A file or a link, a link to a folder too, makes `ln -sn` fail rather than follow it; a
/// real folder would get the link inside it, which is why the app looks again afterwards, and
/// says linked only when its own link is there (`install_shared`).
///
/// It prints `linked` or `left` and succeeds, or fails with what failed on its standard error.
/// `readlink -n` and the `x` after it keep a target's own last line breaks, which `$(…)` would
/// take off.
pub(super) const SCRIPT: &str = r#"PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 022
program=$1
link=$2
case $program in /*/Contents/MacOS/redlines) ;; *) exit 64 ;; esac
case $link in /*/redlines) ;; *) exit 64 ;; esac
[ "$link" = /usr/local/bin/redlines ] || exit 64
/bin/mkdir -p "${link%/*}" || exit
if [ -L "$link" ]; then
  target=$(/usr/bin/readlink -n "$link" && echo x) || exit
  target=${target%x}
  case $target in
    "$program") ;;
    */Contents/MacOS/redlines)
      app=${target%/Contents/MacOS/redlines}
      case ${app##*/} in
        ?*.app) /bin/rm "$link" && /bin/ln -sn "$program" "$link" || exit ;;
        *) echo left; exit 0 ;;
      esac ;;
    *) echo left; exit 0 ;;
  esac
elif [ -e "$link" ]; then
  echo left
  exit 0
else
  /bin/ln -sn "$program" "$link" || exit
fi
echo linked"#;

/// The shell script that takes the link away as an administrator, for Start as a New Install in a
/// build that isn't a release (#2349, `new_install`), with the program as `$1` and the link as `$2`:
///
/// - it takes only a full path to a copy of the app's program, and only the link
///   `/usr/local/bin/redlines` (`ONLY_THE_SHARED_LINK`);
/// - a link whose target is that program, exactly: the link itself is removed (`rm` doesn't follow
///   it), and the target is written down by the app beforehand, which makes it again on Restore;
/// - nothing there: nothing to do;
/// - anything else, a file, a folder, or a link to anything else, is left as it is.
///
/// It prints `removed`, `gone` or `left` and succeeds, or fails with what failed on its standard
/// error.
pub(super) const UNLINK_SCRIPT: &str = r#"PATH=/usr/bin:/bin:/usr/sbin:/sbin
program=$1
link=$2
case $program in /*/Contents/MacOS/redlines) ;; *) exit 64 ;; esac
case $link in /*/redlines) ;; *) exit 64 ;; esac
[ "$link" = /usr/local/bin/redlines ] || exit 64
if [ -L "$link" ]; then
  target=$(/usr/bin/readlink -n "$link" && echo x) || exit
  target=${target%x}
  if [ "$target" = "$program" ]; then
    /bin/rm "$link" || exit
    echo removed
  else
    echo left
  fi
elif [ -e "$link" ]; then
  echo left
else
  echo gone
fi"#;

/// The line of both scripts that takes no link but the shared one.
#[cfg(test)]
const ONLY_THE_SHARED_LINK: &str = "[ \"$link\" = /usr/local/bin/redlines ] || exit 64\n";

/// `script` without the line that takes no link but `/usr/local/bin/redlines`, so that a test
/// runs it on a link in a temporary folder, as the person running the tests. Everything else in
/// it is as the app runs it.
#[cfg(test)]
pub(super) fn anywhere(script: &str) -> String {
    assert_eq!(script.matches(ONLY_THE_SHARED_LINK).count(), 1);
    script.replace(ONLY_THE_SHARED_LINK, "")
}

/// What macOS's password dialog says the password is for.
const PROMPT: &str = "Redlines wants to install its command line in /usr/local/bin.";

/// The same, for taking the link away.
const UNLINK_PROMPT: &str = "Redlines wants to take its command line out of /usr/local/bin.";

/// The command for `do shell script`, as an AppleScript expression: `set -- '<program>'
/// '<link>'`, then `script`. Each path is `quoted form of` an argument of the script's, so it is
/// never part of the command's code.
fn command(script: &str) -> String {
    format!(
        "\"set -- \" & quoted form of item 1 of argv & \" \" & quoted form of item 2 of argv & {}",
        applescript_text(&format!("\n{script}"))
    )
}

/// `text` as an AppleScript string: in quotes, with its backslashes and quotes escaped. A line
/// break may stand in one as it is.
fn applescript_text(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The arguments for `osascript` that run `SCRIPT` as an administrator: three lines of AppleScript
/// that are the same whatever the paths, then the program and the link, after `--`, as the run
/// handler's `argv`.
#[cfg(test)]
fn osascript_args(program: &str, link: &str) -> Vec<String> {
    osascript_args_for(SCRIPT, PROMPT, program, link)
}

/// The same, for `script` with `prompt`: `SCRIPT` or `UNLINK_SCRIPT`, both fixed in this file.
fn osascript_args_for(script: &str, prompt: &str, program: &str, link: &str) -> Vec<String> {
    let run = format!(
        "return do shell script {} with prompt {} with administrator privileges",
        command(script),
        applescript_text(prompt)
    );
    [
        "-e",
        "on run argv",
        "-e",
        &run,
        "-e",
        "end run",
        "--",
        program,
        link,
    ]
    .map(String::from)
    .to_vec()
}

/// What linking as an administrator did, from what `osascript` printed: the script's one word, or,
/// when it failed, AppleScript's error, `<where>: execution error: <message> (<number>)`.
fn privileged(succeeded: bool, stdout: &str, stderr: &str) -> Privileged {
    match (succeeded, stdout.trim()) {
        (true, "linked") => return Privileged::Linked,
        (true, "left") => return Privileged::Left,
        (true, "removed") => return Privileged::Removed,
        (true, "gone") => return Privileged::Gone,
        (true, said) => return Privileged::Failed(format!("the script said {said:?}")),
        (false, _) => {}
    }
    let error = stderr.trim();
    let (message, number) = error
        .strip_suffix(')')
        .and_then(|error| error.rsplit_once(" ("))
        .and_then(|(message, number)| Some((message, number.parse::<i64>().ok()?)))
        .map_or((error, None), |(message, number)| (message, Some(number)));
    match number {
        // The person cancelled macOS's dialog (-128), or Authorization Services refused them
        // (-60005), was cancelled (-60006) or couldn't ask anyone (-60007).
        Some(-128 | -60005 | -60006 | -60007) => Privileged::Cancelled,
        _ => {
            let message = message
                .split_once(": execution error: ")
                .map_or(message, |(_, message)| message);
            Privileged::Failed(if message.is_empty() {
                "osascript failed".to_owned()
            } else {
                message.to_owned()
            })
        }
    }
}

/// Links `link` to `program` as an administrator, for whom macOS asks in its own dialog. Waits
/// until the person has answered it.
#[cfg(target_os = "macos")]
pub(crate) fn as_administrator(program: &Path, link: &Path) -> Privileged {
    run_as_administrator(SCRIPT, PROMPT, program, link)
}

/// Takes `link` away as an administrator, only where it is a link to `program` (`UNLINK_SCRIPT`),
/// for whom macOS asks in its own dialog. Waits until the person has answered it.
#[cfg(target_os = "macos")]
pub(crate) fn unlink_as_administrator(program: &Path, link: &Path) -> Privileged {
    run_as_administrator(UNLINK_SCRIPT, UNLINK_PROMPT, program, link)
}

#[cfg(target_os = "macos")]
fn run_as_administrator(script: &str, prompt: &str, program: &Path, link: &Path) -> Privileged {
    if let Some(answer) = answer_for_check() {
        return answer;
    }
    let (Some(program), Some(link)) = (program.to_str(), link.to_str()) else {
        return Privileged::Failed(format!(
            "{} isn’t a path macOS can be given",
            program.display()
        ));
    };
    match std::process::Command::new("/usr/bin/osascript")
        .args(osascript_args_for(script, prompt, program, link))
        .env_clear()
        .current_dir("/")
        .stdin(std::process::Stdio::null())
        .output()
    {
        Ok(output) => privileged(
            output.status.success(),
            &String::from_utf8_lossy(&output.stdout),
            &String::from_utf8_lossy(&output.stderr),
        ),
        Err(error) => Privileged::Failed(format!("couldn’t start osascript: {error}")),
    }
}

/// The environment variable that answers macOS's administrator dialog in a debug build, for an
/// unattended check, before the dialog shows: `cancel` is the person cancelling it. Nothing can
/// give a password for the person, so there is no answer that allows it. A release build never
/// reads it.
const ADMIN_ANSWER: &str = "REDLINES_ADMIN_ANSWER";

/// What the check's answer stands for, if it set one.
#[cfg(target_os = "macos")]
fn answer_for_check() -> Option<Privileged> {
    if !cfg!(debug_assertions) {
        return None;
    }
    answer_of(std::env::var(ADMIN_ANSWER).ok()?.as_str())
}

fn answer_of(answer: &str) -> Option<Privileged> {
    (answer == "cancel").then_some(Privileged::Cancelled)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A program in a copy of the app, in a folder whose name holds what a shell or AppleScript
    /// would read as code: spaces, both quotes, `$`, backticks, `$(…)`, `;`, a backslash and a line
    /// break.
    const HOSTILE: &str = "/Users/ada/My \"Apps\" it's $HOME `touch ticked` $(touch dollared);\
                           touch semi\nnext line\\/Redlines.app/Contents/MacOS/redlines";

    #[test]
    fn gives_osascript_the_paths_as_arguments_and_never_in_its_script() {
        // The script as AppleScript text: it has no backslash, so its only escapes are its quotes.
        assert!(!SCRIPT.contains('\\'));
        let run = format!(
            "return do shell script \"set -- \" & quoted form of item 1 of argv & \" \" & quoted \
             form of item 2 of argv & \"\n{}\" with prompt \"Redlines wants to install its command \
             line in /usr/local/bin.\" with administrator privileges",
            SCRIPT.replace('"', "\\\"")
        );
        assert_eq!(
            osascript_args(HOSTILE, "/usr/local/bin/redlines"),
            [
                "-e",
                "on run argv",
                "-e",
                &run,
                "-e",
                "end run",
                "--",
                HOSTILE,
                "/usr/local/bin/redlines",
            ]
        );
        // Whatever the paths are, the script is the same.
        assert_eq!(
            osascript_args(
                "/Applications/Redlines.app/Contents/MacOS/redlines",
                "/b/redlines"
            )[..7],
            osascript_args(HOSTILE, "/usr/local/bin/redlines")[..7]
        );
    }

    #[test]
    fn takes_the_link_away_with_the_same_arguments_and_its_own_fixed_script() {
        // The paths are arguments here too, and the script never holds them.
        let args = osascript_args_for(UNLINK_SCRIPT, UNLINK_PROMPT, HOSTILE, "/b/redlines");
        assert_eq!(&args[7..], [HOSTILE, "/b/redlines"]);
        assert!(!UNLINK_SCRIPT.contains('\\'));
        assert!(args[3].contains("with administrator privileges"));
        assert!(args[3].contains(UNLINK_PROMPT));
        assert_eq!(
            osascript_args_for(UNLINK_SCRIPT, UNLINK_PROMPT, "/x", "/y")[..7],
            args[..7]
        );
        assert_ne!(args[3], osascript_args(HOSTILE, "/b/redlines")[3]);
        assert_eq!(privileged(true, "removed\n", ""), Privileged::Removed);
        assert_eq!(privileged(true, "gone\n", ""), Privileged::Gone);
    }

    #[test]
    fn an_unattended_check_can_only_cancel_the_dialog() {
        assert_eq!(ADMIN_ANSWER, "REDLINES_ADMIN_ANSWER");
        assert_eq!(answer_of("cancel"), Some(Privileged::Cancelled));
        assert_eq!(answer_of("allow"), None);
        assert_eq!(answer_of(""), None);
    }

    #[test]
    fn writes_text_as_an_applescript_string() {
        assert_eq!(
            applescript_text("say \"hi\" \\ there\nnow"),
            "\"say \\\"hi\\\" \\\\ there\nnow\""
        );
        assert_eq!(applescript_text(""), "\"\"");
    }

    #[test]
    fn reads_what_osascript_said() {
        assert_eq!(privileged(true, "linked\n", ""), Privileged::Linked);
        assert_eq!(privileged(true, "left\n", ""), Privileged::Left);
        // The person cancelled macOS's dialog, or it couldn't get an administrator's password.
        for said in [
            "0:17: execution error: User canceled. (-128)\n",
            "6:62: execution error: The administrator user name or password was incorrect. \
             (-60005)\n",
            "0:9: execution error: The authorization was cancelled by the user. (-60006)\n",
            "0:9: execution error: The authorization was denied since no user interaction was \
             possible. (-60007)\n",
        ] {
            assert_eq!(privileged(false, "", said), Privileged::Cancelled, "{said}");
        }
        // Anything else failed, in AppleScript's words, or osascript's.
        assert_eq!(
            privileged(
                false,
                "",
                "0:1802: execution error: mkdir: /usr/local/bin: Not a directory (1)\n"
            ),
            Privileged::Failed("mkdir: /usr/local/bin: Not a directory".to_owned())
        );
        assert_eq!(
            privileged(false, "", "osascript: couldn’t start (maybe)\n"),
            Privileged::Failed("osascript: couldn’t start (maybe)".to_owned())
        );
        assert_eq!(
            privileged(false, "", ""),
            Privileged::Failed("osascript failed".to_owned())
        );
        assert_eq!(
            privileged(true, "linked twice\n", ""),
            Privileged::Failed("the script said \"linked twice\"".to_owned())
        );
    }

    /// The removal script, run as the person running the tests with `sh`, on links in a folder of
    /// its own: it takes away only a link to the program it is given.
    #[test]
    fn the_removal_script_takes_away_only_a_link_to_the_program() {
        let folder = std::env::temp_dir().join(format!("redlines-unlink-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let program = "/Applications/Redlines.app/Contents/MacOS/redlines";
        let link = folder.join("redlines");
        let run = |program: &str| {
            let output = std::process::Command::new("/bin/sh")
                .args(["-c", &anywhere(UNLINK_SCRIPT), "sh", program])
                .arg(&link)
                .env_clear()
                .output()
                .unwrap();
            (
                output.status.code(),
                String::from_utf8_lossy(&output.stdout).trim().to_owned(),
            )
        };
        std::os::unix::fs::symlink(program, &link).unwrap();
        assert_eq!(run(program), (Some(0), "removed".to_owned()));
        assert!(std::fs::symlink_metadata(&link).is_err());
        assert_eq!(run(program), (Some(0), "gone".to_owned()));
        // A link to another copy, or to anything else, a file: each stays.
        for target in [
            "/Applications/Redlines Test.app/Contents/MacOS/redlines",
            "/opt/x",
        ] {
            std::os::unix::fs::symlink(target, &link).unwrap();
            assert_eq!(run(program), (Some(0), "left".to_owned()));
            assert_eq!(std::fs::read_link(&link).unwrap().to_str(), Some(target));
            std::fs::remove_file(&link).unwrap();
        }
        std::fs::write(&link, "mine").unwrap();
        assert_eq!(run(program), (Some(0), "left".to_owned()));
        assert_eq!(std::fs::read_to_string(&link).unwrap(), "mine");
        // Only full paths, to a program of the app's.
        assert_eq!(run("redlines").0, Some(64));
        assert_eq!(run("/usr/bin/true").0, Some(64));
        assert_eq!(std::fs::read_to_string(&link).unwrap(), "mine");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// `script` with its one link, `/usr/local/bin/redlines`, put in `folder` instead, so that a
    /// test runs it on a temporary folder alone, never near the real one.
    fn in_folder(script: &str, folder: &std::path::Path) -> String {
        let fixed = "[ \"$link\" = /usr/local/bin/redlines ]";
        assert_eq!(script.matches(fixed).count(), 1);
        let folder = folder.to_str().unwrap();
        assert!(!folder.contains([' ', '"', '\'', '$', '`', '\\', '*', '?', '[']));
        script.replace(fixed, &format!("[ \"$link\" = {folder}/redlines ]"))
    }

    /// Both scripts act on no link but the one they name, written exactly so, and for no program
    /// but a copy of the app's: anything else stops them before they look (64), with nothing
    /// changed. Run on a temporary folder only: the scripts' one link is put there.
    #[test]
    fn both_scripts_take_only_their_link_and_an_apps_program() {
        let folder = std::env::temp_dir().join(format!("redlines-fixed-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(folder.join("other")).unwrap();
        let app = "/Applications/Redlines.app/Contents/MacOS/redlines";
        let run = |script: &str, program: &str, link: &str| {
            std::process::Command::new("/bin/sh")
                .args(["-c", script, "sh", program, link])
                .env_clear()
                .output()
                .unwrap()
        };
        let own = format!("{}/redlines", folder.display());
        for script in [SCRIPT, UNLINK_SCRIPT] {
            // The check comes first: before any folder is made or any link looked at.
            let check = script
                .find("[ \"$link\" = /usr/local/bin/redlines ]")
                .unwrap();
            for action in ["/bin/mkdir", "if [ -L"] {
                assert!(script.find(action).is_none_or(|at| at > check), "{action}");
            }
            let script = in_folder(script, &folder);
            // A link at the same place written otherwise, or another place.
            for link in [
                format!("{own}/"),
                format!("{}//redlines", folder.display()),
                format!("{}/./redlines", folder.display()),
                format!("{}/other/redlines", folder.display()),
            ] {
                let out = run(&script, app, &link);
                assert_eq!(out.status.code(), Some(64), "{link}");
                assert!(out.stdout.is_empty(), "{link}");
            }
            // Only a copy of the app's program.
            for program in ["/usr/bin/true", "/tmp/x/redlines", "redlines"] {
                let out = run(&script, program, &own);
                assert_eq!(out.status.code(), Some(64), "{program}");
            }
            // Nothing was made or changed in the folder.
            assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
            assert_eq!(std::fs::read_dir(folder.join("other")).unwrap().count(), 0);
        }
        // Its own link, and the app's program: each acts.
        let out = run(&in_folder(SCRIPT, &folder), app, &own);
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "linked");
        let out = run(&in_folder(UNLINK_SCRIPT, &folder), app, &own);
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "removed");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// A folder of its own in the temporary folder.
    #[cfg(target_os = "macos")]
    fn temporary(name: &str) -> std::path::PathBuf {
        let folder =
            std::env::temp_dir().join(format!("redlines-admin-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// Compiles the script that runs as an administrator, and runs nothing.
    #[cfg(target_os = "macos")]
    #[test]
    fn its_applescript_compiles() {
        let folder = temporary("compile");
        let args = osascript_args(HOSTILE, "/usr/local/bin/redlines");
        let compiled = folder.join("link.scpt");
        let status = std::process::Command::new("/usr/bin/osacompile")
            .args(&args[..6])
            .arg("-o")
            .arg(&compiled)
            .status()
            .unwrap();
        assert!(status.success());
        assert!(compiled.is_file());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// The command the script runs, through AppleScript's `quoted form of`, with any path: run as
    /// the person running the tests, in a folder of its own, and never as an administrator.
    #[cfg(target_os = "macos")]
    #[test]
    fn its_applescript_gives_the_shell_the_paths_as_they_are() {
        let run = format!("return do shell script {}", command(&anywhere(SCRIPT)));
        assert!(!run.contains("administrator"), "{run}");
        let folder = temporary("quoted");
        let cwd = folder.join("cwd");
        std::fs::create_dir(&cwd).unwrap();
        let program = format!("{}{HOSTILE}", folder.display());
        let link = folder.join("bin/redlines");
        let output = std::process::Command::new("/usr/bin/osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                &run,
                "-e",
                "end run",
                "--",
                &program,
            ])
            .arg(&link)
            .env_clear()
            .current_dir(&cwd)
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "linked");
        assert_eq!(
            std::fs::read_link(&link).unwrap().as_os_str(),
            std::ffi::OsStr::new(&program)
        );
        // Nothing in the path ran.
        assert_eq!(std::fs::read_dir(&cwd).unwrap().count(), 0);
        for made in ["ticked", "dollared", "semi"] {
            assert!(!folder.join(made).exists(), "{made}");
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
