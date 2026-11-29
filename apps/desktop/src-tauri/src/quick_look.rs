// What Preferences › General says of the Quick Look preview of Markdown files (#316). The preview is
// an extension inside the app (apps/desktop/quicklook) that macOS registers by itself when the app
// first runs from Applications, and System Settings lists it with the other Quick Look extensions,
// where it is turned off. Preferences has one line for it, drawn only where there is a preview to
// turn off (`quick_look_available`), with a button that opens that list (`open_quick_look_settings`).
//
// Quick Look picks a file's previewer by the file's type, which Launch Services gives it. Where
// another app exports a type of its own for `.qmd` and wins it over Redlines' `md.redlines.quarto`,
// and that type conforms to plain text before Markdown, Quick Look shows `.qmd` files as plain text
// and Finder draws no thumbnail (#1359). Nothing in the bundle can claim a type it doesn't know, so
// Preferences says so instead (`quarto_quick_look`), naming the app as macOS names it.

use std::path::{Path, PathBuf};

use serde::Serialize;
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

/// The types of the files that Redlines' Quick Look extensions take (`QLSupportedContentTypes`,
/// from `quick_look_types` in scripts/build-quicklook): its own type for Quarto, and Markdown's.
const PREVIEWED: [&str; 3] = [
    "md.redlines.quarto",
    "net.daringfireball.markdown",
    "public.markdown",
];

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

/// What Preferences says of the type `.qmd` files have (`found`), for the app `identifier`.
pub fn quarto_state(found: Option<&QuartoType>, identifier: &str) -> QuartoQuickLook {
    let Some(found) = found else {
        return QuartoQuickLook::Unknown;
    };
    if PREVIEWED.contains(&found.identifier.as_str()) {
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
    quarto_state(quarto_type().as_ref(), &app.config().identifier)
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
            quarto_state(Some(&found), "md.redlines.editor"),
            QuartoQuickLook::Previewed
        );
        // One that isn't Markdown at all is plain text, whatever it lists.
        found.markdown = false;
        assert!(matches!(
            quarto_state(Some(&found), "md.redlines.editor"),
            QuartoQuickLook::Claimed { .. }
        ));
        // Where macOS gives no declaration to read the order from, nothing is said.
        found.markdown = true;
        found.conforms_to = Vec::new();
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor"),
            QuartoQuickLook::Unknown
        );
    }

    #[test]
    fn a_qmd_of_redlines_or_markdown_type_is_previewed() {
        for identifier in PREVIEWED {
            let found = quarto(identifier, Some("Quarto Document"), None);
            assert_eq!(
                quarto_state(Some(&found), "md.redlines.editor"),
                QuartoQuickLook::Previewed
            );
        }
    }

    #[test]
    fn another_apps_type_for_qmd_is_said_with_the_app_macos_names() {
        let found = quarto(
            "com.example.markdown",
            Some("Example Markdown"),
            Some(("Example Editor", "com.example.editor")),
        );
        assert_eq!(
            quarto_state(Some(&found), "md.redlines.editor"),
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
            quarto_state(Some(&opened_here), "md.redlines.editor"),
            QuartoQuickLook::Claimed {
                kind: None,
                app: None
            }
        );
    }

    #[test]
    fn nothing_is_said_where_nobody_can_say() {
        assert_eq!(
            quarto_state(None, "md.redlines.editor"),
            QuartoQuickLook::Unknown
        );
        let undeclared = quarto("dyn.ah62d4rv4ge81y6prqu", None, None);
        assert_eq!(
            quarto_state(Some(&undeclared), "md.redlines.editor"),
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
        let folder =
            std::env::temp_dir().join(format!("redlines-quick-look-{}", std::process::id()));
        let bundle = folder.join("Redlines.app");
        let _ = std::fs::remove_dir_all(&folder);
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
