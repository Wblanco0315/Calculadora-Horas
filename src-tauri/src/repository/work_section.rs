//! `work_section`, `work_kanban_column`, `work_item`, `work_event` and `work_template` access.

use rusqlite::{params, Connection, OptionalExtension, Result, Row};

use crate::model::work_section::{
    KanbanColumn, KanbanColumnInput, SectionData, SectionSpec, WorkEvent, WorkEventInput, WorkItem, WorkItemInput,
    WorkSection, WorkTemplate,
};
use crate::repository::connection::chrono_now;

// ---------------------------------------------------------------- sections

fn map_section(row: &Row) -> Result<WorkSection> {
    Ok(WorkSection {
        id: row.get(0)?,
        node_id: row.get(1)?,
        kind: row.get(2)?,
        title: row.get(3)?,
        content: row.get(4)?,
        sort_order: row.get(5)?,
    })
}

const SECTION_COLUMNS: &str = "id, node_id, kind, title, content, sort_order";

pub(crate) fn load_sections(conn: &Connection, node_id: &str) -> Result<Vec<WorkSection>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {SECTION_COLUMNS} FROM work_section WHERE node_id = ?1 ORDER BY sort_order, created_at"
    ))?;
    let rows = stmt.query_map(params![node_id], map_section)?;
    rows.collect()
}

pub(crate) fn find_section(conn: &Connection, id: &str) -> Result<Option<WorkSection>> {
    conn.query_row(
        &format!("SELECT {SECTION_COLUMNS} FROM work_section WHERE id = ?1"),
        params![id],
        map_section,
    )
    .optional()
}

/// Appends a section at the end of the node's tabs.
pub(crate) fn insert_section(conn: &Connection, id: &str, node_id: &str, kind: &str, title: &str) -> Result<()> {
    let now = chrono_now();
    conn.execute(
        "INSERT INTO work_section (id, node_id, kind, title, content, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, '',
                 (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM work_section WHERE node_id = ?2), ?5, ?5)",
        params![id, node_id, kind, title, now],
    )?;
    Ok(())
}

pub(crate) fn rename_section(conn: &Connection, id: &str, title: &str) -> Result<usize> {
    conn.execute(
        "UPDATE work_section SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, title, chrono_now()],
    )
}

pub(crate) fn set_section_content(conn: &Connection, id: &str, content: &str) -> Result<usize> {
    conn.execute(
        "UPDATE work_section SET content = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, content, chrono_now()],
    )
}

/// Rewrites the order of the node's sections; ids not listed keep their place after the listed ones.
pub(crate) fn reorder_sections(conn: &Connection, node_id: &str, ordered_ids: &[String]) -> Result<()> {
    let mut stmt = conn.prepare("UPDATE work_section SET sort_order = ?3 WHERE id = ?1 AND node_id = ?2")?;
    for (index, id) in ordered_ids.iter().enumerate() {
        stmt.execute(params![id, node_id, index as i64])?;
    }
    Ok(())
}

pub(crate) fn delete_section(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_section WHERE id = ?1", params![id])
}

// ---------------------------------------------------------------- kanban columns

fn map_column(row: &Row) -> Result<KanbanColumn> {
    Ok(KanbanColumn {
        id: row.get(0)?,
        section_id: row.get(1)?,
        title: row.get(2)?,
        color: row.get(3)?,
        sort_order: row.get(4)?,
    })
}

pub(crate) fn find_column_section(conn: &Connection, column_id: &str) -> Result<Option<String>> {
    conn.query_row("SELECT section_id FROM work_kanban_column WHERE id = ?1", params![column_id], |row| row.get(0))
        .optional()
}

pub(crate) fn upsert_column(conn: &Connection, input: &KanbanColumnInput) -> Result<()> {
    conn.execute(
        "INSERT INTO work_kanban_column (id, section_id, title, color, sort_order)
         VALUES (?1, ?2, ?3, ?4,
                 (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM work_kanban_column WHERE section_id = ?2))
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, color = excluded.color",
        params![input.id, input.section_id, input.title, input.color],
    )?;
    Ok(())
}

pub(crate) fn reorder_columns(conn: &Connection, section_id: &str, ordered_ids: &[String]) -> Result<()> {
    let mut stmt =
        conn.prepare("UPDATE work_kanban_column SET sort_order = ?3 WHERE id = ?1 AND section_id = ?2")?;
    for (index, id) in ordered_ids.iter().enumerate() {
        stmt.execute(params![id, section_id, index as i64])?;
    }
    Ok(())
}

/// Deletes the column and its cards (`ON DELETE CASCADE`).
pub(crate) fn delete_column(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_kanban_column WHERE id = ?1", params![id])
}

// ---------------------------------------------------------------- items

fn map_item(row: &Row) -> Result<WorkItem> {
    Ok(WorkItem {
        id: row.get(0)?,
        section_id: row.get(1)?,
        column_id: row.get(2)?,
        title: row.get(3)?,
        notes: row.get(4)?,
        done: row.get::<_, i64>(5)? != 0,
        due_date: row.get(6)?,
        ticket_id: row.get(7)?,
        sort_order: row.get(8)?,
    })
}

pub(crate) fn find_item_section(conn: &Connection, id: &str) -> Result<Option<String>> {
    conn.query_row("SELECT section_id FROM work_item WHERE id = ?1", params![id], |row| row.get(0)).optional()
}

/// Creates the item at the end of its list (column or to-do list) or updates it in place.
pub(crate) fn upsert_item(conn: &Connection, input: &WorkItemInput) -> Result<()> {
    let now = chrono_now();
    conn.execute(
        "INSERT INTO work_item (id, section_id, column_id, title, notes, done, due_date, ticket_id, sort_order,
                                created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                 (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM work_item WHERE section_id = ?2 AND column_id IS ?3),
                 ?9, ?9)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, notes = excluded.notes, done = excluded.done,
            due_date = excluded.due_date, ticket_id = excluded.ticket_id, updated_at = excluded.updated_at",
        params![
            input.id,
            input.section_id,
            input.column_id,
            input.title,
            input.notes,
            input.done as i64,
            input.due_date,
            input.ticket_id,
            now
        ],
    )?;
    Ok(())
}

/// Moves an item into `column_id` (none for to-do lists) and rewrites the order of that list.
pub(crate) fn move_item(conn: &Connection, id: &str, column_id: Option<&str>, ordered_ids: &[String]) -> Result<()> {
    conn.execute(
        "UPDATE work_item SET column_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, column_id, chrono_now()],
    )?;
    let mut stmt = conn.prepare("UPDATE work_item SET sort_order = ?2 WHERE id = ?1")?;
    for (index, item_id) in ordered_ids.iter().enumerate() {
        stmt.execute(params![item_id, index as i64])?;
    }
    Ok(())
}

pub(crate) fn delete_item(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_item WHERE id = ?1", params![id])
}

// ---------------------------------------------------------------- events

fn map_event(row: &Row) -> Result<WorkEvent> {
    Ok(WorkEvent {
        id: row.get(0)?,
        section_id: row.get(1)?,
        title: row.get(2)?,
        notes: row.get(3)?,
        start_at: row.get(4)?,
        end_at: row.get(5)?,
        all_day: row.get::<_, i64>(6)? != 0,
        color: row.get(7)?,
        ticket_id: row.get(8)?,
    })
}

pub(crate) fn find_event_section(conn: &Connection, id: &str) -> Result<Option<String>> {
    conn.query_row("SELECT section_id FROM work_event WHERE id = ?1", params![id], |row| row.get(0)).optional()
}

pub(crate) fn upsert_event(conn: &Connection, input: &WorkEventInput) -> Result<()> {
    let now = chrono_now();
    conn.execute(
        "INSERT INTO work_event (id, section_id, title, notes, start_at, end_at, all_day, color, ticket_id,
                                 created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(id) DO UPDATE SET
            title = excluded.title, notes = excluded.notes, start_at = excluded.start_at, end_at = excluded.end_at,
            all_day = excluded.all_day, color = excluded.color, ticket_id = excluded.ticket_id,
            updated_at = excluded.updated_at",
        params![
            input.id,
            input.section_id,
            input.title,
            input.notes,
            input.start_at,
            input.end_at,
            input.all_day as i64,
            input.color,
            input.ticket_id,
            now
        ],
    )?;
    Ok(())
}

pub(crate) fn delete_event(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_event WHERE id = ?1", params![id])
}

// ---------------------------------------------------------------- section data

pub(crate) fn load_section_data(conn: &Connection, section_id: &str) -> Result<SectionData> {
    let columns = conn
        .prepare(
            "SELECT id, section_id, title, color, sort_order FROM work_kanban_column
             WHERE section_id = ?1 ORDER BY sort_order",
        )?
        .query_map(params![section_id], map_column)?
        .collect::<Result<_>>()?;
    let items = conn
        .prepare(
            "SELECT id, section_id, column_id, title, notes, done, due_date, ticket_id, sort_order FROM work_item
             WHERE section_id = ?1 ORDER BY column_id, sort_order, created_at",
        )?
        .query_map(params![section_id], map_item)?
        .collect::<Result<_>>()?;
    let events = conn
        .prepare(
            "SELECT id, section_id, title, notes, start_at, end_at, all_day, color, ticket_id FROM work_event
             WHERE section_id = ?1 ORDER BY start_at",
        )?
        .query_map(params![section_id], map_event)?
        .collect::<Result<_>>()?;
    Ok(SectionData { columns, items, events })
}

// ---------------------------------------------------------------- templates

pub(crate) fn load_templates(conn: &Connection) -> Result<Vec<WorkTemplate>> {
    let mut stmt =
        conn.prepare("SELECT id, name, icon, color, sections FROM work_template ORDER BY name COLLATE NOCASE")?;
    let rows = stmt.query_map([], |row| {
        let sections: String = row.get(4)?;
        Ok(WorkTemplate {
            id: row.get(0)?,
            name: row.get(1)?,
            icon: row.get(2)?,
            color: row.get(3)?,
            sections: serde_json::from_str::<Vec<SectionSpec>>(&sections).unwrap_or_default(),
        })
    })?;
    rows.collect()
}

pub(crate) fn template_name_taken(conn: &Connection, id: &str, name: &str) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM work_template WHERE name = ?2 COLLATE NOCASE AND id <> ?1)",
        params![id, name],
        |row| row.get::<_, i64>(0),
    )
    .map(|found| found != 0)
}

pub(crate) fn upsert_template(conn: &Connection, template: &WorkTemplate) -> Result<()> {
    let sections = serde_json::to_string(&template.sections).unwrap_or_else(|_| "[]".into());
    conn.execute(
        "INSERT INTO work_template (id, name, icon, color, sections, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color,
                                       sections = excluded.sections",
        params![template.id, template.name, template.icon, template.color, sections, chrono_now()],
    )?;
    Ok(())
}

pub(crate) fn delete_template(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM work_template WHERE id = ?1", params![id])
}
