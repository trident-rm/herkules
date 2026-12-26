use axum::{
    Extension, Json, Router,
    extract::Request,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::HeaderMap,
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
};
use serde::Deserialize;
use serde_json::json;
use std::{collections::HashMap, sync::Arc};

use crate::{
    auth::{Failure, Principal},
    bookmarks,
    feed::{FeedError, FeedQuery},
    images,
    kb::{EntityQuery, KbQuery, entity_key},
    library::{ContentFormat, Library, article_id},
    resources, rules,
    search::SearchError,
    tokens::{MAX_PER_USER, Tokens, bearer},
};

#[derive(Clone)]
pub struct AppState {
    pub library: Library,
    pub app_origin: String,
    pub auth: Option<Arc<crate::session::Auth>>,
    pub refresh_pool: Option<sqlx::PgPool>,
    pub image_dir: Option<Arc<std::path::Path>>,
    pub tokens: Option<Arc<Tokens>>,
}

/// The stable API, documented in `API.md`. Mounted at `/api/v1`, where every caller is known, and
/// at `/api` for the site itself. A change that would break a v1 reader needs a new version.
fn stable() -> Router<AppState> {
    Router::new()
        .route("/articles", get(feed))
        .route("/articles/{id}", get(article))
        .route("/articles/{id}/content", get(content))
        .route("/articles/{id}/ai", get(ai))
        .route("/search", get(search))
        .route("/tags", get(tags))
        .route("/kb/browse", get(kb_browse))
        .route("/kb/entities", get(entities))
        .route("/kb/entities/{name}", get(entity))
        .route("/resources", get(resource_catalog))
        .route("/resources/{id}", get(resource_page))
        .route("/rules", get(rule_overview))
        .route("/rules/{season}", get(rule_season))
        .route("/rules/{season}/{number}", get(rule_answer))
        .route("/status", get(status))
}

pub fn router(state: AppState) -> Router {
    let mut app = Router::new()
        .route("/healthz", get(health))
        .route("/login", get(login))
        .route("/callback", get(callback))
        .route("/logout", post(logout))
        .nest("/api/v1", stable())
        .nest("/api", stable())
        .route("/api/viewer", get(viewer))
        .route("/api/me", get(me))
        .route("/api/tokens", get(list_tokens).post(create_token))
        .route("/api/tokens/{id}", delete(revoke_token))
        .route("/api/bookmarks", get(list_bookmarks).put(save_bookmark))
        .route("/api/bookmarks/groups", post(create_group))
        .route(
            "/api/bookmarks/groups/{id}",
            patch(update_group).delete(delete_group),
        )
        .route("/api/profiles/{id}", get(profile))
        .route("/api/article-index", get(article_index))
        .route("/api/articles/{id}/head", get(head))
        .route("/api/kb/entities/{name}/head", get(entity_head))
        .fallback(|| async { error(StatusCode::NOT_FOUND, "not_found", "no such route") })
        .layer(middleware::from_fn_with_state(state.clone(), api_auth))
        // Outside the API's session check: these are public, immutable files.
        .route("/api/images/{id}/{file}", get(image));
    if let Some(auth) = &state.auth {
        use rmcp::transport::streamable_http_server::{
            StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
        };
        let library = state.library.clone();
        let app_origin: Arc<str> = state.app_origin.as_str().into();
        let service = StreamableHttpService::new(
            move || {
                Ok(crate::mcp::Mcp {
                    library: library.clone(),
                    app_origin: app_origin.clone(),
                })
            },
            Arc::new(LocalSessionManager::default()),
            StreamableHttpServerConfig::default()
                .with_legacy_session_mode(false)
                .with_json_response(true)
                .with_allowed_origins([
                    mcp_allowed_origin(&state.app_origin),
                    mcp_allowed_origin(auth.api_resource.strip_suffix("/api/bbs").unwrap()),
                ]),
        );
        app = app
            .route(
                "/mcp/bbs/healthz",
                get(|| async { Json(json!({"ok":true})) }),
            )
            .route_service("/mcp/bbs", service)
            .layer(middleware::from_fn_with_state(state.clone(), mcp_auth));
    }
    app.with_state(state)
}

/// rmcp treats portless allowlist entries as any-port. Browser Origin headers
/// omit default ports, but rmcp normalizes them before comparing explicit ports.
fn mcp_allowed_origin(origin: &str) -> String {
    let url = url::Url::parse(origin).expect("configured origins are validated at startup");
    format!(
        "{}://{}:{}",
        url.scheme(),
        url.host_str().unwrap(),
        url.port_or_known_default().unwrap()
    )
}

#[cfg(test)]
mod origin_tests {
    use super::mcp_allowed_origin;
    #[test]
    fn allowed_origins_use_explicit_default_and_configured_ports() {
        for (origin, expected) in [
            ("https://bbs.herkules.dev", "https://bbs.herkules.dev:443"),
            ("https://herkules.dev", "https://herkules.dev:443"),
            ("http://localhost", "http://localhost:80"),
            ("http://localhost:3003", "http://localhost:3003"),
            ("http://[::1]:3003", "http://[::1]:3003"),
        ] {
            assert_eq!(mcp_allowed_origin(origin), expected);
        }
    }
}
async fn mcp_auth(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    if request.uri().path() != "/mcp/bbs" {
        return next.run(request).await;
    }
    let auth = state.auth.as_ref().expect("MCP only mounted with auth");
    let caller = match token_caller(&state, request.headers(), &auth.mcp_resource).await {
        Some(caller) => caller,
        None => {
            auth.verifier
                .header(request.headers(), &auth.mcp_resource)
                .await
        }
    };
    match caller {
        Ok(principal) => {
            request.extensions_mut().insert(principal);
            next.run(request).await
        }
        Err(failure) => failure.response(&auth.mcp_resource, true),
    }
}
/// The owner of a presented API token; `None` when the request carries no such token.
async fn token_caller(
    state: &AppState,
    headers: &HeaderMap,
    resource: &str,
) -> Option<Result<Principal, Failure>> {
    let tokens = state.tokens.as_ref()?;
    tokens.authenticate(bearer(headers)?, resource).await
}
async fn api_auth(State(state): State<AppState>, mut request: Request, next: Next) -> Response {
    if !request.uri().path().starts_with("/api/") {
        return next.run(request).await;
    }
    let Some(auth) = &state.auth else {
        if request.headers().contains_key(header::AUTHORIZATION) {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "native authentication is not configured",
            );
        }
        return next.run(request).await;
    };
    let path = request.uri().path();
    // The matching Cloudflare rule must also exclude credentials on cache hits.
    // Keep browser and generic proxy caching disabled even for these public reads.
    let public_catalog = request.method() == axum::http::Method::GET
        && matches!(path, "/api/article-index" | "/api/resources" | "/api/rules")
        && request.uri().query().is_none()
        && !request.headers().contains_key(header::COOKIE)
        && !request.headers().contains_key(header::AUTHORIZATION);
    let versioned = path.starts_with("/api/v1/");
    if versioned
        && let Some(caller) = token_caller(&state, request.headers(), &auth.api_resource).await
    {
        let mut response = match caller {
            Ok(_) => next.run(request).await,
            Err(failure) => failure.response(&auth.api_resource, false),
        };
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
        return response;
    }
    let personal = ["/api/tokens", "/api/bookmarks", "/api/profiles"]
        .iter()
        .any(|root| {
            path.strip_prefix(root)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        });
    let members_only = versioned || personal || path == "/api/me";
    let mut outcome = auth.resolve(request.headers(), request.method()).await;
    if personal && outcome.explicit {
        // Only a browser session gets here, so no credential can mint another.
        outcome.principal = None;
        outcome.failure = Some(Failure::Invalid);
    }
    if outcome.explicit
        && let Some(f) = outcome.failure
    {
        return crate::session::with_cookies(
            f.response(&auth.api_resource, false),
            outcome.cookies,
        );
    }
    if let Some(p) = outcome.principal {
        request.extensions_mut().insert(p);
    } else if members_only {
        return crate::session::with_cookies(
            outcome
                .failure
                .unwrap_or(Failure::Missing)
                .response(&auth.api_resource, false),
            outcome.cookies,
        );
    }
    let mut response = crate::session::with_cookies(next.run(request).await, outcome.cookies);
    if public_catalog
        && response.status() == StatusCode::OK
        && !response.headers().contains_key(header::SET_COOKIE)
    {
        response.headers_mut().insert(
            "cloudflare-cdn-cache-control",
            header::HeaderValue::from_static("public, max-age=60, must-revalidate"),
        );
    }
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}
async fn viewer(
    State(state): State<AppState>,
    p: Option<axum::Extension<crate::auth::Principal>>,
) -> Response {
    let v = match (&state.auth, p) {
        (Some(auth), Some(p)) => crate::session::viewer(auth, &p).await,
        _ => serde_json::Value::Null,
    };
    (
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"viewer":v})),
    )
        .into_response()
}
async fn me(
    State(state): State<AppState>,
    p: Option<axum::Extension<crate::auth::Principal>>,
) -> Response {
    match (&state.auth, p) {
        (Some(auth), Some(p)) => Json(crate::session::viewer(auth, &p).await).into_response(),
        _ => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "native authentication is not configured",
        ),
    }
}
#[derive(Deserialize)]
struct NewName {
    name: String,
}

/// A name a member typed: 1-80 printable characters once trimmed.
fn label(text: &str) -> Option<String> {
    let name = text.trim();
    (!name.is_empty() && printable(name, 80)).then(|| name.to_owned())
}

fn printable(text: &str, max: usize) -> bool {
    text.encode_utf16().count() <= max && !text.chars().any(char::is_control)
}

async fn list_tokens(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
) -> Result<Response, ApiError> {
    let tokens = state.tokens.ok_or(ApiError::Missing)?;
    Ok(Json(json!({ "items": tokens.list(&p.subject).await? })).into_response())
}

async fn create_token(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    body: Result<Json<NewName>, JsonRejection>,
) -> Result<Response, ApiError> {
    let tokens = state.tokens.ok_or(ApiError::Missing)?;
    let name = body
        .ok()
        .and_then(|Json(body)| label(&body.name))
        .ok_or(ApiError::InvalidName)?;
    let (token, secret) = tokens
        .create(&p.subject, &name)
        .await?
        .ok_or(ApiError::TooManyTokens)?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "token": token, "secret": secret })),
    )
        .into_response())
}

async fn revoke_token(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    path: Result<Path<sqlx::types::Uuid>, PathRejection>,
) -> Result<StatusCode, ApiError> {
    let tokens = state.tokens.ok_or(ApiError::Missing)?;
    let Path(id) = path.map_err(|_| ApiError::Missing)?;
    if tokens.revoke(&p.subject, id).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::Missing)
    }
}

async fn list_bookmarks(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    own_bookmarks(&state, &p).await
}

/// What every write answers with, so the browser never shows a stale copy.
async fn own_bookmarks(
    state: &AppState,
    p: &Principal,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    let view = bookmarks::View::Owner;
    Ok(Json(
        bookmarks::list(writable(state)?, &p.subject, view).await?,
    ))
}

fn writable(state: &AppState) -> Result<&sqlx::PgPool, ApiError> {
    state.refresh_pool.as_ref().ok_or(ApiError::Missing)
}

async fn save_bookmark(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    body: Result<Json<bookmarks::Save>, JsonRejection>,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    let Json(mut item) = body.map_err(|_| ApiError::InvalidBookmark)?;
    item.note = item.note.trim().to_owned();
    let well_formed = match item.target.split_once('/') {
        Some((a, b)) => resources::valid_id(a) && resources::valid_id(b),
        None => resources::valid_id(&item.target),
    };
    if !well_formed
        || !printable(&item.note, 500)
        || item.groups.len() > bookmarks::MAX_GROUPS as usize
    {
        return Err(ApiError::InvalidBookmark);
    }
    if !item.groups.is_empty() && !held(&state.library, item.kind, &item.target).await? {
        return Err(ApiError::Missing);
    }
    bookmarks::save(writable(&state)?, &p.subject, &item).await?;
    own_bookmarks(&state, &p).await
}

/// Whether this site has the document a bookmark would point to.
async fn held(library: &Library, kind: bookmarks::Kind, target: &str) -> sqlx::Result<bool> {
    Ok(match kind {
        bookmarks::Kind::Article => library.article_by_number(target).await?.is_some(),
        bookmarks::Kind::Document => resources::title(library.pool(), target).await?.is_some(),
        bookmarks::Kind::Rule => {
            let Some((season, number)) = target
                .split_once('/')
                .and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?)))
            else {
                return Ok(false);
            };
            rules::text(library.pool(), season, number).await?.is_some()
        }
    })
}

async fn create_group(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    body: Result<Json<NewName>, JsonRejection>,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    let name = body
        .ok()
        .and_then(|Json(body)| label(&body.name))
        .ok_or(ApiError::InvalidName)?;
    if !bookmarks::create_group(writable(&state)?, &p.subject, &name).await? {
        return Err(ApiError::TooManyGroups);
    }
    own_bookmarks(&state, &p).await
}

#[derive(Deserialize)]
struct GroupChange {
    name: Option<String>,
    public: Option<bool>,
}

async fn update_group(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    path: Result<Path<sqlx::types::Uuid>, PathRejection>,
    body: Result<Json<GroupChange>, JsonRejection>,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    let Json(change) = body.map_err(|_| ApiError::InvalidBookmark)?;
    let name = match &change.name {
        Some(name) => Some(label(name).ok_or(ApiError::InvalidBookmark)?),
        None => None,
    };
    let Path(id) = path.map_err(|_| ApiError::Missing)?;
    let pool = writable(&state)?;
    match bookmarks::update_group(pool, &p.subject, id, name.as_deref(), change.public).await {
        Ok(true) => own_bookmarks(&state, &p).await,
        Ok(false) => Err(ApiError::Missing),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => Err(ApiError::NameTaken),
        Err(e) => Err(e.into()),
    }
}

async fn delete_group(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    path: Result<Path<sqlx::types::Uuid>, PathRejection>,
) -> Result<Json<bookmarks::Bookmarks>, ApiError> {
    let Path(id) = path.map_err(|_| ApiError::Missing)?;
    if !bookmarks::delete_group(writable(&state)?, &p.subject, id).await? {
        return Err(ApiError::Missing);
    }
    own_bookmarks(&state, &p).await
}

async fn profile(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    let auth = state.auth.as_ref().ok_or(ApiError::Missing)?;
    let Path(id) = path.map_err(|_| ApiError::Missing)?;
    if id.len() > 64
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(ApiError::Missing);
    }
    let member = match auth.member(&p, &id).await {
        Ok(member) => member.ok_or(ApiError::Missing)?,
        Err(failure) => return Ok(failure.response(&auth.api_resource, false)),
    };
    let view = bookmarks::View::Profile;
    let shared = bookmarks::list(writable(&state)?, &id, view).await?;
    Ok(Json(json!({
        "id": id,
        "displayName": member["displayName"],
        "avatarUrl": member["avatarUrl"],
        "groups": shared.groups,
        "items": shared.items,
    }))
    .into_response())
}

async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    match state.auth {
        Some(auth) => auth.login(&headers, &q),
        None => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "native authentication is not configured",
        ),
    }
}
async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    match state.auth {
        Some(auth) => auth.callback(&headers, &q).await,
        None => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "native authentication is not configured",
        ),
    }
}
async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
    body: String,
) -> Response {
    let next = if headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| {
            s.to_ascii_lowercase()
                .starts_with("application/x-www-form-urlencoded")
        }) {
        url::form_urlencoded::parse(body.as_bytes())
            .find(|(k, _)| k == "next")
            .map(|(_, v)| v.into_owned())
    } else {
        None
    }
    .or_else(|| q.get("next").cloned());
    match state.auth {
        Some(auth) => auth.logout(&headers, next.as_deref()).await,
        None => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "unavailable",
            "native authentication is not configured",
        ),
    }
}

pub enum ApiError {
    Invalid,
    InvalidResource,
    InvalidRules,
    InvalidName,
    TooManyTokens,
    InvalidBookmark,
    TooManyGroups,
    NameTaken,
    Feed(FeedError),
    Search(SearchError),
    Missing,
    Database(sqlx::Error),
}
impl From<sqlx::Error> for ApiError {
    fn from(e: sqlx::Error) -> Self {
        Self::Database(e)
    }
}
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        match self {
            Self::Invalid => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "invalid article id or content format",
            ),
            Self::InvalidResource => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "invalid resource id",
            ),
            Self::InvalidRules => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "invalid season or number",
            ),
            Self::InvalidName => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "name must be 1-80 printable characters",
            ),
            Self::TooManyTokens => error(
                StatusCode::CONFLICT,
                "too_many_tokens",
                &format!("a member can have {MAX_PER_USER} tokens"),
            ),
            Self::InvalidBookmark => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "invalid bookmark or group",
            ),
            Self::TooManyGroups => error(
                StatusCode::CONFLICT,
                "too_many_groups",
                &format!("a member can have {} groups", bookmarks::MAX_GROUPS),
            ),
            Self::NameTaken => error(
                StatusCode::CONFLICT,
                "name_taken",
                "another group has that name",
            ),
            Self::Feed(FeedError::InvalidQuery) => error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "invalid feed query",
            ),
            Self::Feed(FeedError::InvalidCursor) => {
                error(StatusCode::BAD_REQUEST, "invalid_cursor", "unusable cursor")
            }
            Self::Search(SearchError::Query(e)) => Self::Feed(e).into_response(),
            Self::Search(SearchError::Empty) => error(
                StatusCode::BAD_REQUEST,
                "empty_query",
                "search needs at least one term",
            ),
            Self::Missing => error(StatusCode::NOT_FOUND, "not_found", "no such row"),
            Self::Database(e) => {
                tracing::error!(error = %e, "corpus query failed");
                error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "internal",
                    "internal error",
                )
            }
        }
    }
}
fn error(status: StatusCode, code: &str, description: &str) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": code, "error_description": description })),
    )
        .into_response()
}
/// An archive id as given, or the archive id behind a forum post number.
async fn article_ref(
    library: &Library,
    path: Result<Path<String>, PathRejection>,
) -> Result<String, ApiError> {
    let Path(raw) = path.map_err(|_| ApiError::Invalid)?;
    if let Some(id) = article_id(&raw) {
        return Ok(id);
    }
    if !resources::valid_id(&raw) {
        return Err(ApiError::Invalid);
    }
    library
        .article_by_number(&raw)
        .await?
        .ok_or(ApiError::Missing)
}

async fn health(State(state): State<AppState>) -> Response {
    let ok = state.library.healthy().await;
    (
        if ok {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        },
        Json(json!({ "ok": ok })),
    )
        .into_response()
}

async fn resource_catalog(
    State(state): State<AppState>,
) -> Result<Json<resources::Catalog>, ApiError> {
    Ok(Json(resources::catalog(state.library.pool()).await?))
}

async fn resource_page(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Json<resources::Page>, ApiError> {
    let Path(id) = path.map_err(|_| ApiError::InvalidResource)?;
    if !resources::valid_id(&id) {
        return Err(ApiError::InvalidResource);
    }
    let page = resources::page(state.library.pool(), &id).await?;
    Ok(Json(page.ok_or(ApiError::Missing)?))
}

async fn rule_overview(State(state): State<AppState>) -> Result<Json<rules::Overview>, ApiError> {
    Ok(Json(rules::overview(state.library.pool()).await?))
}

async fn rule_season(
    State(state): State<AppState>,
    path: Result<Path<i32>, PathRejection>,
) -> Result<Json<Vec<rules::Answer>>, ApiError> {
    let Path(season) = path.map_err(|_| ApiError::InvalidRules)?;
    if season < 1 {
        return Err(ApiError::InvalidRules);
    }
    Ok(Json(rules::season(state.library.pool(), season).await?))
}

async fn rule_answer(
    State(state): State<AppState>,
    path: Result<Path<(i32, i32)>, PathRejection>,
) -> Result<Json<rules::Detail>, ApiError> {
    let Path((season, number)) = path.map_err(|_| ApiError::InvalidRules)?;
    if season < 1 || number < 1 {
        return Err(ApiError::InvalidRules);
    }
    let answer = rules::answer(state.library.pool(), season, number).await?;
    Ok(Json(answer.ok_or(ApiError::Missing)?))
}

/// A stored image, or a redirect to the forum's copy while we do not have one.
async fn image(
    State(state): State<AppState>,
    path: Result<Path<(String, String)>, PathRejection>,
) -> Result<Response, ApiError> {
    let Path((id, file)) = path.map_err(|_| ApiError::Missing)?;
    let (Some(id), Some(width)) = (article_id(&id), images::width(&file)) else {
        return Err(ApiError::Missing);
    };
    // An empty file records an image the forum would not resize.
    let mut refused = false;
    if let Some(dir) = &state.image_dir
        && let Ok(bytes) = tokio::fs::read(images::file(dir, &id, width)).await
    {
        if !bytes.is_empty() {
            let headers = [
                (header::CONTENT_TYPE, "image/webp"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ];
            return Ok((headers, bytes).into_response());
        }
        refused = true;
    }
    let original = state
        .library
        .image_url(&id)
        .await?
        .ok_or(ApiError::Missing)?;
    let url = match images::resized(&original, width) {
        Some(url) if !refused => url.into(),
        _ => original,
    };
    let location = header::HeaderValue::try_from(url).map_err(|_| ApiError::Missing)?;
    let headers = [
        (header::LOCATION, location),
        (
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        ),
    ];
    Ok((StatusCode::FOUND, headers).into_response())
}

async fn article_index(State(state): State<AppState>) -> Result<Response, ApiError> {
    #[derive(serde::Serialize)]
    struct Index {
        items: Vec<crate::library::IndexEntry>,
    }
    Ok(Json(Index {
        items: state.library.article_index().await?,
    })
    .into_response())
}

async fn feed(
    State(state): State<AppState>,
    query: Result<Query<FeedQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let query = query
        .map_err(|_| ApiError::Feed(FeedError::InvalidQuery))?
        .0
        .validate()
        .map_err(ApiError::Feed)?;
    Ok(Json(state.library.feed(query).await?).into_response())
}

async fn search(
    State(state): State<AppState>,
    query: Result<Query<FeedQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let query = query
        .map_err(|_| ApiError::Invalid)?
        .0
        .validate_search()
        .map_err(ApiError::Search)?;
    Ok(Json(state.library.search(query).await?).into_response())
}

async fn kb_browse(
    State(state): State<AppState>,
    query: Result<Query<KbQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let q = query
        .map_err(|_| ApiError::Invalid)?
        .0
        .validate()
        .map_err(ApiError::Feed)?;
    Ok(Json(state.library.kb_browse(q).await?).into_response())
}
async fn entities(
    State(state): State<AppState>,
    query: Result<Query<EntityQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let (q, limit) = query
        .map_err(|_| ApiError::Invalid)?
        .0
        .validate()
        .map_err(ApiError::Feed)?;
    Ok(Json(state.library.entities(q, limit).await?).into_response())
}
#[derive(Default, Deserialize)]
struct EntityKeyQuery {
    key: Option<String>,
}
fn entity_request_key(
    path: Result<Path<String>, PathRejection>,
    query: Result<Query<EntityKeyQuery>, QueryRejection>,
) -> Result<String, ApiError> {
    let name = path.map_err(|_| ApiError::Invalid)?.0;
    let q = query.map_err(|_| ApiError::Invalid)?.0;
    if let Some(key) = q.key {
        if key.encode_utf16().count() > 400 {
            return Err(ApiError::Invalid);
        }
        // Adapter callers supply an opaque EntityKey. Normalization is not
        // idempotent for Unicode lowercase expansions such as U+0130.
        return Ok(key);
    }
    if name.is_empty() || name.encode_utf16().count() > 200 {
        return Err(ApiError::Invalid);
    }
    Ok(entity_key(&name))
}
async fn entity(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
    query: Result<Query<EntityKeyQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let key = entity_request_key(path, query)?;
    Ok(Json(state.library.entity(&key).await?.ok_or(ApiError::Missing)?).into_response())
}

async fn status(State(state): State<AppState>) -> Result<Response, ApiError> {
    Ok(Json(state.library.status().await?).into_response())
}
async fn head(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    Ok(Json(
        state
            .library
            .head(&article_ref(&state.library, path).await?)
            .await?
            .ok_or(ApiError::Missing)?,
    )
    .into_response())
}
async fn entity_head(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
    query: Result<Query<EntityKeyQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let key = entity_request_key(path, query)?;
    Ok(Json(
        state
            .library
            .entity_head(&key)
            .await?
            .ok_or(ApiError::Missing)?,
    )
    .into_response())
}

async fn article(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    let article = state
        .library
        .article(&article_ref(&state.library, path).await?)
        .await?
        .ok_or(ApiError::Missing)?;
    if article.refresh_due
        && let Some(pool) = &state.refresh_pool
        // A crawler or another reader may have won the race after our SELECT.
        && let Err(e) = sqlx::query(
            "UPDATE articles SET refresh_requested_at = now(), updated_at = now()
             WHERE id = $1 AND status = 'fetched' AND refresh_requested_at IS NULL
               AND coalesce(fetched_at, '-infinity'::timestamptz) < now() - interval '24 hours'",
        )
        .bind(&article.id)
        .execute(pool)
        .await
    {
        tracing::warn!(error=%e,"article refresh request failed");
    }
    Ok(Json(article).into_response())
}

#[derive(Default, Deserialize)]
struct ContentQuery {
    #[serde(default)]
    format: ContentFormat,
}

async fn content(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
    query: Result<Query<ContentQuery>, QueryRejection>,
) -> Result<Response, ApiError> {
    let id = article_ref(&state.library, path).await?;
    let format = query.map_err(|_| ApiError::Invalid)?.format;
    let content = state
        .library
        .content(&id, format)
        .await?
        .ok_or(ApiError::Missing)?;
    Ok((
        [
            (header::CONTENT_TYPE, content.format.content_type()),
            (
                header::HeaderName::from_static("x-content-format"),
                content.format.as_str(),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        content.body,
    )
        .into_response())
}

async fn ai(
    State(state): State<AppState>,
    path: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    Ok(Json(
        state
            .library
            .ai(&article_ref(&state.library, path).await?)
            .await?
            .ok_or(ApiError::Missing)?,
    )
    .into_response())
}

async fn tags(State(state): State<AppState>) -> Result<Response, ApiError> {
    Ok(Json(state.library.tags().await?).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    #[tokio::test]
    async fn invalid_requests_do_not_touch_the_database() {
        let app = router(AppState {
            library: Library::new(
                PgPoolOptions::new()
                    .connect_lazy("postgres://localhost/unused")
                    .unwrap(),
            ),
            app_origin: "https://bbs.example".into(),
            auth: None,
            refresh_pool: None,
            image_dir: None,
            tokens: None,
        });
        for (path, status) in [
            ("/api/articles/not-an-id", 400),
            ("/api/articles?limit=-1", 400),
            ("/api/articles?limit=1.5", 400),
            ("/api/articles?scope=unknown", 400),
            ("/api/articles?cursor=bad", 400),
            ("/api/search?q=pid&cursor=bad", 400),
            ("/api/search?q=%22%22", 400),
            ("/api/search?q=", 400),
            ("/api/search", 400),
            ("/api/kb/browse?limit=-1", 400),
            ("/api/kb/entities?limit=1.5", 400),
            (
                "/api/articles/01J0000000000000000000000A/content?format=pdf",
                400,
            ),
            ("/articles/not-an-id", 404),
            ("/api/articles/0123", 400),
            ("/api/rules/x", 400),
            ("/api/rules/0", 400),
            ("/api/rules/2027/0", 400),
            ("/api/images/01J0000000000000000000MG01/481.webp", 404),
            ("/api/images/..%2Fsecret/480.webp", 404),
            ("/api/me", 503),
            ("/mcp", 404),
        ] {
            let res = app
                .clone()
                .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(res.status().as_u16(), status, "{path}");
        }
    }
}
