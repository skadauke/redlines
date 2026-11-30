//! The documents the app's bundle declares, which macOS reads: Finder's Open With offers Redlines
//! for them, and Redlines can be made the default app for Markdown (`default_app.rs`). They are in
//! `document-types.plist`, which Tauri's bundler merges into the Info.plist it writes for the Mac
//! (`bundle.macOS.infoPlist`), and nowhere else: the Windows and Linux installers claim no files,
//! and the program that `tauri dev` runs, outside a bundle, claims none either. The file also holds
//! what macOS's question says when it asks whether Redlines may read a protected folder, for an
//! agent a person lets read their home folder. These tests read that file, and, after
//! `pnpm tauri build --debug --bundles app`, the built app's Info.plist.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde::Deserialize;

// Markdown's type, the one Redlines opens Markdown files by and can be made their default app for.
use crate::default_app::MARKDOWN;
use crate::project::PLAIN_ONLY;

/// The type that other apps declare for Markdown (Word does, as a type that conforms to nothing),
/// which the bundle claims as well, so that Open With offers Redlines for a file typed that way
/// (#347). It is not Redlines' to declare, so the bundle only claims it.
const PUBLIC_MARKDOWN: &str = "public.markdown";

/// Quarto's own type for its `.qmd` files (#1359), which the app imports and claims, as other
/// Quarto tools do. It isn't Redlines' to export: the name is Quarto's, and a Mac where another app
/// exports a type for `.qmd` gives its files that type. The Quick Look extensions list it, and the
/// other types that can take `.qmd` (`QUARTO_TYPE` in `scripts/build-quicklook`).
const QUARTO: &str = "org.quarto.qmarkdown";

/// The parts of an Info.plist that say which documents an app opens.
#[derive(Debug, Deserialize)]
struct Declared {
    #[serde(rename = "CFBundleDocumentTypes", default)]
    documents: Vec<Document>,
    #[serde(rename = "UTImportedTypeDeclarations", default)]
    imported: Vec<Type>,
    #[serde(rename = "UTExportedTypeDeclarations", default)]
    exported: Vec<Type>,
}

/// A kind of document the app opens, by its types or else by the extensions of its files.
#[derive(Debug, Deserialize, PartialEq)]
struct Document {
    #[serde(rename = "CFBundleTypeName")]
    name: String,
    #[serde(rename = "CFBundleTypeRole")]
    role: String,
    #[serde(rename = "LSHandlerRank")]
    rank: String,
    #[serde(rename = "LSItemContentTypes", default)]
    types: Vec<String>,
    #[serde(rename = "CFBundleTypeExtensions", default)]
    extensions: Vec<String>,
}

/// A type an app declares: what it conforms to, and the extensions and MIME types of its files.
#[derive(Debug, Deserialize, PartialEq)]
struct Type {
    #[serde(rename = "UTTypeIdentifier")]
    identifier: String,
    #[serde(rename = "UTTypeConformsTo", default)]
    conforms_to: Vec<String>,
    #[serde(rename = "UTTypeTagSpecification")]
    tags: Tags,
}

#[derive(Debug, Deserialize, PartialEq)]
struct Tags {
    #[serde(rename = "public.filename-extension", default)]
    extensions: Vec<String>,
    #[serde(rename = "public.mime-type", default)]
    mime_types: Vec<String>,
}

/// The file Tauri's bundler merges into the app's Info.plist, as `tauri.conf.json` names it.
fn source() -> PathBuf {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR"));
    let config: serde_json::Value =
        serde_json::from_slice(&std::fs::read(folder.join("tauri.conf.json")).unwrap()).unwrap();
    let named = config["bundle"]["macOS"]["infoPlist"]
        .as_str()
        .expect("tauri.conf.json names the file the bundle's Info.plist takes in");
    folder.join(named)
}

fn read<T: serde::de::DeserializeOwned>(plist: &Path) -> T {
    plist::from_file(plist).unwrap_or_else(|error| panic!("{}: {error}", plist.display()))
}

/// The name the bundle gives each group of Plain-only documents.
fn plain_only_name(group: &str) -> &'static str {
    match group {
        "text" => "Plain Text Document",
        "data" => "Data and Config Document",
        "web" => "Web Document",
        "code" => "Source Code Document",
        other => panic!("no name for the group {other}"),
    }
}

/// What the bundle should declare: Markdown by its type, the one Redlines can be made the default
/// app for, and by `public.markdown`, which other apps declare (#347), at the rank of an app that
/// opens it. R Markdown and Quarto by their extensions, which
/// macOS has no type for, and the Plain-only documents (`PLAIN_ONLY`) by their extensions, each at the rank of an alternative, so
/// that Redlines is offered for those files and takes none of them, even on a Mac where no other
/// app owns them: people who write R Markdown or Quarto have an editor of their choice.
/// Plain text's own type would offer Redlines for every kind of text, so the extensions are listed.
fn expected() -> Vec<Document> {
    let editor = |name: &str, rank: &str, types: &[&str], extensions: &[&str]| Document {
        name: name.to_owned(),
        role: "Editor".to_owned(),
        rank: rank.to_owned(),
        types: types.iter().map(|&each| each.to_owned()).collect(),
        extensions: extensions.iter().map(|&each| each.to_owned()).collect(),
    };
    [
        editor(
            "Markdown Document",
            "Default",
            &[MARKDOWN, PUBLIC_MARKDOWN],
            &[],
        ),
        editor("R Markdown Document", "Alternate", &[], &["Rmd"]),
        editor("Quarto Document", "Alternate", &[QUARTO], &[]),
    ]
    .into_iter()
    .chain(
        PLAIN_ONLY.iter().map(|(group, extensions)| {
            editor(plain_only_name(group), "Alternate", &[], extensions)
        }),
    )
    .collect()
}

/// What the bundle imports for Quarto: its type, which conforms to Markdown and to plain text, so
/// that a Mac where no app declares it still knows what a `.qmd` file is.
fn quarto_type() -> Type {
    Type {
        identifier: QUARTO.to_owned(),
        conforms_to: vec![MARKDOWN.to_owned(), "public.plain-text".to_owned()],
        tags: Tags {
            extensions: vec!["qmd".to_owned()],
            mime_types: vec![],
        },
    }
}

/// What the bundle imports: what Markdown is, for a macOS that doesn't say, and what Quarto's file
/// is. The app owns no type, and imports none that others declare but those two: `PUBLIC_MARKDOWN`
/// is only claimed.
fn markdown_type() -> Type {
    Type {
        identifier: MARKDOWN.to_owned(),
        conforms_to: vec!["public.plain-text".to_owned()],
        tags: Tags {
            extensions: vec!["md".to_owned(), "markdown".to_owned()],
            mime_types: vec!["text/markdown".to_owned()],
        },
    }
}

#[test]
fn the_bundle_declares_markdown_r_markdown_quarto_and_plain_text_for_editing() {
    let declared: Declared = read(&source());
    assert_eq!(declared.documents, expected());
    assert_eq!(declared.imported, [markdown_type(), quarto_type()]);
    // The app exports no type: Quarto's name is Quarto's, and `md.redlines.quarto`, which earlier
    // builds exported for `.qmd`, is only listed by the Quick Look extensions now.
    assert!(declared.exported.is_empty(), "{:?}", declared.exported);
}

#[test]
fn every_document_the_app_opens_is_declared_and_no_other_file() {
    let declared: Declared = read(&source());
    let mut offered = BTreeSet::new();
    for document in &declared.documents {
        offered.extend(document.extensions.iter().map(|each| each.to_lowercase()));
        for name in &document.types {
            // Other apps declare this type, for the same two extensions, and a type that others
            // declare is not ours to import.
            if name == PUBLIC_MARKDOWN {
                offered.extend(markdown_type().tags.extensions);
                continue;
            }
            // A type is declared with its extensions, so that every macOS knows it.
            let imported = declared
                .imported
                .iter()
                .chain(&declared.exported)
                .find(|each| &each.identifier == name)
                .unwrap_or_else(|| panic!("{name} is claimed but not imported"));
            offered.extend(
                imported
                    .tags
                    .extensions
                    .iter()
                    .map(|each| each.to_lowercase()),
            );
        }
    }
    let opened: BTreeSet<String> = crate::project::document_extensions()
        .map(str::to_owned)
        .collect();
    assert_eq!(offered, opened);
}

/// The strings of the array that follows `name` in `src/file-names.ts`, in order.
fn typescript_list(source: &str, name: &str) -> Vec<String> {
    let after = source
        .split_once(name)
        .unwrap_or_else(|| panic!("file-names.ts has no {name}"))
        .1;
    let body = after.split_once('[').unwrap().1.split_once(']').unwrap().0;
    body.split('\'')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

#[test]
fn the_typescript_table_of_extensions_is_the_rust_one() {
    // One table, written twice: file-names.ts decides what a window opens and which kind it is,
    // project.rs what the app reads, and the plist, above, what Finder offers.
    let source = include_str!("../../src/file-names.ts");
    for (group, extensions) in crate::project::MARKDOWN.iter().chain(PLAIN_ONLY) {
        let written = typescript_list(source, &format!("  {group}:"));
        assert_eq!(&written, extensions, "{group}");
    }
}

#[test]
fn the_quick_look_preview_is_built_for_the_markdown_types_the_bundle_claims() {
    // The preview extension (apps/desktop/quicklook) lists the types of the files it previews in
    // scripts/build-quicklook: a file the app is offered for is previewed as well.
    let script = include_str!("../../scripts/build-quicklook");
    let list = script
        .lines()
        .find(|line| line.starts_with("MARKDOWN_TYPES = "))
        .expect("scripts/build-quicklook lists MARKDOWN_TYPES");
    let listed: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    let declared: Declared = read(&source());
    let markdown = declared
        .documents
        .iter()
        .find(|each| each.name == "Markdown Document")
        .expect("the bundle declares Markdown");
    assert_eq!(listed, markdown.types);
}

#[test]
fn the_quick_look_preview_lists_the_type_that_the_bundle_imports_for_quarto() {
    let script = include_str!("../../scripts/build-quicklook");
    let line = script
        .lines()
        .find(|line| line.starts_with("QUARTO_TYPE = "))
        .expect("scripts/build-quicklook names QUARTO_TYPE");
    assert_eq!(line.split('"').nth(1), Some(QUARTO));
    // The types that can take `.qmd` from it, which the extensions list too (#1359): the type that
    // earlier builds exported, so that a copy that still has it is previewed, and the one that
    // another Markdown previewer's app declares. A third comes from the build's environment.
    let others = script
        .lines()
        .find(|line| line.starts_with("OTHER_QUARTO_TYPES = "))
        .expect("scripts/build-quicklook lists OTHER_QUARTO_TYPES");
    let others: Vec<&str> = others.split('"').skip(1).step_by(2).collect();
    assert_eq!(others, ["md.redlines.quarto", "pt.miguelsilva.imark.qmd"]);
    // R Markdown keeps the type that macOS makes from its extension; `.qmd` has Quarto's own.
    let none = script
        .lines()
        .find(|line| line.starts_with("EXTENSIONS_WITH_NO_TYPE = "))
        .expect("scripts/build-quicklook lists EXTENSIONS_WITH_NO_TYPE");
    assert_eq!(
        none.split('"').skip(1).step_by(2).collect::<Vec<_>>(),
        ["rmd"]
    );
}

#[test]
fn macos_is_told_why_when_it_asks_to_let_redlines_read_a_folder_it_protects() {
    // The question macOS puts when an agent Redlines started reads Desktop, Documents, Downloads,
    // a cloud folder or a volume, which it asks of Redlines, says why in these words.
    let keys: plist::Dictionary = read(&source());
    for key in [
        "NSDesktopFolderUsageDescription",
        "NSDocumentsFolderUsageDescription",
        "NSDownloadsFolderUsageDescription",
        "NSFileProviderDomainUsageDescription",
        "NSNetworkVolumesUsageDescription",
        "NSRemovableVolumesUsageDescription",
    ] {
        let why = keys
            .get(key)
            .and_then(plist::Value::as_string)
            .unwrap_or("");
        // True whenever Redlines itself touches the folder (its sidebar, opening and saving a
        // document there), and not only when an agent reads: macOS shows it for every trigger.
        assert!(why.contains("agent"), "{key}: {why:?}");
        assert!(
            why.contains("opens and saves your documents"),
            "{key}: {why:?}"
        );
        assert!(why.contains("changes only the document"), "{key}: {why:?}");
        assert!(!why.contains("never changes them"), "{key}: {why:?}");
    }
}

#[test]
fn the_file_holds_only_what_tauri_adds_to_its_own() {
    // Tauri's bundler lets each key of the file replace its own, such as the version.
    let keys: plist::Dictionary = read(&source());
    assert_eq!(
        keys.keys().map(String::as_str).collect::<Vec<_>>(),
        [
            "CFBundleDocumentTypes",
            "UTImportedTypeDeclarations",
            "NSDesktopFolderUsageDescription",
            "NSDocumentsFolderUsageDescription",
            "NSDownloadsFolderUsageDescription",
            "NSFileProviderDomainUsageDescription",
            "NSNetworkVolumesUsageDescription",
            "NSRemovableVolumesUsageDescription",
        ]
    );
    // Tauri builds an Info.plist beside its config into the program that `tauri dev` runs too.
    let beside = Path::new(env!("CARGO_MANIFEST_DIR")).join("Info.plist");
    assert!(
        !beside.exists(),
        "{} would claim documents for that program",
        beside.display()
    );
}

/// The app that `pnpm tauri build --debug --bundles app` builds, or the one `REDLINES_APP` names.
fn built_app() -> PathBuf {
    std::env::var_os("REDLINES_APP").map_or_else(
        || Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug/bundle/macos/Redlines.app"),
        PathBuf::from,
    )
}

#[test]
#[ignore = "reads a built app: run with --ignored after pnpm tauri build --debug --bundles app"]
fn the_built_app_declares_them_and_keeps_what_tauri_writes() {
    let info = built_app().join("Contents/Info.plist");
    let declared: Declared = read(&info);
    assert_eq!(declared.documents, expected());
    assert_eq!(declared.imported, [markdown_type(), quarto_type()]);
    assert!(declared.exported.is_empty(), "{:?}", declared.exported);
    // Merged into Tauri's own, not in place of it: this app, with its program.
    let keys: plist::Dictionary = read(&info);
    let config: serde_json::Value = serde_json::from_slice(
        &std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(
        keys.get("CFBundleIdentifier")
            .and_then(plist::Value::as_string),
        config["identifier"].as_str()
    );
    assert!(keys.contains_key("CFBundleExecutable"), "{keys:?}");
}
