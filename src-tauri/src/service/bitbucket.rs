//! Bitbucket Cloud settings, connection test, workspaces, repositories and pull request search.
//!
//! Credentials are account-wide (email + API token); every call that needs a workspace receives
//! it from the caller. SQLite is read first and the connection dropped before any HTTP call.
//! Errors are the stable codes of `bitbucket::client::error`.

use serde_json::Value;
use tauri::AppHandle;

use crate::bitbucket::client::{error, segment, BitbucketClient};
use crate::bitbucket::parse;
use crate::model::bitbucket::{
    BitbucketConfig, BitbucketConnectionTest, BitbucketRepository, BitbucketWorkspace, PullRequest,
};
use crate::repository::connection::open_connection;
use crate::repository::{bitbucket_config, pr_link};

/// States a PR search includes (Bitbucket only returns `OPEN` unless asked).
const SEARCH_STATES: [&str; 3] = ["OPEN", "MERGED", "DECLINED"];
const SEARCH_PAGE_SIZE: &str = "30";

pub(crate) fn get_config(app: &AppHandle) -> Result<Option<BitbucketConfig>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    bitbucket_config::load(&conn).map_err(|e| e.to_string())
}

pub(crate) fn save_config(app: &AppHandle, config: &BitbucketConfig) -> Result<(), String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    bitbucket_config::save(&conn, config).map_err(|e| e.to_string())
}

/// Saved credentials, or `bitbucket_not_configured` when missing or incomplete.
pub(crate) fn require_config(app: &AppHandle) -> Result<BitbucketConfig, String> {
    get_config(app)?
        .filter(BitbucketConfig::is_complete)
        .ok_or_else(|| error::NOT_CONFIGURED.to_string())
}

/// Checks the given (possibly unsaved) credentials by listing the account's workspaces. The user
/// name is optional because API tokens without the account scope cannot read `/user`.
pub(crate) async fn test_connection(config: &BitbucketConfig) -> Result<BitbucketConnectionTest, String> {
    let client = BitbucketClient::new(config)?;
    let workspaces = list_workspaces(&client).await?;
    let display_name = match client.get("/user", &[]).await {
        Ok(user) => user.get("display_name").and_then(Value::as_str).map(str::to_string),
        Err(_) => None,
    };
    Ok(BitbucketConnectionTest {
        display_name: display_name.unwrap_or_else(|| config.email.trim().to_string()),
        workspace_count: workspaces.len(),
    })
}

/// Workspaces the account can access, sorted by name.
pub(crate) async fn workspaces(app: &AppHandle) -> Result<Vec<BitbucketWorkspace>, String> {
    let config = require_config(app)?;
    let client = BitbucketClient::new(&config)?;
    list_workspaces(&client).await
}

pub(crate) async fn repositories(app: &AppHandle, workspace: &str) -> Result<Vec<BitbucketRepository>, String> {
    let config = require_config(app)?;
    let client = BitbucketClient::new(&config)?;
    let items = client
        .get_all(
            &format!("/repositories/{}", segment(workspace)),
            &[
                ("pagelen", "100".to_string()),
                ("sort", "slug".to_string()),
                ("fields", "next,values.slug,values.name,values.full_name".to_string()),
            ],
        )
        .await?;
    Ok(items.iter().filter_map(parse::repository).collect())
}

/// PRs of one repository, newest first. `query` matches the title or source branch; a number
/// also matches the PR id.
pub(crate) async fn search_pull_requests(
    app: &AppHandle,
    workspace: &str,
    repo_slug: &str,
    query: &str,
) -> Result<Vec<PullRequest>, String> {
    let config = require_config(app)?;
    let client = BitbucketClient::new(&config)?;
    search(&client, workspace, repo_slug, query).await
}

/// PRs of the repository that mention the ticket number in their title or source branch and are
/// not linked to that ticket yet.
pub(crate) async fn suggestions(
    app: &AppHandle,
    ticket_id: i64,
    workspace: &str,
    repo_slug: &str,
) -> Result<Vec<PullRequest>, String> {
    let config = require_config(app)?;
    let linked = {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        pr_link::linked_pr_ids(&conn, ticket_id, workspace.trim(), repo_slug).map_err(|e| e.to_string())?
    };
    let client = BitbucketClient::new(&config)?;
    let found = search(&client, workspace, repo_slug, &ticket_id.to_string()).await?;
    Ok(found
        .into_iter()
        .filter(|pr| !linked.contains(&pr.id))
        .filter(|pr| parse::mentions_ticket(&pr.title, ticket_id) || parse::mentions_ticket(&pr.source_branch, ticket_id))
        .collect())
}

pub(crate) async fn fetch_pull_request(
    client: &BitbucketClient,
    workspace: &str,
    repo_slug: &str,
    pr_id: i64,
) -> Result<PullRequest, String> {
    let value = client
        .get(&format!("/repositories/{}/{}/pullrequests/{pr_id}", segment(workspace), segment(repo_slug)), &[])
        .await?;
    parse::pull_request(&value, repo_slug).ok_or_else(|| error::NOT_FOUND.to_string())
}

/// Uses `/user/permissions/workspaces`; falls back to the older `/workspaces` listing when the
/// first one is not available, and reports the first error if both fail.
async fn list_workspaces(client: &BitbucketClient) -> Result<Vec<BitbucketWorkspace>, String> {
    let query = [("pagelen", "100".to_string())];
    let items = match client.get_all("/user/permissions/workspaces", &query).await {
        Ok(items) => items,
        Err(first) => client.get_all("/workspaces", &query).await.map_err(|_| first)?,
    };
    let mut workspaces: Vec<BitbucketWorkspace> = items.iter().filter_map(parse::workspace).collect();
    workspaces.sort_by_key(|ws| ws.name.to_lowercase());
    workspaces.dedup_by(|a, b| a.slug == b.slug);
    Ok(workspaces)
}

async fn search(client: &BitbucketClient, workspace: &str, repo_slug: &str, query: &str) -> Result<Vec<PullRequest>, String> {
    let mut params: Vec<(&str, String)> = vec![
        ("pagelen", SEARCH_PAGE_SIZE.to_string()),
        ("sort", "-updated_on".to_string()),
    ];
    params.extend(SEARCH_STATES.iter().map(|state| ("state", state.to_string())));
    if let Some(filter) = search_filter(query) {
        params.push(("q", filter));
    }
    let page = client
        .get(&format!("/repositories/{}/{}/pullrequests", segment(workspace), segment(repo_slug)), &params)
        .await?;
    Ok(page
        .get("values")
        .and_then(Value::as_array)
        .map(|values| values.iter().filter_map(|v| parse::pull_request(v, repo_slug)).collect())
        .unwrap_or_default())
}

/// Bitbucket `q` filter for a free-text search (`None` for an empty query).
fn search_filter(query: &str) -> Option<String> {
    let query = query.trim().trim_start_matches('#');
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_search_filters() {
        assert_eq!(search_filter("  "), None);
        assert_eq!(
            search_filter("login"),
            Some(r#"title ~ "login" OR source.branch.name ~ "login""#.to_string())
        );
        assert_eq!(
            search_filter("#42"),
            Some(r#"id = 42 OR title ~ "42" OR source.branch.name ~ "42""#.to_string())
        );
    }
}
