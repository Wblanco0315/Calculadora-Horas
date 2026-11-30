//! `pr_link` table access: ticket ↔ pull request links with cached PR data.

use rusqlite::{params, params_from_iter, Connection, Result, Row};

use crate::model::bitbucket::PullRequest;
use crate::model::pr_link::PrLink;
use crate::repository::connection::chrono_now;

const COLUMNS: &str = "id, ticket_id, ticket_subject, workspace, repo_slug, pr_id, work_node_id, title, state,
     author, source_branch, destination_branch, url, pr_updated_at, synced_at, created_at";

fn map_row(row: &Row) -> Result<PrLink> {
    Ok(PrLink {
        id: row.get(0)?,
        ticket_id: row.get(1)?,
        ticket_subject: row.get(2)?,
        workspace: row.get(3)?,
        repo_slug: row.get(4)?,
        pr_id: row.get(5)?,
        work_node_id: row.get(6)?,
        title: row.get(7)?,
        state: row.get(8)?,
        author: row.get(9)?,
        source_branch: row.get(10)?,
        destination_branch: row.get(11)?,
        url: row.get(12)?,
        pr_updated_at: row.get(13)?,
        synced_at: row.get(14)?,
        created_at: row.get(15)?,
    })
}

pub(crate) fn find_by_ticket(conn: &Connection, ticket_id: i64) -> Result<Vec<PrLink>> {
    let sql = format!("SELECT {COLUMNS} FROM pr_link WHERE ticket_id = ?1 ORDER BY created_at DESC, id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![ticket_id], map_row)?;
    rows.collect()
}

/// Links whose package is one of `node_ids`.
pub(crate) fn find_by_nodes(conn: &Connection, node_ids: &[String]) -> Result<Vec<PrLink>> {
    if node_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; node_ids.len()].join(", ");
    let sql = format!(
        "SELECT {COLUMNS} FROM pr_link WHERE work_node_id IN ({placeholders})
         ORDER BY ticket_id, created_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(node_ids.iter()), map_row)?;
    rows.collect()
}

pub(crate) fn find_by_ids(conn: &Connection, ids: &[i64]) -> Result<Vec<PrLink>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; ids.len()].join(", ");
    let sql = format!("SELECT {COLUMNS} FROM pr_link WHERE id IN ({placeholders})");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(ids.iter()), map_row)?;
    rows.collect()
}

/// PR ids already linked to a ticket in one repository.
pub(crate) fn linked_pr_ids(conn: &Connection, ticket_id: i64, workspace: &str, repo_slug: &str) -> Result<Vec<i64>> {
    let mut stmt = conn.prepare(
        "SELECT pr_id FROM pr_link WHERE ticket_id = ?1 AND workspace = ?2 AND repo_slug = ?3",
    )?;
    let rows = stmt.query_map(params![ticket_id, workspace, repo_slug], |row| row.get(0))?;
    rows.collect()
}

/// Creates the link, or refreshes its cached data (and package) when it already exists.
/// Returns the link id.
pub(crate) fn upsert(
    conn: &Connection,
    ticket_id: i64,
    ticket_subject: Option<&str>,
    workspace: &str,
    work_node_id: Option<&str>,
    pr: &PullRequest,
    synced_at: i64,
) -> Result<i64> {
    conn.query_row(
        "INSERT INTO pr_link (
            ticket_id, ticket_subject, workspace, repo_slug, pr_id, work_node_id, title, state,
            author, source_branch, destination_branch, url, pr_updated_at, synced_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(ticket_id, workspace, repo_slug, pr_id) DO UPDATE SET
            ticket_subject = COALESCE(excluded.ticket_subject, pr_link.ticket_subject),
            work_node_id = COALESCE(excluded.work_node_id, pr_link.work_node_id),
            title = excluded.title,
            state = excluded.state,
            author = excluded.author,
            source_branch = excluded.source_branch,
            destination_branch = excluded.destination_branch,
            url = excluded.url,
            pr_updated_at = excluded.pr_updated_at,
            synced_at = excluded.synced_at
         RETURNING id",
        params![
            ticket_id,
            ticket_subject,
            workspace,
            pr.repo_slug,
            pr.id,
            work_node_id,
            pr.title,
            pr.state,
            pr.author,
            pr.source_branch,
            pr.destination_branch,
            pr.url,
            pr.updated_at,
            synced_at,
            chrono_now(),
        ],
        |row| row.get(0),
    )
}

/// Updates the cached PR data of every link to that pull request.
pub(crate) fn update_cache(conn: &Connection, workspace: &str, pr: &PullRequest, synced_at: i64) -> Result<()> {
    conn.execute(
        "UPDATE pr_link SET title = ?1, state = ?2, author = ?3, source_branch = ?4,
            destination_branch = ?5, url = ?6, pr_updated_at = ?7, synced_at = ?8
         WHERE workspace = ?9 AND repo_slug = ?10 AND pr_id = ?11",
        params![
            pr.title,
            pr.state,
            pr.author,
            pr.source_branch,
            pr.destination_branch,
            pr.url,
            pr.updated_at,
            synced_at,
            workspace,
            pr.repo_slug,
            pr.id,
        ],
    )?;
    Ok(())
}

pub(crate) fn delete(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM pr_link WHERE id = ?1", params![id])
}
