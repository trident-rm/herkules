//! The public forum adapter.
use super::{
    Error, Result, content,
    guard::{Guard, Priority},
    upstream::Upstream,
};
use chrono::{DateTime, NaiveDate, NaiveDateTime, Timelike, Utc};
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashSet;
use url::Url;

use crate::resources::{Attachment, Page};
pub const ORIGIN: &str = "https://bbs.robomaster.com";
pub const GUARD_ID: &str = "robomaster";
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub source_article_id: String,
    pub url: String,
    pub title: String,
    pub author: Option<String>,
    pub published_at: Option<DateTime<Utc>>,
    pub is_pinned: bool,
    pub introduction: Option<String>,
    pub tags: Vec<String>,
    pub listing_position: i32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    #[serde(flatten)]
    pub listed: Listed,
    pub format: String,
    pub raw: String,
    pub extracted: content::Extracted,
    pub parser_version: String,
}
#[derive(Debug)]
pub struct Listing {
    pub items: Vec<Listed>,
    pub is_last: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TagDto {
    group_name: Option<String>,
    name: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Post {
    id: Option<Id>,
    title: Option<String>,
    introduction: Option<String>,
    author_nickname: Option<String>,
    create_at: Option<Time>,
    top: Option<bool>,
    tags: Option<Vec<TagDto>>,
    content_type: Option<String>,
    html_content: Option<String>,
    markdown_content: Option<String>,
    attachments: Option<Vec<File>>,
    file_items: Option<Vec<File>>,
    references: Option<Vec<Reference>>,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Id {
    Number(f64),
    String(String),
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Time {
    Number(f64),
    String(String),
}
#[derive(Deserialize)]
struct File {
    src: Option<String>,
    name: Option<String>,
}
#[derive(Deserialize)]
struct Reference {
    url: Option<String>,
    title: Option<String>,
}
#[derive(Deserialize)]
#[serde(bound(deserialize = "T: Deserialize<'de>"))]
struct Envelope<T> {
    success: Option<bool>,
    message: Option<String>,
    #[serde(deserialize_with = "required_data")]
    data: Option<T>,
}
#[derive(Deserialize)]
struct ListDto {
    total: Option<f64>,
    list: Option<Vec<Post>>,
}
fn required_data<'de, D, T>(d: D) -> std::result::Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d)
}
fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| content::clean(&s)).filter(|s| !s.is_empty())
}
pub(super) fn invalid(message: impl Into<String>) -> Error {
    Error::Source {
        kind: "invalid",
        message: message.into(),
        retry: None,
    }
}
fn listed(p: &Post, position: i32) -> Result<Listed> {
    let id = match &p.id {
        Some(Id::String(s)) => s.clone(),
        Some(Id::Number(n)) => n.to_string(),
        None => return Err(invalid("post has no id")),
    };
    if id.is_empty() {
        return Err(invalid("post has no id"));
    }
    let title = clean(p.title.clone()).ok_or_else(|| invalid(format!("post {id} has no title")))?;
    let mut url = url::Url::parse(ORIGIN).expect("fixed origin");
    url.path_segments_mut()
        .expect("https URL")
        .extend(["article", &id]);
    url.set_query(Some("source=1"));
    let mut tags = Vec::new();
    for tag in p.tags.as_deref().unwrap_or_default() {
        let text = [clean(tag.group_name.clone()), clean(tag.name.clone())]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("/");
        if !text.is_empty() && !tags.contains(&text) {
            tags.push(text);
        }
    }
    Ok(Listed {
        source_article_id: id,
        url: url.into(),
        title,
        author: clean(p.author_nickname.clone()),
        published_at: p.create_at.as_ref().and_then(parse_time),
        is_pinned: p.top.unwrap_or(false),
        introduction: clean(p.introduction.clone()),
        tags,
        listing_position: position,
    })
}
fn parse_time(t: &Time) -> Option<DateTime<Utc>> {
    match t {
        Time::Number(n) => DateTime::from_timestamp_millis(*n as i64),
        Time::String(s) => {
            let s = s.trim();
            static RFC: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
                regex::Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$").unwrap()
            });
            static NAIVE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
                regex::Regex::new(
                    r"^[0-9]{4}-[0-9]{2}-[0-9]{2}(?:[ T][0-9]{2}:[0-9]{2}:[0-9]{2})?$",
                )
                .unwrap()
            });
            if RFC.is_match(s) {
                let d = DateTime::parse_from_rfc3339(s).ok()?;
                if d.nanosecond() >= 1_000_000_000 {
                    return None;
                }
                return DateTime::from_timestamp_millis(d.timestamp_millis());
            }
            if !NAIVE.is_match(s) {
                return None;
            }
            let d = NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S")
                .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S"))
                .ok()
                .or_else(|| {
                    NaiveDate::parse_from_str(s, "%Y-%m-%d")
                        .ok()?
                        .and_hms_opt(0, 0, 0)
                })?;
            if d.nanosecond() >= 1_000_000_000 {
                return None;
            }
            Some(d.and_utc() - chrono::Duration::hours(8))
        }
    }
}
pub fn parse_listing(json: Value, page: i32, size: i32) -> Result<Listing> {
    let e: Envelope<ListDto> = serde_json::from_value(json)
        .map_err(|e| invalid(format!("unexpected response shape: {e}")))?;
    if e.success == Some(false) {
        return Err(invalid(
            e.message.unwrap_or_else(|| "forum reported failure".into()),
        ));
    }
    let d = e.data.ok_or_else(|| invalid("missing listing data"))?;
    let posts = d.list.unwrap_or_default();
    let total = d.total.unwrap_or(posts.len() as f64);
    let items = posts
        .iter()
        .enumerate()
        .map(|(i, p)| listed(p, (page - 1) * size + i as i32))
        .collect::<Result<Vec<_>>>()?;
    let is_last = items.len() < size as usize || f64::from(page) * f64::from(size) >= total;
    Ok(Listing { items, is_last })
}
pub fn parse_detail(json: Value) -> Result<Detail> {
    let mut post = decode_post(json)?;
    let item = listed(&post, 0)?;
    let (format, raw) = post
        .take_content()
        .ok_or_else(|| invalid(format!("post {} has no content", item.source_article_id)))?;
    let mut extracted = content::extract(format, &raw, &item.url);
    for f in post
        .attachments
        .into_iter()
        .flatten()
        .chain(post.file_items.into_iter().flatten())
    {
        let src = f.src.unwrap_or_default();
        let name = clean(f.name);
        if content::is_image(&src, name.as_deref()) {
            extracted.add_image(&item.url, &src, name);
        } else {
            extracted.add_link(&item.url, &src, name);
        }
    }
    for r in post.references.into_iter().flatten() {
        extracted.add_link(&item.url, &r.url.unwrap_or_default(), clean(r.title));
    }
    Ok(Detail {
        listed: item,
        format: format.into(),
        raw,
        extracted,
        parser_version: "rm-api-v5".into(),
    })
}

fn decode_post(json: Value) -> Result<Post> {
    let e: Envelope<Post> = serde_json::from_value(json)
        .map_err(|e| invalid(format!("unexpected response shape: {e}")))?;
    let post = e.data.ok_or_else(|| Error::Source {
        kind: "notFound",
        message: "not found".into(),
        retry: None,
    })?;
    if e.success == Some(false) {
        return Err(invalid(
            e.message.unwrap_or_else(|| "forum reported failure".into()),
        ));
    }
    Ok(post)
}

impl Post {
    fn take_content(&mut self) -> Option<(&'static str, String)> {
        let md = self
            .markdown_content
            .take()
            .filter(|s| !s.trim().is_empty());
        let html = self.html_content.take().filter(|s| !s.trim().is_empty());
        let prefers_md = self
            .content_type
            .as_deref()
            .is_some_and(|kind| kind.eq_ignore_ascii_case("MARKDOWN"));
        if let Some(md) = md.filter(|_| prefers_md || html.is_none()) {
            Some(("markdown", md))
        } else {
            html.map(|html| ("html", html))
        }
    }
}

pub(super) fn wiki_data<T: serde::de::DeserializeOwned>(json: Value) -> Result<T> {
    let e: Envelope<T> = serde_json::from_value(json)
        .map_err(|e| invalid(format!("unexpected wiki response shape: {e}")))?;
    if e.success != Some(true) {
        return Err(invalid(
            e.message.unwrap_or_else(|| "forum reported failure".into()),
        ));
    }
    e.data.ok_or_else(|| invalid("missing wiki data"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WikiPost {
    #[serde(flatten)]
    post: Post,
    update_at: Time,
    state: String,
    category: String,
    draft: Option<bool>,
}

fn wiki_page(json: Value, id: &str) -> Result<Page> {
    let mut wiki: WikiPost = wiki_data(json)?;
    let post = &mut wiki.post;
    let item = listed(post, 0)?;
    if item.source_article_id != id
        || wiki.state != "PASS"
        || wiki.category != "WIKI"
        || wiki.draft == Some(true)
    {
        return Err(invalid(format!("wiki post {id} is not published")));
    }
    let updated_at = parse_time(&wiki.update_at)
        .ok_or_else(|| invalid(format!("wiki post {id} has an invalid update timestamp")))?;
    let base = Url::parse(&format!("{ORIGIN}/wiki/20204847/{id}"))?;
    let html = post
        .take_content()
        .map(|(format, raw)| content::render_html(format, &raw, base.as_str(), &item.title, &[]))
        .unwrap_or_default();
    let doc = Html::parse_fragment(&html);
    let selector = Selector::parse("a[href], img[src]").expect("valid selector for inline files");
    let mut seen: HashSet<_> = doc
        .select(&selector)
        .filter_map(|node| node.attr("href").or_else(|| node.attr("src")))
        .filter_map(|url| base.join(url).ok())
        .collect();
    let attachments = post
        .attachments
        .take()
        .into_iter()
        .flatten()
        .chain(post.file_items.take().into_iter().flatten())
        .filter_map(|f| {
            let src = f.src?;
            let src = src.trim();
            if src.is_empty() {
                return None;
            }
            let url = base.join(src).ok()?;
            if !matches!(url.scheme(), "http" | "https")
                || !url.username().is_empty()
                || url.password().is_some()
                || !seen.insert(url.clone())
            {
                return None;
            }
            let name = clean(f.name).unwrap_or_else(|| url.to_string());
            Some(Attachment {
                url: url.into(),
                name,
            })
        })
        .collect();
    Ok(Page {
        id: item.source_article_id,
        title: item.title,
        html,
        attachments,
        updated_at,
    })
}

#[derive(Clone)]
pub struct Source {
    upstream: Upstream,
}
impl Source {
    pub fn new(guard: Guard) -> Result<Self> {
        Ok(Self {
            upstream: Upstream::new(ORIGIN, guard)?,
        })
    }
    pub(super) async fn post(&self, path: &str, body: Value, priority: Priority) -> Result<Value> {
        let request = self.upstream.post(path)?.json(&body);
        self.upstream.send(request, priority).await
    }
    pub async fn list(&self, page: i32, size: i32, _priority: Priority) -> Result<Listing> {
        if page < 1 || size < 1 {
            return Err(invalid("bad listing page"));
        }
        let body = json!({
            "pageSize": size,
            "pageNo": page,
            "filter": {"category": "ARTICLE", "sortByCreateAt": true, "tagIds": []}
        });
        let json = self
            .post(
                "/developers-server/rest/posts/list",
                body,
                Priority::Interactive,
            )
            .await?;
        parse_listing(json, page, size)
    }
    pub async fn detail(&self, id: &str, _priority: Priority) -> Result<Detail> {
        if id.is_empty()
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        {
            return Err(invalid("bad post id"));
        }
        parse_detail(
            self.post(
                &format!("/developers-server/rest/posts/info/{id}"),
                json!({}),
                Priority::Interactive,
            )
            .await?,
        )
    }

    pub(super) async fn wiki_page(&self, id: &str) -> Result<Page> {
        wiki_page(
            self.post(
                &format!("/developers-server/rest/posts/info/{id}"),
                json!({}),
                Priority::Background,
            )
            .await?,
            id,
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wiki_page_keeps_inline_downloads_and_lists_extra_attachments_once() {
        let post = json!({"success": true, "data": {
            "id": 29, "title": "Rulebooks", "category": "WIKI", "state": "PASS", "updateAt": "2026-10-28T06:15:00.000+00:00",
            "htmlContent": "<table><tr><td><a href=\"https://files.example/rules.pdf\">Rules</a></td></tr></table><script>bad()</script>",
            "attachments": [{"src": "https://files.example/rules.pdf"}, {"src": "https://files.example/specs.zip", "name": "Specs"}, {"src": "javascript:bad()"}],
            "fileItems": [{"src": "https://files.example/specs.zip", "name": "Specs"}]
        }});
        let page = wiki_page(post, "29").expect("published wiki page");
        assert!(page.html.contains("https://files.example/rules.pdf"));
        assert!(!page.html.contains("bad()"));
        assert_eq!(page.attachments.len(), 1);
        assert_eq!(page.attachments[0].url, "https://files.example/specs.zip");
        assert_eq!(page.attachments[0].name, "Specs");
    }
    #[test]
    fn invalid_envelope_is_not_a_missing_post() {
        assert!(matches!(
            parse_detail(json!({"success":true})),
            Err(Error::Source {
                kind: "invalid",
                ..
            })
        ));
        assert!(matches!(
            parse_detail(json!({"success":true,"data":null})),
            Err(Error::Source {
                kind: "notFound",
                ..
            })
        ));
    }
    #[test]
    fn dates() {
        for input in [
            "2026-01-02 12:00:00",
            "2026-01-02T12:00:00",
            "2026-01-02T04:00:00Z",
        ] {
            assert_eq!(
                parse_time(&Time::String(input.into()))
                    .unwrap()
                    .to_rfc3339(),
                "2026-01-02T04:00:00+00:00"
            );
        }
        for invalid in [
            "2026-02-30",
            "2026-1-1",
            "2026-01-02T04:00:00z",
            "2026-01-02T04:00:60Z",
            "2026-01-02 04:00:60",
        ] {
            assert!(
                parse_time(&Time::String(invalid.into())).is_none(),
                "{invalid}"
            );
        }
        let precise = parse_time(&Time::String("2026-01-02T04:00:00.999999Z".into())).unwrap();
        assert_eq!(precise.timestamp_subsec_nanos(), 999_000_000);
    }
}
