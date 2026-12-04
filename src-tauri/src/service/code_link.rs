//! Ticket ↔ code links (pull requests, branches, commits): listing per ticket or per package
//! (sub-tree), linking with the data read from Bitbucket, unlinking and refreshing the cache.

use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use tauri::AppHandle;

use crate::bitbucket::client::{error as bitbucket_error, BitbucketClient};
use crate::model::bitbucket::{kind, CodeRef};
use crate::model::code_link::{CodeLink, CodeLinkInput, CodeLinkUpdate};
use crate::repository::connection::open_connection;
use crate::repository::code_link::LinkMeta;
use crate::repository::{code_link, work_node};
use crate::service::bitbucket::require_config;
use crate::service::code_ref;
use crate::service::work_node::error as work_error;

/// State stored for a branch that Bitbucket no longer has.
pub(crate) const DELETED_STATE: &str = "DELETED";

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Every link, for the overview of references and the tickets linked to each one.
pub(crate) fn all_links(app: &AppHandle) -> Result<Vec<CodeLink>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link::find_all(&conn).map_err(|e| e.to_string())
}

pub(crate) fn ticket_links(app: &AppHandle, ticket_id: i64) -> Result<Vec<CodeLink>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link::find_by_ticket(&conn, ticket_id).map_err(|e| e.to_string())
}

pub(crate) fn work_node_links(app: &AppHandle, work_node_id: &str, include_descendants: bool) -> Result<Vec<CodeLink>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let ids = if include_descendants {
        subtree_ids(&conn, work_node_id)?
    } else {
        vec![work_node_id.to_string()]
    };
    code_link::find_by_nodes(&conn, &ids).map_err(|e| e.to_string())
}

/// Reads the reference from Bitbucket and stores (or refreshes) the link.
pub(crate) async fn link(app: &AppHandle, input: CodeLinkInput) -> Result<CodeLink, String> {
    code_ref::validate_kind(&input.kind)?;
    let config = require_config(app)?;
    {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        validate_work_node(&conn, input.work_node_id.as_deref())?;
    }

    let client = BitbucketClient::new(&config)?;
    let workspace = input.workspace.trim();
    let reference = code_ref::fetch(&client, workspace, &input.repo_slug, &input.kind, &input.ref_id).await?;

    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let meta = LinkMeta {
        ticket_subject: non_empty(input.ticket_subject.as_deref()),
        ticket_project: non_empty(input.ticket_project.as_deref()),
        work_node_id: input.work_node_id.as_deref(),
    };
    let id = code_link::upsert(&conn, input.ticket_id, workspace, &meta, &reference, now_millis())
        .map_err(|e| e.to_string())?;
    code_link::find_by_ids(&conn, &[id])
        .map_err(|e| e.to_string())?
        .pop()
        .ok_or_else(|| work_error::NOT_FOUND.to_string())
}

/// Changes the ticket, code reference, or package of an existing link.
/// Fetches from Bitbucket only when the reference itself changed.
pub(crate) async fn update(app: &AppHandle, update: CodeLinkUpdate) -> Result<CodeLink, String> {
    code_ref::validate_kind(&update.kind)?;
    let existing = {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        validate_work_node(&conn, update.work_node_id.as_deref())?;
        code_link::find_by_ids(&conn, &[update.id])
            .map_err(|e| e.to_string())?
            .pop()
            .ok_or_else(|| work_error::NOT_FOUND.to_string())?
    };

    let workspace = update.workspace.trim();
    let repo_slug = update.repo_slug.trim();
    let ref_id = update.ref_id.trim();
    let ref_changed = existing.workspace != workspace
        || existing.repo_slug != repo_slug
        || existing.kind != update.kind
        || existing.ref_id != ref_id;

    let fetched = if ref_changed {
        let config = require_config(app)?;
        let client = BitbucketClient::new(&config)?;
        Some(code_ref::fetch(&client, workspace, repo_slug, &update.kind, ref_id).await?)
    } else {
        None
    };

    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let meta = LinkMeta {
        ticket_subject: non_empty(update.ticket_subject.as_deref()),
        ticket_project: non_empty(update.ticket_project.as_deref()),
        work_node_id: update.work_node_id.as_deref(),
    };
    let changed = match fetched.as_ref() {
        Some(reference) => code_link::update_link_ref(
            &conn,
            update.id,
            update.ticket_id,
            workspace,
            &meta,
            reference,
            now_millis(),
        ),
        None => code_link::update_link(&conn, update.id, update.ticket_id, &meta),
    }
    .map_err(|e| e.to_string())?;

    if changed == 0 {
        return Err(work_error::NOT_FOUND.to_string());
    }
    code_link::find_by_ids(&conn, &[update.id])
        .map_err(|e| e.to_string())?
        .pop()
        .ok_or_else(|| work_error::NOT_FOUND.to_string())
}

/// Stores the ticket subject and OpenProject project on every link of the ticket (used to fill
/// links created before the project was cached).
pub(crate) fn set_ticket_info(app: &AppHandle, ticket_id: i64, subject: Option<String>, project: Option<String>) -> Result<(), String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link::set_ticket_info(&conn, ticket_id, non_empty(subject.as_deref()), non_empty(project.as_deref()))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|s| !s.is_empty())
}

/// The package, when given, must exist.
fn validate_work_node(conn: &Connection, work_node_id: Option<&str>) -> Result<(), String> {
    if let Some(node_id) = work_node_id {
        if !work_node::exists(conn, node_id).map_err(|e| e.to_string())? {
            return Err(work_error::NOT_FOUND.to_string());
        }
    }
    Ok(())
}

pub(crate) fn unlink(app: &AppHandle, id: i64) -> Result<(), String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link::delete(&conn, id).map_err(|e| e.to_string())?;
    Ok(())
}

/// What a refresh learned about one reference.
enum Refreshed {
    Found(String, CodeRef),
    /// A branch that no longer exists: (workspace, repo, ref).
    BranchDeleted(String, String, String),
}

/// Re-reads each distinct pull request and branch behind `ids` (commits never change) and returns
/// the refreshed links. A deleted branch is marked `DELETED`; a missing PR keeps its cache; any
/// other Bitbucket error aborts the refresh.
pub(crate) async fn refresh(app: &AppHandle, ids: Vec<i64>) -> Result<Vec<CodeLink>, String> {
    let links = {
        let conn = open_connection(app).map_err(|e| e.to_string())?;
        code_link::find_by_ids(&conn, &ids).map_err(|e| e.to_string())?
    };
    let refreshable: Vec<&CodeLink> = links.iter().filter(|link| link.kind != kind::COMMIT).collect();
    if refreshable.is_empty() {
        return Ok(links);
    }
    let config = require_config(app)?;
    let client = BitbucketClient::new(&config)?;

    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for link in refreshable {
        let key = (link.workspace.clone(), link.repo_slug.clone(), link.kind.clone(), link.ref_id.clone());
        if !seen.insert(key) {
            continue;
        }
        match code_ref::fetch(&client, &link.workspace, &link.repo_slug, &link.kind, &link.ref_id).await {
            Ok(reference) => results.push(Refreshed::Found(link.workspace.clone(), reference)),
            Err(code) if code == bitbucket_error::NOT_FOUND && link.kind == kind::BRANCH => results.push(
                Refreshed::BranchDeleted(link.workspace.clone(), link.repo_slug.clone(), link.ref_id.clone()),
            ),
            Err(code) if code == bitbucket_error::NOT_FOUND => continue,
            Err(code) => return Err(code),
        }
    }

    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let synced_at = now_millis();
    for result in &results {
        match result {
            Refreshed::Found(workspace, reference) => code_link::update_cache(&conn, workspace, reference, synced_at),
            Refreshed::BranchDeleted(workspace, repo, ref_id) => {
                code_link::set_state(&conn, workspace, repo, kind::BRANCH, ref_id, DELETED_STATE, synced_at)
            }
        }
        .map_err(|e| e.to_string())?;
    }
    code_link::find_by_ids(&conn, &ids).map_err(|e| e.to_string())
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

    fn upsert_test(
        conn: &Connection,
        ticket_id: i64,
        subject: Option<&str>,
        node: Option<&str>,
        code_ref: &CodeRef,
        synced_at: i64,
    ) -> rusqlite::Result<i64> {
        let meta = LinkMeta { ticket_subject: subject, work_node_id: node, ..LinkMeta::default() };
        code_link::upsert(conn, ticket_id, "ws", &meta, code_ref, synced_at)
    }

    fn reference(ref_kind: &str, ref_id: &str, state: &str) -> CodeRef {
        CodeRef {
            kind: ref_kind.into(),
            ref_id: ref_id.into(),
            repo_slug: "api".into(),
            title: format!("{ref_kind} {ref_id}"),
            state: state.into(),
            author: "Ana".into(),
            url: format!("https://bitbucket.org/ws/api/{ref_id}"),
            date: "2026-11-30".into(),
            ..CodeRef::default()
        }
    }

    #[test]
    fn lists_links_by_ticket_and_subtree_with_prs_first() {
        let conn = setup();
        upsert_test(&conn, 100, Some("Login"), Some("child"), &reference("commit", "abc1234", ""), 1).unwrap();
        upsert_test(&conn, 100, None, Some("grandchild"), &reference("pr", "1", "OPEN"), 1).unwrap();
        upsert_test(&conn, 100, None, None, &reference("branch", "feature/100-x", ""), 1).unwrap();
        upsert_test(&conn, 200, None, Some("other"), &reference("pr", "3", "OPEN"), 1).unwrap();

        let kinds: Vec<String> = code_link::find_by_ticket(&conn, 100).unwrap().into_iter().map(|l| l.kind).collect();
        assert_eq!(kinds, vec!["pr", "branch", "commit"]);
        let subtree = subtree_ids(&conn, "root").unwrap();
        assert_eq!(subtree.len(), 3);
        assert_eq!(code_link::find_by_nodes(&conn, &subtree).unwrap().len(), 2);
    }

    #[test]
    fn lists_every_link_grouped_by_reference() {
        let conn = setup();
        let mut newer = reference("pr", "2", "OPEN");
        newer.date = "2026-12-01".into();
        upsert_test(&conn, 300, None, None, &reference("pr", "1", "OPEN"), 1).unwrap();
        upsert_test(&conn, 100, None, None, &newer, 1).unwrap();
        upsert_test(&conn, 200, None, None, &reference("pr", "1", "OPEN"), 1).unwrap();
        let rows: Vec<(String, i64)> =
            code_link::find_all(&conn).unwrap().into_iter().map(|l| (l.ref_id, l.ticket_id)).collect();
        assert_eq!(rows, vec![("2".into(), 100), ("1".into(), 200), ("1".into(), 300)]);
    }

    #[test]
    fn the_same_ref_id_can_be_linked_as_different_kinds() {
        let conn = setup();
        let pr = upsert_test(&conn, 100, None, None, &reference("pr", "42", "OPEN"), 1).unwrap();
        let commit = upsert_test(&conn, 100, None, None, &reference("commit", "42", ""), 1).unwrap();
        assert_ne!(pr, commit);
        assert_eq!(code_link::linked_refs(&conn, 100, "ws", "api", "pr").unwrap(), vec!["42".to_string()]);
    }

    #[test]
    fn relinking_updates_the_cache_and_keeps_subject_and_package() {
        let conn = setup();
        let first = upsert_test(&conn, 100, Some("Login"), Some("child"), &reference("pr", "1", "OPEN"), 1).unwrap();
        let second = upsert_test(&conn, 100, None, None, &reference("pr", "1", "MERGED"), 2).unwrap();
        assert_eq!(first, second);
        let link = code_link::find_by_ids(&conn, &[first]).unwrap().pop().unwrap();
        assert_eq!(link.state, "MERGED");
        assert_eq!(link.ticket_subject.as_deref(), Some("Login"));
        assert_eq!(link.work_node_id.as_deref(), Some("child"));
    }

    #[test]
    fn marks_deleted_branches_and_keeps_links_of_deleted_packages() {
        let conn = setup();
        let id = upsert_test(&conn, 100, None, Some("grandchild"), &reference("branch", "feature/x", ""), 1).unwrap();
        code_link::set_state(&conn, "ws", "api", "branch", "feature/x", DELETED_STATE, 5).unwrap();
        conn.execute("DELETE FROM work_node WHERE id = 'root'", []).unwrap();
        let link = code_link::find_by_ids(&conn, &[id]).unwrap().pop().unwrap();
        assert_eq!(link.state, DELETED_STATE);
        assert_eq!(link.synced_at, 5);
        assert_eq!(link.work_node_id, None);
    }

    #[test]
    fn edits_link_metadata_and_reference() {
        let conn = setup();
        let id = upsert_test(&conn, 100, None, Some("child"), &reference("pr", "1", "OPEN"), 1).unwrap();
        upsert_test(&conn, 100, None, None, &reference("branch", "feature/x", ""), 1).unwrap();

        let cleared = LinkMeta::default();
        assert_eq!(code_link::update_link(&conn, id, 100, &cleared).unwrap(), 1);
        code_link::set_ticket_info(&conn, 100, Some("Login"), Some("Banco X")).unwrap();
        let links = code_link::find_by_ticket(&conn, 100).unwrap();
        let pr = links.iter().find(|l| l.id == id).unwrap();
        assert_eq!(pr.work_node_id, None);
        assert!(links.iter().all(|l| l.ticket_project.as_deref() == Some("Banco X")));

        let moved_meta = LinkMeta {
            ticket_subject: Some("Signup"),
            ticket_project: Some("Banco Y"),
            work_node_id: Some("grandchild"),
        };
        assert_eq!(
            code_link::update_link_ref(&conn, id, 200, "ws", &moved_meta, &reference("commit", "deadbeef", ""), 9).unwrap(),
            1
        );
        let updated = code_link::find_by_ids(&conn, &[id]).unwrap().pop().unwrap();
        assert_eq!(updated.ticket_id, 200);
        assert_eq!(updated.kind, "commit");
        assert_eq!(updated.ref_id, "deadbeef");
        assert_eq!(updated.work_node_id.as_deref(), Some("grandchild"));
        assert_eq!(updated.synced_at, 9);
    }

    #[test]
    fn drops_the_link_types_of_earlier_builds() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
            CREATE TABLE work_node (id TEXT PRIMARY KEY);
            CREATE TABLE code_link_type (id TEXT PRIMARY KEY, name TEXT NOT NULL);
            CREATE TABLE code_link (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ticket_id INTEGER NOT NULL,
                work_node_id TEXT REFERENCES work_node(id) ON DELETE SET NULL,
                UNIQUE (ticket_id, work_node_id)
            );
            ALTER TABLE code_link ADD COLUMN link_type_id TEXT REFERENCES code_link_type(id) ON DELETE SET NULL;
            ALTER TABLE code_link ADD COLUMN ticket_project TEXT;
            INSERT INTO code_link_type (id, name) VALUES ('hotfix', 'Hotfix');
            INSERT INTO code_link (ticket_id, link_type_id, ticket_project) VALUES (100, 'hotfix', 'Banco X');",
        )
        .unwrap();
        migration::drop_link_types(&conn).unwrap();
        let has_table: bool = conn
            .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'code_link_type')", [], |r| r.get(0))
            .unwrap();
        assert!(!has_table);
        let has_column: bool = conn
            .query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('code_link') WHERE name = 'link_type_id')", [], |r| r.get(0))
            .unwrap();
        assert!(!has_column);
        let project: String = conn.query_row("SELECT ticket_project FROM code_link WHERE ticket_id = 100", [], |r| r.get(0)).unwrap();
        assert_eq!(project, "Banco X");
        // The unique constraint survives the rebuild.
        assert!(conn.execute("INSERT INTO code_link (ticket_id, work_node_id) VALUES (100, NULL)", []).is_ok());
        conn.execute("INSERT INTO work_node (id) VALUES ('n')", []).unwrap();
        conn.execute("INSERT INTO code_link (ticket_id, work_node_id) VALUES (100, 'n')", []).unwrap();
        assert!(conn.execute("INSERT INTO code_link (ticket_id, work_node_id) VALUES (100, 'n')", []).is_err());
        // Running it again on a clean database does nothing.
        migration::drop_link_types(&conn).unwrap();
    }

    #[test]
    fn migrates_pr_links_from_the_first_version() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE pr_link (
                id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, ticket_subject TEXT,
                workspace TEXT NOT NULL, repo_slug TEXT NOT NULL, pr_id INTEGER NOT NULL, work_node_id TEXT,
                title TEXT NOT NULL, state TEXT NOT NULL, author TEXT NOT NULL DEFAULT '',
                source_branch TEXT NOT NULL DEFAULT '', destination_branch TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL, pr_updated_at TEXT NOT NULL DEFAULT '', synced_at INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL);
             INSERT INTO pr_link (ticket_id, workspace, repo_slug, pr_id, title, state, url, created_at)
             VALUES (100, 'ws', 'api', 42, 'Login', 'OPEN', 'https://x', '1');",
        )
        .unwrap();
        migration::init_tables(&conn).unwrap();
        let links = code_link::find_by_ticket(&conn, 100).unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!((links[0].kind.as_str(), links[0].ref_id.as_str()), ("pr", "42"));
        let pr_link_left: bool = conn
            .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'pr_link')", [], |r| r.get(0))
            .unwrap();
        assert!(!pr_link_left);
    }
}
