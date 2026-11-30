//! Bitbucket Cloud settings, connection test, repositories and pull request search.

use tauri::AppHandle;

use crate::model::bitbucket::{
    BitbucketConfig, BitbucketConnectionTest, BitbucketRepository, BitbucketWorkspace, PullRequest,
};
use crate::service::bitbucket;

#[tauri::command]
pub(crate) fn get_bitbucket_config(app: AppHandle) -> Result<Option<BitbucketConfig>, String> {
    bitbucket::get_config(&app)
}

#[tauri::command]
pub(crate) fn save_bitbucket_config(app: AppHandle, config: BitbucketConfig) -> Result<(), String> {
    bitbucket::save_config(&app, &config)
}

/// Tests the given credentials without saving them.
#[tauri::command]
pub(crate) async fn test_bitbucket_connection(config: BitbucketConfig) -> Result<BitbucketConnectionTest, String> {
    bitbucket::test_connection(&config).await
}

/// Workspaces the saved account can access.
#[tauri::command]
pub(crate) async fn get_bitbucket_workspaces(app: AppHandle) -> Result<Vec<BitbucketWorkspace>, String> {
    bitbucket::workspaces(&app).await
}

#[tauri::command]
pub(crate) async fn get_bitbucket_repositories(
    app: AppHandle,
    workspace: String,
) -> Result<Vec<BitbucketRepository>, String> {
    bitbucket::repositories(&app, &workspace).await
}

#[tauri::command]
pub(crate) async fn search_pull_requests(
    app: AppHandle,
    workspace: String,
    repo_slug: String,
    query: String,
) -> Result<Vec<PullRequest>, String> {
    bitbucket::search_pull_requests(&app, &workspace, &repo_slug, &query).await
}

#[tauri::command]
pub(crate) async fn get_pr_link_suggestions(
    app: AppHandle,
    ticket_id: i64,
    workspace: String,
    repo_slug: String,
) -> Result<Vec<PullRequest>, String> {
    bitbucket::suggestions(&app, ticket_id, &workspace, &repo_slug).await
}
