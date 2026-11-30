//! `code_link_type` table access: user-defined link types.

use rusqlite::{params, Connection, Result};

use crate::model::code_link::{CodeLinkType, CodeLinkTypeInput};
use crate::repository::connection::chrono_now;

pub(crate) fn load_all(conn: &Connection) -> Result<Vec<CodeLinkType>> {
    let mut stmt = conn.prepare("SELECT id, name, color, sort_order FROM code_link_type ORDER BY sort_order, name COLLATE NOCASE")?;
    let rows = stmt.query_map([], |row| {
        Ok(CodeLinkType { id: row.get(0)?, name: row.get(1)?, color: row.get(2)?, sort_order: row.get(3)? })
    })?;
    rows.collect()
}

/// Creates the type (at the end of the list) or renames / recolors an existing one.
pub(crate) fn save(conn: &Connection, input: &CodeLinkTypeInput) -> Result<()> {
    conn.execute(
        "INSERT INTO code_link_type (id, name, color, sort_order, created_at)
         VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM code_link_type), ?4)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color",
        params![input.id, input.name, input.color, chrono_now()],
    )?;
    Ok(())
}

pub(crate) fn exists(conn: &Connection, id: &str) -> Result<bool> {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM code_link_type WHERE id = ?1)", params![id], |row| row.get(0))
}

/// Deletes the type; links that used it keep no type (`ON DELETE SET NULL`).
pub(crate) fn delete(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM code_link_type WHERE id = ?1", params![id])
}
