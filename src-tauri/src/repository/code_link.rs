//! `code_link` table access: ticket ↔ pull request / branch / commit links with cached data.

use rusqlite::{params, params_from_iter, Connection, Result, Row};

use crate::model::bitbucket::CodeRef;
use crate::model::code_link::CodeLink;
use crate::repository::connection::chrono_now;

const COLUMNS: &str = "id, kind, ticket_id, ticket_subject, workspace, repo_slug, ref_id, work_node_id, title,
     detail, state, author, source_branch, destination_branch, url, ref_date, synced_at, created_at,
     ticket_project";

/// Ticket and organisation data stored with a link (everything that does not come from Bitbucket).
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct LinkMeta<'a> {
    pub ticket_subject: Option<&'a str>,
    pub ticket_project: Option<&'a str>,
    pub work_node_id: Option<&'a str>,
}

fn map_row(row: &Row) -> Result<CodeLink> {
    Ok(CodeLink {
        id: row.get(0)?,
        kind: row.get(1)?,
        ticket_id: row.get(2)?,
        ticket_subject: row.get(3)?,
        workspace: row.get(4)?,
        repo_slug: row.get(5)?,
        ref_id: row.get(6)?,
        work_node_id: row.get(7)?,
        title: row.get(8)?,
        detail: row.get(9)?,
        state: row.get(10)?,
        author: row.get(11)?,
        source_branch: row.get(12)?,
        destination_branch: row.get(13)?,
        url: row.get(14)?,
        ref_date: row.get(15)?,
        synced_at: row.get(16)?,
        created_at: row.get(17)?,
        ticket_project: row.get(18)?,
    })
}

/// Pull requests first, then branches, then commits; newest links first inside each kind.
const ORDER: &str = "CASE kind WHEN 'pr' THEN 0 WHEN 'branch' THEN 1 ELSE 2 END, created_at DESC, id DESC";

/// Every link, grouped by reference (workspace, repository, kind, ref) and newest reference first.
pub(crate) fn find_all(conn: &Connection) -> Result<Vec<CodeLink>> {
    let sql = format!(
        "SELECT {COLUMNS} FROM code_link
         ORDER BY ref_date DESC, workspace, repo_slug, kind, ref_id, ticket_id"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_row)?;
    rows.collect()
}

pub(crate) fn find_by_ticket(conn: &Connection, ticket_id: i64) -> Result<Vec<CodeLink>> {
    let sql = format!("SELECT {COLUMNS} FROM code_link WHERE ticket_id = ?1 ORDER BY {ORDER}");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![ticket_id], map_row)?;
    rows.collect()
}

/// Links whose package is one of `node_ids`.
pub(crate) fn find_by_nodes(conn: &Connection, node_ids: &[String]) -> Result<Vec<CodeLink>> {
    if node_ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; node_ids.len()].join(", ");
    let sql = format!("SELECT {COLUMNS} FROM code_link WHERE work_node_id IN ({placeholders}) ORDER BY ticket_id, {ORDER}");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(node_ids.iter()), map_row)?;
    rows.collect()
}

pub(crate) fn find_by_ids(conn: &Connection, ids: &[i64]) -> Result<Vec<CodeLink>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = vec!["?"; ids.len()].join(", ");
    let sql = format!("SELECT {COLUMNS} FROM code_link WHERE id IN ({placeholders}) ORDER BY {ORDER}");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(ids.iter()), map_row)?;
    rows.collect()
}

/// References of one kind already linked to a ticket in one repository.
pub(crate) fn linked_refs(
    conn: &Connection,
    ticket_id: i64,
    workspace: &str,
    repo_slug: &str,
    kind: &str,
) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT ref_id FROM code_link WHERE ticket_id = ?1 AND workspace = ?2 AND repo_slug = ?3 AND kind = ?4",
    )?;
    let rows = stmt.query_map(params![ticket_id, workspace, repo_slug, kind], |row| row.get(0))?;
    rows.collect()
}

/// Creates the link, or refreshes its cached data (and the given ticket data, package and type)
/// when it already exists. Returns the link id.
pub(crate) fn upsert(
    conn: &Connection,
    ticket_id: i64,
    workspace: &str,
    meta: &LinkMeta,
    code_ref: &CodeRef,
    synced_at: i64,
) -> Result<i64> {
    conn.query_row(
        "INSERT INTO code_link (
            kind, ticket_id, ticket_subject, workspace, repo_slug, ref_id, work_node_id, title, detail,
            state, author, source_branch, destination_branch, url, ref_date, synced_at, created_at,
            ticket_project
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
         ON CONFLICT(ticket_id, workspace, repo_slug, kind, ref_id) DO UPDATE SET
            ticket_subject = COALESCE(excluded.ticket_subject, code_link.ticket_subject),
            ticket_project = COALESCE(excluded.ticket_project, code_link.ticket_project),
            work_node_id = COALESCE(excluded.work_node_id, code_link.work_node_id),
            title = excluded.title,
            detail = excluded.detail,
            state = excluded.state,
            author = excluded.author,
            source_branch = excluded.source_branch,
            destination_branch = excluded.destination_branch,
            url = excluded.url,
            ref_date = excluded.ref_date,
            synced_at = excluded.synced_at
         RETURNING id",
        params![
            code_ref.kind,
            ticket_id,
            meta.ticket_subject,
            workspace,
            code_ref.repo_slug,
            code_ref.ref_id,
            meta.work_node_id,
            code_ref.title,
            code_ref.detail,
            code_ref.state,
            code_ref.author,
            code_ref.source_branch,
            code_ref.destination_branch,
            code_ref.url,
            code_ref.date,
            synced_at,
            chrono_now(),
            meta.ticket_project,
        ],
        |row| row.get(0),
    )
}

/// Changes the ticket and package of a link without touching its cached reference.
pub(crate) fn update_link(
    conn: &Connection,
    id: i64,
    ticket_id: i64,
    meta: &LinkMeta,
) -> Result<usize> {
    conn.execute(
        "UPDATE code_link
         SET ticket_id = ?2, ticket_subject = ?3, ticket_project = ?4, work_node_id = ?5
         WHERE id = ?1",
        params![id, ticket_id, meta.ticket_subject, meta.ticket_project, meta.work_node_id],
    )
}

/// Changes the ticket, package, and Bitbucket reference of an existing link.
pub(crate) fn update_link_ref(
    conn: &Connection,
    id: i64,
    ticket_id: i64,
    workspace: &str,
    meta: &LinkMeta,
    code_ref: &CodeRef,
    synced_at: i64,
) -> Result<usize> {
    conn.execute(
        "UPDATE code_link
         SET kind = ?2, ticket_id = ?3, ticket_subject = ?4, ticket_project = ?5,
             workspace = ?6, repo_slug = ?7, ref_id = ?8, work_node_id = ?9,
             title = ?10, detail = ?11, state = ?12, author = ?13,
             source_branch = ?14, destination_branch = ?15, url = ?16,
             ref_date = ?17, synced_at = ?18
         WHERE id = ?1",
        params![
            id,
            code_ref.kind,
            ticket_id,
            meta.ticket_subject,
            meta.ticket_project,
            workspace,
            code_ref.repo_slug,
            code_ref.ref_id,
            meta.work_node_id,
            code_ref.title,
            code_ref.detail,
            code_ref.state,
            code_ref.author,
            code_ref.source_branch,
            code_ref.destination_branch,
            code_ref.url,
            code_ref.date,
            synced_at,
        ],
    )
}

/// Fills the ticket subject and project of every link of a ticket (values that are `None` are kept).
pub(crate) fn set_ticket_info(conn: &Connection, ticket_id: i64, subject: Option<&str>, project: Option<&str>) -> Result<usize> {
    conn.execute(
        "UPDATE code_link SET ticket_subject = COALESCE(?2, ticket_subject), ticket_project = COALESCE(?3, ticket_project)
         WHERE ticket_id = ?1",
        params![ticket_id, subject, project],
    )
}

/// Updates the cached data of every link to that reference.
pub(crate) fn update_cache(conn: &Connection, workspace: &str, code_ref: &CodeRef, synced_at: i64) -> Result<()> {
    conn.execute(
        "UPDATE code_link SET title = ?1, detail = ?2, state = ?3, author = ?4, source_branch = ?5,
            destination_branch = ?6, url = ?7, ref_date = ?8, synced_at = ?9
         WHERE workspace = ?10 AND repo_slug = ?11 AND kind = ?12 AND ref_id = ?13",
        params![
            code_ref.title,
            code_ref.detail,
            code_ref.state,
            code_ref.author,
            code_ref.source_branch,
            code_ref.destination_branch,
            code_ref.url,
            code_ref.date,
            synced_at,
            workspace,
            code_ref.repo_slug,
            code_ref.kind,
            code_ref.ref_id,
        ],
    )?;
    Ok(())
}

/// Sets the state of every link to a reference without touching the rest of the cache
/// (e.g. `DELETED` for a branch that no longer exists).
pub(crate) fn set_state(
    conn: &Connection,
    workspace: &str,
    repo_slug: &str,
    kind: &str,
    ref_id: &str,
    state: &str,
    synced_at: i64,
) -> Result<()> {
    conn.execute(
        "UPDATE code_link SET state = ?1, synced_at = ?2
         WHERE workspace = ?3 AND repo_slug = ?4 AND kind = ?5 AND ref_id = ?6",
        params![state, synced_at, workspace, repo_slug, kind, ref_id],
    )?;
    Ok(())
}

pub(crate) fn delete(conn: &Connection, id: i64) -> Result<usize> {
    conn.execute("DELETE FROM code_link WHERE id = ?1", params![id])
}
