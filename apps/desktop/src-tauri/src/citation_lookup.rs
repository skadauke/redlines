//! Insert Citation's one question to the network: a work by its DOI, or a search, asked of Crossref.
//!
//! The page can't ask (its content security policy allows no host), and the app talks to the
//! network only when a person asks for it, so the page asks here, once per click of Look Up. The
//! command is no general fetch. It takes `https` addresses of `api.crossref.org` under `/works`
//! only, with no user, no password and the default port; it follows no redirect, sends no cookies
//! and no credentials, gives up after [`TIMEOUT`], reads no more than [`MAX_BYTES`], and hands back
//! the text of a JSON answer, nothing else. What the text means is the page's to read
//! (`packages/citations/src/lookup.ts`).
//!
//! The fetch is written against `remote_image`'s [`Transport`], so the tests run it on a fake one
//! and touch no network.

use std::time::Duration;

use crate::remote_image::{Reply, Transport};

/// The most bytes of an answer it takes (a search of a few works is some tens of kilobytes).
pub(crate) const MAX_BYTES: usize = 2 * 1024 * 1024;

/// How long a lookup may take, from the request to the last byte.
pub(crate) const TIMEOUT: Duration = Duration::from_secs(15);

/// Whether `url` is an address a lookup may ask: `https://api.crossref.org/works…`.
pub(crate) fn allowed(url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(url) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("api.crossref.org")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && (url.path() == "/works" || url.path().starts_with("/works/"))
}

async fn lookup_inner(transport: &dyn Transport, url: &str) -> Result<String, String> {
    if !allowed(url) {
        return Err("That address isn’t one citations are looked up at.".to_string());
    }
    let mut reply = transport.get(url).await?;
    match reply.status() {
        200..=299 => {}
        404 => return Err("Crossref has no work with that DOI.".to_string()),
        _ => return Err("Crossref didn’t answer.".to_string()),
    }
    let kind = reply
        .content_type()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !kind.contains("json") {
        return Err("Crossref didn’t answer.".to_string());
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = reply.chunk().await? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err("Crossref’s answer is too large.".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| "Crossref didn’t answer.".to_string())
}

/// The text of Crossref's answer at `url`, through `transport`, within [`TIMEOUT`].
pub(crate) async fn lookup(transport: &dyn Transport, url: &str) -> Result<String, String> {
    match tokio::time::timeout(TIMEOUT, lookup_inner(transport, url)).await {
        Ok(result) => result,
        Err(_) => Err("Crossref took too long.".to_string()),
    }
}

/// The real transport: `reqwest` with no cookies, no referrer and no credentials, which follows no
/// redirect.
struct Web;

struct WebReply(reqwest::Response);

impl Reply for WebReply {
    fn status(&self) -> u16 {
        self.0.status().as_u16()
    }
    fn content_type(&self) -> Option<String> {
        let value = self.0.headers().get(reqwest::header::CONTENT_TYPE)?;
        value.to_str().ok().map(str::to_string)
    }
    fn content_length(&self) -> Option<u64> {
        self.0.content_length()
    }
    fn chunk(
        &mut self,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<Option<Vec<u8>>, String>> + Send + '_>,
    > {
        Box::pin(async move {
            let chunk = self
                .0
                .chunk()
                .await
                .map_err(|_| "Crossref’s answer didn’t come.".to_string())?;
            Ok(chunk.map(|bytes| bytes.to_vec()))
        })
    }
}

impl Transport for Web {
    fn get(
        &self,
        url: &str,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<Box<dyn Reply>, String>> + Send + '_>,
    > {
        let url = url.to_string();
        Box::pin(async move {
            // reqwest is built without a TLS provider (as the updater's is): install `ring`, as the
            // updater does, unless one is installed already.
            if rustls::crypto::CryptoProvider::get_default().is_none() {
                let _ = rustls::crypto::ring::default_provider().install_default();
            }
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .referer(false)
                .timeout(TIMEOUT)
                .user_agent("Redlines")
                .build()
                .map_err(|_| "Crossref didn’t answer.".to_string())?;
            let reply = client
                .get(&url)
                .header(reqwest::header::ACCEPT, "application/json")
                .send()
                .await
                .map_err(|_| "Couldn’t reach Crossref.".to_string())?;
            Ok(Box::new(WebReply(reply)) as Box<dyn Reply>)
        })
    }
}

/// Crossref's answer at `url`, for Insert Citation (see the module's note). Any failure is an
/// error with a line to show the person.
#[tauri::command]
pub async fn lookup_citation(url: String) -> Result<String, String> {
    lookup(&Web, &url).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::Mutex;

    type Boxed<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

    struct Fake {
        status: u16,
        kind: Option<&'static str>,
        chunks: Vec<Vec<u8>>,
    }

    impl Reply for Fake {
        fn status(&self) -> u16 {
            self.status
        }
        fn content_type(&self) -> Option<String> {
            self.kind.map(str::to_string)
        }
        fn content_length(&self) -> Option<u64> {
            None
        }
        fn chunk(&mut self) -> Boxed<'_, Result<Option<Vec<u8>>, String>> {
            Box::pin(async move {
                Ok(if self.chunks.is_empty() {
                    None
                } else {
                    Some(self.chunks.remove(0))
                })
            })
        }
    }

    struct Canned {
        reply: Mutex<Option<Fake>>,
        asked: Mutex<Vec<String>>,
    }

    impl Transport for Canned {
        fn get(&self, url: &str) -> Boxed<'_, Result<Box<dyn Reply>, String>> {
            self.asked.lock().unwrap().push(url.to_string());
            Box::pin(async move {
                let reply = self.reply.lock().unwrap().take().expect("asked twice");
                Ok(Box::new(reply) as Box<dyn Reply>)
            })
        }
    }

    fn canned(status: u16, kind: Option<&'static str>, chunks: Vec<Vec<u8>>) -> Canned {
        Canned {
            reply: Mutex::new(Some(Fake {
                status,
                kind,
                chunks,
            })),
            asked: Mutex::new(Vec::new()),
        }
    }

    fn run<T>(test: impl Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .start_paused(true)
            .build()
            .unwrap()
            .block_on(test)
    }

    const WORK: &str = "https://api.crossref.org/works/10.1093%2Fcomjnl%2F27.2.97";

    #[test]
    fn asks_crossref_works_only() {
        assert!(allowed(WORK));
        assert!(allowed(
            "https://api.crossref.org/works?query.bibliographic=knuth&rows=6"
        ));
        for url in [
            "http://api.crossref.org/works/10.1/x",
            "https://api.crossref.org:8443/works/10.1/x",
            "https://user@api.crossref.org/works/10.1/x",
            "https://api.crossref.org/members",
            "https://api.crossref.org/worksheet",
            "https://api.crossref.org.example.com/works/10.1/x",
            "https://example.com/works/10.1/x",
            "https://doi.org/10.1/x",
            "file:///etc/passwd",
            "not an address",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    #[test]
    fn returns_the_text_of_a_json_answer() {
        let transport = canned(
            200,
            Some("application/json; charset=utf-8"),
            vec![b"{\"message\":".to_vec(), b"{}}".to_vec()],
        );
        assert_eq!(run(lookup(&transport, WORK)).unwrap(), "{\"message\":{}}");
        assert_eq!(*transport.asked.lock().unwrap(), vec![WORK.to_string()]);
    }

    #[test]
    fn refuses_without_asking_an_address_it_may_not() {
        let transport = canned(200, Some("application/json"), vec![]);
        let error = run(lookup(&transport, "https://example.com/works/10.1/x"));
        assert!(error.is_err());
        assert!(transport.asked.lock().unwrap().is_empty());
    }

    #[test]
    fn says_what_went_wrong() {
        let missing = canned(404, Some("text/plain"), vec![]);
        assert_eq!(
            run(lookup(&missing, WORK)).unwrap_err(),
            "Crossref has no work with that DOI."
        );
        let down = canned(503, Some("application/json"), vec![]);
        assert_eq!(
            run(lookup(&down, WORK)).unwrap_err(),
            "Crossref didn’t answer."
        );
        let page = canned(200, Some("text/html"), vec![b"<html>".to_vec()]);
        assert_eq!(
            run(lookup(&page, WORK)).unwrap_err(),
            "Crossref didn’t answer."
        );
        let big = canned(
            200,
            Some("application/json"),
            vec![vec![b' '; MAX_BYTES], vec![b' '; 1]],
        );
        assert_eq!(
            run(lookup(&big, WORK)).unwrap_err(),
            "Crossref’s answer is too large."
        );
    }
}
