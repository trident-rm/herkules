//! Read model for the RoboMaster rules Q&A mirror.
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, types::Json};

use crate::{
    library::js_whitespace,
    resources::{Attachment, serialize_time},
};

const PAGE_SIZE: usize = 30;
const MAX_TERMS: usize = 8;

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Answer {
    /// Qingflow's record id. It grows over time, across seasons too.
    pub id: i64,
    pub season: i32,
    /// The number the panel shows, unique within a season.
    pub number: i32,
    pub competition: String,
    pub manual: String,
    pub school: String,
    pub team: String,
    pub question: String,
    pub answer: String,
    pub question_files: Json<Vec<Attachment>>,
    pub answer_files: Json<Vec<Attachment>>,
    #[serde(serialize_with = "serialize_time")]
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Season {
    pub season: i32,
    pub url: String,
    #[serde(serialize_with = "serialize_time")]
    pub synced_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Answers {
    pub seasons: Vec<Season>,
    pub items: Vec<Answer>,
    /// Pass as `before` to read the next page.
    pub next: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct Query {
    season: Option<i32>,
    q: Option<String>,
    before: Option<i64>,
}

impl Query {
    pub fn valid(&self) -> bool {
        self.season.is_none_or(|season| season > 0)
            && self.before.is_none_or(|id| id > 0)
            && self
                .q
                .as_deref()
                .is_none_or(|q| q.trim_matches(js_whitespace).encode_utf16().count() <= 200)
    }
}

pub(crate) async fn answers(pool: &PgPool, query: &Query) -> Result<Answers, sqlx::Error> {
    let terms: Vec<&str> = query
        .q
        .as_deref()
        .unwrap_or_default()
        .split(js_whitespace)
        .filter(|term| !term.is_empty())
        .take(MAX_TERMS)
        .collect();
    let seasons =
        sqlx::query_as("SELECT season, url, synced_at FROM rule_seasons ORDER BY season DESC")
            .fetch_all(pool)
            .await?;
    let mut items: Vec<Answer> = sqlx::query_as(
        "SELECT * FROM rule_answers WHERE ($1::int IS NULL OR season = $1) \
         AND ($2::bigint IS NULL OR id < $2) AND NOT EXISTS (\
         SELECT 1 FROM unnest($3::text[]) term WHERE strpos(lower(concat_ws(' ', \
         '#' || number, competition, school, team, question, answer)), lower(term)) = 0) \
         ORDER BY id DESC LIMIT $4",
    )
    .bind(query.season)
    .bind(query.before)
    .bind(terms)
    .bind(PAGE_SIZE as i64 + 1)
    .fetch_all(pool)
    .await?;
    let more = items.len() > PAGE_SIZE;
    items.truncate(PAGE_SIZE);
    let next = items.last().filter(|_| more).map(|item| item.id);
    Ok(Answers {
        seasons,
        items,
        next,
    })
}
