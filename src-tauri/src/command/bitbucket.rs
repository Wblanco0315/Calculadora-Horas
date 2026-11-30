//! Bitbucket Cloud settings, connection test, workspaces and repositories.

use tauri::AppHandle;

use crate::model::bitbucket::{BitbucketConfig, BitbucketConnectionTest, BitbucketRepository, BitbucketWorkspace};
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
