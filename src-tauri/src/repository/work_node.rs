//! `work_node` and `work_node_tag` table access.

use rusqlite::{params, Connection, Result, Transaction};

use crate::model::work_node::{WorkNodeInput, WorkNodeRow};
use crate::repository::connection::chrono_now;

pub(crate) fn load_work_nodes(conn: &Connection) -> Result<Vec<WorkNodeRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, parent_id, name, description, color, icon, sort_order, archived, created_at, updated_at
         FROM work_node
         ORDER BY parent_id, sort_order, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(WorkNodeRow {
            id: row.get(0)?,
            parent_id: row.get(1)?,
            name: row.get(2)?,
            description: row.get(3)?,
            color: row.get(4)?,
            icon: row.get(5)?,
            sort_order: row.get(6)?,
            archived: row.get::<_, i64>(7)? != 0,
            created_at: row.get(8)?,
            updated_at: row.get(9)?,
        })
    })?;
    rows.collect()
}

/// Every `(node_id, tag_id)` pair.
pub(crate) fn load_work_node_tags(conn: &Connection) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare("SELECT node_id, tag_id FROM work_node_tag")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

pub(crate) fn exists(conn: &Connection, id: &str) -> Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM work_node WHERE id = ?1)", params![id], |row| {
        row.get::<_, i64>(0)
    })
    .map(|found| found != 0)
}

pub(crate) fn find_parent_id(conn: &Connection, id: &str) -> Result<Option<String>> {
    conn.query_row("SELECT parent_id FROM work_node WHERE id = ?1", params![id], |row| row.get(0))
}

/// Ids of the children of `parent_id` (roots when `None`), ordered.
pub(crate) fn load_child_ids(conn: &Connection, parent_id: Option<&str>) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM work_node WHERE parent_id IS ?1 ORDER BY sort_order, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map(params![parent_id], |row| row.get(0))?;
    rows.collect()
}

fn next_sort_order(conn: &Connection, parent_id: Option<&str>) -> Result<i64> {
    conn.query_row(
        "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM work_node WHERE parent_id IS ?1",
        params![parent_id],
        |row| row.get(0),
    )
}

pub(crate) fn insert_work_node(tx: &Transaction, input: &WorkNodeInput) -> Result<()> {
    let now = chrono_now();
    let order = next_sort_order(tx, input.parent_id.as_deref())?;
    tx.execute(
        "INSERT INTO work_node (id, parent_id, name, description, color, icon, sort_order, archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
        params![input.id, input.parent_id, input.name, input.description, input.color, input.icon, order, now],
    )?;
    Ok(())
}

/// Updates the editable fields. The parent is changed only through `move_work_node`.
pub(crate) fn update_work_node(tx: &Transaction, input: &WorkNodeInput) -> Result<usize> {
    tx.execute(
        "UPDATE work_node SET name = ?2, description = ?3, color = ?4, icon = ?5, updated_at = ?6 WHERE id = ?1",
        params![input.id, input.name, input.description, input.color, input.icon, chrono_now()],
    )
}

pub(crate) fn replace_work_node_tags(tx: &Transaction, node_id: &str, tag_ids: &[String]) -> Result<()> {
    tx.execute("DELETE FROM work_node_tag WHERE node_id = ?1", params![node_id])?;
    let mut stmt = tx.prepare("INSERT OR IGNORE INTO work_node_tag (node_id, tag_id) VALUES (?1, ?2)")?;
    for tag_id in tag_ids {
        stmt.execute(params![node_id, tag_id])?;
    }
    Ok(())
}

/// Sets the parent of `id` and rewrites the order of the given siblings (which include `id`).
pub(crate) fn reorder_children(
    tx: &Transaction,
    id: &str,
    parent_id: Option<&str>,
    ordered_ids: &[String],
) -> Result<()> {
    let now = chrono_now();
    tx.execute(
        "UPDATE work_node SET parent_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, parent_id, now],
    )?;
    let mut stmt = tx.prepare("UPDATE work_node SET sort_order = ?2 WHERE id = ?1")?;
    for (index, sibling_id) in ordered_ids.iter().enumerate() {
        stmt.execute(params![sibling_id, index as i64])?;
    }
    Ok(())
}

pub(crate) fn set_archived(conn: &Connection, id: &str, archived: bool) -> Result<usize> {
    conn.execute(
        "UPDATE work_node SET archived = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, archived as i64, chrono_now()],
    )
}

/// Deletes the node; children and tag links go with it (`ON DELETE CASCADE`).
pub(crate) fn delete_work_node(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_node WHERE id = ?1", params![id])
}
