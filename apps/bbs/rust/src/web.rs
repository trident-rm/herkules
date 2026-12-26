//! Static Vite delivery and browser document fallback, without a JS server.
use std::{
    fmt::Write as _,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    extract::{Request, State},
    http::{StatusCode, header},
    response::{Html, IntoResponse, Redirect, Response},
    routing::get,
};
use serde_json::{Value, json};
use tower::ServiceExt;
use tower_http::services::ServeDir;

use crate::{
    kb::entity_key,
    library::{Library, article_id},
    resources, rules, share_card,
};

/// The official hub's own path, so its links work here with only the host changed.
const WIKI: &str = "/wiki/20204847";
const OPEN: &str = "<!--bbs:head-->";
const CLOSE: &str = "<!--/bbs:head-->";

pub struct Document {
    plain: String,
    prefix: String,
    suffix: String,
}

impl Document {
    pub fn load(dir: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        Self::parse(std::fs::read_to_string(dir.join("index.html"))?).map_err(Into::into)
    }

    fn parse(plain: String) -> Result<Self, &'static str> {
        let a = plain
            .find(OPEN)
            .ok_or("index.html missing bbs:head marker")?;
        let b = plain
            .find(CLOSE)
            .ok_or("index.html missing /bbs:head marker")?;
        if b < a {
            return Err("index.html head markers out of order");
        }
        Ok(Self {
            prefix: plain[..a + OPEN.len()].into(),
            suffix: plain[b..].into(),
            plain,
        })
    }

    fn render(&self, meta: &Value, origin: &str) -> String {
        let text = |key| meta.get(key).and_then(Value::as_str).unwrap_or("");
        let title = escape(text("title"));
        let origin = origin.trim_end_matches('/');
        let image = match text("image") {
            "" if text("type") == "article" => {
                let filename = share_card::filename(text("title"));
                format!("{origin}{}/{filename}", text("path"))
            }
            "" => format!("{origin}{}", share_card::FALLBACK),
            image => image.to_owned(),
        };
        let collapsed = text("description")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let description = escape(&crate::library::truncate(&collapsed, 199));
        let url = escape(&format!("{origin}{}", text("path")));
        let mut tags = format!(
            "<title>{title} · RM 文库</title>\n<meta name=\"description\" content=\"{description}\">\n<link rel=\"canonical\" href=\"{url}\">\n<meta property=\"og:type\" content=\"{}\">\n<meta property=\"og:title\" content=\"{title}\">\n<meta property=\"og:description\" content=\"{description}\">\n<meta property=\"og:url\" content=\"{url}\">\n<meta property=\"og:site_name\" content=\"RM 文库\">\n<meta property=\"og:image\" content=\"{}\">",
            escape(text("type")),
            escape(&image),
        );
        for (key, property) in [
            ("publishedAt", "article:published_time"),
            ("author", "article:author"),
        ] {
            if !text(key).is_empty() {
                tags.push_str(&format!(
                    "\n<meta property=\"{property}\" content=\"{}\">",
                    escape(text(key))
                ));
            }
        }
        format!(
            "{}\n{tags}\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n{}",
            self.prefix, self.suffix
        )
    }
}

#[derive(Clone)]
struct WebState {
    document: Arc<Document>,
    files: ServeDir,
    library: Library,
    origin: String,
    sitemap: Arc<tokio::sync::Mutex<Option<(Instant, String)>>>,
}

pub fn router(
    dir: &Path,
    library: Library,
    origin: String,
) -> Result<Router, Box<dyn std::error::Error>> {
    let state = WebState {
        document: Arc::new(Document::load(dir)?),
        files: ServeDir::new(dir).append_index_html_on_directories(false),
        library,
        origin,
        sitemap: Arc::new(tokio::sync::Mutex::new(None)),
    };
    Ok(Router::new().fallback(get(browser)).with_state(state))
}

async fn browser(State(state): State<WebState>, request: Request) -> Response {
    let path = request.uri().path().to_owned();
    if path == "/sitemap.xml" {
        return match sitemap(&state).await {
            Ok(xml) => (
                [
                    (header::CONTENT_TYPE, "application/xml; charset=utf-8"),
                    (header::CACHE_CONTROL, "public, max-age=3600"),
                ],
                xml,
            )
                .into_response(),
            Err(error) => {
                tracing::error!(%error, "sitemap unavailable");
                StatusCode::SERVICE_UNAVAILABLE.into_response()
            }
        };
    }
    if let Some((number, filename)) = path
        .strip_prefix("/article/")
        .and_then(|rest| rest.split_once('/'))
        && filename.starts_with("share-v1-")
        && filename.ends_with(".png")
    {
        let mut response = article_share_card(&state, number, filename).await;
        // A missing article or a busy renderer can recover on the next request.
        if response.status() != StatusCode::OK {
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
        }
        return response;
    }
    let asset = path.starts_with("/assets/");
    let public_file = asset
        || path.starts_with("/fonts/")
        || path == "/robots.txt"
        || path.starts_with("/favicon.");
    if public_file {
        let mut response = state.files.oneshot(request).await.unwrap().into_response();
        if response.status() == StatusCode::NOT_FOUND {
            return not_found();
        }
        if response.status() == StatusCode::OK {
            let policy = if asset {
                "public, max-age=31536000, immutable"
            } else {
                "public, max-age=3600"
            };
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, policy.parse().unwrap());
        }
        response
            .headers_mut()
            .insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
        return response;
    }
    // Reserved paths must never turn into a successful HTML document.
    if path == "/api" || path == "/mcp" || path.starts_with("/api/") || path.starts_with("/mcp/") {
        return not_found();
    }
    let mut status = StatusCode::OK;
    let mut body = state.document.plain.clone();
    let trimmed = path.trim_end_matches('/');
    if let Some(rest) = trimmed.strip_prefix("/resources")
        && (rest.is_empty() || rest.starts_with('/'))
    {
        return Redirect::permanent(&format!("{WIKI}{rest}")).into_response();
    }
    if let Some(id) = trimmed.strip_prefix("/articles/") {
        // Links from before articles took the forum's post numbers.
        let head = match article_id(id) {
            Some(id) => state.library.head(&id).await,
            None => Ok(None),
        };
        if let Ok(Some(head)) = &head
            && let Some(path) = head["path"].as_str()
        {
            return Redirect::permanent(path).into_response();
        }
        if let Err(error) = head {
            tracing::error!(%error, "document metadata unavailable");
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
        status = StatusCode::NOT_FOUND;
    }
    match document_meta(&state, trimmed).await {
        Ok(Meta::Plain) => {}
        Ok(Meta::Known(meta)) => body = state.document.render(&meta, &state.origin),
        Ok(Meta::Missing) => status = StatusCode::NOT_FOUND,
        Err(error) => {
            tracing::error!(%error, "document metadata unavailable");
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
    }
    if let Some(name) = path.strip_prefix("/kb/") {
        let name = name.strip_suffix('/').unwrap_or(name);
        if !name.contains('/') {
            match decode_segment(name) {
                Some(name) => match state.library.entity_head(&entity_key(&name)).await {
                    Ok(Some(meta)) => body = state.document.render(&meta, &state.origin),
                    Ok(None) => status = StatusCode::NOT_FOUND,
                    Err(error) => {
                        tracing::error!(%error, "KB document metadata unavailable");
                        return StatusCode::SERVICE_UNAVAILABLE.into_response();
                    }
                },
                None => status = StatusCode::NOT_FOUND,
            }
        }
    }
    (
        status,
        [
            (header::CACHE_CONTROL, "no-cache"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        Html(body),
    )
        .into_response()
}

enum Meta {
    /// The site's own metadata is enough.
    Plain,
    Known(Value),
    Missing,
}

async fn document_meta(state: &WebState, path: &str) -> Result<Meta, sqlx::Error> {
    let library = &state.library;
    let known = |meta: Option<Value>| meta.map_or(Meta::Missing, Meta::Known);
    if path == WIKI {
        return Ok(Meta::Known(page_meta(
            path,
            "官方资料",
            "RoboMaster 规则与资料",
        )));
    }
    if path == "/rules" {
        return Ok(Meta::Known(page_meta(
            path,
            "规则答疑",
            "RoboMaster 规则答疑",
        )));
    }
    if let Some(number) = path.strip_prefix("/article/") {
        if !resources::valid_id(number) {
            return Ok(Meta::Missing);
        }
        return Ok(known(library.head_by_number(number).await?));
    }
    if let Some(id) = path
        .strip_prefix(WIKI)
        .and_then(|rest| rest.strip_prefix('/'))
    {
        if !resources::valid_id(id) {
            return Ok(Meta::Missing);
        }
        let title = resources::title(library.pool(), id).await?;
        return Ok(known(
            title.map(|title| page_meta(path, &title, "RoboMaster 规则与资料")),
        ));
    }
    if let Some((season, number)) = path
        .strip_prefix("/rules/")
        .and_then(|rest| rest.split_once('/'))
    {
        let (Ok(season), Ok(number)) = (season.parse(), number.parse()) else {
            return Ok(Meta::Missing);
        };
        let text = rules::text(library.pool(), season, number).await?;
        return Ok(known(text.map(|(question, answer)| {
            page_meta(
                path,
                &format!("规则答疑 {season} #{number}"),
                &format!("{question} 答：{answer}"),
            )
        })));
    }
    Ok(Meta::Plain)
}

async fn article_share_card(state: &WebState, number: &str, filename: &str) -> Response {
    if !resources::valid_id(number) {
        return not_found();
    }
    let path = format!("/article/{number}");
    let title: String = match sqlx::query_scalar(
        "SELECT title FROM articles WHERE source_article_id = $1 AND status = 'fetched' LIMIT 1",
    )
    .bind(number)
    .fetch_optional(state.library.pool())
    .await
    {
        Ok(Some(title)) => title,
        Ok(None) => return not_found(),
        Err(error) => {
            tracing::error!(%error, "share card metadata unavailable");
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
    };
    let expected = share_card::filename(&title);
    if filename != expected {
        return Redirect::temporary(&format!("{path}/{expected}")).into_response();
    }
    static RENDERS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let Ok(permit) = RENDERS.try_acquire() else {
        return Redirect::temporary(share_card::FALLBACK).into_response();
    };
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        share_card::render(&title).map_err(|e| e.to_string())
    })
    .await
    {
        Ok(Ok(png)) => (
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            ],
            png,
        )
            .into_response(),
        result => {
            tracing::warn!(?result, "share card rendering failed");
            Redirect::temporary(share_card::FALLBACK).into_response()
        }
    }
}

async fn sitemap(state: &WebState) -> Result<String, sqlx::Error> {
    let mut cache = state.sitemap.lock().await;
    if let Some((updated, xml)) = cache.as_ref()
        && updated.elapsed() < Duration::from_secs(3600)
    {
        return Ok(xml.clone());
    }
    let pool = state.library.pool();
    let articles: Vec<String> = sqlx::query_scalar(
        "SELECT source_article_id FROM articles WHERE status = 'fetched' \
         ORDER BY coalesce(published_at, discovered_at) DESC, listing_position, id DESC LIMIT 50000",
    )
    .fetch_all(pool)
    .await?;
    let pages: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM resource_pages WHERE NOT staged ORDER BY id LIMIT 50000",
    )
    .fetch_all(pool)
    .await?;
    let answers: Vec<(i32, i32)> = sqlx::query_as(
        "SELECT season, number FROM rule_answers ORDER BY season, number LIMIT 50000",
    )
    .fetch_all(pool)
    .await?;
    let entities: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM kb_entities WHERE article_count > 0 ORDER BY article_count DESC, name LIMIT 50000",
    )
    .fetch_all(pool)
    .await?;
    let origin = state.origin.trim_end_matches('/');
    let paths = ["/", WIKI, "/rules", "/kb"]
        .into_iter()
        .map(str::to_owned)
        .chain(articles.into_iter().map(|id| format!("/article/{id}")))
        .chain(pages.into_iter().map(|id| format!("{WIKI}/{id}")))
        .chain(
            answers
                .into_iter()
                .map(|(season, number)| format!("/rules/{season}/{number}")),
        )
        .chain(entities.into_iter().map(|name| {
            let encoded = url::form_urlencoded::byte_serialize(name.as_bytes())
                .collect::<String>()
                .replace('+', "%20");
            format!("/kb/{encoded}")
        }));
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n",
    );
    let mut seen = std::collections::HashSet::new();
    for path in paths.filter(|path| seen.insert(path.clone())).take(50_000) {
        writeln!(
            xml,
            "<url><loc>{}{}</loc></url>",
            escape(origin),
            escape(&path)
        )
        .unwrap();
    }
    xml.push_str("</urlset>");
    *cache = Some((Instant::now(), xml.clone()));
    Ok(xml)
}

fn page_meta(path: &str, title: &str, description: &str) -> Value {
    json!({ "title": title, "description": description, "path": path, "type": "website" })
}

fn decode_segment(raw: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let mut source = raw.bytes();
    while let Some(byte) = source.next() {
        if byte == b'%' {
            let a = (source.next()? as char).to_digit(16)?;
            let b = (source.next()? as char).to_digit(16)?;
            bytes.push((a * 16 + b) as u8);
        } else {
            bytes.push(byte);
        }
    }
    String::from_utf8(bytes).ok()
}

fn not_found() -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(serde_json::json!({
            "error": "not_found", "error_description": "no such route"
        })),
    )
        .into_response()
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn article_without_cover_links_to_a_versioned_png() {
        let title = "步兵底盘 <2026> & 调试记录";
        let doc = Document::parse(format!("{OPEN}{CLOSE}")).unwrap();
        let meta = json!({"title": title, "path": "/article/123", "type": "article"});
        let html = doc.render(&meta, "https://bbs.example");
        let filename = share_card::filename(title);
        assert!(html.contains(&format!("https://bbs.example/article/123/{filename}")));
        assert_ne!(filename, share_card::filename("新的标题"));
        let png = share_card::render(title).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 1200);
        assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 630);
    }

    #[test]
    fn metadata_and_paths_are_safe() {
        assert!(Document::parse("missing".into()).is_err());
        assert!(Document::parse(format!("{CLOSE}{OPEN}")).is_err());
        let doc = Document::parse(format!("before{OPEN}old{CLOSE}after")).unwrap();
        let html = doc.render(&serde_json::json!({"title":"\"><script>x</script>", "description":"a  b", "path":"/kb/x", "type":"website"}), "https://bbs.example");
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;"));
        assert!(html.contains("content=\"a b\""));
        assert!(html.contains("https://bbs.example/kb/x"));
        assert_eq!(decode_segment("%E6%9C%BA+%20"), Some("机+ ".into()));
        for bad in ["%", "%GG", "%FF"] {
            assert!(decode_segment(bad).is_none());
        }
    }
}
