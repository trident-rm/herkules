//! Members' bookmark groups. A bookmark exists while a group holds it. Notes are the owner's own
//! and never part of a profile.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, types::Uuid};

pub const MAX_GROUPS: i64 = 50;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Article,
    Document,
    Rule,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Article => "article",
            Self::Document => "document",
            Self::Rule => "rule",
        }
    }
}

#[derive(Debug, FromRow, Serialize)]
pub struct Group {
    id: Uuid,
    name: String,
    public: bool,
}

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    kind: String,
    /// A forum post number, a document id or `{season}/{number}`.
    target: String,
    /// Absent on a profile.
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    groups: Vec<Uuid>,
    #[serde(serialize_with = "crate::resources::serialize_time")]
    created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct Bookmarks {
    /// Oldest first.
    pub groups: Vec<Group>,
    /// Newest first.
    pub items: Vec<Bookmark>,
}

/// Which of a member's groups the reader may see.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum View {
    Owner,
    Profile,
}

pub async fn list(pool: &PgPool, owner: &str, view: View) -> sqlx::Result<Bookmarks> {
    let private = view == View::Owner;
    let groups = sqlx::query_as(
        "SELECT id, name, public FROM bookmark_groups WHERE user_id = $1 AND ($2 OR public) \
         ORDER BY created_at, id",
    )
    .bind(owner)
    .bind(private)
    .fetch_all(pool)
    .await?;
    let items = sqlx::query_as(
        "SELECT b.kind, b.target, CASE WHEN $2 THEN max(b.note) END AS note, \
         array_agg(b.group_id ORDER BY b.group_id) AS groups, min(b.created_at) AS created_at \
         FROM bookmarks b JOIN bookmark_groups g ON g.id = b.group_id \
         WHERE g.user_id = $1 AND ($2 OR g.public) GROUP BY b.kind, b.target \
         ORDER BY min(b.created_at) DESC, b.kind, b.target",
    )
    .bind(owner)
    .bind(private)
    .fetch_all(pool)
    .await?;
    Ok(Bookmarks { groups, items })
}

#[derive(Debug, Deserialize)]
pub struct Save {
    pub kind: Kind,
    pub target: String,
    pub note: String,
    pub groups: Vec<Uuid>,
}

/// Puts the item in exactly these of the owner's groups; none of them removes it.
pub async fn save(pool: &PgPool, owner: &str, item: &Save) -> sqlx::Result<()> {
    sqlx::query(
        "WITH mine AS (SELECT id FROM bookmark_groups WHERE user_id = $1), \
         removed AS (DELETE FROM bookmarks WHERE kind = $2 AND target = $3 \
           AND group_id IN (SELECT id FROM mine) AND group_id <> ALL($5)) \
         INSERT INTO bookmarks (group_id, kind, target, note) \
         SELECT id, $2, $3, $4 FROM mine WHERE id = ANY($5) \
         ON CONFLICT (group_id, kind, target) DO UPDATE SET note = excluded.note",
    )
    .bind(owner)
    .bind(item.kind.name())
    .bind(&item.target)
    .bind(&item.note)
    .bind(&item.groups)
    .execute(pool)
    .await?;
    Ok(())
}

/// Does nothing when the owner has a group of that name. False at the owner's limit.
pub async fn create_group(pool: &PgPool, owner: &str, name: &str) -> sqlx::Result<bool> {
    sqlx::query(
        "INSERT INTO bookmark_groups (user_id, name) SELECT $1, $2 \
         WHERE (SELECT count(*) FROM bookmark_groups WHERE user_id = $1) < $3 \
         ON CONFLICT (user_id, name) DO NOTHING",
    )
    .bind(owner)
    .bind(name)
    .bind(MAX_GROUPS)
    .execute(pool)
    .await?;
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM bookmark_groups WHERE user_id = $1 AND name = $2)",
    )
    .bind(owner)
    .bind(name)
    .fetch_one(pool)
    .await
}

/// False when `owner` has no such group. A name another group has is a unique violation.
pub async fn update_group(
    pool: &PgPool,
    owner: &str,
    id: Uuid,
    name: Option<&str>,
    public: Option<bool>,
) -> sqlx::Result<bool> {
    let done = sqlx::query(
        "UPDATE bookmark_groups SET name = coalesce($3, name), public = coalesce($4, public) \
         WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(owner)
    .bind(name)
    .bind(public)
    .execute(pool)
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Also removes the bookmarks no other group holds. False when `owner` has no such group.
pub async fn delete_group(pool: &PgPool, owner: &str, id: Uuid) -> sqlx::Result<bool> {
    let done = sqlx::query("DELETE FROM bookmark_groups WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(owner)
        .execute(pool)
        .await?;
    Ok(done.rows_affected() == 1)
}
