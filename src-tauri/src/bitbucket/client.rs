//! Bitbucket Cloud REST client (`https://api.bitbucket.org/2.0`) with Basic auth
//! (Atlassian account email + API token) and `next`-link pagination.

use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde_json::Value;

use crate::model::bitbucket::BitbucketConfig;

pub(crate) const API_BASE: &str = "https://api.bitbucket.org/2.0";

/// Stable error codes shared with the frontend (`work.error.<code>`).
pub(crate) mod error {
    pub(crate) const NOT_CONFIGURED: &str = "bitbucket_not_configured";
    pub(crate) const UNAUTHORIZED: &str = "bitbucket_unauthorized";
    /// Classic (unscoped) Atlassian API token: Bitbucket only accepts tokens created with scopes.
    pub(crate) const TOKEN_WITHOUT_SCOPES: &str = "bitbucket_token_without_scopes";
    /// Valid token missing a scope the call needs (HTTP 403).
    pub(crate) const FORBIDDEN: &str = "bitbucket_forbidden";
    pub(crate) const NOT_FOUND: &str = "bitbucket_not_found";
    pub(crate) const RATE_LIMITED: &str = "bitbucket_rate_limited";
    pub(crate) const NETWORK: &str = "bitbucket_network";
}

/// Upper bound of pages read by `get_all`, to keep large workspaces from hammering the API.
const MAX_PAGES: usize = 10;

pub(crate) struct BitbucketClient {
    http: reqwest::Client,
    auth: String,
}

impl BitbucketClient {
    pub(crate) fn new(config: &BitbucketConfig) -> Result<Self, String> {
        if !config.is_complete() {
            return Err(error::NOT_CONFIGURED.to_string());
        }
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|_| error::NETWORK.to_string())?;
        let credentials = format!("{}:{}", config.email.trim(), config.token.trim());
        Ok(Self { http, auth: format!("Basic {}", BASE64.encode(credentials)) })
    }

    /// GET an API path (relative to `API_BASE`) or an absolute `next` URL returned by the API.
    pub(crate) async fn get(&self, path_or_url: &str, query: &[(&str, String)]) -> Result<Value, String> {
        let url = if path_or_url.starts_with("https://") {
            path_or_url.to_string()
        } else {
            format!("{API_BASE}{path_or_url}")
        };
        // Only the path is logged: the query and headers may carry search text or credentials.
        let path = url.split('?').next().unwrap_or(&url).trim_start_matches(API_BASE).to_string();
        let response = self
            .http
            .get(&url)
            .header("Authorization", &self.auth)
            .header("Accept", "application/json")
            .query(query)
            .send()
            .await
            .map_err(|e| {
                log::warn!("[bitbucket] GET {path} failed to connect: {e}");
                error::NETWORK.to_string()
            })?;
        let status = response.status().as_u16();
        if let Some(code) = status_error(status) {
            // Bitbucket explains auth failures in the body (`{"error": {"message": ...}}`).
            let message = response
                .json::<Value>()
                .await
                .ok()
                .and_then(|body| body.pointer("/error/message").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            let code = refine_error(code, &message);
            log::warn!("[bitbucket] GET {path} returned HTTP {status} ({code}): {message}");
            return Err(code.to_string());
        }
        response.json::<Value>().await.map_err(|e| {
            log::warn!("[bitbucket] GET {path} returned an unreadable body: {e}");
            error::NETWORK.to_string()
        })
    }

    /// Every `values` item of a paginated collection, following `next` up to `MAX_PAGES` pages.
    pub(crate) async fn get_all(&self, path: &str, query: &[(&str, String)]) -> Result<Vec<Value>, String> {
        let mut items = Vec::new();
        let mut page = self.get(path, query).await?;
        for _ in 0..MAX_PAGES {
            if let Some(values) = page.get("values").and_then(Value::as_array) {
                items.extend(values.iter().cloned());
            }
            match page.get("next").and_then(Value::as_str) {
                // `next` already carries the original query parameters.
                Some(next) => page = self.get(next, &[]).await?,
                None => break,
            }
        }
        Ok(items)
    }
}

/// Maps an HTTP status to a stable error code (`None` for success).
pub(crate) fn status_error(status: u16) -> Option<&'static str> {
    match status {
        200..=299 => None,
        401 => Some(error::UNAUTHORIZED),
        403 => Some(error::FORBIDDEN),
        404 => Some(error::NOT_FOUND),
        429 => Some(error::RATE_LIMITED),
        _ => Some(error::NETWORK),
    }
}

/// Narrows a status-based code with Bitbucket's error message.
pub(crate) fn refine_error(code: &'static str, message: &str) -> &'static str {
    if message.to_lowercase().contains("no bitbucket scopes") {
        error::TOKEN_WITHOUT_SCOPES
    } else {
        code
    }
}

/// Percent-encodes one path segment (workspace or repository slug).
pub(crate) fn segment(value: &str) -> String {
    value
        .trim()
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_statuses_to_codes() {
        assert_eq!(status_error(200), None);
        assert_eq!(status_error(401), Some(error::UNAUTHORIZED));
        assert_eq!(status_error(403), Some(error::FORBIDDEN));
        assert_eq!(status_error(404), Some(error::NOT_FOUND));
        assert_eq!(status_error(429), Some(error::RATE_LIMITED));
        assert_eq!(status_error(500), Some(error::NETWORK));
    }

    #[test]
    fn detects_tokens_without_bitbucket_scopes() {
        assert_eq!(
            refine_error(error::UNAUTHORIZED, "API Token provided has no Bitbucket scopes."),
            error::TOKEN_WITHOUT_SCOPES
        );
        assert_eq!(refine_error(error::UNAUTHORIZED, "Invalid credentials"), error::UNAUTHORIZED);
        assert_eq!(refine_error(error::FORBIDDEN, ""), error::FORBIDDEN);
    }

    #[test]
    fn encodes_path_segments() {
        assert_eq!(segment("my-repo_1.x"), "my-repo_1.x");
        assert_eq!(segment(" a b/c "), "a%20b%2Fc");
    }

    #[test]
    fn refuses_incomplete_config() {
        let config = BitbucketConfig { email: "a@b.c".into(), token: String::new() };
        assert_eq!(BitbucketClient::new(&config).err().as_deref(), Some(error::NOT_CONFIGURED));
    }
}
