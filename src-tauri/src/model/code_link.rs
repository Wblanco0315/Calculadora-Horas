//! Links between OpenProject tickets and Bitbucket pull requests, branches and commits, and the
//! user-defined link types.

use serde::{Deserialize, Serialize};

/// A ticket ↔ code link with the Bitbucket data cached at the last sync.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodeLink {
    pub id: i64,
    /// `pr`, `branch` or `commit` (see `model::bitbucket::kind`).
    pub kind: String,
    pub ticket_id: i64,
    pub ticket_subject: Option<String>,
    /// OpenProject project of the ticket, cached when linking (or filled in later).
    pub ticket_project: Option<String>,
    pub workspace: String,
    pub repo_slug: String,
    /// PR number, branch name or commit hash.
    pub ref_id: String,
    pub work_node_id: Option<String>,
    pub title: String,
    pub detail: String,
    /// PR state, `DELETED` for a branch that no longer exists, empty otherwise.
    pub state: String,
    pub author: String,
    pub source_branch: String,
    pub destination_branch: String,
    pub url: String,
    pub ref_date: String,
    /// Unix milliseconds of the last read from Bitbucket.
    pub synced_at: i64,
    pub created_at: String,
}

/// What the frontend sends to create a link.
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodeLinkInput {
    pub kind: String,
    pub ticket_id: i64,
    pub ticket_subject: Option<String>,
    #[serde(default)]
    pub ticket_project: Option<String>,
    pub workspace: String,
    pub repo_slug: String,
    pub ref_id: String,
    pub work_node_id: Option<String>,
}

/// Editable fields of an existing link (ticket, code reference, and package).
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CodeLinkUpdate {
    pub id: i64,
    pub ticket_id: i64,
    pub ticket_subject: Option<String>,
    #[serde(default)]
    pub ticket_project: Option<String>,
    pub workspace: String,
    pub repo_slug: String,
    pub kind: String,
    pub ref_id: String,
    pub work_node_id: Option<String>,
}
