//! Pull requests, branches and commits of a Bitbucket repository: search, ticket-number
//! suggestions and single lookups (used to link and refresh `code_link` rows).
//!
//! `kind` is one of `model::bitbucket::kind`. Errors are the stable codes of
//! `bitbucket::client::error`, plus `invalid_kind` for an unknown kind.

use serde_json::Value;
use tauri::AppHandle;

use crate::bitbucket::client::{error, segment, BitbucketClient};
use crate::bitbucket::parse;
use crate::model::bitbucket::{kind, CodeRef};
use crate::repository::code_link;
use crate::repository::connection::open_connection;
use crate::service::bitbucket::require_config;

pub(crate) const INVALID_KIND: &str = "invalid_kind";

/// States a PR search includes (Bitbucket only returns `OPEN` unless asked).
const PR_STATES: [&str; 3] = ["OPEN", "MERGED", "DECLINED"];
const SEARCH_PAGE_SIZE: usize = 30;
/// Commits have no server-side text filter: this many recent ones are read and filtered here.
const COMMIT_SCAN_SIZE: &str = "100";

pub(crate) fn validate_kind(value: &str) -> Result<(), String> {
    if kind::ALL.contains(&value) {
        Ok(())
    } else {
        Err(INVALID_KIND.to_string())
    }
}

/// References of one kind in a repository, newest first, matching `query` (title, branch name,
/// commit message, PR number or commit hash). An empty query lists the latest ones.
pub(crate) async fn search(
    app: &AppHandle,
    workspace: &str,
    repo_slug: &str,
    ref_kind: &str,
    query: &str,
) -> Result<Vec<CodeRef>, String> {
    validate_kind(ref_kind)?;
    let config = require_config(app)?;
    let client = BitbucketClient::new(&config)?;
    search_with(&client, workspace, repo_slug, ref_kind, query).await
}

/// References of one kind that mention the ticket number (PR title or branch, branch name, commit
/// message) and are not linked to that ticket yet.
pub(crate) async fn suggestions(
    app: &AppHandle,
    ticket_id: i64,
    workspace: &str,
    repo_slug: &str,
    ref_kind: &str,
) -> Result<Vec<CodeRef>, String> {
    validate_kind(ref_kind)?;
    let config = require_config(app)?;
    let linked = {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        code_link::linked_refs(&conn, ticket_id, workspace.trim(), repo_slug, ref_kind).map_err(|e| e.to_string())?
    };
    let client = BitbucketClient::new(&config)?;
    let found = search_with(&client, workspace, repo_slug, ref_kind, &ticket_id.to_string()).await?;
    Ok(found
        .into_iter()
        .filter(|code_ref| !linked.contains(&code_ref.ref_id))
        .filter(|code_ref| parse::mentions_ticket(&parse::searchable_text(code_ref), ticket_id))
        .collect())
}

/// Reads one reference (PR number, branch name or commit hash).
pub(crate) async fn fetch(
    client: &BitbucketClient,
    workspace: &str,
    repo_slug: &str,
    ref_kind: &str,
    ref_id: &str,
) -> Result<CodeRef, String> {
    let repo = format!("/repositories/{}/{}", segment(workspace), segment(repo_slug));
    let (path, parser): (String, fn(&Value, &str) -> Option<CodeRef>) = match ref_kind {
        kind::PULL_REQUEST => {
            let id: i64 = ref_id.trim().parse().map_err(|_| error::NOT_FOUND.to_string())?;
            (format!("{repo}/pullrequests/{id}"), parse::pull_request)
        }
        kind::BRANCH => (format!("{repo}/refs/branches/{}", segment(ref_id)), parse::branch),
        kind::COMMIT => (format!("{repo}/commit/{}", segment(ref_id)), parse::commit),
        _ => return Err(INVALID_KIND.to_string()),
    };
    let value = client.get(&path, &[]).await?;
    parser(&value, repo_slug).ok_or_else(|| error::NOT_FOUND.to_string())
}

async fn search_with(
    client: &BitbucketClient,
    workspace: &str,
    repo_slug: &str,
    ref_kind: &str,
    query: &str,
) -> Result<Vec<CodeRef>, String> {
    let repo = format!("/repositories/{}/{}", segment(workspace), segment(repo_slug));
    let query = query.trim().trim_start_matches('#');
    match ref_kind {
        kind::PULL_REQUEST => {
            let mut params: Vec<(&str, String)> = vec![
                ("pagelen", SEARCH_PAGE_SIZE.to_string()),
                ("sort", "-updated_on".to_string()),
            ];
            params.extend(PR_STATES.iter().map(|state| ("state", state.to_string())));
            if let Some(filter) = pr_filter(query) {
                params.push(("q", filter));
            }
            let page = client.get(&format!("{repo}/pullrequests"), &params).await?;
            Ok(values(&page, repo_slug, parse::pull_request))
        }
        kind::BRANCH => {
            let mut params: Vec<(&str, String)> = vec![
                ("pagelen", SEARCH_PAGE_SIZE.to_string()),
                ("sort", "-target.date".to_string()),
            ];
            if !query.is_empty() {
                params.push(("q", format!(r#"name ~ "{}""#, parse::query_literal(query))));
            }
            let page = client.get(&format!("{repo}/refs/branches"), &params).await?;
            Ok(values(&page, repo_slug, parse::branch))
        }
        kind::COMMIT => search_commits(client, &repo, repo_slug, query).await,
        _ => Err(INVALID_KIND.to_string()),
    }
}

/// Recent commits filtered by message, author or hash prefix. A hash that is not among the recent
/// ones is looked up directly, so any commit can be linked by pasting its hash.
async fn search_commits(client: &BitbucketClient, repo: &str, repo_slug: &str, query: &str) -> Result<Vec<CodeRef>, String> {
    let page = client.get(&format!("{repo}/commits"), &[("pagelen", COMMIT_SCAN_SIZE.to_string())]).await?;
    let needle = query.to_lowercase();
    let mut found: Vec<CodeRef> = values(&page, repo_slug, parse::commit)
        .into_iter()
        .filter(|commit| {
            needle.is_empty()
                || commit.ref_id.starts_with(&needle)
                || commit.detail.to_lowercase().contains(&needle)
                || commit.author.to_lowercase().contains(&needle)
        })
        .take(SEARCH_PAGE_SIZE)
        .collect();
    if found.is_empty() && looks_like_hash(query) {
        match client.get(&format!("{repo}/commit/{}", segment(query)), &[]).await {
            Ok(value) => found.extend(parse::commit(&value, repo_slug)),
            Err(code) if code == error::NOT_FOUND => {}
            Err(code) => return Err(code),
        }
    }
    Ok(found)
}

fn values(page: &Value, repo_slug: &str, parser: fn(&Value, &str) -> Option<CodeRef>) -> Vec<CodeRef> {
    page.get("values")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(|item| parser(item, repo_slug)).collect())
        .unwrap_or_default()
}

/// Bitbucket `q` filter for a PR search (`None` for an empty query).
fn pr_filter(query: &str) -> Option<String> {
    if query.is_empty() {
        return None;
    }
    let literal = parse::query_literal(query);
    let text = format!(r#"title ~ "{literal}" OR source.branch.name ~ "{literal}""#);
    Some(match query.parse::<i64>() {
        Ok(id) => format!("id = {id} OR {text}"),
        Err(_) => text,
    })
}

/// 7 to 40 hexadecimal characters.
fn looks_like_hash(query: &str) -> bool {
    (7..=40).contains(&query.len()) && query.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_pr_filters() {
        assert_eq!(pr_filter(""), None);
        assert_eq!(pr_filter("login"), Some(r#"title ~ "login" OR source.branch.name ~ "login""#.to_string()));
        assert_eq!(pr_filter("42"), Some(r#"id = 42 OR title ~ "42" OR source.branch.name ~ "42""#.to_string()));
    }

    #[test]
    fn recognises_commit_hashes() {
        assert!(looks_like_hash("3bbfe01"));
        assert!(looks_like_hash("3bbfe01536cfca5ea57e2"));
        assert!(!looks_like_hash("3bbfe0"));
        assert!(!looks_like_hash("12345-login"));
    }

    #[test]
    fn rejects_unknown_kinds() {
        assert!(validate_kind("pr").is_ok());
        assert!(validate_kind("branch").is_ok());
        assert!(validate_kind("commit").is_ok());
        assert_eq!(validate_kind("tag").err().as_deref(), Some(INVALID_KIND));
    }
}
