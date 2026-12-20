//! Mirror of the organizers' public rules Q&A panels on Qingflow, one per season.
//!
//! Attachment URLs are signed for 24 hours, so every season is read in full well inside that
//! window. The full read also picks up edited and withdrawn answers.
use std::time::Duration;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::{PgPool, QueryBuilder, types::Json};
use tokio::sync::watch;

use crate::{
    resources::Attachment,
    rules::{Answer, Detail},
};

use super::{
    Error, Result,
    guard::{Guard, Policy, Priority},
    source::invalid,
    upstream::Upstream,
};

const ORIGIN: &str = "https://qingflow.com";
const GUARD_ID: &str = "qingflow";
/// A guard refuses background work after a failure until an interactive request succeeds. This
/// guard has no other traffic, so background priority would never recover.
const PRIORITY: Priority = Priority::Interactive;
const PAGE_SIZE: usize = 200;
const MAX_PAGES: usize = 50;
const REFRESH_INTERVAL: TimeDelta = TimeDelta::hours(12);
const RETRY_INTERVAL: Duration = Duration::from_secs(3600);

struct Panel {
    season: i32,
    app: &'static str,
    view: &'static str,
}

/// Published by RoboMaster in its announcement 1208, which it rewrites each season.
const PANELS: [Panel; 3] = [
    Panel {
        season: 2027,
        app: "g79clgn1kk02",
        view: "g79clh9dkk02",
    },
    Panel {
        season: 2026,
        app: "c5rf6rkkbs02",
        view: "c5rf6slgbs02",
    },
    Panel {
        season: 2025,
        app: "8n3ukbsnb001",
        view: "8n3ukcuvb002",
    },
];

impl Panel {
    fn url(&self) -> String {
        format!("{ORIGIN}/appView/{}/shareView/{}", self.app, self.view)
    }
}

#[derive(Deserialize)]
struct Envelope {
    code: i64,
    message: Option<String>,
    data: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Workspace {
    qf_version: String,
}

#[derive(Deserialize)]
struct Rows {
    total: String,
    list: Vec<Row>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Row {
    apply_id: String,
    last_update_time: i64,
    answers: Vec<Field>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Field {
    que_title: String,
    values: Option<Vec<FieldValue>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FieldValue {
    value: Option<String>,
    /// The original file name of an attachment.
    other_info: Option<String>,
}

fn data<T: DeserializeOwned>(json: Value) -> Result<T> {
    let envelope: Envelope =
        serde_json::from_value(json).map_err(|e| invalid(format!("Qingflow response: {e}")))?;
    if envelope.code != 0 {
        return Err(invalid(format!(
            "Qingflow code {}: {}",
            envelope.code,
            envelope.message.unwrap_or_default()
        )));
    }
    serde_json::from_value(envelope.data.unwrap_or_default())
        .map_err(|e| invalid(format!("Qingflow data: {e}")))
}

impl Row {
    /// Field ids change every season; their bilingual titles do not.
    fn field(&self, title: &str) -> &[FieldValue] {
        self.answers
            .iter()
            .find(|field| field.que_title.trim_start().starts_with(title))
            .and_then(|field| field.values.as_deref())
            .unwrap_or_default()
    }

    fn text(&self, title: &str) -> String {
        self.field(title)
            .iter()
            .filter_map(|value| value.value.as_deref())
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn files(&self, title: &str) -> Vec<Attachment> {
        self.field(title)
            .iter()
            .filter_map(|file| {
                let url = url::Url::parse(file.value.as_deref()?).ok()?;
                if url.origin().ascii_serialization() != ORIGIN {
                    return None;
                }
                let name = file
                    .other_info
                    .as_deref()
                    .map(str::trim)
                    .filter(|name| !name.is_empty())
                    .unwrap_or("附件");
                Some(Attachment {
                    name: name.into(),
                    url: url.into(),
                })
            })
            .collect()
    }

    /// Copies only the fields the panel displays. Rows also carry the submitter's name.
    fn answer(self, season: i32) -> Result<Detail> {
        let id = &self.apply_id;
        let question = self.text("请描述你的问题");
        if question.is_empty() {
            return Err(invalid(format!("rule answer {id} has no question")));
        }
        let text = Answer {
            id: id
                .parse()
                .map_err(|_| invalid(format!("rule answer {id} has a non-numeric id")))?,
            season,
            number: self
                .text("编号")
                .parse()
                .map_err(|_| invalid(format!("rule answer {id} has no number")))?,
            competition: self.text("请选择赛事类型"),
            manual: self.text("请选择问题来源"),
            school: self.text("学校名"),
            team: self.text("战队名"),
            question,
            answer: self.text("反馈 Answer"),
            updated_at: DateTime::from_timestamp_millis(self.last_update_time)
                .ok_or_else(|| invalid(format!("rule answer {id} has an invalid timestamp")))?,
        };
        Ok(Detail {
            text,
            question_files: Json(self.files("如果问题有附图片")),
            answer_files: Json(self.files("反馈附件")),
        })
    }
}

/// Rejects a partial read, and the successful-looking empty page that a misrouted request gets.
fn complete(season: i32, rows: Vec<Row>, total: usize) -> Result<Vec<Detail>> {
    if total == 0 || rows.len() != total {
        return Err(invalid(format!(
            "the {season} panel returned {} of {total} rows",
            rows.len()
        )));
    }
    let mut answers = rows
        .into_iter()
        .map(|row| row.answer(season))
        .collect::<Result<Vec<_>>>()?;
    answers.sort_unstable_by_key(|answer| answer.text.id);
    answers.dedup_by_key(|answer| answer.text.id);
    if answers.len() != total {
        return Err(invalid(format!("the {season} panel changed while reading")));
    }
    if answers.iter().all(|answer| answer.text.answer.is_empty()) {
        return Err(invalid(format!("the {season} panel has no answer field")));
    }
    Ok(answers)
}

pub(super) struct Panels {
    pool: PgPool,
    upstream: Upstream,
}

impl Panels {
    /// Qingflow has its own budget and cooldown, so neither source can stall the other.
    pub async fn load(pool: PgPool) -> Result<Self> {
        let guard = Guard::load(pool.clone(), GUARD_ID, Policy::default()).await?;
        Ok(Self {
            pool,
            upstream: Upstream::new(ORIGIN, guard)?,
        })
    }

    async fn fetch(&self, panel: &Panel) -> Result<Vec<Detail>> {
        // The shard holding the workspace. Without it Qingflow answers with zero rows.
        let path = format!("/api/ws/workspaceAndMemberInfo?type=FORM&key={}", panel.app);
        let request = self.upstream.get(&path)?;
        let workspace: Workspace = data(self.upstream.send(request, PRIORITY).await?)?;
        let cookie = format!("qfVersion={}", workspace.qf_version);
        let path = format!("/api/view/{}/apply/filter", panel.view);
        let mut rows = Vec::new();
        for page in 1..=MAX_PAGES {
            // Ascending by number: a row published mid-read lands on the last page.
            let body = json!({ "filter": {
                "type": 8,
                "pageNum": page,
                "pageSize": PAGE_SIZE,
                "sorts": [{ "queId": 0, "queType": 8, "isAscend": true }],
                "queries": [],
                "queryKey": null,
            }});
            let request = self
                .upstream
                .post(&path)?
                .header("cookie", &cookie)
                .json(&body);
            let batch: Rows = data(self.upstream.send(request, PRIORITY).await?)?;
            let total = batch
                .total
                .parse()
                .map_err(|_| invalid("the panel total is not a number"))?;
            let last = batch.list.len() < PAGE_SIZE;
            rows.extend(batch.list);
            if last || rows.len() >= total {
                return complete(panel.season, rows, total);
            }
        }
        Err(invalid(format!(
            "the {} panel is over the page limit",
            panel.season
        )))
    }

    async fn sync(&self, panel: &Panel) -> Result<()> {
        let answers = self.fetch(panel).await?;
        publish(&self.pool, panel, &answers).await?;
        tracing::info!(
            season = panel.season,
            answers = answers.len(),
            "RoboMaster rule answers synced"
        );
        Ok(())
    }

    pub async fn sync_all(&self) -> Result<()> {
        for panel in &PANELS {
            self.sync(panel).await?;
        }
        Ok(())
    }

    async fn wait_until_due(&self, panel: &Panel) -> Result<Duration> {
        let synced_at: Option<DateTime<Utc>> =
            sqlx::query_scalar("SELECT synced_at FROM rule_seasons WHERE season = $1")
                .bind(panel.season)
                .fetch_optional(&self.pool)
                .await?;
        Ok(synced_at
            .and_then(|at| (at + REFRESH_INTERVAL - Utc::now()).to_std().ok())
            .unwrap_or_default())
    }

    /// Syncs the seasons that are due, and returns how long until the next one is.
    async fn sync_due(&self) -> Result<Duration> {
        let mut next = Duration::MAX;
        for panel in &PANELS {
            if self.wait_until_due(panel).await?.is_zero() {
                self.sync(panel).await?;
            }
            next = next.min(self.wait_until_due(panel).await?);
        }
        Ok(next)
    }

    pub async fn work(&self, mut stop: watch::Receiver<bool>) {
        let observe = async {
            loop {
                let delay = match self.sync_due().await {
                    Ok(delay) => delay,
                    Err(error) => {
                        let delay = match error {
                            Error::Throttled { until, .. } => Duration::from_millis(
                                (until - Utc::now().timestamp_millis()).max(0) as u64,
                            )
                            .max(RETRY_INTERVAL),
                            _ => RETRY_INTERVAL,
                        };
                        tracing::warn!(%error, retry_seconds = delay.as_secs(), "RoboMaster rule answers sync deferred");
                        delay
                    }
                };
                tokio::time::sleep(delay).await;
            }
        };
        tokio::select! {
            () = observe => {},
            _ = stop.wait_for(|stopping| *stopping) => {},
        }
    }
}

async fn publish(pool: &PgPool, panel: &Panel, answers: &[Detail]) -> Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM rule_answers WHERE season = $1")
        .bind(panel.season)
        .execute(&mut *tx)
        .await?;
    for batch in answers.chunks(500) {
        QueryBuilder::new(
            "INSERT INTO rule_answers (id, season, number, competition, manual, school, team, \
             question, answer, question_files, answer_files, updated_at) ",
        )
        .push_values(batch, |mut row, answer| {
            let text = &answer.text;
            row.push_bind(text.id)
                .push_bind(text.season)
                .push_bind(text.number)
                .push_bind(&text.competition)
                .push_bind(&text.manual)
                .push_bind(&text.school)
                .push_bind(&text.team)
                .push_bind(&text.question)
                .push_bind(&text.answer)
                .push_bind(&answer.question_files)
                .push_bind(&answer.answer_files)
                .push_bind(text.updated_at);
        })
        .build()
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "INSERT INTO rule_seasons (season, url, synced_at) VALUES ($1, $2, $3) \
         ON CONFLICT (season) DO UPDATE SET url = excluded.url, synced_at = excluded.synced_at",
    )
    .bind(panel.season)
    .bind(panel.url())
    .bind(Utc::now())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: u32, answer: &str) -> Value {
        let field = |title: &str, value: &str| json!({ "queTitle": title, "values": [{ "value": value, "otherInfo": null }] });
        json!({
            "applyId": id.to_string(),
            "lastUpdateTime": 1_797_500_060_000_i64,
            "answers": [
                field("编号", &(id - 100).to_string()),
                field("归属人", "Private Name"),
                field("请选择赛事类型 Competition ", "超级对抗赛 University Championship"),
                field("请描述你的问题 Please describe your problem", " 问题\n第二行 "),
                field("反馈 Answer", answer),
                { "queTitle": "反馈附件 ", "values": null },
                { "queTitle": "如果问题有附图片或其他补充，请在这里上传", "values": [
                    { "value": "https://qingflow.com/api/storage/file/a.png?signature=x", "otherInfo": "图一.png" },
                    { "value": "https://elsewhere.example/b.png", "otherInfo": "b.png" },
                    { "value": null, "otherInfo": "c.png" },
                ]},
            ],
        })
    }

    fn rows(values: &[Value]) -> Vec<Row> {
        values
            .iter()
            .map(|value| serde_json::from_value(value.clone()).expect("valid fixture row"))
            .collect()
    }

    #[test]
    fn reads_displayed_fields_and_drops_the_submitter() {
        let answers = complete(2027, rows(&[row(101, "允许。")]), 1).expect("complete panel");
        let answer = &answers[0];
        assert_eq!((answer.text.id, answer.text.number), (101, 1));
        assert_eq!(answer.text.question, "问题\n第二行");
        assert_eq!(answer.text.answer, "允许。");
        assert_eq!(answer.question_files.len(), 1);
        assert_eq!(answer.question_files[0].name, "图一.png");
        assert!(answer.answer_files.is_empty());
        let json = serde_json::to_string(answer).expect("serializable answer");
        assert!(!json.contains("Private Name"));
    }

    #[test]
    fn rejects_empty_partial_shifted_and_unanswered_panels() {
        let (a, b) = (row(101, "允许。"), row(102, ""));
        assert!(complete(2027, Vec::new(), 0).is_err());
        assert!(complete(2027, rows(std::slice::from_ref(&a)), 2).is_err());
        assert!(complete(2027, rows(&[a.clone(), a.clone()]), 2).is_err());
        assert!(complete(2027, rows(std::slice::from_ref(&b)), 1).is_err());
        assert_eq!(
            complete(2027, rows(&[a, b]), 2)
                .expect("one answer may be pending")
                .len(),
            2
        );
    }

    #[test]
    fn envelope_errors_are_not_empty_panels() {
        let error = data::<Rows>(json!({ "code": 40002, "message": "denied", "data": null }));
        assert!(matches!(
            error,
            Err(Error::Source {
                kind: "invalid",
                ..
            })
        ));
    }
}
