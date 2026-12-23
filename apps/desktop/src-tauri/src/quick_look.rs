// What Preferences › General says of the Quick Look preview of Markdown files (#316). The preview is
// an extension inside the app (apps/desktop/quicklook) that macOS registers by itself when the app
// first runs from Applications, and System Settings lists it with the other Quick Look extensions,
// where it is turned off. Preferences has one line for it, drawn only where there is a preview to
// turn off (`quick_look_available`), with a button that opens that list (`open_quick_look_settings`).
//
// Quick Look picks a file's previewer by the file's type, which Launch Services gives it, and
// matches it against each extension's list exactly. Where another app exports a type of its own for
// `.qmd` and wins it over Redlines' (`org.quarto.qmarkdown`), and that type conforms to plain text
// before Markdown, Quick Look would show `.qmd` files as plain text and Finder draw no thumbnail
// (#1359). The extensions therefore list the types that can take `.qmd`, some of them from the
// release's environment (`QUICK_LOOK_EXTRA_TYPES` in scripts/build-quicklook), so that the app asks
// the extension it carries which types it takes (`listed_types`), and names none of them. A type it
// doesn't list is another app's, and Preferences says so (`quarto_quick_look`), naming the app as
// macOS names it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

/// The extension inside the app's bundle, where `bundle.macOS.files` in tauri.conf.json puts it.
const EXTENSION: &str = "Contents/PlugIns/RedlinesPreview.appex";

/// The oldest macOS, as (major, minor), that loads the extension: `MINIMUM_MACOS` in
/// scripts/build-quicklook, which says why.
const MINIMUM_MACOS: (isize, isize) = (13, 3);

/// The list of Quick Look extensions in System Settings. Tried on macOS 27 only, where this opens
/// Login Items & Extensions with the sheet of Quick Look extensions over it, each with a switch;
/// `com.apple.ExtensionsPreferences` with the same query opens General there, and without it Login
/// Items. A macOS that doesn't know the extension point may open a page a few steps from the list.
const SETTINGS_URL: &str = "x-apple.systempreferences:com.apple.LoginItems-Settings.extension?extensionPointIdentifier=com.apple.quicklook.preview";

/// Whether this app has a Quick Look preview to turn off: it runs from a bundle that holds the
/// extension (a build run from the sources, as `pnpm tauri dev` does, has none), installed rather
/// than on a disk image, since macOS registers the extension when the app runs from Applications,
/// and on a macOS that loads it. Preferences draws its line only then.
#[tauri::command(async)]
pub fn quick_look_available() -> bool {
    running_bundle().is_some_and(|bundle| holds_the_extension(&bundle) && !on_an_image(&bundle))
        && macos_version().is_some_and(loads_the_extension)
}

/// The types of the files that Redlines' Quick Look extensions always take (`QLSupportedContentTypes`,
/// from `known_types` in scripts/build-quicklook), as far as Redlines' own: Quarto's type, which
/// the app imports for `.qmd`, the one that earlier builds exported, and Markdown's. The extension
/// takes more, which `listed_types` reads from it.
const PREVIEWED: [&str; 4] = [
    "org.quarto.qmarkdown",
    "md.redlines.quarto",
    "net.daringfireball.markdown",
    "public.markdown",
];

/// What the preview extension's Info.plist says of the types it takes.
#[derive(Deserialize)]
struct ExtensionInfo {
    #[serde(rename = "NSExtension")]
    extension: Option<ExtensionKeys>,
}

#[derive(Deserialize)]
struct ExtensionKeys {
    #[serde(rename = "NSExtensionAttributes")]
    attributes: Option<ExtensionAttributes>,
}

#[derive(Deserialize)]
struct ExtensionAttributes {
    #[serde(rename = "QLSupportedContentTypes", default)]
    types: Vec<String>,
}

/// The types that the preview extension inside the app at `bundle` takes (`QLSupportedContentTypes`),
/// as its Info.plist lists them: the types written down in scripts/build-quicklook, and the others
/// that the release's environment gave it, which the repository doesn't name. None where the
/// bundle has no extension, or its Info.plist can't be read or lists nothing.
fn listed_types(bundle: &Path) -> Option<Vec<String>> {
    let info = std::fs::read(bundle.join(EXTENSION).join("Contents/Info.plist")).ok()?;
    let types = plist::from_bytes::<ExtensionInfo>(&info)
        .ok()?
        .extension?
        .attributes?
        .types;
    (!types.is_empty()).then_some(types)
}

/// The type macOS gives `.qmd` files on this Mac: its identifier, how macOS describes it, and the
/// app that opens files of that type, if any.
#[derive(Debug, Default)]
pub struct QuartoType {
    pub identifier: String,
    pub description: Option<String>,
    pub app: Option<crate::default_app::Handler>,
    /// The types it conforms to as it declares them, in its order: Quick Look looks for a
    /// previewer along them, so one that names plain text before Markdown is shown as plain text.
    /// Empty where macOS doesn't say.
    pub conforms_to: Vec<String>,
    /// Whether it conforms to Markdown at all, as macOS says (`conformsToType:`).
    pub markdown: bool,
}

/// Markdown's types, and plain text's, among the types a type conforms to.
const MARKDOWN_TYPES: [&str; 2] = ["net.daringfireball.markdown", "public.markdown"];
const TEXT_TYPES: [&str; 3] = ["public.plain-text", "public.utf8-plain-text", "public.text"];

/// Whether Quick Look shows files of `found`'s type as plain text: it isn't Markdown, or it names
/// plain text before Markdown among the types it conforms to. None where macOS doesn't say.
fn shown_as_text(found: &QuartoType) -> Option<bool> {
    if !found.markdown {
        return Some(true);
    }
    let first = |kinds: &[&str]| {
        found
            .conforms_to
            .iter()
            .position(|parent| kinds.contains(&parent.as_str()))
    };
    match (first(&TEXT_TYPES), first(&MARKDOWN_TYPES)) {
        (Some(text), Some(markdown)) => Some(text < markdown),
        (Some(_), None) => Some(true),
        (None, Some(_)) => Some(false),
        (None, None) => None,
    }
}

/// What Preferences says of Quick Look and `.qmd` files. The window tells them by `status`.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum QuartoQuickLook {
    /// `.qmd` files have a type that Redlines' preview takes.
    Previewed,
    /// Another app's type claims them, which Quick Look shows as plain text: how macOS describes
    /// the type, and the app that opens it, by its name, unless that is Redlines.
    Claimed {
        kind: Option<String>,
        app: Option<String>,
    },
    /// Nobody can say here: off the Mac, or a type that nothing declares.
    Unknown,
}

/// What Preferences says of the type `.qmd` files have (`found`), for the app `identifier`, when
/// the extension in the app takes the types `listed`, if they can be read.
pub fn quarto_state(
    found: Option<&QuartoType>,
    identifier: &str,
    listed: Option<&[String]>,
) -> QuartoQuickLook {
    let Some(found) = found else {
        return QuartoQuickLook::Unknown;
    };
    // Redlines' own, and every type the extension takes: Quick Look asks it for a file of any of
    // them, whichever app declares the type and whatever it conforms to.
    if PREVIEWED.contains(&found.identifier.as_str())
        || listed.is_some_and(|listed| listed.contains(&found.identifier))
    {
        return QuartoQuickLook::Previewed;
    }
    // A type that macOS makes from the extension alone: no app declares one, Redlines included,
    // which happens only while no copy of it is registered.
    if found.identifier.starts_with("dyn.") {
        return QuartoQuickLook::Unknown;
    }
    match shown_as_text(found) {
        Some(true) => {}
        Some(false) => return QuartoQuickLook::Previewed,
        None => return QuartoQuickLook::Unknown,
    }
    let app = found
        .app
        .as_ref()
        .filter(|app| app.identifier.as_deref() != Some(identifier))
        .map(|app| app.name.clone());
    let kind = found
        .description
        .clone()
        .filter(|description| !description.trim().is_empty());
    QuartoQuickLook::Claimed { kind, app }
}

/// Whether Quick Look previews `.qmd` files with Redlines on this Mac, for Preferences › General.
#[tauri::command(async)]
pub fn quarto_quick_look(app: AppHandle) -> QuartoQuickLook {
    let listed = running_bundle().and_then(|bundle| listed_types(&bundle));
    quarto_state(
        quarto_type().as_ref(),
        &app.config().identifier,
        listed.as_deref(),
    )
}

/// The type `.qmd` files have on this Mac, as Launch Services says (`UTType`, looked up when the
/// app runs: macOS 11 brought it).
#[cfg(target_os = "macos")]
fn quarto_type() -> Option<QuartoType> {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObjectProtocol};
    use objc2::{msg_send, sel};
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSString, NSURL};

    let class = AnyClass::get(c"UTType")?;
    let extension = NSString::from_str("qmd");
    // SAFETY: `+[UTType typeWithFilenameExtension:]` takes a string, and gives a type or nil.
    let found: Option<Retained<AnyObject>> =
        unsafe { msg_send![class, typeWithFilenameExtension: &*extension] };
    let found = found?;
    // SAFETY: a type has an identifier, a string, and a description, a string or nil.
    let identifier: Retained<NSString> = unsafe { msg_send![&*found, identifier] };
    let description: Option<Retained<NSString>> =
        unsafe { msg_send![&*found, localizedDescription] };
    let workspace = NSWorkspace::sharedWorkspace();
    let app = if workspace.respondsToSelector(sel!(URLForApplicationToOpenContentType:)) {
        // SAFETY: the method is there (above); it takes a type, and gives an app's URL or nil.
        let url: Option<Retained<NSURL>> =
            unsafe { msg_send![&*workspace, URLForApplicationToOpenContentType: &*found] };
        url.and_then(|url| url.to_file_path())
            .map(|path| crate::default_app::handler_at(&path))
    } else {
        None
    };
    let markdown_type = AnyClass::get(c"UTType").and_then(|class| {
        let markdown = NSString::from_str(crate::default_app::MARKDOWN);
        // SAFETY: as above, a string in, a type or nil out.
        let found: Option<Retained<AnyObject>> =
            unsafe { msg_send![class, typeWithIdentifier: &*markdown] };
        found
    });
    let markdown = markdown_type.is_some_and(|markdown| {
        // SAFETY: `-[UTType conformsToType:]` takes a type and says yes or no.
        unsafe { msg_send![&*found, conformsToType: &*markdown] }
    });
    let identifier = identifier.to_string();
    let conforms_to = declared_parents(&identifier);
    Some(QuartoType {
        identifier,
        description: description.map(|description| description.to_string()),
        app,
        conforms_to,
        markdown,
    })
}

/// The types that the type `identifier` says it conforms to, in the order its declaration lists
/// them (`UTTypeConformsTo`), as Launch Services keeps it. `UTType` gives them only as a set, so the
/// declaration is read through Core Services' older call, which macOS still has.
#[cfg(target_os = "macos")]
fn declared_parents(identifier: &str) -> Vec<String> {
    use core_foundation::array::CFArray;
    use core_foundation::base::{CFType, CFTypeRef, TCFType};
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::string::{CFString, CFStringRef};
    use core_foundation_sys::dictionary::CFDictionaryRef;

    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn UTTypeCopyDeclaration(identifier: CFStringRef) -> CFDictionaryRef;
    }

    let name = CFString::new(identifier);
    // SAFETY: the call takes a type's identifier and gives a dictionary it made, or null.
    let declared = unsafe { UTTypeCopyDeclaration(name.as_concrete_TypeRef()) };
    if declared.is_null() {
        return Vec::new();
    }
    // SAFETY: a Copy call's result is ours to release, which the wrapper does.
    let declared: CFDictionary<CFString, CFType> =
        unsafe { CFDictionary::wrap_under_create_rule(declared) };
    let Some(parents) = declared.find(CFString::from_static_string("UTTypeConformsTo")) else {
        return Vec::new();
    };
    if let Some(one) = parents.downcast::<CFString>() {
        return vec![one.to_string()];
    }
    let Some(list) = parents.downcast::<CFArray>() else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| {
            // SAFETY: an item of a declaration's array is a Core Foundation object, which the
            // array keeps alive while it is read.
            let item = unsafe { CFType::wrap_under_get_rule(*item as CFTypeRef) };
            item.downcast::<CFString>().map(|parent| parent.to_string())
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn quarto_type() -> Option<QuartoType> {
    None
}

/// Opens System Settings at the Quick Look extensions. Only the Mac has Quick Look: elsewhere this
/// refuses, in a sentence. The Preferences line is drawn only where `quick_look_available` says
/// there is a preview, and never shows that sentence; it is for a caller that didn't ask.
#[tauri::command(async)]
pub fn open_quick_look_settings() -> Result<(), String> {
    open(SETTINGS_URL)
}

/// The two extensions the app carries (#1872): their identifiers, as scripts/build-quicklook gives
/// them, and where they are in the bundle. System Settings shows them as "Redlines Quick Look" and
/// "Redlines Thumbnails", each with a switch.
const EXTENSIONS: [(&str, &str); 2] = [
    ("md.redlines.editor.preview", EXTENSION),
    (
        "md.redlines.editor.thumbnail",
        "Contents/PlugIns/RedlinesThumbnail.appex",
    ),
];

/// What this user chose for one extension, as `pluginkit -m` says it (#1872): turned on (`+`, or
/// `!` for a debugger), turned off (`-`), never chosen (no mark, or `?`), when the extension point's
/// own default applies, or not registered at all (pluginkit prints nothing); or unknown, where
/// pluginkit couldn't be asked (it failed, or took too long). System Settings' switch writes the
/// same choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Election {
    On,
    Off,
    Unset,
    Missing,
    Unknown,
}

/// The state of both extensions: the preview, and Finder's thumbnails.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct QuickLookState {
    preview: Election,
    thumbnails: Election,
}

/// The choice for the extension `identifier` in what `pluginkit -m -i <identifier>` printed: the
/// mark at the start of its line. A superseded copy (`=`) is passed over for the one in use.
fn election_of(listing: &str, identifier: &str) -> Election {
    let mut found = Election::Missing;
    for line in listing.lines() {
        let Some(at) = line.find(identifier) else {
            continue;
        };
        // The name is the identifier itself, followed by its version in brackets.
        if !line[at + identifier.len()..].starts_with('(') {
            continue;
        }
        match line[..at].trim() {
            "+" | "!" => return Election::On,
            "-" => return Election::Off,
            "=" => found = Election::Unset,
            _ => return Election::Unset,
        }
    }
    found
}

/// The state of both extensions, from what `run` (pluginkit, with its arguments) prints.
fn state_with(run: &mut impl FnMut(&[&str]) -> Option<String>) -> QuickLookState {
    let mut election = |identifier: &str| {
        run(&["-m", "-i", identifier]).map_or(Election::Unknown, |listing| {
            election_of(&listing, identifier)
        })
    };
    QuickLookState {
        preview: election(EXTENSIONS[0].0),
        thumbnails: election(EXTENSIONS[1].0),
    }
}

/// Turns both extensions on, as their switches in System Settings do: an extension macOS hasn't
/// registered yet is added from the bundle first (`pluginkit -a`), then each is chosen for use
/// (`pluginkit -e use`). Answers with the state read again afterwards, which says whether it took.
/// Only for the installed copy (`installed_copy`): `-a` of any other would stand in for it, and
/// `-e` chooses by identifier, whichever copy macOS holds (docs/releasing.md).
fn turn_on_with(bundle: &Path, run: &mut impl FnMut(&[&str]) -> Option<String>) -> QuickLookState {
    let before = state_with(run);
    for ((identifier, inside), was) in EXTENSIONS.iter().zip([before.preview, before.thumbnails]) {
        if was == Election::On {
            continue;
        }
        if was == Election::Missing {
            let path = bundle.join(inside);
            if let Some(path) = path.to_str() {
                run(&["-a", path]);
            }
        }
        run(&["-e", "use", "-i", identifier]);
    }
    state_with(run)
}

/// The two extensions' identifiers, for Start as a New Install, which sets their choices aside
/// (`new_install`, #2349), which is Unix's only.
#[cfg(unix)]
pub(crate) const IDENTIFIERS: [&str; 2] = [EXTENSIONS[0].0, EXTENSIONS[1].0];

/// This user's choice for the extension `identifier`, as pluginkit says it.
#[cfg(unix)]
pub(crate) fn election(identifier: &str) -> Election {
    pluginkit(&["-m", "-i", identifier]).map_or(Election::Unknown, |listing| {
        election_of(&listing, identifier)
    })
}

/// Chooses `election` for the extension `identifier`, as its switch in System Settings does:
/// on (`use`), off (`ignore`), or never chosen (`default`), which is what a first run finds.
#[cfg(unix)]
pub(crate) fn choose(identifier: &str, election: Election) -> Result<(), String> {
    let word = match election {
        Election::On => "use",
        Election::Off => "ignore",
        Election::Unset | Election::Missing => "default",
        Election::Unknown => return Err("there is nothing to choose".to_owned()),
    };
    pluginkit(&["-e", word, "-i", identifier])
        .map(|_| ())
        .ok_or_else(|| format!("pluginkit couldn’t choose {word} for {identifier}"))
}

/// Whether the two Quick Look extensions are on, for the onboarding and Preferences (#1872).
#[tauri::command(async)]
pub fn quick_look_state() -> QuickLookState {
    state_with(&mut pluginkit)
}

/// What a copy that isn't the installed one says when asked to turn the extensions on: the step and
/// Preferences show it as it is.
const NOT_INSTALLED: &str = "Only the Redlines in Applications turns these on, and this copy runs \
from somewhere else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines \
Thumbnails in System Settings.";

/// Whether the app at `bundle` is an installed copy, the one whose extensions macOS registers by
/// itself (#1872): directly in `/Applications`, or in the Applications folder of the home folder
/// `home`, where the installer puts it when `/Applications` can't be written. Not a copy on a disk
/// image (under `/Volumes`), nor one macOS translocated (it runs from a folder of its own), nor a
/// build (`src-tauri/target/…/bundle`) or a download.
fn installed_copy(bundle: &Path, home: Option<&Path>) -> bool {
    if bundle.extension().and_then(|e| e.to_str()) != Some("app") {
        return false;
    }
    let Some(folder) = bundle.parent() else {
        return false;
    };
    folder == Path::new("/Applications")
        || home.is_some_and(|home| folder == home.join("Applications"))
}

/// Turns the two Quick Look extensions on, for the person who asked (the onboarding's Quick Look
/// row, Preferences' Turn On), and says what they are now. Refuses, with why, where the app has no
/// extensions to turn on, and in any copy but the installed one (`installed_copy`).
#[tauri::command(async)]
pub fn turn_on_quick_look() -> Result<QuickLookState, String> {
    if !quick_look_available() {
        return Err("This copy of Redlines has no Quick Look preview to turn on.".to_string());
    }
    let bundle = running_bundle().ok_or("Redlines isn’t running from its app.")?;
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if !installed_copy(&bundle, home.as_deref()) {
        return Err(NOT_INSTALLED.to_string());
    }
    Ok(turn_on_with(&bundle, &mut pluginkit))
}

/// How long pluginkit may take to answer before the app stops asking it (its answer is then
/// unknown), so that a pluginkit that hangs can't hold the step's Install.
#[cfg(target_os = "macos")]
const PLUGINKIT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// Runs `/usr/bin/pluginkit` with `args`, for this user, and answers with what it printed; None
/// where it couldn't run, failed or took longer than `PLUGINKIT_TIMEOUT`.
#[cfg(target_os = "macos")]
fn pluginkit(args: &[&str]) -> Option<String> {
    let mut command = std::process::Command::new("/usr/bin/pluginkit");
    command.args(args);
    let printed = crate::install::output_within(&mut command, PLUGINKIT_TIMEOUT).ok()?;
    Some(String::from_utf8_lossy(&printed).into_owned())
}

#[cfg(not(target_os = "macos"))]
fn pluginkit(_args: &[&str]) -> Option<String> {
    None
}

/// Whether the app at `bundle` carries the extension.
fn holds_the_extension(bundle: &Path) -> bool {
    bundle.join(EXTENSION).is_dir()
}

/// Whether a macOS of this version, (major, minor), loads the extension.
fn loads_the_extension(version: (isize, isize)) -> bool {
    version >= MINIMUM_MACOS
}

/// Whether the app at `bundle` runs from a disk image, or translocated from one: it isn't installed
/// yet, and the other lines of Preferences ask such a copy to move first
/// (`install::may_be_on_image`).
#[cfg(target_os = "macos")]
fn on_an_image(bundle: &Path) -> bool {
    let original = crate::install::macos::translocated_original(bundle);
    crate::install::may_be_on_image(bundle, original.as_deref())
}

#[cfg(not(target_os = "macos"))]
fn on_an_image(_bundle: &Path) -> bool {
    false
}

#[cfg(target_os = "macos")]
fn running_bundle() -> Option<PathBuf> {
    crate::install::macos::running_bundle()
}

#[cfg(not(target_os = "macos"))]
fn running_bundle() -> Option<PathBuf> {
    None
}

#[cfg(target_os = "macos")]
fn macos_version() -> Option<(isize, isize)> {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    Some((version.majorVersion, version.minorVersion))
}

#[cfg(not(target_os = "macos"))]
fn macos_version() -> Option<(isize, isize)> {
    None
}

#[cfg(target_os = "macos")]
fn open(url: &str) -> Result<(), String> {
    match std::process::Command::new("open").arg(url).status() {
        Ok(status) if status.success() => Ok(()),
        Ok(_) => Err("System Settings didn’t open.".to_string()),
        Err(error) => Err(format!("System Settings didn’t open: {error}.")),
    }
}

#[cfg(not(target_os = "macos"))]
fn open(_url: &str) -> Result<(), String> {
    Err("Quick Look previews are the Mac’s.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The script that builds the extension, which says what it is built for.
    const BUILD_SCRIPT: &str = include_str!("../../scripts/build-quicklook");
    /// The configuration that puts the extension in the bundle.
    const TAURI_CONF: &str = include_str!("../tauri.conf.json");

    #[test]
    fn the_pane_lists_the_extensions_that_quick_look_previews_come_from() {
        assert!(SETTINGS_URL.starts_with("x-apple.systempreferences:"));
        let extension_point = SETTINGS_URL
            .split("extensionPointIdentifier=")
            .nth(1)
            .expect("the URL names an extension point");
        // The one the extension declares (NSExtensionPointIdentifier in its Info.plist).
        assert!(
            BUILD_SCRIPT.contains(&format!("\"{extension_point}\"")),
            "scripts/build-quicklook doesn't declare {extension_point}"
        );
    }

    #[test]
    fn looks_for_the_extension_where_the_bundle_puts_it() {
        let in_plug_ins = EXTENSION
            .strip_prefix("Contents/")
            .expect("the extension is inside Contents");
        assert!(
            TAURI_CONF.contains(&format!("\"{in_plug_ins}\"")),
            "tauri.conf.json puts no {in_plug_ins} in the bundle"
        );
    }

    #[test]
    fn the_bundle_carries_both_extensions_that_the_build_script_makes() {
        // The preview, and the Finder thumbnails (#345): each is copied into the app by
        // tauri.conf.json and built by scripts/build-quicklook, under the one name.
        for name in ["RedlinesPreview", "RedlinesThumbnail"] {
            assert!(
                TAURI_CONF.contains(&format!("\"PlugIns/{name}.appex\"")),
                "tauri.conf.json puts no {name} in the bundle"
            );
            assert!(
                BUILD_SCRIPT.contains(&format!("name=\"{name}\"")),
                "scripts/build-quicklook builds no {name}"
            );
        }
    }

    /// What `pluginkit -m -i md.redlines.editor.preview` prints, with `mark` at its start.
    fn listed(mark: &str) -> String {
        format!(
            "{mark}    md.redlines.editor.preview(0.2.0)\t8AE0960B-7762-41D4-B77E-04B0D4B135B0\t\
             2026-12-06 17:55:08 +0000\t/Applications/Redlines.app/Contents/PlugIns/RedlinesPreview.appex\n"
        )
    }

    #[test]
    fn reads_the_choice_from_the_mark_pluginkit_puts_before_the_extension() {
        let id = "md.redlines.editor.preview";
        assert_eq!(election_of(&listed("+"), id), Election::On);
        assert_eq!(election_of(&listed("!"), id), Election::On);
        assert_eq!(election_of(&listed("-"), id), Election::Off);
        // No mark: nobody chose, and the extension point's default applies.
        assert_eq!(election_of(&listed(" "), id), Election::Unset);
        assert_eq!(election_of(&listed("?"), id), Election::Unset);
        assert_eq!(election_of("(no matches)\n", id), Election::Missing);
        assert_eq!(election_of("", id), Election::Missing);
        // Another identifier that starts with this one is not it.
        let other = listed("+").replace("preview(", "preview.helper(");
        assert_eq!(election_of(&other, id), Election::Missing);
        // A superseded copy gives way to the one in use.
        let both = format!("{}{}", listed("="), listed("-"));
        assert_eq!(election_of(&both, id), Election::Off);
    }

    #[test]
    fn the_extensions_it_turns_on_are_the_ones_the_build_makes() {
        for (identifier, inside) in EXTENSIONS {
            assert!(
                BUILD_SCRIPT.contains(&format!("bundle_id=\"{identifier}\"")),
                "scripts/build-quicklook builds no {identifier}"
            );
            let in_plug_ins = inside.strip_prefix("Contents/").expect("inside Contents");
            assert!(TAURI_CONF.contains(&format!("\"{in_plug_ins}\"")));
        }
        // The names System Settings shows, which the onboarding and Preferences say.
        assert!(BUILD_SCRIPT.contains("title=\"Redlines Quick Look\""));
        assert!(BUILD_SCRIPT.contains("title=\"Redlines Thumbnails\""));
    }

    /// A pluginkit that keeps the choices and the registered extensions, and records each call.
    struct FakePluginkit {
        registered: Vec<String>,
        on: Vec<String>,
        calls: Vec<String>,
    }

    impl FakePluginkit {
        fn run(&mut self, args: &[&str]) -> Option<String> {
            self.calls.push(args.join(" "));
            match args {
                ["-m", "-i", id] => Some(if !self.registered.iter().any(|r| r == id) {
                    "(no matches)\n".to_string()
                } else {
                    let mark = if self.on.iter().any(|o| o == id) {
                        "+"
                    } else {
                        " "
                    };
                    format!("{mark}    {id}(1.0)\tUUID\tdate\tpath\n")
                }),
                ["-a", path] => {
                    let id = if path.ends_with("RedlinesPreview.appex") {
                        "md.redlines.editor.preview"
                    } else {
                        "md.redlines.editor.thumbnail"
                    };
                    self.registered.push(id.to_string());
                    Some(String::new())
                }
                ["-e", "use", "-i", id] => {
                    if self.registered.iter().any(|r| r == id) {
                        self.on.push((*id).to_string());
                    }
                    Some(String::new())
                }
                _ => None,
            }
        }
    }

    #[test]
    fn turns_both_on_registering_one_macos_has_not_seen_yet_and_reads_them_again() {
        let mut fake = FakePluginkit {
            registered: vec!["md.redlines.editor.preview".to_string()],
            on: vec![],
            calls: vec![],
        };
        let before = state_with(&mut |args: &[&str]| fake.run(args));
        assert_eq!(
            before,
            QuickLookState {
                preview: Election::Unset,
                thumbnails: Election::Missing
            }
        );
        let bundle = Path::new("/Applications/Redlines.app");
        let after = turn_on_with(bundle, &mut |args: &[&str]| fake.run(args));
        assert_eq!(
            after,
            QuickLookState {
                preview: Election::On,
                thumbnails: Election::On
            }
        );
        assert!(fake.calls.contains(
            &"-a /Applications/Redlines.app/Contents/PlugIns/RedlinesThumbnail.appex".to_string()
        ));
        // Only the missing one is added.
        assert_eq!(
            fake.calls.iter().filter(|c| c.starts_with("-a ")).count(),
            1
        );
        assert!(
            fake.calls
                .contains(&"-e use -i md.redlines.editor.preview".to_string())
        );
        assert!(
            fake.calls
                .contains(&"-e use -i md.redlines.editor.thumbnail".to_string())
        );
    }

    #[test]
    fn says_unknown_where_pluginkit_couldnt_be_asked_and_missing_where_it_knows_none() {
        let failed = state_with(&mut |_: &[&str]| None);
        assert_eq!(failed.preview, Election::Unknown);
        assert_eq!(failed.thumbnails, Election::Unknown);
        // pluginkit prints nothing, and succeeds, for an identifier it doesn't know.
        let none = state_with(&mut |_: &[&str]| Some(String::new()));
        assert_eq!(none.preview, Election::Missing);
    }

    #[test]
    fn only_the_copy_in_applications_is_the_installed_one() {
        let home = Some(Path::new("/Users/ada"));
        let installed = |path: &str| installed_copy(Path::new(path), home);
        assert!(installed("/Applications/Redlines.app"));
        assert!(installed("/Users/ada/Applications/Redlines.app"));
        // A build, in either profile.
        assert!(!installed(
            "/Users/ada/redlines/apps/desktop/src-tauri/target/debug/bundle/macos/Redlines.app"
        ));
        assert!(!installed(
            "/Users/ada/redlines/apps/desktop/src-tauri/target/release/bundle/macos/Redlines.app"
        ));
        // A download, the disk image, and a copy macOS translocated.
        assert!(!installed("/Users/ada/Downloads/Redlines.app"));
        assert!(!installed("/Volumes/Redlines/Redlines.app"));
        assert!(!installed(
            "/private/var/folders/xy/abc/T/AppTranslocation/0A1B2C3D/d/Redlines.app"
        ));
        // Deeper in Applications, or another user's, or no app at all.
        assert!(!installed("/Applications/Tools/Redlines.app"));
        assert!(!installed("/Users/grace/Applications/Redlines.app"));
        assert!(!installed("/Applications"));
        assert!(!installed("/Applications/Redlines"));
        // A folder whose name only ends in Applications is no Applications folder.
        assert!(!installed("/MyApplications/Redlines.app"));
        assert!(!installed("/Users/ada/MyApplications/Redlines.app"));
        // With no home folder, only /Applications.
        assert!(installed_copy(
            Path::new("/Applications/Redlines.app"),
            None
        ));
        assert!(!installed_copy(
            Path::new("/Users/ada/Applications/Redlines.app"),
            None
        ));
    }

    /// An entry in Applications that is a link to a copy elsewhere isn't the installed copy: the app
    /// asks about the bundle it runs from, which `running_bundle` finds with the links resolved
    /// (`fs::canonicalize`), and that is the copy elsewhere.
    #[cfg(unix)]
    #[test]
    fn a_link_in_applications_to_a_copy_elsewhere_is_not_the_installed_one() {
        let home = std::env::temp_dir().join(format!("redlines-linked-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let home = {
            std::fs::create_dir_all(home.join("Applications")).unwrap();
            std::fs::create_dir_all(home.join("Downloads/Redlines.app")).unwrap();
            std::fs::canonicalize(&home).unwrap()
        };
        let link = home.join("Applications/Redlines.app");
        std::os::unix::fs::symlink(home.join("Downloads/Redlines.app"), &link).unwrap();
        let resolved = std::fs::canonicalize(&link).unwrap();
        assert_eq!(resolved, home.join("Downloads/Redlines.app"));
        assert!(!installed_copy(&resolved, Some(&home)));
        // The link's own path would pass: resolving it is what refuses it.
        assert!(installed_copy(&link, Some(&home)));
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn leaves_alone_an_extension_already_on_and_says_when_turning_on_didnt_take() {
        let mut fake = FakePluginkit {
            registered: vec!["md.redlines.editor.preview".to_string()],
            on: vec!["md.redlines.editor.preview".to_string()],
            calls: vec![],
        };
        // A pluginkit that registers nothing: the thumbnails stay missing, and the state says so.
        let after = turn_on_with(
            Path::new("/Applications/Redlines.app"),
            &mut |args: &[&str]| {
                if args.first() == Some(&"-a") {
                    return None;
                }
                fake.run(args)
            },
        );
        assert_eq!(after.preview, Election::On);
        assert_eq!(after.thumbnails, Election::Missing);
        assert!(
            !fake
                .calls
                .contains(&"-e use -i md.redlines.editor.preview".to_string())
        );
    }

    #[test]
    fn the_types_it_previews_are_the_ones_the_extensions_list() {
        for identifier in PREVIEWED {
            assert!(
                BUILD_SCRIPT.contains(&format!("\"{identifier}\"")),
                "scripts/build-quicklook lists no {identifier}"
            );
        }
    }

    /// A type of another app's that conforms to plain text before Markdown.
    fn quarto(
        identifier: &str,
        description: Option<&str>,
        app: Option<(&str, &str)>,
    ) -> QuartoType {
        QuartoType {
            identifier: identifier.to_owned(),
            description: description.map(str::to_owned),
            app: app.map(|(name, id)| crate::default_app::Handler {
                name: name.to_owned(),
                identifier: Some(id.to_owned()),
            }),
            conforms_to: vec![
                "public.plain-text".to_owned(),
                "net.daringfireball.markdown".to_owned(),
            ],
            markdown: true,
        }
    }

    #[test]
    fn another_apps_type_that_names_markdown_first_is_previewed() {
        let mut found = quarto("com.example.markdown", Some("Example Markdown"), None);
        found.conforms_to = vec![
            "net.daringfireball.markdown".to_owned(),
            "public.plain-text".to_owned(),
        ];
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor", None),
            QuartoQuickLook::Previewed
        );
        // One that isn't Markdown at all is plain text, whatever it lists.
        found.markdown = false;
        assert!(matches!(
            quarto_state(Some(&found), "md.redlines.editor", None),
            QuartoQuickLook::Claimed { .. }
        ));
        // Where macOS gives no declaration to read the order from, nothing is said.
        found.markdown = true;
        found.conforms_to = Vec::new();
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor", None),
            QuartoQuickLook::Unknown
        );
    }

    #[test]
    fn a_qmd_of_redlines_or_markdown_type_is_previewed() {
        for identifier in PREVIEWED {
            let found = quarto(identifier, Some("Quarto Document"), None);
            assert_eq!(
                quarto_state(Some(&found), "md.redlines.editor", None),
                QuartoQuickLook::Previewed
            );
        }
    }

    #[test]
    fn quartos_own_type_and_the_one_earlier_builds_exported_are_redlines_own() {
        // The type the app imports for `.qmd` now, and the one it exported before (#1359): both
        // conform to plain text before Markdown here, as a claim of another app's would.
        for identifier in ["org.quarto.qmarkdown", "md.redlines.quarto"] {
            assert!(PREVIEWED.contains(&identifier), "{identifier}");
            let found = quarto(identifier, Some("Quarto Document"), None);
            assert_eq!(
                quarto_state(Some(&found), "md.redlines.editor", None),
                QuartoQuickLook::Previewed,
                "{identifier}"
            );
        }
    }

    #[test]
    fn a_type_the_installed_extension_lists_is_previewed_whoever_declares_it() {
        // The build lists other types that can take `.qmd`, some from its environment (#1359), so
        // the app asks the extension it carries, and names none of them.
        let found = quarto(
            "com.example.markdown",
            Some("Example Markdown"),
            Some(("Example Editor", "com.example.editor")),
        );
        let listed = ["net.daringfireball.markdown", "com.example.markdown"].map(str::to_owned);
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor", Some(&listed[..])),
            QuartoQuickLook::Previewed
        );
        // One it doesn't list, or an extension that can't be read, is the other app's all the same.
        let other = ["net.daringfireball.markdown", "com.example.other"].map(str::to_owned);
        for listed in [Some(&other[..]), Some(&[][..]), None] {
            assert_eq!(
                quarto_state(Some(&found), "md.redlines.editor", listed),
                QuartoQuickLook::Claimed {
                    kind: Some("Example Markdown".to_owned()),
                    app: Some("Example Editor".to_owned()),
                },
                "{listed:?}"
            );
        }
    }

    /// An app bundle in `folder` whose preview extension has `info` as its Info.plist, if any.
    fn bundle_with_extension(folder: &Path, info: Option<&str>) -> PathBuf {
        let bundle = folder.join("Redlines.app");
        let contents = bundle.join(EXTENSION).join("Contents");
        std::fs::create_dir_all(&contents).unwrap();
        if let Some(info) = info {
            std::fs::write(contents.join("Info.plist"), info).unwrap();
        }
        bundle
    }

    fn scratch(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("redlines-quick-look-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        folder
    }

    #[test]
    fn the_extension_says_which_types_it_takes_in_its_info_plist() {
        let folder = scratch("types");
        let plist = |types: &str| {
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>NSExtension</key><dict><key>NSExtensionAttributes</key><dict>
<key>QLIsDataBasedPreview</key><true/>
<key>QLSupportedContentTypes</key>{types}
</dict></dict></dict></plist>"#
            )
        };
        let two = plist(
            "<array><string>net.daringfireball.markdown</string><string>com.example.markdown</string></array>",
        );
        let bundle = bundle_with_extension(&folder, Some(two.as_str()));
        assert_eq!(
            listed_types(&bundle),
            Some(vec![
                "net.daringfireball.markdown".to_owned(),
                "com.example.markdown".to_owned()
            ])
        );
        // An extension with no list, a file that isn't a property list, and no file at all say
        // nothing, and the app goes by the types it knows.
        for info in [
            Some(plist("<array/>")),
            Some("not a property list".to_owned()),
            Some("<plist version=\"1.0\"><dict/></plist>".to_owned()),
            None,
        ] {
            let bundle = bundle_with_extension(&folder.join("again"), info.as_deref());
            assert_eq!(listed_types(&bundle), None, "{info:?}");
            let _ = std::fs::remove_dir_all(folder.join("again"));
        }
        assert_eq!(listed_types(&folder.join("Missing.app")), None);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn another_apps_type_for_qmd_is_said_with_the_app_macos_names() {
        let found = quarto(
            "com.example.markdown",
            Some("Example Markdown"),
            Some(("Example Editor", "com.example.editor")),
        );
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor", None),
            QuartoQuickLook::Claimed {
                kind: Some("Example Markdown".to_owned()),
                app: Some("Example Editor".to_owned()),
            }
        );
        // Where Redlines opens that type, the app isn't named: it is another's type all the same.
        let opened_here = quarto(
            "com.example.markdown",
            None,
            Some(("Redlines", "md.redlines.editor")),
        );
        assert_eq!(
            quarto_state(Some(&opened_here), "md.redlines.editor", None),
            QuartoQuickLook::Claimed {
                kind: None,
                app: None
            }
        );
    }

    #[test]
    fn nothing_is_said_where_nobody_can_say() {
        assert_eq!(
            quarto_state(None, "md.redlines.editor", None),
            QuartoQuickLook::Unknown
        );
        let undeclared = quarto("dyn.ah62d4rv4ge81y6prqu", None, None);
        assert_eq!(
            quarto_state(Some(&undeclared), "md.redlines.editor", None),
            QuartoQuickLook::Unknown
        );
    }

    #[test]
    fn the_window_reads_the_answer_by_its_status() {
        let json = |value: QuartoQuickLook| serde_json::to_value(value).unwrap();
        assert_eq!(
            json(QuartoQuickLook::Previewed),
            serde_json::json!({ "status": "previewed" })
        );
        assert_eq!(
            json(QuartoQuickLook::Claimed {
                kind: Some("Example Markdown".to_owned()),
                app: None
            }),
            serde_json::json!({ "status": "claimed", "kind": "Example Markdown", "app": null })
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn this_mac_says_which_type_qmd_files_have() {
        let found = quarto_type().expect("macOS gives .qmd files a type");
        assert!(!found.identifier.is_empty());
        // A type's declaration is read: Markdown's own conforms to a kind of plain text.
        let markdown = declared_parents("net.daringfireball.markdown");
        assert!(
            markdown
                .iter()
                .any(|parent| TEXT_TYPES.contains(&parent.as_str())),
            "{markdown:?}"
        );
    }

    #[test]
    fn asks_of_macos_what_the_extension_asks() {
        let (major, minor) = MINIMUM_MACOS;
        assert!(
            BUILD_SCRIPT.contains(&format!("MINIMUM_MACOS = \"{major}.{minor}\"")),
            "scripts/build-quicklook builds for another macOS than {major}.{minor}"
        );
    }

    #[test]
    fn the_extension_loads_from_the_macos_that_the_build_names() {
        assert!(!loads_the_extension((10, 15)));
        assert!(!loads_the_extension((12, 7)));
        assert!(!loads_the_extension((13, 0)));
        assert!(!loads_the_extension((13, 2)));
        assert!(loads_the_extension((13, 3)));
        assert!(loads_the_extension((14, 0)));
        assert!(loads_the_extension((27, 0)));
    }

    #[test]
    fn a_bundle_has_a_preview_when_it_holds_the_extension() {
        let folder = scratch("bundle");
        let bundle = folder.join("Redlines.app");
        std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        assert!(!holds_the_extension(&bundle));
        std::fs::create_dir_all(bundle.join(EXTENSION)).unwrap();
        assert!(holds_the_extension(&bundle));
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn has_none_to_turn_off_where_the_app_is_not_run_from_its_bundle() {
        // The tests run from `target/`, as a build from the sources does.
        assert!(!quick_look_available());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_copy_on_a_disk_image_is_not_installed_yet() {
        assert!(on_an_image(Path::new("/Volumes/Redlines/Redlines.app")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn knows_which_macos_it_runs_on() {
        assert!(macos_version().is_some_and(|(major, _)| major >= 11));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn refuses_where_there_is_no_quick_look() {
        assert_eq!(
            open_quick_look_settings(),
            Err("Quick Look previews are the Mac’s.".to_string())
        );
    }
}
