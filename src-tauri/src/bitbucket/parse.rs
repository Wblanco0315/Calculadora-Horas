//! Parsing of Bitbucket API JSON into DTOs, and ticket-number matching for suggestions.

use serde_json::Value;

use crate::model::bitbucket::{BitbucketRepository, BitbucketWorkspace, PullRequest};

fn text(value: &Value, pointer: &str) -> String {
    value.pointer(pointer).and_then(Value::as_str).unwrap_or_default().to_string()
}

pub(crate) fn repository(value: &Value) -> Option<BitbucketRepository> {
    let slug = text(value, "/slug");
    if slug.is_empty() {
        return None;
    }
    Some(BitbucketRepository {
        name: Some(text(value, "/name")).filter(|n| !n.is_empty()).unwrap_or_else(|| slug.clone()),
        full_name: text(value, "/full_name"),
        slug,
    })
}

/// A workspace from `/user/workspaces` (`workspace_access` items, nested under `workspace`) or a plain workspace object.
pub(crate) fn workspace(value: &Value) -> Option<BitbucketWorkspace> {
    let value = value.get("workspace").unwrap_or(value);
    let slug = text(value, "/slug");
    if slug.is_empty() {
        return None;
    }
    Some(BitbucketWorkspace {
        name: Some(text(value, "/name")).filter(|n| !n.is_empty()).unwrap_or_else(|| slug.clone()),
        slug,
    })
}

/// `repo_slug` is passed in because the PR payload only names the repo inside nested links.
pub(crate) fn pull_request(value: &Value, repo_slug: &str) -> Option<PullRequest> {
    let id = value.get("id").and_then(Value::as_i64)?;
    Some(PullRequest {
        id,
        repo_slug: repo_slug.to_string(),
        title: text(value, "/title"),
        state: text(value, "/state"),
        author: text(value, "/author/display_name"),
        source_branch: text(value, "/source/branch/name"),
        destination_branch: text(value, "/destination/branch/name"),
        url: text(value, "/links/html/href"),
        updated_at: text(value, "/updated_on"),
    })
}

/// True when `ticket_id` appears in `text` as a whole number (not part of a longer number), e.g.
/// `#12345`, `feature/12345-login` or `PP-12345`, but not `123456`.
pub(crate) fn mentions_ticket(text: &str, ticket_id: i64) -> bool {
    let needle = ticket_id.to_string();
    let bytes = text.as_bytes();
    let mut start = 0;
    while let Some(offset) = text[start..].find(&needle) {
        let begin = start + offset;
        let end = begin + needle.len();
        let before_ok = begin == 0 || !bytes[begin - 1].is_ascii_digit();
        let after_ok = end == bytes.len() || !bytes[end].is_ascii_digit();
        if before_ok && after_ok {
            return true;
        }
        start = begin + 1;
    }
    false
}

/// Escapes a value for a Bitbucket `q` filter string literal.
pub(crate) fn query_literal(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_a_pull_request() {
        let value = json!({
            "id": 42,
            "title": "Login form #12345",
            "state": "OPEN",
            "author": { "display_name": "Ana" },
            "source": { "branch": { "name": "feature/12345-login" } },
            "destination": { "branch": { "name": "develop" } },
            "links": { "html": { "href": "https://bitbucket.org/ws/repo/pull-requests/42" } },
            "updated_on": "2026-11-30T10:00:00+00:00"
        });
        let pr = pull_request(&value, "repo").unwrap();
        assert_eq!(pr.id, 42);
        assert_eq!(pr.repo_slug, "repo");
        assert_eq!(pr.author, "Ana");
        assert_eq!(pr.source_branch, "feature/12345-login");
        assert_eq!(pr.destination_branch, "develop");
        assert!(pull_request(&json!({ "title": "no id" }), "repo").is_none());
    }

    #[test]
    fn parses_a_repository_with_name_fallback() {
        let repo = repository(&json!({ "slug": "api", "full_name": "ws/api" })).unwrap();
        assert_eq!(repo.name, "api");
        assert!(repository(&json!({})).is_none());
    }

    #[test]
    fn parses_workspaces_from_both_endpoints() {
        let nested = json!({ "type": "workspace_access", "administrator": false, "workspace": { "slug": "acme", "name": "Acme" } });
        let flat = json!({ "slug": "solo" });
        assert_eq!(workspace(&nested).unwrap(), BitbucketWorkspace { slug: "acme".into(), name: "Acme".into() });
        assert_eq!(workspace(&flat).unwrap().name, "solo");
        assert!(workspace(&json!({ "workspace": {} })).is_none());
    }

    #[test]
    fn matches_whole_ticket_numbers_only() {
        assert!(mentions_ticket("feature/12345-login", 12345));
        assert!(mentions_ticket("Fix #12345", 12345));
        assert!(mentions_ticket("12345", 12345));
        assert!(!mentions_ticket("feature/123456-login", 12345));
        assert!(!mentions_ticket("v112345", 12345));
        assert!(mentions_ticket("123456 and 12345", 12345));
    }

    #[test]
    fn escapes_query_literals() {
        assert_eq!(query_literal(r#"a "b" \c"#), r#"a \"b\" \\c"#);
    }
}
