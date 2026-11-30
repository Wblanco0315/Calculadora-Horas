//! Bitbucket Cloud connection settings and API DTOs.

use serde::{Deserialize, Serialize};

/// Bitbucket Cloud credentials: Atlassian account email + API token. They are not tied to a
/// workspace: every feature picks one of the workspaces the account can access.
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BitbucketConfig {
    pub email: String,
    pub token: String,
}

impl BitbucketConfig {
    pub(crate) fn is_complete(&self) -> bool {
        !self.email.trim().is_empty() && !self.token.trim().is_empty()
    }
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BitbucketConnectionTest {
    pub display_name: String,
    pub workspace_count: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BitbucketWorkspace {
    pub slug: String,
    pub name: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BitbucketRepository {
    pub slug: String,
    pub name: String,
    pub full_name: String,
}

/// A pull request as read from the Bitbucket API.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequest {
    pub id: i64,
    pub repo_slug: String,
    pub title: String,
    /// `OPEN`, `MERGED`, `DECLINED` or `SUPERSEDED`.
    pub state: String,
    pub author: String,
    pub source_branch: String,
    pub destination_branch: String,
    pub url: String,
    pub updated_at: String,
}
