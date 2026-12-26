//! Fills `IMAGE_DIR` with resized article images, newest articles first.
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    time::Duration,
};

use chrono::Utc;
use sqlx::PgPool;
use tokio::{fs, sync::watch};

use super::{
    Error, Result,
    guard::{Guard, Policy, Priority},
};
use crate::images::{WIDTHS, file, resized};

const GUARD_ID: &str = "article-images";
/// Static files from object storage, so faster than the page crawler. The first fill is about
/// 8,600 requests, some four hours.
const POLICY: Policy = Policy {
    spacing: 1000,
    jitter: 500,
    minute: 45,
    day: 20_000,
    reserve: 0,
    max_wait: 60_000,
    cooldown_max: 86_400_000,
};
/// How often to look for images of newly crawled articles.
const SCAN_INTERVAL: Duration = Duration::from_secs(600);
const MAX_BYTES: usize = 20 * 1024 * 1024;

pub(super) struct Images {
    pool: PgPool,
    guard: Guard,
    client: reqwest::Client,
    dir: PathBuf,
}

/// What the host said about one image.
enum Fetched {
    Image(Vec<u8>),
    /// It will not serve this image: gone, or too large for it to resize.
    Refused(u16),
}

impl Images {
    pub async fn load(pool: PgPool, dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir)
            .await
            .map_err(|e| Error::Internal(format!("IMAGE_DIR {}: {e}", dir.display())))?;
        Ok(Self {
            guard: Guard::load(pool.clone(), GUARD_ID, POLICY).await?,
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .retry(reqwest::retry::never())
                .no_proxy()
                .timeout(Duration::from_secs(60))
                .user_agent(super::upstream::USER_AGENT)
                .build()?,
            pool,
            dir,
        })
    }

    async fn fetch(&self, url: url::Url) -> Result<Fetched> {
        let mut response = self.client.get(url).send().await?;
        let status = response.status();
        if status.as_u16() == 429 || status.is_server_error() {
            return Err(Error::Source {
                kind: "serverError",
                message: format!("http {status}"),
                retry: None,
            });
        }
        let is_image = response
            .headers()
            .get("content-type")
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.starts_with("image/"));
        if !status.is_success() || !is_image {
            return Ok(Fetched::Refused(status.as_u16()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if bytes.len() + chunk.len() > MAX_BYTES {
                return Ok(Fetched::Refused(status.as_u16()));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(Fetched::Image(bytes))
    }

    /// Stores one size. A refused image gets an empty file, so it is not asked for again.
    async fn store(&self, id: &str, url: url::Url, path: &Path) -> Result<()> {
        self.guard.acquire_for(Priority::Interactive).await?;
        let fetched = self.fetch(url).await;
        let failure = fetched.as_ref().err().map(ToString::to_string);
        self.guard
            .settle(failure.as_deref().map(|message| ("network", None, message)))
            .await?;
        let bytes = match fetched? {
            Fetched::Image(bytes) => bytes,
            Fetched::Refused(status) => {
                tracing::info!(id, status, "article image not stored");
                Vec::new()
            }
        };
        // The web server reads this directory: a file appears complete or not at all.
        let partial = path.with_extension("partial");
        let written = async {
            fs::write(&partial, &bytes).await?;
            fs::rename(&partial, path).await
        };
        written
            .await
            .map_err(|e| Error::Internal(format!("{}: {e}", path.display())))
    }

    // A sweep normally finds thousands of hits. Include empty refusal markers.
    async fn inventory(dir: &Path) -> std::io::Result<HashSet<PathBuf>> {
        let mut entries = fs::read_dir(dir).await?;
        let mut paths = HashSet::new();
        while let Some(entry) = entries.next_entry().await? {
            paths.insert(entry.path());
        }
        Ok(paths)
    }

    async fn fill(&self) -> Result<usize> {
        let images: Vec<(String, String)> = sqlx::query_as(
            "SELECT i.id, i.url FROM article_images i JOIN articles a ON a.id = i.article_id \
             WHERE a.status = 'fetched' \
             ORDER BY coalesce(a.published_at, a.discovered_at) DESC, i.position",
        )
        .fetch_all(&self.pool)
        .await?;
        let existing = Self::inventory(&self.dir)
            .await
            .map_err(|e| Error::Internal(format!("IMAGE_DIR {}: {e}", self.dir.display())))?;
        let mut stored = 0;
        for (id, url) in &images {
            for width in WIDTHS {
                let path = file(&self.dir, id, width);
                if existing.contains(&path) {
                    continue;
                }
                let Some(url) = resized(url, width) else {
                    continue;
                };
                if fs::try_exists(&path).await.unwrap_or(false) {
                    continue;
                }
                self.store(id, url, &path).await?;
                stored += 1;
            }
        }
        Ok(stored)
    }

    pub async fn work(&self, mut stop: watch::Receiver<bool>) {
        let keep_filling = async {
            loop {
                let delay = match self.fill().await {
                    Ok(0) => SCAN_INTERVAL,
                    Ok(stored) => {
                        tracing::info!(stored, "article images stored");
                        SCAN_INTERVAL
                    }
                    Err(Error::Throttled { until, .. }) => Duration::from_millis(
                        (until - Utc::now().timestamp_millis()).max(1000) as u64,
                    ),
                    Err(error) => {
                        tracing::warn!(%error, "article images deferred");
                        SCAN_INTERVAL
                    }
                };
                tokio::time::sleep(delay).await;
            }
        };
        tokio::select! {
            () = keep_filling => {},
            _ = stop.wait_for(|stopping| *stopping) => {},
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, http::StatusCode, routing::get};

    #[tokio::test]
    async fn inventory_observes_refusals_and_removals_between_sweeps() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).await.unwrap();
        let refusal = file(&dir, "a", 480);
        let missing = file(&dir, "a", 1600);
        fs::write(&refusal, []).await.unwrap();
        fs::write(missing.with_extension("partial"), b"bytes")
            .await
            .unwrap();
        let paths = Images::inventory(&dir).await.unwrap();
        assert!(paths.contains(&refusal));
        assert!(!paths.contains(&missing));
        fs::remove_file(&refusal).await.unwrap();
        assert!(!Images::inventory(&dir).await.unwrap().contains(&refusal));
        fs::remove_dir_all(&dir).await.unwrap();
        assert!(Images::inventory(&dir).await.is_err());
    }

    #[tokio::test]
    async fn refusals_are_final_and_outages_are_not() {
        let png = [(axum::http::header::CONTENT_TYPE, "image/webp")];
        let app = Router::new()
            .route("/ok", get(move || async move { (png, "bytes") }))
            .route("/html", get(|| async { "login page" }))
            .route("/gone", get(|| async { StatusCode::NOT_FOUND }))
            .route("/big", get(|| async { StatusCode::BAD_REQUEST }))
            .route("/down", get(|| async { StatusCode::BAD_GATEWAY }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await });
        let images = Images {
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://test@localhost/test")
                .unwrap(),
            guard: super::super::guard::test_guard(),
            client: reqwest::Client::new(),
            dir: PathBuf::new(),
        };
        let fetch = |path: &str| images.fetch(format!("{origin}{path}").parse().unwrap());
        assert!(matches!(fetch("/ok").await, Ok(Fetched::Image(b)) if b == b"bytes"));
        for path in ["/html", "/gone", "/big"] {
            assert!(
                matches!(fetch(path).await, Ok(Fetched::Refused(_))),
                "{path}"
            );
        }
        assert!(fetch("/down").await.is_err());
        server.abort();
    }
}
