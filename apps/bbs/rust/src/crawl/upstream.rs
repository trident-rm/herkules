//! One rate-limited public origin. No login, redirects, alternate origins, or HTTP retries.
use super::{
    Error, Result,
    guard::{Guard, Priority},
    source::invalid,
};
use reqwest::RequestBuilder;
use serde_json::Value;

pub(super) const USER_AGENT: &str = "rm-wenku/0.2 (+public article monitoring; rate limited; https://github.com/trident-rm/rm-wenku)";
const MAX_BODY: usize = 5 * 1024 * 1024;

#[derive(Clone)]
pub(super) struct Upstream {
    client: reqwest::Client,
    guard: Guard,
    origin: &'static str,
}
impl Upstream {
    pub fn new(origin: &'static str, guard: Guard) -> Result<Self> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .timeout(std::time::Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .build()?;
        Ok(Self {
            client,
            guard,
            origin,
        })
    }
    fn url(&self, path: &str) -> Result<url::Url> {
        let url = url::Url::parse(self.origin)?.join(path)?;
        if url.origin().ascii_serialization() != self.origin || url.scheme() != "https" {
            return Err(invalid("refusing URL outside the source origin"));
        }
        Ok(url)
    }
    pub fn get(&self, path: &str) -> Result<RequestBuilder> {
        Ok(self.client.get(self.url(path)?))
    }
    pub fn post(&self, path: &str) -> Result<RequestBuilder> {
        Ok(self.client.post(self.url(path)?))
    }
    pub async fn send(&self, request: RequestBuilder, priority: Priority) -> Result<Value> {
        self.guard.acquire_for(priority).await?;
        let result = self.request(request).await;
        let failure = match &result {
            Err(Error::Source { kind, retry, .. })
                if [
                    "forbidden",
                    "rateLimited",
                    "serverError",
                    "network",
                    "blocked",
                ]
                .contains(kind) =>
            {
                Some((*kind, *retry, result.as_ref().unwrap_err().to_string()))
            }
            Err(Error::Http(e)) => Some(("network", None, e.to_string())),
            _ => None,
        };
        match failure {
            Some((kind, retry, ref message)) => {
                self.guard.settle(Some((kind, retry, message))).await?
            }
            None => self.guard.settle(None).await?,
        }
        result
    }
    async fn request(&self, request: RequestBuilder) -> Result<Value> {
        let mut res = request.header("accept", "application/json").send().await?;
        let status = res.status().as_u16();
        let retry = res
            .headers()
            .get("retry-after")
            .and_then(|s| s.to_str().ok())
            .and_then(|s| s.trim().parse::<i64>().ok())
            .filter(|&s| s >= 0);
        if !(200..300).contains(&status) {
            let kind = match status {
                403 => "forbidden",
                404 => "notFound",
                429 => "rateLimited",
                500.. => "serverError",
                _ => "http",
            };
            return Err(Error::Source {
                kind,
                message: format!("http {status}"),
                retry,
            });
        }
        let json_type = res
            .headers()
            .get("content-type")
            .and_then(|s| s.to_str().ok())
            .is_some_and(|s| s.to_lowercase().contains("json"));
        if res.content_length().is_some_and(|n| n > MAX_BODY as u64) {
            return Err(Error::Source {
                kind: "tooLarge",
                message: "response too large".into(),
                retry: None,
            });
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await? {
            if bytes.len() + chunk.len() > MAX_BODY {
                return Err(Error::Source {
                    kind: "tooLarge",
                    message: "response too large".into(),
                    retry: None,
                });
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| Error::Source {
            kind: if json_type { "invalid" } else { "blocked" },
            message: if json_type {
                "body is not JSON"
            } else {
                "non-JSON response"
            }
            .into(),
            retry: None,
        })
    }
}

#[cfg(test)]
mod http_tests {
    use super::*;
    use axum::{Router, body::Body, response::Response, routing::post};
    use serde_json::json;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    async fn fixture(
        status: u16,
        content_type: &str,
        body: Vec<u8>,
        extra: Option<(&str, &str)>,
    ) -> (url::Url, tokio::task::JoinHandle<()>) {
        let content_type = content_type.to_owned();
        let extra = extra.map(|(k, v)| (k.to_owned(), v.to_owned()));
        let app = Router::new().route(
            "/",
            post(move || {
                let body = body.clone();
                let ct = content_type.clone();
                let extra = extra.clone();
                async move {
                    let mut response = Response::builder()
                        .status(status)
                        .header("content-type", ct)
                        .header("retry-after", "180");
                    if let Some((k, v)) = extra {
                        response = response.header(k, v);
                    }
                    response.body(Body::from(body)).unwrap()
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = url::Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let handle = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        (url, handle)
    }
    #[tokio::test]
    async fn response_failures_and_caps() {
        let source =
            Upstream::new("https://source.example", super::super::guard::test_guard()).unwrap();
        for (status, ct, body, kind) in [
            (403, "text/plain", "denied".into(), "forbidden"),
            (404, "text/plain", "missing".into(), "notFound"),
            (429, "text/plain", "limited".into(), "rateLimited"),
            (503, "text/plain", "unavailable".into(), "serverError"),
            (200, "text/html", "<html>challenge</html>".into(), "blocked"),
            (200, "application/json", "{broken".into(), "invalid"),
            (
                200,
                "application/json",
                " ".repeat(MAX_BODY + 1),
                "tooLarge",
            ),
        ] {
            let (url, handle) = fixture(status, ct, body.into_bytes(), None).await;
            let result = source
                .request(source.client.post(url).json(&json!({})))
                .await;
            handle.abort();
            assert!(
                matches!(result,Err(Error::Source {kind:k,..}) if k==kind),
                "{result:?}"
            );
        }
    }
    fn gzip(bytes: &[u8]) -> Vec<u8> {
        use std::io::Write;
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap()
    }
    #[tokio::test]
    async fn compressed_json_and_decoded_body_cap() {
        let source =
            Upstream::new("https://source.example", super::super::guard::test_guard()).unwrap();
        let small = gzip(b"{\"success\":true}");
        let (url, handle) = fixture(
            200,
            "application/json",
            small,
            Some(("content-encoding", "gzip")),
        )
        .await;
        assert_eq!(
            source
                .request(source.client.post(url).json(&json!({})))
                .await
                .unwrap(),
            json!({"success":true})
        );
        handle.abort();
        let large = gzip(&vec![b' '; MAX_BODY + 1]);
        let (url, handle) = fixture(
            200,
            "application/json",
            large,
            Some(("content-encoding", "gzip")),
        )
        .await;
        assert!(matches!(
            source
                .request(source.client.post(url).json(&json!({})))
                .await,
            Err(Error::Source {
                kind: "tooLarge",
                ..
            })
        ));
        handle.abort();
    }
    #[tokio::test]
    async fn redirects_are_never_followed() {
        let hits = Arc::new(AtomicUsize::new(0));
        let capture = hits.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let target = format!("http://{}/", listener.local_addr().unwrap());
        let sink = tokio::spawn(async move {
            axum::serve(
                listener,
                Router::new().fallback(move || {
                    capture.fetch_add(1, Ordering::SeqCst);
                    async { "{}" }
                }),
            )
            .await
            .unwrap();
        });
        let (url, handle) =
            fixture(302, "text/plain", Vec::new(), Some(("location", &target))).await;
        let source =
            Upstream::new("https://source.example", super::super::guard::test_guard()).unwrap();
        let result = source
            .request(source.client.post(url).json(&json!({})))
            .await;
        assert!(matches!(result, Err(Error::Source { kind: "http", .. })));
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        handle.abort();
        sink.abort();
    }
}
