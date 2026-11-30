//! Bitbucket Cloud settings, connection test, workspaces and repositories. Searching and reading
//! pull requests, branches and commits lives in `service::code_ref`.
//!
//! Credentials are account-wide (email + API token); every call that needs a workspace receives
//! it from the caller. SQLite is read first and the connection dropped before any HTTP call.
//! Errors are the stable codes of `bitbucket::client::error`.

use serde_json::Value;
use tauri::AppHandle;

use crate::bitbucket::client::{error, segment, BitbucketClient};
use crate::bitbucket::parse;
use crate::model::bitbucket::{BitbucketConfig, BitbucketConnectionTest, BitbucketRepository, BitbucketWorkspace};
use crate::repository::connection::open_connection;
use crate::repository::bitbucket_config;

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

/// Workspaces from `/user/workspaces` (`workspace_access` items). The older `/workspaces` and
/// `/user/permissions/workspaces` endpoints were removed by Atlassian and now answer 404.
/// The items only carry the slug, which is also used as the name.
async fn list_workspaces(client: &BitbucketClient) -> Result<Vec<BitbucketWorkspace>, String> {
    let items = client.get_all("/user/workspaces", &[("pagelen", "100".to_string())]).await?;
    let mut workspaces: Vec<BitbucketWorkspace> = items.iter().filter_map(parse::workspace).collect();
    workspaces.sort_by_key(|ws| ws.name.to_lowercase());
    workspaces.dedup_by(|a, b| a.slug == b.slug);
    Ok(workspaces)
}
