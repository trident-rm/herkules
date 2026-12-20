//! Members' API tokens. One token reads `/api/v1` and `/mcp/bbs` as its owner; it cannot manage
//! tokens. Only its hash is stored.
use chrono::{DateTime, TimeDelta, Utc};
use herkules_auth::{Failure, Principal, keys, membership::Membership};
use serde::Serialize;
use sqlx::{FromRow, PgPool, types::Uuid};

const PREFIX: &str = "rmw_";
pub const MAX_PER_USER: i64 = 20;

#[derive(Debug, FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub id: Uuid,
    pub name: String,
    /// The token's first characters, to tell one from another.
    pub prefix: String,
    #[serde(serialize_with = "crate::resources::serialize_time")]
    pub created_at: DateTime<Utc>,
    #[serde(serialize_with = "serialize_optional_time")]
    pub last_used_at: Option<DateTime<Utc>>,
}

fn serialize_optional_time<S: serde::Serializer>(
    at: &Option<DateTime<Utc>>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    at.map(crate::library::iso).serialize(serializer)
}

pub struct Tokens {
    /// Writable, unlike the corpus pool.
    pub pool: PgPool,
    pub membership: Membership,
}

impl Tokens {
    pub async fn list(&self, owner: &str) -> sqlx::Result<Vec<Token>> {
        sqlx::query_as("SELECT * FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC, id")
            .bind(owner)
            .fetch_all(&self.pool)
            .await
    }

    /// The new token and its secret, which is not shown again. `None` at the owner's limit.
    pub async fn create(&self, owner: &str, name: &str) -> sqlx::Result<Option<(Token, String)>> {
        let key = keys::generate(PREFIX);
        let token = sqlx::query_as(
            "INSERT INTO api_tokens (user_id, name, hash, prefix) SELECT $1, $2, $3, $4 \
             WHERE (SELECT count(*) FROM api_tokens WHERE user_id = $1) < $5 RETURNING *",
        )
        .bind(owner)
        .bind(name)
        .bind(&key.hash)
        .bind(&key.prefix)
        .bind(MAX_PER_USER)
        .fetch_optional(&self.pool)
        .await?;
        Ok(token.map(|token| (token, key.secret)))
    }

    /// False when `owner` has no such token.
    pub async fn revoke(&self, owner: &str, id: Uuid) -> sqlx::Result<bool> {
        let done = sqlx::query("DELETE FROM api_tokens WHERE id = $1 AND user_id = $2")
            .bind(id)
            .bind(owner)
            .execute(&self.pool)
            .await?;
        Ok(done.rows_affected() == 1)
    }

    /// The caller behind a presented credential. `None` when it is not one of our tokens, so the
    /// issuer's verifier can judge it.
    pub async fn authenticate(
        &self,
        credential: &str,
        resource: &str,
    ) -> Option<Result<Principal, Failure>> {
        if !keys::well_formed(PREFIX, credential) {
            return None;
        }
        Some(self.owner(credential, resource).await)
    }

    async fn owner(&self, credential: &str, resource: &str) -> Result<Principal, Failure> {
        let unavailable = |error: String| {
            tracing::error!(error, "API token check failed");
            Failure::Unavailable
        };
        let (id, owner, used): (Uuid, String, Option<DateTime<Utc>>) =
            sqlx::query_as("SELECT id, user_id, last_used_at FROM api_tokens WHERE hash = $1")
                .bind(keys::hash(credential))
                .fetch_optional(&self.pool)
                .await
                .map_err(|e| unavailable(e.to_string()))?
                .ok_or(Failure::Invalid)?;
        if !self.membership.enabled(&owner).await.map_err(unavailable)? {
            return Err(Failure::Invalid);
        }
        let now = Utc::now();
        if used.is_none_or(|at| now - at > TimeDelta::minutes(1)) {
            let touched = sqlx::query("UPDATE api_tokens SET last_used_at = $2 WHERE id = $1")
                .bind(id)
                .bind(now)
                .execute(&self.pool)
                .await;
            if let Err(error) = touched {
                tracing::warn!(%error, "API token use not recorded");
            }
        }
        let now = now.timestamp() as f64;
        Ok(Principal {
            subject: owner,
            // A token never carries its owner's admin role.
            role: "member".into(),
            issued_at: now,
            expires_at: now + 60.0,
            client_id: "api-token".into(),
            resource: resource.into(),
            scopes: Default::default(),
            token_id: id.to_string(),
            session_id: None,
            claims: serde_json::Value::Null,
            // The issuer's user-info API does not accept these, so do not offer one to it.
            token: String::new(),
        })
    }
}

/// The credential of an `Authorization: Bearer` header.
pub fn bearer(headers: &axum::http::HeaderMap) -> Option<&str> {
    let value = headers
        .get(axum::http::header::AUTHORIZATION)?
        .to_str()
        .ok()?;
    let (scheme, credential) = value.split_once(' ')?;
    scheme
        .eq_ignore_ascii_case("bearer")
        .then(|| credential.trim())
}
