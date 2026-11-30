//! Links between OpenProject tickets and Bitbucket pull requests.

use serde::{Deserialize, Serialize};

/// A ticket ↔ pull request link with the PR data cached at the last sync.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrLink {
    pub id: i64,
    pub ticket_id: i64,
    pub ticket_subject: Option<String>,
    pub workspace: String,
    pub repo_slug: String,
    pub pr_id: i64,
    pub work_node_id: Option<String>,
    pub title: String,
    pub state: String,
    pub author: String,
    pub source_branch: String,
    pub destination_branch: String,
    pub url: String,
    pub pr_updated_at: String,
    /// Unix milliseconds of the last read from Bitbucket.
    pub synced_at: i64,
    pub created_at: String,
}

/// What the frontend sends to create a link.
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrLinkInput {
    pub ticket_id: i64,
    pub ticket_subject: Option<String>,
    pub workspace: String,
    pub repo_slug: String,
    pub pr_id: i64,
    pub work_node_id: Option<String>,
}
