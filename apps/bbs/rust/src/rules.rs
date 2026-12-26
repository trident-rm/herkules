//! Read model for the RoboMaster rules Q&A mirror. The browser holds a whole
//! season and does its own filtering; `search` serves MCP.
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgPool, types::Json};

use crate::resources::{Attachment, serialize_time};

const LATEST: i64 = 5;

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Answer {
    /// Qingflow's record id. It grows over time, across seasons too.
    pub id: i64,
    pub season: i32,
    /// The number the panel shows.
    pub number: i32,
    pub competition: String,
    pub manual: String,
    pub school: String,
    pub team: String,
    pub question: String,
    pub answer: String,
    #[serde(serialize_with = "serialize_time")]
    pub updated_at: DateTime<Utc>,
}

/// An answer with its attachments, whose links are long and expire daily.
#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Detail {
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub text: Answer,
    pub question_files: Json<Vec<Attachment>>,
    pub answer_files: Json<Vec<Attachment>>,
}

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Season {
    pub season: i32,
    pub url: String,
    #[serde(serialize_with = "serialize_time")]
    pub synced_at: DateTime<Utc>,
    pub count: i32,
}

#[derive(Debug, Serialize)]
pub(crate) struct Overview {
    pub seasons: Vec<Season>,
    pub latest: Vec<Answer>,
}

pub(crate) async fn overview(pool: &PgPool) -> Result<Overview, sqlx::Error> {
    let seasons = sqlx::query_as(
        "SELECT season, url, synced_at, \
         (SELECT count(*)::int FROM rule_answers a WHERE a.season = s.season) AS count \
         FROM rule_seasons s ORDER BY season DESC",
    )
    .fetch_all(pool)
    .await?;
    let latest = sqlx::query_as("SELECT id, season, number, competition, manual, school, team, question, answer, updated_at FROM rule_answers ORDER BY id DESC LIMIT $1")
        .bind(LATEST)
        .fetch_all(pool)
        .await?;
    Ok(Overview { seasons, latest })
}

pub(crate) async fn season(pool: &PgPool, season: i32) -> Result<Vec<Answer>, sqlx::Error> {
    sqlx::query_as("SELECT id, season, number, competition, manual, school, team, question, answer, updated_at FROM rule_answers WHERE season = $1 ORDER BY id DESC")
        .bind(season)
        .fetch_all(pool)
        .await
}

/// Answers containing every term, newest first.
pub(crate) async fn search(
    pool: &PgPool,
    query: &str,
    season: Option<i32>,
    limit: i64,
) -> Result<Vec<Answer>, sqlx::Error> {
    sqlx::query_as(
        "SELECT id, season, number, competition, manual, school, team, question, answer, updated_at FROM rule_answers WHERE ($1::int IS NULL OR season = $1) AND \
         lower(normalize(concat_ws(' ', question, answer, school, team), NFKC)) LIKE ALL ($2) \
         ORDER BY id DESC LIMIT $3",
    )
    .bind(season)
    .bind(crate::feed::terms(query))
    .bind(limit)
    .fetch_all(pool)
    .await
}

/// Preview text without the signed attachment URLs.
pub(crate) async fn text(
    pool: &PgPool,
    season: i32,
    number: i32,
) -> Result<Option<(String, String)>, sqlx::Error> {
    sqlx::query_as(
        "SELECT question, answer FROM rule_answers WHERE season = $1 AND number = $2 ORDER BY id DESC LIMIT 1",
    )
    .bind(season)
    .bind(number)
    .fetch_optional(pool)
    .await
}

pub(crate) async fn answer(
    pool: &PgPool,
    season: i32,
    number: i32,
) -> Result<Option<Detail>, sqlx::Error> {
    // The panel does not promise unique numbers; the newest record wins.
    sqlx::query_as(
        "SELECT * FROM rule_answers WHERE season = $1 AND number = $2 ORDER BY id DESC LIMIT 1",
    )
    .bind(season)
    .bind(number)
    .fetch_optional(pool)
    .await
}
