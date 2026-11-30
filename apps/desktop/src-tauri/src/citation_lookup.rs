//! Insert Citation's one question to the network: a work by its DOI, or a search, asked of the
//! service the person chose: Crossref, DataCite or PubMed.
//!
//! The page can't ask (its content security policy allows no host), and the app talks to the
//! network only when a person asks for it, so the page asks here, once per click of Look Up (twice
//! for PubMed, whose search lists numbers that a second question turns into works). The command is
//! no general fetch. It takes `https` addresses of three hosts under the paths of their lookups
//! only (`api.crossref.org/works`, `api.datacite.org/dois`, and `eutils.ncbi.nlm.nih.gov`'s
//! `esearch.fcgi` and `esummary.fcgi`), with no user, no password and the default port; it follows no redirect, sends no cookies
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

/// The service whose lookup `url` is: Crossref's `/works`, DataCite's `/dois`, or PubMed's search
/// and summaries, over `https`, with no user and the default port. `None` for any other address.
pub(crate) fn service(url: &str) -> Option<&'static str> {
    let url = reqwest::Url::parse(url).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    let path = url.path();
    match url.host_str()? {
        "api.crossref.org" if path == "/works" || path.starts_with("/works/") => Some("Crossref"),
        "api.datacite.org" if path == "/dois" || path.starts_with("/dois/") => Some("DataCite"),
        "eutils.ncbi.nlm.nih.gov"
            if path == "/entrez/eutils/esearch.fcgi" || path == "/entrez/eutils/esummary.fcgi" =>
        {
            Some("PubMed")
        }
        _ => None,
    }
}

/// Whether `url` is an address a lookup may ask.
#[cfg(test)]
pub(crate) fn allowed(url: &str) -> bool {
    service(url).is_some()
}

async fn lookup_inner(transport: &dyn Transport, url: &str) -> Result<String, String> {
    let Some(name) = service(url) else {
        return Err("That address isn’t one citations are looked up at.".to_string());
    };
    let mut reply = transport.get(url).await?;
    match reply.status() {
        200..=299 => {}
        404 => return Err(format!("{name} has no work with that DOI.")),
        _ => return Err(format!("{name} didn’t answer.")),
    }
    let kind = reply
        .content_type()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !kind.contains("json") {
        return Err(format!("{name} didn’t answer."));
    }
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = reply.chunk().await? {
        if bytes.len() + chunk.len() > MAX_BYTES {
            return Err(format!("{name}’s answer is too large."));
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| format!("{name} didn’t answer."))
}

/// The text of the service's answer at `url`, through `transport`, within [`TIMEOUT`].
pub(crate) async fn lookup(transport: &dyn Transport, url: &str) -> Result<String, String> {
    match tokio::time::timeout(TIMEOUT, lookup_inner(transport, url)).await {
        Ok(result) => result,
        Err(_) => Err(format!(
            "{} took too long.",
            service(url).unwrap_or("The service")
        )),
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
                .map_err(|_| "The answer didn’t come.".to_string())?;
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
                .map_err(|_| "The service didn’t answer.".to_string())?;
            let reply = client
                .get(&url)
                .header(reqwest::header::ACCEPT, "application/json")
                .send()
                .await
                .map_err(|_| match service(&url) {
                    Some(name) => format!("Couldn’t reach {name}."),
                    None => "Couldn’t reach the service.".to_string(),
                })?;
            Ok(Box::new(WebReply(reply)) as Box<dyn Reply>)
        })
    }
}

/// The answer of Crossref, DataCite or PubMed at `url`, for Insert Citation (see the module's note). Any failure is an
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
    fn asks_the_three_services_lookups_only() {
        assert_eq!(service(WORK), Some("Crossref"));
        assert_eq!(
            service("https://api.datacite.org/dois/10.5281%2Fzenodo.3233133"),
            Some("DataCite")
        );
        assert_eq!(
            service("https://api.datacite.org/dois?query=mesh&page%5Bsize%5D=6"),
            Some("DataCite")
        );
        assert_eq!(
            service("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=x"),
            Some("PubMed")
        );
        assert_eq!(
            service("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=1"),
            Some("PubMed")
        );
        for url in [
            "http://api.datacite.org/dois/10.1/x",
            "https://api.datacite.org/clients",
            "https://api.datacite.org/doisx",
            "https://api.datacite.org:8443/dois/10.1/x",
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=1",
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi/../x",
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/",
            "https://www.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?term=x",
            "https://user@eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?term=x",
            "https://eutils.ncbi.nlm.nih.gov.example.com/entrez/eutils/esearch.fcgi",
            "https://api.datacite.org.example.com/dois/10.1/x",
        ] {
            assert_eq!(service(url), None, "{url}");
        }
    }

    #[test]
    fn names_the_service_that_failed() {
        let datacite = "https://api.datacite.org/dois/10.5281%2Fzenodo.1";
        let pubmed = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=1";
        assert_eq!(
            run(lookup(
                &canned(404, Some("application/json"), vec![]),
                datacite
            ))
            .unwrap_err(),
            "DataCite has no work with that DOI."
        );
        assert_eq!(
            run(lookup(
                &canned(503, Some("application/json"), vec![]),
                pubmed
            ))
            .unwrap_err(),
            "PubMed didn’t answer."
        );
        let transport = canned(
            200,
            Some("application/json; charset=UTF-8"),
            vec![b"{}".to_vec()],
        );
        assert_eq!(run(lookup(&transport, pubmed)).unwrap(), "{}");
        assert_eq!(*transport.asked.lock().unwrap(), vec![pubmed.to_string()]);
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
