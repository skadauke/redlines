//! The images the preview loads (design, Rendering): those in the folders the sidebars show
//! (`project::Projects`), and in the reach of each document (`project::reach_of`, #1557): the home
//! folder, or the document's drive where that is another, wherever the document is in it, with a
//! repository or without. Nothing else, and nothing hidden. The page loads them through `asset:`
//! URLs, which it makes with `convertFileSrc` (`src/host.ts`), and asks only for the files of its
//! own project and reach (`src/images.ts`); what those URLs reach is the app's to decide, here.
//!
//! The app answers those URLs itself (`serve`), from a scope of its own that only a sidebar widens.
//! Tauri's own asset protocol is left out (no `protocol-asset` feature, and no `assetProtocol` in
//! `tauri.conf.json`): Tauri adds whatever is dropped on a window to that protocol's scope, a
//! folder with all it holds, and without the protocol it has no such scope to add it to (#147).
//!
//! Tauri counts every scheme the app registers as the app's own, so a page opened at an `asset:`
//! URL could use all the app's commands. The app serves nothing there but images, each with a
//! policy that lets nothing in it run (`POLICY`), and no window goes to such a URL (`init`).

use std::io::Read;
use std::path::{Path, PathBuf};

use tauri::http::header::{
    CACHE_CONTROL, CONTENT_LENGTH, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderValue,
    X_CONTENT_TYPE_OPTIONS,
};
use tauri::http::{Request, Response, StatusCode, Uri};
use tauri::plugin::TauriPlugin;
use tauri::utils::config::FsScope;
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder, Url};

use crate::project::Projects;

/// What the page may load through `asset:` URLs: a scope of the app's own, which starts empty and
/// takes each folder a sidebar shows and the reach of each document (`allow_shown`), and nothing
/// else.
#[derive(Clone)]
pub struct Images(tauri::fs::Scope);

impl Images {
    /// An empty scope of the kind Tauri's asset protocol serves from, which matches paths the same
    /// way.
    fn new<R: Runtime>(app: &impl Manager<R>) -> tauri::Result<Self> {
        tauri::fs::Scope::new(app, &FsScope::AllowedPaths(Vec::new())).map(Self)
    }

    /// Lets the page load the files in `folder`, and those in its subfolders when `whole`: by the
    /// folder as named, and as it really is, which a link to it hides. Nothing hidden inside it,
    /// file or folder: the scope's patterns match no name below `folder` that starts with a dot.
    fn allow_folder(&self, folder: &Path, whole: bool) {
        let real = std::fs::canonicalize(folder).ok();
        for path in std::iter::once(folder).chain(real.as_deref()) {
            if let Err(error) = self.0.allow_directory(path, whole) {
                eprintln!("Redlines can't show images in {}: {error}", path.display());
            }
        }
    }

    /// The file at `path` as it really is, every link followed from the folder it is in, if the
    /// page may load it. Otherwise the status to refuse it with: 404 for a file that isn't there,
    /// in a folder the page may load from, and 403 for anything else.
    fn may_load(&self, path: &Path) -> Result<PathBuf, StatusCode> {
        match std::fs::canonicalize(path) {
            Ok(real) if self.0.is_allowed(&real) => Ok(real),
            Err(error)
                if error.kind() == std::io::ErrorKind::NotFound && self.0.is_allowed(path) =>
            {
                Err(StatusCode::NOT_FOUND)
            }
            _ => Err(StatusCode::FORBIDDEN),
        }
    }
}

/// Lets the page load the files of each folder a sidebar shows, and of the reach of each document,
/// from the first time it is shown, with its subfolders unless it is shown alone
/// (`Projects::on_new_folder`).
fn allow_shown(images: &Images, projects: &Projects) {
    let images = images.clone();
    projects.on_new_folder(move |folder, whole| images.allow_folder(folder, whole));
}

/// The preview loads the images of the project folders the sidebars show, and no others, which
/// the app serves itself (`serve`).
pub fn set_up<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let images = Images::new(app)?;
    allow_shown(&images, &app.state::<Projects>());
    app.manage(images);
    Ok(())
}

/// The scheme of the URLs the page loads images from: `convertFileSrc`'s, which writes them
/// `asset://localhost/<path>`, and on Windows `http://asset.localhost/<path>`.
const SCHEME: &str = "asset";

/// The app's answers to `asset:` URLs (`serve`), and no window going to one (`may_go_to`), for
/// every window there is.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("preview-images")
        .register_asynchronous_uri_scheme_protocol(SCHEME, serve)
        .on_navigation(|webview, url| may_go_to(webview, url))
        .build()
}

/// Whether a window may go to `url`: only to one of the app's own pages, whatever a page asks
/// (`own_page`). Tauri asks for the window and for each frame in it.
fn may_go_to<R: Runtime>(webview: &tauri::Webview<R>, url: &Url) -> bool {
    let dev = dev_server(
        webview.config().build.dev_url.as_ref(),
        cfg!(debug_assertions),
    );
    own_page(url, dev)
}

/// The scheme and host the app serves its own pages from, with no port: `tauri://localhost` on
/// the Mac and Linux, and `http://tauri.localhost` on Windows and Android, since no window sets
/// `useHttpsScheme` (`the_config_s_dev_server_and_page_scheme_are_the_ones_own_page_knows` holds that).
#[cfg(not(any(windows, target_os = "android")))]
const APP_ORIGIN: (&str, &str) = ("tauri", "localhost");
#[cfg(any(windows, target_os = "android"))]
const APP_ORIGIN: (&str, &str) = ("http", "tauri.localhost");

/// The dev server whose pages are the app's own: `build.devUrl` (`pnpm tauri dev`, which may set
/// another with `--config`), in a build that isn't a release, and none in a release.
fn dev_server(dev_url: Option<&Url>, debug: bool) -> Option<&Url> {
    dev_url.filter(|_| debug)
}

/// Whether `url` is one of the app's own pages: the app's origin (`APP_ORIGIN`), exactly, a blank
/// page, and the dev server's origin (`dev`, as `dev_server` gives it), exactly. The whole origin
/// is compared, as the URL parser gives it: the scheme, the host as written (no other case, no
/// trailing dot), the port (none for the app's) and no user name or password. Never an `asset:`
/// URL, by either way of writing one: images load from those, and a page opened at one would be
/// the app's own, with all its commands (`POLICY`). Nor any other place: text an agent or a
/// document wrote can ask for one (a link's middle click, Open Link), and the app opens a web
/// address only in the default browser, through `open_link` (#1957).
fn own_page(url: &Url, dev: Option<&Url>) -> bool {
    if url.scheme() == "about" {
        return matches!(url.path(), "blank" | "srcdoc");
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let (scheme, host) = APP_ORIGIN;
    let app = url.scheme() == scheme && url.host_str() == Some(host) && url.port().is_none();
    app || dev.is_some_and(|dev| same_web_origin(url, dev))
}

/// Whether `url` has the origin of `server`, an `http(s)` address: the same scheme, host and port.
fn same_web_origin(url: &Url, server: &Url) -> bool {
    matches!(server.scheme(), "http" | "https")
        && url.scheme() == server.scheme()
        && url.host().is_some()
        && url.host() == server.host()
        && url.port_or_known_default() == server.port_or_known_default()
}

/// Answers the page's request for an `asset:` URL (`response_from`), away from the main thread,
/// which reading a large image would hold up.
fn serve<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || responder.respond(response_from(&app, &request)));
}

/// The app's answer to a request for an `asset:` URL, from the images it keeps (`set_up`): none,
/// and every URL refused, until it keeps them.
fn response_from<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    match app.try_state::<Images>() {
        Some(images) => response(&images, request),
        None => answer(Err(StatusCode::FORBIDDEN)),
    }
}

/// The policy every answer goes with, should a window ever open one as a page, which Tauri would
/// let use all the app's commands (it counts every scheme the app registers as the app's own): no
/// script, nothing loaded but the images inside it, and a document of its own (`sandbox`). An
/// `<img>` shows an image whatever the policy; SVG's own styles and images stay, for a browser
/// that applies it there too.
const POLICY: &str = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";

/// How much of a file is looked at to tell what it is: more than any image's signature, and the
/// start of an SVG up to its root element.
pub(crate) const HEAD: usize = 8192;

/// The largest image the app serves: far more than any image a document shows, and little enough
/// that a document can't make the app read a larger file into memory.
pub(crate) const MAX_IMAGE_BYTES: u64 = 50 * 1024 * 1024;

/// The raster images the preview shows, by the extensions of their names, lowercase.
const RASTER_NAMES: [&str; 14] = [
    "png", "apng", "jpg", "jpeg", "gif", "webp", "avif", "jxl", "heic", "heif", "bmp", "ico",
    "tif", "tiff",
];

/// Whether the name of `path` is that of an image the preview shows: a raster image of
/// `RASTER_NAMES`, or an SVG. The bytes are another question (`image_type`).
pub(crate) fn has_image_name(path: &Path) -> bool {
    path.extension()
        .and_then(|name| name.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|name| name == "svg" || RASTER_NAMES.contains(&name.as_str()))
}

/// The extensions of the images the preview shows, lowercase, for a panel that offers them.
pub(crate) fn image_extensions() -> Vec<&'static str> {
    RASTER_NAMES.iter().copied().chain(["svg"]).collect()
}

/// A test of the bytes a file starts with.
type Signature = fn(&[u8]) -> bool;

/// The same images by the signatures their bytes start with, and the type each is served as.
const RASTER_TYPES: [(Signature, &str); 10] = [
    (infer::image::is_png, "image/png"),
    (infer::image::is_jpeg, "image/jpeg"),
    (infer::image::is_gif, "image/gif"),
    (infer::image::is_webp, "image/webp"),
    (infer::image::is_avif, "image/avif"),
    (infer::image::is_heif, "image/heif"),
    (infer::image::is_jxl, "image/jxl"),
    (infer::image::is_bmp, "image/bmp"),
    (infer::image::is_ico, "image/vnd.microsoft.icon"),
    (infer::image::is_tiff, "image/tiff"),
];

/// What tells that the file at `real` has been saved again: its modification time to the
/// nanosecond, and its size, one text to compare. None for what isn't a plain file.
fn stamp_of(real: &Path) -> Option<String> {
    let metadata = std::fs::metadata(real)
        .ok()
        .filter(|metadata| metadata.is_file())?;
    let since_epoch = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some(format!("{}-{}", since_epoch.as_nanos(), metadata.len()))
}

/// The stamp (`stamp_of`) of each file the page asks about, in order: of the file as it really is,
/// and only if the page may load it (`Images::may_load`), so that it learns nothing of a file it
/// can't see. None for a file that is outside, hidden, missing or no file.
fn stamps(images: &Images, paths: &[String]) -> Vec<Option<String>> {
    paths
        .iter()
        .map(|path| {
            let path = Path::new(path);
            let real = path
                .is_absolute()
                .then(|| images.may_load(path).ok())
                .flatten()?;
            stamp_of(&real)
        })
        .collect()
}

/// Tells which of the images the preview shows were saved again, since the page last asked: the
/// stamp of each (`stamps`). The page compares them when its window regains the focus, after the
/// person saved an image in Preview, and loads the ones that changed again. A command, not a watch:
/// the app watches a document's own file alone (`watch.rs`).
#[tauri::command(async)]
pub fn image_stamps(app: AppHandle, paths: Vec<String>) -> Vec<Option<String>> {
    match app.try_state::<Images>() {
        Some(images) => stamps(&images, &paths),
        None => vec![None; paths.len()],
    }
}

/// The width and height in px of an image whose first bytes are `head`, read from its header: PNG,
/// GIF, WebP and JPEG, the formats a document's images mostly are. None for another format, a
/// header that is cut short (`HEAD_FOR_SIZE` bytes are read), or one that says zero.
pub(crate) fn size_of_header(head: &[u8]) -> Option<(u32, u32)> {
    let be32 = |at: usize| {
        head.get(at..at + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let le16 = |at: usize| {
        head.get(at..at + 2)
            .map(|b| u32::from(u16::from_le_bytes([b[0], b[1]])))
    };
    let le24 = |at: usize| {
        head.get(at..at + 3)
            .map(|b| u32::from(b[0]) | u32::from(b[1]) << 8 | u32::from(b[2]) << 16)
    };
    let size = if head.starts_with(b"\x89PNG\r\n\x1a\n") && head.get(12..16) == Some(b"IHDR") {
        (be32(16)?, be32(20)?)
    } else if head.starts_with(b"GIF8") {
        (le16(6)?, le16(8)?)
    } else if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP") {
        match head.get(12..16)? {
            b"VP8X" => (le24(24)? + 1, le24(27)? + 1),
            b"VP8L" => {
                let b = head.get(21..25)?;
                let bits = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
                ((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1)
            }
            b"VP8 " => (le16(26)? & 0x3fff, le16(28)? & 0x3fff),
            _ => return None,
        }
    } else if head.starts_with(&[0xff, 0xd8]) {
        let mut at = 2;
        loop {
            while *head.get(at)? != 0xff {
                at += 1;
            }
            let marker = *head.get(at + 1)?;
            if marker == 0xff {
                at += 1;
                continue;
            }
            let length = u16::from_be_bytes([*head.get(at + 2)?, *head.get(at + 3)?]);
            // The frame headers (not the tables that share their numbers).
            if (0xc0..=0xcf).contains(&marker) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                let height = u16::from_be_bytes([*head.get(at + 5)?, *head.get(at + 6)?]);
                let width = u16::from_be_bytes([*head.get(at + 7)?, *head.get(at + 8)?]);
                break (u32::from(width), u32::from(height));
            }
            at += 2 + usize::from(length);
        }
    } else {
        return None;
    };
    (size.0 > 0 && size.1 > 0).then_some(size)
}

/// How much of a file is read to find its size: a JPEG's frame header may follow a thumbnail.
const HEAD_FOR_SIZE: u64 = 128 * 1024;

/// The size of each image the page asks about, in order: of the file as it really is, and only if
/// the page may load it, as `stamps` does, so that it learns nothing of a file it can't see. Read
/// from the header alone. None for a file outside, hidden, missing, or in a format not read.
fn sizes(images: &Images, paths: &[String]) -> Vec<Option<(u32, u32)>> {
    paths
        .iter()
        .map(|path| {
            let path = Path::new(path);
            let real = path
                .is_absolute()
                .then(|| images.may_load(path).ok())
                .flatten()?;
            let file = open(&real).ok()?;
            if !file.metadata().ok()?.is_file() {
                return None;
            }
            let mut head = Vec::new();
            file.take(HEAD_FOR_SIZE).read_to_end(&mut head).ok()?;
            size_of_header(&head)
        })
        .collect()
}

/// The width and height of the local images the preview is about to draw (`sizes`), so that it
/// holds their room before they load and the page doesn't move when they arrive.
#[tauri::command(async)]
pub fn image_sizes(app: AppHandle, paths: Vec<String>) -> Vec<Option<(u32, u32)>> {
    match app.try_state::<Images>() {
        Some(images) => sizes(&images, &paths),
        None => vec![None; paths.len()],
    }
}

/// The most bytes of a picture that an agent is shown: 3.5 MB, which is under a model's 5 MB limit
/// on one image once it is in base64 (a third larger), and is checked before the file is read.
const AGENT_IMAGE_BYTES: u64 = 3_670_016;

/// The types of picture an agent that can look at pictures takes.
const AGENT_IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// A picture handed to an agent to describe (`image_for_agent`).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentImage {
    mime_type: &'static str,
    /// The file's bytes, in base64.
    data: String,
}

/// The picture at `path` for an agent, or what is said to the person when it can't be handed over.
fn agent_image(images: &Images, path: &str) -> Result<AgentImage, String> {
    use base64::Engine;
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("Couldn’t read the image.".into());
    }
    let (kind, bytes) = read_image(images, path, AGENT_IMAGE_BYTES).map_err(|status| {
        if status == StatusCode::NOT_FOUND {
            "The image file isn’t there.".to_string()
        } else if status == StatusCode::PAYLOAD_TOO_LARGE {
            "That image is larger than 3.5 MB, which is too big to describe.".to_string()
        } else {
            "Redlines can’t read that image: it is outside the folders it shows, or isn’t a picture.".to_string()
        }
    })?;
    if !AGENT_IMAGE_TYPES.contains(&kind) {
        return Err("Only PNG, JPEG, GIF and WebP pictures can be described.".into());
    }
    Ok(AgentImage {
        mime_type: kind,
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

/// The one picture an agent is shown to write its alt text (Alt Text, #553): the file at `path`, an
/// absolute path, only where the page may load it (`Images::may_load`: inside a folder a sidebar
/// shows, never a hidden file, every link followed), read whole as the preview reads it and no
/// larger than `AGENT_IMAGE_BYTES`. It gives the agent no other file and no path to read.
#[tauri::command(async)]
pub fn image_for_agent(app: AppHandle, path: String) -> Result<AgentImage, String> {
    match app.try_state::<Images>() {
        Some(images) => agent_image(&images, &path),
        None => Err("Couldn’t read the image.".into()),
    }
}

/// The picture at `path` for the page to crop (Crop, #624), or what is said to the person when it
/// can't be read: the file as the preview reads it, of any type it shows, as large as one may be. The
/// page draws the part that is kept to a canvas, which it can't do with the picture it loads from
/// the app's own address (the canvas would be tainted), and saves that as a copy.
fn crop_image(images: &Images, path: &str) -> Result<AgentImage, String> {
    use base64::Engine;
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("Couldn’t read the image.".into());
    }
    let (kind, bytes) = read_image(images, path, MAX_IMAGE_BYTES).map_err(|status| {
        if status == StatusCode::NOT_FOUND {
            "The image file isn’t there.".to_string()
        } else {
            "Redlines can’t read that image: it is outside the folders it shows, or isn’t a picture.".to_string()
        }
    })?;
    Ok(AgentImage {
        mime_type: kind,
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

/// The one picture the page crops: the file at `path`, an absolute path, only where the page may
/// load it (`Images::may_load`), read whole. It gives the page no other file and no path to read;
/// the cropped copy goes back through `add_pasted_image` like any image added.
#[tauri::command(async)]
pub fn image_for_crop(app: AppHandle, path: String) -> Result<AgentImage, String> {
    match app.try_state::<Images>() {
        Some(images) => crop_image(&images, &path),
        None => Err("Couldn’t read the image.".into()),
    }
}

/// The answer to the page's request for `asset://localhost/<path>`: the image at `path`, if the
/// page may load it (`image`), and otherwise nothing, with the status Tauri's own asset protocol
/// gives: 403 for a file the page may not load, 404 for one that isn't there.
fn response(images: &Images, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    answer(image(images, request))
}

/// The image a request is for, with the type to serve it as: a file the page may load
/// (`Images::may_load`), read as the file that was looked at (`open`), a plain file no larger than
/// an image may be, and an image the preview shows by its first bytes (`image_type`), before the
/// rest is read. Otherwise the status to refuse it with. Always the whole file, which is how the
/// preview loads an image.
fn image(
    images: &Images,
    request: &Request<Vec<u8>>,
) -> Result<(&'static str, Vec<u8>), StatusCode> {
    let path = requested(request.uri()).ok_or(StatusCode::FORBIDDEN)?;
    read_image(images, &path, MAX_IMAGE_BYTES)
}

/// The status for a file over `limit`: the preview's own limit is refused as before (403), a smaller
/// limit, an agent's, as the one that says it is too large.
fn too_large(limit: u64) -> StatusCode {
    if limit == MAX_IMAGE_BYTES {
        StatusCode::FORBIDDEN
    } else {
        StatusCode::PAYLOAD_TOO_LARGE
    }
}

/// The image at `path`, if the page may load it, read whole as `image` reads it, and never more than
/// `limit` bytes of it: a larger file is refused before it is read.
fn read_image(
    images: &Images,
    path: &Path,
    limit: u64,
) -> Result<(&'static str, Vec<u8>), StatusCode> {
    let real = images.may_load(path)?;
    let refused = |_| StatusCode::FORBIDDEN;
    let mut file = open(&real).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
        _ => StatusCode::FORBIDDEN,
    })?;
    // Of the file opened, whatever is at its path by now: no pipe, folder or device.
    let metadata = file.metadata().map_err(refused)?;
    if !metadata.is_file() {
        return Err(StatusCode::FORBIDDEN);
    }
    if metadata.len() > limit {
        return Err(too_large(limit));
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(HEAD as u64)
        .read_to_end(&mut bytes)
        .map_err(refused)?;
    let kind = image_type(&real, &bytes).ok_or(StatusCode::FORBIDDEN)?;
    // The rest, and never more than an image may be, should the file have grown since.
    let rest = (limit + 1).saturating_sub(bytes.len() as u64);
    file.take(rest).read_to_end(&mut bytes).map_err(refused)?;
    if bytes.len() as u64 > limit {
        return Err(too_large(limit));
    }
    Ok((kind, bytes))
}

/// Opens the file at `real`, a path with no link in it: never through a link put in its place
/// since (`O_NOFOLLOW`), and without waiting for a writer, should it be a pipe by now
/// (`O_NONBLOCK`), which is no image anyway.
pub(crate) fn open(real: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(
        &mut options,
        libc::O_NOFOLLOW | libc::O_NONBLOCK,
    );
    options.open(real)
}

/// An image, or the status it is refused with, as an answer that goes with the policy (`POLICY`),
/// and that no browser may take for another type than it says (`nosniff`).
fn answer(image: Result<(&'static str, Vec<u8>), StatusCode>) -> Response<Vec<u8>> {
    let mut response = match image {
        Ok((kind, bytes)) => {
            let length = bytes.len();
            let mut response = Response::new(bytes);
            let headers = response.headers_mut();
            headers.insert(CONTENT_TYPE, HeaderValue::from_static(kind));
            headers.insert(CONTENT_LENGTH, HeaderValue::from(length));
            response
        }
        Err(status) => {
            let mut response = Response::new(Vec::new());
            *response.status_mut() = status;
            response
        }
    };
    let headers = response.headers_mut();
    headers.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(POLICY));
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    // A file saved again in another app must show its new bytes: the webview asks every time.
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    response
}

/// What to serve the file at `path` as, by its name and the bytes it starts with together: a
/// raster image the preview shows, named as one and holding one, as the type its bytes are; or an
/// SVG, named as one and holding its markup. None for anything else, which the app doesn't serve:
/// a script, or any other file of a project's, whatever its name or its bytes. The root check on
/// an SVG is a filter, not a proof (a document type's subset can be built to fool it); what keeps
/// an SVG inert is the policy and `nosniff` on every answer, and that the page loads it in an
/// `<img>`.
pub(crate) fn image_type(path: &Path, head: &[u8]) -> Option<&'static str> {
    let name = path.extension()?.to_str()?.to_ascii_lowercase();
    if name == "svg" {
        svg_markup(head).then_some("image/svg+xml")
    } else if RASTER_NAMES.contains(&name.as_str()) {
        RASTER_TYPES
            .iter()
            .find(|(holds, _)| holds(head))
            .map(|(_, kind)| *kind)
    } else {
        None
    }
}

/// Whether the bytes a file starts with are an SVG document's: past a byte order mark, and an
/// XML declaration, comments or a document type, its root element is `<svg>`.
fn svg_markup(head: &[u8]) -> bool {
    let mut rest = head.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(head);
    loop {
        rest = rest.trim_ascii_start();
        let skipped = if let Some(after) = rest.strip_prefix(b"<?") {
            past(after, b"?>")
        } else if let Some(after) = rest.strip_prefix(b"<!--") {
            past(after, b"-->")
        } else if let Some(after) = rest.strip_prefix(b"<!DOCTYPE") {
            // An internal subset, in brackets, holds `>` of its own.
            document_type_end(after)
        } else {
            let after = rest.strip_prefix(b"<svg");
            return after
                .and_then(|after| after.first())
                .is_some_and(|byte| b" \t\r\n/>".contains(byte));
        };
        match skipped {
            Some(after) => rest = after,
            None => return false,
        }
    }
}

/// What follows a document type's closing `>`, `after` being what follows its `<!DOCTYPE`. An
/// internal subset, in brackets, holds `>` and `]` of its own, in quoted values and comments,
/// which don't end it.
fn document_type_end(after: &[u8]) -> Option<&[u8]> {
    let mut at = 0;
    let mut quote = None;
    let mut subset = false;
    while at < after.len() {
        let byte = after[at];
        if let Some(open) = quote {
            if byte == open {
                quote = None;
            }
        } else if subset && after[at..].starts_with(b"<!--") {
            at += past(&after[at + 4..], b"-->").map(|rest| after.len() - rest.len() - at - 1)?;
        } else {
            match byte {
                b'"' | b'\'' => quote = Some(byte),
                b'[' => subset = true,
                b']' => subset = false,
                b'>' if !subset => return Some(&after[at + 1..]),
                _ => {}
            }
        }
        at += 1;
    }
    None
}

/// What follows the first `end` in `bytes`, if there is one.
fn past<'a>(bytes: &'a [u8], end: &[u8]) -> Option<&'a [u8]> {
    bytes
        .windows(end.len())
        .position(|window| window == end)
        .map(|at| &bytes[at + end.len()..])
}

/// The file a request is for: the path after the host, which `convertFileSrc` writes
/// percent-encoded. Only a full path, and one that never climbs to a folder above (`..`), which
/// Tauri's asset protocol refuses too.
fn requested(uri: &Uri) -> Option<PathBuf> {
    let encoded = uri.path().strip_prefix('/')?;
    let decoded = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .ok()?;
    let path = PathBuf::from(decoded.as_ref());
    if !path.is_absolute() {
        return None;
    }
    tauri::path::SafePathBuf::new(path).ok().map(PathBuf::from)
}

#[cfg(all(test, unix))]
mod tests {

    #[test]
    fn it_reads_an_images_size_from_its_header() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&[0, 0, 1, 0x2c, 0, 0, 0, 0x64]);
        assert_eq!(size_of_header(&png), Some((300, 100)));
        assert_eq!(size_of_header(b"GIF89a\x0a\0\x14\0"), Some((10, 20)));
        let jpeg = [
            0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 0x40, 0, 0x80, 3,
        ];
        assert_eq!(size_of_header(&jpeg), Some((128, 64)));
        assert_eq!(size_of_header(&jpeg[..12]), None);
        assert_eq!(size_of_header(b"not an image"), None);
        assert_eq!(size_of_header(b""), None);
    }
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    /// A new empty folder for one test.
    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("redlines-images-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    /// Writes each file, making its folders; a name ending in `/` is an empty folder.
    fn make(at: &Path, files: &[&str]) {
        for file in files {
            let path = at.join(file);
            if file.ends_with('/') {
                fs::create_dir_all(&path).unwrap();
            } else {
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(&path, "").unwrap();
            }
        }
    }

    #[test]
    fn hands_an_agent_one_picture_of_the_project_and_nothing_else() {
        use base64::Engine;
        let folder = folder("agent-image");
        make(
            &folder,
            &["repo/.gi\u{74}/", "repo/docs/plan.md", "other/owl.png"],
        );
        let png: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
        fs::write(folder.join("repo/cat.png"), png).unwrap();
        fs::write(folder.join("repo/cat.bmp"), b"BM\0\0\0\0\0\0\0\0\0\0\0\0").unwrap();
        fs::write(folder.join("other/owl.png"), png).unwrap();
        let app = tauri::test::mock_app();
        let (images, projects) = (Images::new(&app).unwrap(), Projects::default());
        allow_shown(&images, &projects);
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));
        let at = |name: &str| agent_image(&images, &folder.join(name).to_string_lossy());
        let seen = at("repo/cat.png").unwrap();
        assert_eq!(seen.mime_type, "image/png");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(seen.data)
                .unwrap(),
            png
        );
        // A picture of a type no model takes, a file outside the project, a missing one, a path
        // that isn't absolute.
        assert!(
            at("repo/cat.bmp")
                .unwrap_err()
                .contains("PNG, JPEG, GIF and WebP")
        );
        // A picture over the agent's limit is refused before it is read.
        let mut big = png.to_vec();
        big.resize(AGENT_IMAGE_BYTES as usize + 1, 0);
        fs::write(folder.join("repo/big.png"), big).unwrap();
        assert!(
            at("repo/big.png")
                .unwrap_err()
                .contains("larger than 3.5 MB")
        );
        assert!(at("other/owl.png").is_err());
        assert!(at("repo/gone.png").unwrap_err().contains("isn’t there"));
        assert!(agent_image(&images, "repo/cat.png").is_err());
    }

    #[test]
    fn hands_the_page_one_picture_to_crop_and_nothing_else() {
        let folder = folder("crop-image");
        make(
            &folder,
            &["repo/.gi\u{74}/", "repo/docs/plan.md", "other/owl.png"],
        );
        let png: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
        fs::write(folder.join("repo/cat.png"), png).unwrap();
        fs::write(folder.join("other/owl.png"), png).unwrap();
        let app = tauri::test::mock_app();
        let (images, projects) = (Images::new(&app).unwrap(), Projects::default());
        allow_shown(&images, &projects);
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));
        let at = |name: &str| crop_image(&images, &folder.join(name).to_string_lossy());
        assert_eq!(at("repo/cat.png").unwrap().mime_type, "image/png");
        assert!(at("other/owl.png").is_err());
        assert!(at("repo/gone.png").unwrap_err().contains("isn’t there"));
        assert!(crop_image(&images, "repo/cat.png").is_err());
    }

    #[test]
    fn tells_which_images_were_saved_again_by_a_stamp_and_only_for_those_the_page_may_load() {
        let folder = folder("stamps");
        make(
            &folder,
            &[
                "repo/.git/",
                "repo/docs/plan.md",
                "repo/cat.png",
                "repo/.hidden.png",
                "other/owl.png",
            ],
        );
        symlink(folder.join("other/owl.png"), folder.join("repo/linked.png")).unwrap();
        let app = tauri::test::mock_app();
        let (images, projects) = (Images::new(&app).unwrap(), Projects::default());
        allow_shown(&images, &projects);
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));
        let ask = |names: &[&str]| {
            let paths: Vec<String> = names
                .iter()
                .map(|name| folder.join(name).to_string_lossy().into_owned())
                .collect();
            stamps(&images, &paths)
        };
        let before = ask(&["repo/cat.png"]);
        assert!(before[0].is_some());
        // Asked again with nothing saved: the same.
        assert_eq!(ask(&["repo/cat.png"]), before);
        // Saved again, with other bytes: another stamp.
        fs::write(folder.join("repo/cat.png"), "newer bytes").unwrap();
        assert_ne!(ask(&["repo/cat.png"]), before);
        // Nothing for a file outside, hidden, missing, a folder, or a link out.
        assert_eq!(
            ask(&[
                "other/owl.png",
                "repo/.hidden.png",
                "repo/missing.png",
                "repo/docs",
                "repo/linked.png"
            ]),
            vec![None; 5]
        );
        // Nor for a path that isn't absolute.
        assert_eq!(stamps(&images, &["cat.png".to_string()]), vec![None]);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_loads_the_files_of_a_project_a_sidebar_shows_and_no_others() {
        let folder = folder("shown");
        make(
            &folder,
            &[
                "repo/.git/",
                "repo/docs/plan.md",
                "repo/docs/img/cat.png",
                "repo/.env",
                "repo/.cache/dog.png",
                "other/owl.png",
            ],
        );
        let app = tauri::test::mock_app();
        let (images, projects) = (Images::new(&app).unwrap(), Projects::default());
        allow_shown(&images, &projects);
        let loads = |name: &str| images.may_load(&folder.join(name)).is_ok();
        // Nothing, until a sidebar shows the project.
        assert!(!loads("repo/docs/img/cat.png"));
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));
        // The repository, with its subfolders.
        assert!(loads("repo/docs/img/cat.png"));
        assert!(loads("repo/docs/plan.md"));
        // But never a hidden file, nor anything in a hidden folder.
        assert!(!loads("repo/.env"));
        assert!(!loads("repo/.cache/dog.png"));
        // Nor anything outside it.
        assert!(!loads("other/owl.png"));
        fs::remove_dir_all(&folder).unwrap();
    }

    /// What Tauri does with what is dropped on a window, before the drop reaches the window's
    /// page (tauri 2.12.4, `on_window_event` in `manager/window.rs`): it adds each path to its own
    /// scopes, a file by itself, and anything else as a folder with all it holds.
    fn dropped_as_tauri_does<R: Runtime>(app: &impl Manager<R>, paths: &[PathBuf]) {
        let scopes = app.state::<tauri::Scopes>();
        for path in paths {
            if path.is_file() {
                let _ = scopes.allow_file(path);
            } else {
                let _ = scopes.allow_directory(path, true);
            }
        }
    }

    #[test]
    fn after_a_drop_the_app_answers_asset_urls_for_the_shown_projects_and_nothing_dropped() {
        // An app set up as Redlines is, which answers asset: URLs as `serve` does, from the
        // `Images` it keeps: whatever a drop widens in Tauri, the answers may not change.
        let folder = folder("drop");
        make(
            &folder,
            &["repo/.git/", "repo/docs/plan.md", "later/notes.md"],
        );
        let images = [
            // Shown before the drop, and after it.
            "repo/docs/cat.png",
            "later/fig.png",
            // Dropped: a folder, a file, and a link to a folder.
            "private/secret.png",
            "private/keys/id.png",
            "loose/logo.png",
            "elsewhere/owl.png",
        ];
        for image in images {
            fs::create_dir_all(folder.join(image).parent().unwrap()).unwrap();
            fs::write(folder.join(image), PNG).unwrap();
        }
        symlink(folder.join("elsewhere"), folder.join("link")).unwrap();
        let app = tauri::test::mock_app();
        app.manage(Projects::default());
        set_up(app.handle()).unwrap();
        let projects = app.state::<Projects>();
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));

        let dropped = [
            "private",
            "loose/logo.png",
            "link",
            // A document, a folder inside a project, and the folder that holds them all.
            "repo/docs/plan.md",
            "repo/docs",
            "",
        ];
        dropped_as_tauri_does(&app, &dropped.map(|name| folder.join(name)));
        show(&projects, &folder, &folder.join("later/notes.md"));

        let status = |name: &str| response_from(app.handle(), &request_for(&folder.join(name)));
        let statuses = [
            "repo/docs/cat.png",
            "later/fig.png",
            "private/secret.png",
            "private/keys/id.png",
            "loose/logo.png",
            "link/owl.png",
            "elsewhere/owl.png",
        ]
        .map(|name| (name, status(name).status()));
        // The projects the sidebars show, before the drop and after it, and nothing dropped.
        let ok = StatusCode::OK;
        let refused = StatusCode::FORBIDDEN;
        assert_eq!(
            statuses,
            [
                ("repo/docs/cat.png", ok),
                ("later/fig.png", ok),
                ("private/secret.png", refused),
                ("private/keys/id.png", refused),
                ("loose/logo.png", refused),
                ("link/owl.png", refused),
                ("elsewhere/owl.png", refused),
            ]
        );
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_app_refuses_every_asset_url_before_it_keeps_any_images() {
        let folder = folder("unset");
        make(&folder, &["repo/"]);
        fs::write(folder.join("repo/cat.png"), PNG).unwrap();
        let app = tauri::test::mock_app();
        let answer = response_from(app.handle(), &request_for(&folder.join("repo/cat.png")));
        assert_eq!(answer.status(), StatusCode::FORBIDDEN);
        assert_eq!(answer.headers()[X_CONTENT_TYPE_OPTIONS], "nosniff");
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn tauri_builds_no_asset_protocol_of_its_own_for_a_drop_to_widen() {
        // Tauri adds what is dropped on a window to its asset protocol's scope, which it builds
        // only when `tauri.conf.json` turns the protocol on: tauri-build then wants Tauri's
        // `protocol-asset` feature, and refuses the feature without it.
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let asset_protocol = &config["app"]["security"]["assetProtocol"];
        assert_ne!(asset_protocol["enable"], true, "{asset_protocol}");
    }

    /// The page's request for the file at `path`, as `convertFileSrc` writes its URL.
    fn request_for(path: &Path) -> Request<Vec<u8>> {
        let path = path.to_string_lossy();
        let encoded =
            percent_encoding::utf8_percent_encode(&path, percent_encoding::NON_ALPHANUMERIC);
        Request::builder()
            .uri(format!("asset://localhost/{encoded}"))
            .body(Vec::new())
            .unwrap()
    }

    /// The first bytes of an image of each kind the preview shows: its signature, as a file of
    /// that kind starts.
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    const JPEG: &[u8] = b"\xFF\xD8\xFF\xE0\0\x10JFIF\0";
    const GIF: &[u8] = b"GIF89a\x01\0\x01\0";
    const WEBP: &[u8] = b"RIFF\x1a\0\0\0WEBPVP8 ";
    const AVIF: &[u8] = b"\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf";
    const HEIC: &[u8] = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic";
    const JXL: &[u8] = b"\xFF\x0A\xFA\x7F\x01\x90";
    const BMP: &[u8] = b"BM\x1e\0\0\0\0\0\0\0";
    const ICO: &[u8] = b"\0\0\x01\0\x01\0\x10\x10";
    const TIFF: &[u8] = b"II*\0\x08\0\0\0\0\0";
    const SVG: &[u8] = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"4\"/></svg>";
    /// As drawing programs write an SVG: a declaration, a comment and a document type, with an
    /// internal subset, before the root element.
    const DRAWN_SVG: &[u8] = b"\xEF\xBB\xBF<?xml version=\"1.0\" encoding=\"utf-8\"?>\n\
        <!-- Generator: Adobe Illustrator 28.0 -->\n\
        <!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"svg11.dtd\" [\n\
        <!ENTITY ns_svg \"http://www.w3.org/2000/svg\">\n]>\n\
        <svg\n  version=\"1.1\" xmlns=\"&ns_svg;\"></svg>\n";
    /// A web page that would run script, if it were ever opened as one.
    const PAGE: &[u8] = b"<html><body><script>alert(1)</script></body></html>";

    /// Shows the project of `file`, with a home folder of its own, empty, in the test's `folder`: the
    /// real one is the machine's, and may hold the temp folder.
    fn show(projects: &Projects, folder: &Path, file: &Path) {
        let home = folder.join("home");
        fs::create_dir_all(&home).unwrap();
        projects.show_with(file, Some(&home));
    }

    /// A project folder the page may load from, holding `files` by name and bytes, and the
    /// page's `Images`.
    fn project(name: &str, files: &[(&str, &[u8])]) -> (PathBuf, Images) {
        let folder = folder(name);
        fs::create_dir_all(folder.join("repo")).unwrap();
        for (file, bytes) in files {
            fs::write(folder.join("repo").join(file), bytes).unwrap();
        }
        let images = Images::new(&tauri::test::mock_app()).unwrap();
        images.allow_folder(&folder.join("repo"), true);
        (folder, images)
    }

    #[test]
    fn the_root_check_steps_over_quoted_values_and_comments_in_a_document_type() {
        // A `]>` inside a quoted entity value doesn't end the internal subset.
        let fooled: &[u8] = b"<!DOCTYPE html [ <!ENTITY e \"]><svg \"> ]>\n\
            <html xmlns=\"http://www.w3.org/1999/xhtml\"><script>alert(1)</script></html>";
        assert!(!svg_markup(fooled));
        let single: &[u8] = b"<!DOCTYPE html [ <!ENTITY e ']><svg '> ]><html/>";
        assert!(!svg_markup(single));
        let comment: &[u8] = b"<!DOCTYPE html [ <!-- ]><svg --> ]><html/>";
        assert!(!svg_markup(comment));
        // The same subset, then a real root, is still an SVG.
        let svg: &[u8] = b"<!DOCTYPE svg [ <!ENTITY e \"]>\"> ]><svg xmlns=\"&e;\"/>";
        assert!(svg_markup(svg));
    }

    #[test]
    fn the_page_gets_each_image_the_preview_shows_by_its_name_and_its_bytes_together() {
        let served = [
            ("cat.png", PNG, "image/png"),
            ("loop.apng", PNG, "image/png"),
            ("photo.jpg", JPEG, "image/jpeg"),
            ("PHOTO.JPEG", JPEG, "image/jpeg"),
            ("wave.gif", GIF, "image/gif"),
            ("pic.webp", WEBP, "image/webp"),
            ("pic.avif", AVIF, "image/avif"),
            ("pic.heic", HEIC, "image/heif"),
            ("pic.jxl", JXL, "image/jxl"),
            ("old.bmp", BMP, "image/bmp"),
            ("favicon.ico", ICO, "image/vnd.microsoft.icon"),
            ("scan.tiff", TIFF, "image/tiff"),
            ("logo.svg", SVG, "image/svg+xml"),
            ("drawing.SVG", DRAWN_SVG, "image/svg+xml"),
            // An image named as another kind of image is served as what it is.
            ("really-a-png.jpg", PNG, "image/png"),
        ];
        let (folder, images) = project("each", &served.map(|(name, bytes, _)| (name, bytes)));
        for (name, bytes, kind) in served {
            let answer = response(&images, &request_for(&folder.join("repo").join(name)));
            assert_eq!(answer.status(), StatusCode::OK, "{name}");
            assert_eq!(answer.headers()[CONTENT_TYPE], kind, "{name}");
            assert_eq!(answer.body(), bytes, "{name}");
        }
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_gets_no_file_that_isnt_an_image_the_preview_shows_whatever_its_name() {
        let refused: [(&str, &[u8]); 14] = [
            // Files a project holds, some of which start as web pages do.
            ("README.md", b"<!-- badges -->\n# Plan\n"),
            ("intro.md", b"<p align=\"center\">Plan</p>\n"),
            ("notes.txt", b"Plan\n"),
            ("page.html", PAGE),
            ("app.js", b"alert(1)\n"),
            ("data.xml", b"<?xml version=\"1.0\"?><data/>"),
            ("config.json", b"{\"key\": 1}"),
            ("plan.pdf", b"%PDF-1.7\n"),
            // A web page, or anything else, under an image's name.
            ("cat.png", PAGE),
            ("logo.svg", PAGE),
            ("not-svg.svg", b"<?xml version=\"1.0\"?><html/>"),
            ("raster.svg", PNG),
            ("markup.png", SVG),
            ("empty.png", b""),
        ];
        let (folder, images) = project("refused", &refused);
        for (name, _) in refused {
            let answer = response(&images, &request_for(&folder.join("repo").join(name)));
            assert_eq!(answer.status(), StatusCode::FORBIDDEN, "{name}");
            assert!(answer.body().is_empty(), "{name}");
        }
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_loads_a_picture_from_anywhere_in_the_home_folder_and_from_nowhere_else() {
        let folder = folder("reach");
        make(
            &folder,
            &[
                "home/notes/plan.md",
                "home/Documents/figures/",
                "home/.private/",
                "elsewhere/",
                "repo/.git/",
                "repo/docs/plan.md",
            ],
        );
        for name in [
            "home/shared/map.png",
            "home/Documents/figures/chart.png",
            "home/.private/secret.png",
            "elsewhere/owl.png",
        ] {
            fs::create_dir_all(folder.join(name).parent().unwrap()).unwrap();
            fs::write(folder.join(name), PNG).unwrap();
        }
        fs::write(folder.join("home/shared/notes.txt"), "not a picture").unwrap();
        let home = folder.join("home");
        let app = tauri::test::mock_app();
        let (images, projects) = (Images::new(&app).unwrap(), Projects::default());
        allow_shown(&images, &projects);
        // A document in a plain folder of the home folder, and one in a repository in it.
        projects.show_with(&home.join("notes/plan.md"), Some(&home));
        let get = |path: &Path| response(&images, &request_for(path)).status();
        // A picture outside the document's folder shows, anywhere in the home folder (#1557).
        assert_eq!(get(&home.join("shared/map.png")), StatusCode::OK);
        assert_eq!(
            get(&home.join("Documents/figures/chart.png")),
            StatusCode::OK
        );
        // Not what is hidden, not a file that is no picture, and not what is outside the home folder.
        assert_eq!(
            get(&home.join(".private/secret.png")),
            StatusCode::FORBIDDEN
        );
        assert_eq!(get(&home.join("shared/notes.txt")), StatusCode::FORBIDDEN);
        assert_eq!(
            get(&folder.join("elsewhere/owl.png")),
            StatusCode::FORBIDDEN
        );
        // The home folder's pictures are no sidebar's: the preview reads them, nothing lists them.
        assert!(projects.folders().iter().all(|shown| shown != &home));
        // A document in a repository outside the home folder: its project, and the home folder.
        show(&projects, &folder, &folder.join("repo/docs/plan.md"));
        assert_eq!(get(&home.join("shared/map.png")), StatusCode::OK);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_gets_no_image_from_outside_the_folders_it_may_load_from() {
        let (folder, images) = project("outside", &[("cat.png", PNG), (".hidden.png", PNG)]);
        make(&folder, &["other/"]);
        fs::write(folder.join("other/dog.png"), PNG).unwrap();
        let get = |path: &Path| response(&images, &request_for(path));
        // What it may not load, a hidden file, or a path that climbs out of a folder, even back
        // into the project.
        for path in [
            folder.join("other/dog.png"),
            folder.join("repo/.hidden.png"),
            folder.join("repo/../other/dog.png"),
            folder.join("repo/../repo/cat.png"),
        ] {
            let refused = get(&path);
            assert_eq!(
                refused.status(),
                StatusCode::FORBIDDEN,
                "{}",
                path.display()
            );
            assert!(refused.body().is_empty());
        }
        // A file that isn't there, in a folder it may load from.
        assert_eq!(
            get(&folder.join("repo/gone.png")).status(),
            StatusCode::NOT_FOUND
        );
        // A path that isn't a full path names no file of a project's.
        assert_eq!(
            get(Path::new("repo/cat.png")).status(),
            StatusCode::FORBIDDEN
        );
        let empty = Request::builder()
            .uri("asset:foo")
            .body(Vec::new())
            .unwrap();
        assert_eq!(response(&images, &empty).status(), StatusCode::FORBIDDEN);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_gets_no_image_through_a_link_out_of_the_project_nor_a_folder_nor_a_nul() {
        let (folder, images) = project("odd", &[("cat.png", PNG)]);
        make(&folder, &["repo/img/", "repo/shots.png/", "other/"]);
        fs::write(folder.join("other/dog.png"), PNG).unwrap();
        // Links in the project: to a file in it, and to a file and a folder outside it.
        symlink(folder.join("repo/cat.png"), folder.join("repo/kitten.png")).unwrap();
        symlink(folder.join("other/dog.png"), folder.join("repo/dog.png")).unwrap();
        symlink(folder.join("other"), folder.join("repo/out")).unwrap();
        let get = |path: &Path| response(&images, &request_for(path));
        // A link to an image in the project is that image.
        let kitten = get(&folder.join("repo/kitten.png"));
        assert_eq!(kitten.status(), StatusCode::OK);
        assert_eq!(kitten.body(), PNG);
        let name = |name: &str| folder.join(name);
        for path in [
            // A link out of the project, to a file or through a folder.
            name("repo/dog.png"),
            name("repo/out/dog.png"),
            // A folder, even one named as an image.
            name("repo"),
            name("repo/img/"),
            name("repo/shots.png"),
            // A name with a NUL in it, which names no file: not the image before the NUL.
            name("repo/cat.png\0"),
            name("repo/cat.png\0.png"),
        ] {
            let refused = get(&path);
            assert_eq!(refused.status(), StatusCode::FORBIDDEN, "{path:?}");
            assert!(refused.body().is_empty());
        }
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_gets_an_image_through_a_link_written_relative_to_its_folder() {
        // As `ln -s ../cat.png img/kitten.png` writes it, which Tauri's own scope would take as
        // relative to the app's working folder.
        let (folder, images) = project("relative", &[("cat.png", PNG)]);
        make(&folder, &["repo/img/"]);
        symlink("../cat.png", folder.join("repo/img/kitten.png")).unwrap();
        let kitten = response(&images, &request_for(&folder.join("repo/img/kitten.png")));
        assert_eq!(kitten.status(), StatusCode::OK);
        assert_eq!(kitten.body(), PNG);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_page_gets_no_pipe_nor_a_file_larger_than_an_image_may_be() {
        use std::os::unix::fs::OpenOptionsExt;
        use std::time::Duration;

        let (folder, images) = project("special", &[("cat.png", PNG)]);
        let pipe = folder.join("repo/pipe.png");
        let made = std::process::Command::new("mkfifo").arg(&pipe).status();
        assert!(made.unwrap().success());
        // Answered at once: nothing waits for something to write to the pipe.
        let (send, receive) = std::sync::mpsc::channel();
        let (images_too, request) = (images.clone(), request_for(&pipe));
        std::thread::spawn(move || send.send(response(&images_too, &request).status()));
        let answered = receive.recv_timeout(Duration::from_secs(10));
        if answered.is_err() {
            // Lets the reader that waits go, if one does.
            let _ = fs::OpenOptions::new()
                .write(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(&pipe);
        }
        assert_eq!(answered, Ok(StatusCode::FORBIDDEN));
        // A PNG's signature, and then more than any image may be: refused before it is read.
        let huge = folder.join("repo/huge.png");
        fs::write(&huge, PNG).unwrap();
        fs::File::options()
            .write(true)
            .open(&huge)
            .unwrap()
            .set_len(MAX_IMAGE_BYTES + 1)
            .unwrap();
        let refused = response(&images, &request_for(&huge));
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert!(refused.body().is_empty());
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn an_image_is_read_as_the_file_that_was_looked_at_and_not_through_a_link_put_there_since() {
        let (folder, images) = project("checked", &[("cat.png", PNG)]);
        symlink(folder.join("repo/cat.png"), folder.join("repo/kitten.png")).unwrap();
        let cat = fs::canonicalize(folder.join("repo/cat.png")).unwrap();
        // What the page may load is the file a path really is,
        assert_eq!(
            images.may_load(&folder.join("repo/kitten.png")),
            Ok(cat.clone())
        );
        // and that path is what is opened, which a link put in its place since doesn't lead out of.
        assert!(open(&cat).is_ok());
        assert!(open(&folder.join("repo/kitten.png")).is_err());
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn every_answer_goes_with_a_policy_that_keeps_it_inert() {
        let (folder, images) = project("policy", &[("cat.png", PNG), ("page.html", PAGE)]);
        let requests = [
            request_for(&folder.join("repo/cat.png")),
            request_for(&folder.join("repo/page.html")),
            request_for(&folder.join("repo/gone.png")),
            request_for(Path::new("repo/cat.png")),
            Request::builder()
                .uri("asset:foo")
                .body(Vec::new())
                .unwrap(),
        ];
        let statuses = requests.map(|request| {
            let answer = response(&images, &request);
            let headers = answer.headers();
            assert_eq!(
                headers[CONTENT_SECURITY_POLICY],
                "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
                "{}",
                request.uri()
            );
            assert_eq!(
                headers[X_CONTENT_TYPE_OPTIONS],
                "nosniff",
                "{}",
                request.uri()
            );
            answer.status()
        });
        // An image, and each way of refusing one.
        assert_eq!(
            statuses,
            [
                StatusCode::OK,
                StatusCode::FORBIDDEN,
                StatusCode::NOT_FOUND,
                StatusCode::FORBIDDEN,
                StatusCode::FORBIDDEN
            ]
        );
        fs::remove_dir_all(&folder).unwrap();
    }

    /// The app's own page on this platform, as `APP_ORIGIN` writes it.
    fn app_page(path: &str) -> String {
        let (scheme, host) = APP_ORIGIN;
        format!("{scheme}://{host}/{path}")
    }

    #[test]
    fn a_window_goes_only_to_the_app_s_own_pages() {
        // Each URL, and whether it is the app's own in a release and in a dev build, whose dev
        // server is `build.devUrl` (`http://localhost:1420`). The app's origin is `APP_ORIGIN`:
        // the rows for the other platform's are refused here.
        let app = app_page("index.html");
        let mac = cfg!(not(any(windows, target_os = "android")));
        let dev: Url = "http://localhost:1420".parse().unwrap();
        let rows: &[(&str, bool, bool)] = &[
            (&app, true, true),
            ("tauri://localhost/", mac, mac),
            ("tauri://localhost/preferences.html?x=1#y", mac, mac),
            ("http://tauri.localhost/preferences.html", !mac, !mac),
            ("http://tauri.localhost:80/about.html", !mac, !mac),
            ("about:blank", true, true),
            ("about:srcdoc", true, true),
            // The dev server, in a dev build only, and only at its own port.
            ("http://localhost:1420/install.html", false, true),
            ("http://LOCALHOST:1420/", false, true),
            ("http://localhost:1421/", false, false),
            ("http://localhost/", false, false),
            ("https://localhost:1420/", false, false),
            ("http://127.0.0.1:1420/", false, false),
            ("http://[::1]:1420/", false, false),
            ("ws://localhost:1420/", false, false),
            ("http://localhost.:1420/", false, false),
            ("http://ada@localhost:1420/", false, false),
            ("http://localhost:1420@evil.example/", false, false),
            // The app's origin with something more or other.
            ("tauri://ada@localhost/", false, false),
            ("tauri://ada:pw@localhost/", false, false),
            ("tauri://localhost:1420/", false, false),
            ("tauri://localhost./", false, false),
            ("tauri://LOCALHOST/", false, false),
            ("tauri://localhost.evil.example/", false, false),
            ("tauri://evillocalhost/", false, false),
            ("tauri://evil.example/", false, false),
            ("tauri://xn--lcalhost-xfg/", false, false),
            ("tauri://l%D0%BEcalhost/", false, false),
            ("http://ada@tauri.localhost/", false, false),
            ("http://tauri.localhost:8080/", false, false),
            ("http://tauri.localhost./", false, false),
            ("https://tauri.localhost/about.html", false, false),
            ("http://tauri.localhost.evil.example/", false, false),
            ("http://evil-tauri.localhost/", false, false),
            ("http://xn--tauri-lcalhost-2ng/", false, false),
            ("http://tauri.lоcalhost/", false, false),
            // Any other place, however a page asks for it (#1957): a web address opens in the
            // default browser, through `open_link`, never in the window.
            ("https://www.redlines.md/", false, false),
            ("https://evil.example/p", false, false),
            ("http://good.example@evil.example/", false, false),
            ("https://localhost.evil.example/", false, false),
            ("file:///etc/passwd", false, false),
            ("javascript:alert(1)", false, false),
            ("data:text/html,hi", false, false),
            ("blob:tauri://localhost/1", false, false),
            ("mailto:ada@example.com", false, false),
            ("redlines://open", false, false),
            ("asset://localhost/%2Fetc%2Fpasswd", false, false),
            ("about:config", false, false),
        ];
        assert!(rows.len() >= 25);
        for &(url, in_release, in_dev) in rows {
            let url: Url = url.parse().unwrap();
            assert_eq!(own_page(&url, None), in_release, "{url} in a release");
            assert_eq!(own_page(&url, Some(&dev)), in_dev, "{url} in a dev build");
        }
        // An origin that is empty or "null" isn't a URL at all, and goes nowhere.
        for origin in ["", "null"] {
            assert!(origin.parse::<Url>().is_err(), "{origin:?}");
        }
    }

    #[test]
    fn the_dev_server_is_the_app_s_own_in_a_dev_build_only() {
        let dev: Url = "http://localhost:1431".parse().unwrap();
        assert_eq!(dev_server(Some(&dev), true), Some(&dev));
        assert_eq!(dev_server(Some(&dev), false), None);
        assert_eq!(dev_server(None, true), None);
        // `pnpm tauri dev --config` may name another port: that one, and not 1420.
        let page: Url = "http://localhost:1431/index.html".parse().unwrap();
        assert!(own_page(&page, dev_server(Some(&dev), true)));
        assert!(!own_page(&page, dev_server(Some(&dev), false)));
        let other: Url = "http://localhost:1420/index.html".parse().unwrap();
        assert!(!own_page(&other, dev_server(Some(&dev), true)));
    }

    #[test]
    fn the_config_s_dev_server_and_page_scheme_are_the_ones_own_page_knows() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // The dev server `pnpm tauri dev` serves the pages from, which `vite.config.ts` names too.
        let dev: Url = config["build"]["devUrl"].as_str().unwrap().parse().unwrap();
        assert_eq!(dev.as_str(), "http://localhost:1420/");
        assert!(own_page(&dev.join("install.html").unwrap(), Some(&dev)));
        // No window serves its page over https on Windows, where `APP_ORIGIN` says http.
        for window in config["app"]["windows"].as_array().unwrap() {
            assert_eq!(window.get("useHttpsScheme"), None, "{window}");
        }
    }

    #[test]
    fn no_window_goes_to_an_asset_url_and_no_other_place_than_the_app_s_own() {
        use tauri::plugin::Plugin;

        // As `pnpm tauri dev` builds it: a dev build, with the config's dev server.
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().build.dev_url = Some("http://localhost:1420".parse().unwrap());
        let app = tauri::test::mock_builder().build(context).unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
            .build()
            .unwrap();
        let mut plugin = init::<tauri::test::MockRuntime>();
        let mut goes = |url: &str| plugin.on_navigation(window.as_ref(), &url.parse().unwrap());
        // As `convertFileSrc` writes them, on the Mac and Linux, and on Windows.
        for url in [
            "asset://localhost/%2FUsers%2Fada%2Frepo%2Fcat.png",
            "ASSET://localhost/",
            "http://asset.localhost/C%3A%5Crepo%5Ccat.png",
            "https://asset.localhost/C%3A%5Crepo%5Ccat.png",
        ] {
            assert!(!goes(url), "{url}");
        }
        // The app's own pages, in a build and with `pnpm tauri dev` (a test is a dev build).
        for url in [
            app_page("index.html").as_str(),
            "http://localhost:1420/install.html",
            "about:blank",
        ] {
            assert!(goes(url), "{url}");
        }
        // Not the dev server's host at another port, nor the web, which opens in the default
        // browser (#1957).
        for url in [
            "http://localhost:5173/",
            "http://ada@localhost:1420/",
            "https://www.redlines.md/",
        ] {
            assert!(!goes(url), "{url}");
        }
    }

    #[test]
    fn a_folder_shown_alone_lets_the_page_load_its_own_files_and_not_its_subfolders() {
        // As a document in the home folder shows it (`Projects::show`).
        let folder = folder("alone");
        make(&folder, &["note.md", "cat.png", "Pictures/dog.png"]);
        let app = tauri::test::mock_app();
        let images = Images::new(&app).unwrap();
        images.allow_folder(&folder, false);
        assert!(images.may_load(&folder.join("cat.png")).is_ok());
        assert!(images.may_load(&folder.join("Pictures/dog.png")).is_err());
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_folder_shown_through_a_link_lets_the_page_load_its_files_by_either_path() {
        let folder = folder("link");
        make(&folder, &["CloudStorage/Notes/cat.png"]);
        symlink(folder.join("CloudStorage/Notes"), folder.join("Notes")).unwrap();
        let app = tauri::test::mock_app();
        let images = Images::new(&app).unwrap();
        images.allow_folder(&folder.join("Notes"), true);
        assert!(images.may_load(&folder.join("Notes/cat.png")).is_ok());
        assert!(
            images
                .may_load(&folder.join("CloudStorage/Notes/cat.png"))
                .is_ok()
        );
        fs::remove_dir_all(&folder).unwrap();
    }
}
