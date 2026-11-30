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

/// What a link can point to.
pub(crate) mod kind {
    pub(crate) const PULL_REQUEST: &str = "pr";
    pub(crate) const BRANCH: &str = "branch";
    pub(crate) const COMMIT: &str = "commit";
    pub(crate) const ALL: [&str; 3] = [PULL_REQUEST, BRANCH, COMMIT];
}

/// A pull request, branch or commit as read from the Bitbucket API.
///
/// - `pr`: `ref_id` is the PR number, `state` is `OPEN` / `MERGED` / `DECLINED` / `SUPERSEDED`,
///   `source_branch` and `destination_branch` are set.
/// - `branch`: `ref_id` is the branch name, `detail` is the summary of its last commit.
/// - `commit`: `ref_id` is the full hash, `title` is the first line of the message.
#[derive(Debug, Serialize, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodeRef {
    pub kind: String,
    pub ref_id: String,
    pub repo_slug: String,
    pub title: String,
    pub detail: String,
    pub state: String,
    pub author: String,
    pub source_branch: String,
    pub destination_branch: String,
    pub url: String,
    pub date: String,
}
