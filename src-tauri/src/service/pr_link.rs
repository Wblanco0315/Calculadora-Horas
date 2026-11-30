//! Ticket ↔ pull request links: listing per ticket or per package (sub-tree), linking with the PR
//! data read from Bitbucket, unlinking and refreshing the cached PR state.

use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use tauri::AppHandle;

use crate::bitbucket::client::{error as bitbucket_error, BitbucketClient};
use crate::model::pr_link::{PrLink, PrLinkInput};
use crate::repository::connection::open_connection;
use crate::repository::{pr_link, work_node};
use crate::service::bitbucket;
use crate::service::work_node::error as work_error;

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn ticket_links(app: &AppHandle, ticket_id: i64) -> Result<Vec<PrLink>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    pr_link::find_by_ticket(&conn, ticket_id).map_err(|e| e.to_string())
}

pub(crate) fn work_node_links(app: &AppHandle, work_node_id: &str, include_descendants: bool) -> Result<Vec<PrLink>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let ids = if include_descendants {
        subtree_ids(&conn, work_node_id)?
    } else {
        vec![work_node_id.to_string()]
    };
    pr_link::find_by_nodes(&conn, &ids).map_err(|e| e.to_string())
}

/// Reads the PR from Bitbucket and stores (or refreshes) the link.
pub(crate) async fn link(app: &AppHandle, input: PrLinkInput) -> Result<PrLink, String> {
    let config = bitbucket::require_config(app)?;
    if let Some(node_id) = input.work_node_id.as_deref() {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        if !work_node::exists(&conn, node_id).map_err(|e| e.to_string())? {
            return Err(work_error::NOT_FOUND.to_string());
        }
    }

    let client = BitbucketClient::new(&config)?;
    let workspace = input.workspace.trim();
    let pr = bitbucket::fetch_pull_request(&client, workspace, &input.repo_slug, input.pr_id).await?;

    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let subject = input.ticket_subject.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let id = pr_link::upsert(
        &conn,
        input.ticket_id,
        subject,
        workspace,
        input.work_node_id.as_deref(),
        &pr,
        now_millis(),
    )
    .map_err(|e| e.to_string())?;
    pr_link::find_by_ids(&conn, &[id])
        .map_err(|e| e.to_string())?
        .pop()
        .ok_or_else(|| work_error::NOT_FOUND.to_string())
}

pub(crate) fn unlink(app: &AppHandle, id: i64) -> Result<(), String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    pr_link::delete(&conn, id).map_err(|e| e.to_string())?;
    Ok(())
}

/// Re-reads each distinct pull request behind `ids` and returns the refreshed links. A PR that no
/// longer exists keeps its cached data; any other Bitbucket error aborts the refresh.
pub(crate) async fn refresh(app: &AppHandle, ids: Vec<i64>) -> Result<Vec<PrLink>, String> {
    let links = {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        pr_link::find_by_ids(&conn, &ids).map_err(|e| e.to_string())?
    };
    if links.is_empty() {
        return Ok(links);
    }
    let config = bitbucket::require_config(app)?;
    let client = BitbucketClient::new(&config)?;

    let mut seen = HashSet::new();
    let mut fetched = Vec::new();
    for link in &links {
        let key = (link.workspace.clone(), link.repo_slug.clone(), link.pr_id);
        if !seen.insert(key) {
            continue;
        }
        match bitbucket::fetch_pull_request(&client, &link.workspace, &link.repo_slug, link.pr_id).await {
            Ok(pr) => fetched.push((link.workspace.clone(), pr)),
            Err(code) if code == bitbucket_error::NOT_FOUND => continue,
            Err(code) => return Err(code),
        }
    }

    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let synced_at = now_millis();
    for (workspace, pr) in &fetched {
        pr_link::update_cache(&conn, workspace, pr, synced_at).map_err(|e| e.to_string())?;
    }
    pr_link::find_by_ids(&conn, &ids).map_err(|e| e.to_string())
}

/// `root` and every package below it.
fn subtree_ids(conn: &Connection, root: &str) -> Result<Vec<String>, String> {
    let rows = work_node::load_work_nodes(conn).map_err(|e| e.to_string())?;
    let mut children: HashMap<&str, Vec<&str>> = HashMap::new();
    for row in &rows {
        if let Some(parent) = row.parent_id.as_deref() {
            children.entry(parent).or_default().push(row.id.as_str());
        }
    }
    let mut result = vec![root.to_string()];
    let mut stack = vec![root];
    let mut visited = HashSet::from([root]);
    while let Some(current) = stack.pop() {
        for child in children.get(current).into_iter().flatten() {
            if visited.insert(child) {
                result.push(child.to_string());
                stack.push(child);
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::bitbucket::PullRequest;
    use crate::repository::migration;

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migration::init_tables(&conn).unwrap();
        for (id, parent) in [("root", None), ("child", Some("root")), ("grandchild", Some("child")), ("other", None)] {
            conn.execute(
                "INSERT INTO work_node (id, parent_id, name, created_at, updated_at) VALUES (?1, ?2, ?1, '0', '0')",
                rusqlite::params![id, parent],
            )
            .unwrap();
        }
        conn
    }

    fn pr(id: i64, state: &str) -> PullRequest {
        PullRequest {
            id,
            repo_slug: "api".into(),
            title: format!("PR {id}"),
            state: state.into(),
            author: "Ana".into(),
            source_branch: "feature/1-x".into(),
            destination_branch: "develop".into(),
            url: format!("https://bitbucket.org/ws/api/pull-requests/{id}"),
            updated_at: "2026-11-30".into(),
        }
    }

    #[test]
    fn lists_links_by_ticket_and_subtree() {
        let conn = setup();
        pr_link::upsert(&conn, 100, Some("Login"), "ws", Some("child"), &pr(1, "OPEN"), 1).unwrap();
        pr_link::upsert(&conn, 100, None, "ws", Some("grandchild"), &pr(2, "OPEN"), 1).unwrap();
        pr_link::upsert(&conn, 200, None, "ws", Some("other"), &pr(3, "OPEN"), 1).unwrap();

        assert_eq!(pr_link::find_by_ticket(&conn, 100).unwrap().len(), 2);
        let subtree = subtree_ids(&conn, "root").unwrap();
        assert_eq!(subtree.len(), 3);
        assert_eq!(pr_link::find_by_nodes(&conn, &subtree).unwrap().len(), 2);
        assert_eq!(pr_link::find_by_nodes(&conn, &["root".to_string()]).unwrap().len(), 0);
    }

    #[test]
    fn relinking_updates_the_cache_and_keeps_subject_and_package() {
        let conn = setup();
        let first = pr_link::upsert(&conn, 100, Some("Login"), "ws", Some("child"), &pr(1, "OPEN"), 1).unwrap();
        let second = pr_link::upsert(&conn, 100, None, "ws", None, &pr(1, "MERGED"), 2).unwrap();
        assert_eq!(first, second);

        let link = pr_link::find_by_ids(&conn, &[first]).unwrap().pop().unwrap();
        assert_eq!(link.state, "MERGED");
        assert_eq!(link.ticket_subject.as_deref(), Some("Login"));
        assert_eq!(link.work_node_id.as_deref(), Some("child"));
        assert_eq!(link.synced_at, 2);
    }

    #[test]
    fn deleting_a_package_keeps_its_links() {
        let conn = setup();
        let id = pr_link::upsert(&conn, 100, None, "ws", Some("grandchild"), &pr(1, "OPEN"), 1).unwrap();
        conn.execute("DELETE FROM work_node WHERE id = 'root'", []).unwrap();
        let link = pr_link::find_by_ids(&conn, &[id]).unwrap().pop().unwrap();
        assert_eq!(link.work_node_id, None);
    }
}
