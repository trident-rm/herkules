//! Long-lived API keys: an application's prefix and 43 base64url characters from 32 random
//! bytes. Applications store only the hash and show the secret once.

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{TryRng as _, rngs::SysRng};
use sha2::{Digest, Sha256};

/// Random characters of a key still shown after creation.
const SHOWN: usize = 6;

/// A new key, its hash and the part shown later.
pub struct NewKey {
    pub secret: String,
    pub hash: String,
    pub prefix: String,
}

pub fn generate(prefix: &str) -> NewKey {
    let mut bytes = [0; 32];
    SysRng
        .try_fill_bytes(&mut bytes)
        .expect("OS entropy unavailable");
    let secret = format!("{prefix}{}", URL_SAFE_NO_PAD.encode(bytes));
    NewKey {
        hash: hash(&secret),
        prefix: secret[..prefix.len() + SHOWN].to_owned(),
        secret,
    }
}

/// The stored form of a key: lowercase hex SHA-256.
pub fn hash(secret: &str) -> String {
    hex::encode(Sha256::digest(secret.as_bytes()))
}

/// Whether `raw` looks like one of the application's keys; refuse anything else before a lookup.
pub fn well_formed(prefix: &str, raw: &str) -> bool {
    raw.strip_prefix(prefix).is_some_and(|rest| {
        rest.len() == 43
            && rest
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_distinct_and_well_formed() {
        let a = generate("sk-hk-");
        let b = generate("sk-hk-");
        assert_ne!(a.secret, b.secret);
        assert!(well_formed("sk-hk-", &a.secret));
        assert_eq!(a.hash, hash(&a.secret));
        assert_eq!(a.hash.len(), 64);
        assert!(a.secret.starts_with(&a.prefix));
        assert!(!well_formed("sk-hk-", "sk-hk-short"));
        assert!(!well_formed("sk-xx-", &a.secret));
    }
}
