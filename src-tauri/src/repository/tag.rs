//! `tag_category` and `tag` table access.

use rusqlite::{params, Connection, Result};

use crate::model::tag::{TagCategoryInput, TagCategoryRecord, TagInput, TagRecord};
use crate::repository::connection::chrono_now;

/// Categories ordered by `sort_order`, each with its values ordered alphabetically.
pub(crate) fn load_tag_categories(conn: &Connection) -> Result<Vec<TagCategoryRecord>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color, sort_order FROM tag_category ORDER BY sort_order, name COLLATE NOCASE",
    )?;
    let mut categories = stmt
        .query_map([], |row| {
            Ok(TagCategoryRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                sort_order: row.get(3)?,
                tags: Vec::new(),
            })
        })?
        .collect::<Result<Vec<_>>>()?;

    let mut stmt = conn.prepare("SELECT id, category_id, value FROM tag ORDER BY value COLLATE NOCASE")?;
    let tags = stmt
        .query_map([], |row| {
            Ok(TagRecord {
                id: row.get(0)?,
                category_id: row.get(1)?,
                value: row.get(2)?,
            })
        })?
        .collect::<Result<Vec<_>>>()?;

    for tag in tags {
        if let Some(category) = categories.iter_mut().find(|c| c.id == tag.category_id) {
            category.tags.push(tag);
        }
    }
    Ok(categories)
}

pub(crate) fn save_tag_category(conn: &Connection, input: &TagCategoryInput) -> Result<()> {
    conn.execute(
        "INSERT INTO tag_category (id, name, color, sort_order, created_at)
         VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM tag_category), ?4)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color",
        params![input.id, input.name, input.color, chrono_now()],
    )?;
    Ok(())
}

pub(crate) fn delete_tag_category(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM tag_category WHERE id = ?1", params![id])
}

pub(crate) fn save_tag(conn: &Connection, input: &TagInput) -> Result<()> {
    conn.execute(
        "INSERT INTO tag (id, category_id, value, created_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET value = excluded.value",
        params![input.id, input.category_id, input.value, chrono_now()],
    )?;
    Ok(())
}

pub(crate) fn delete_tag(conn: &Connection, id: &str) -> Result<usize> {
    conn.execute("DELETE FROM tag WHERE id = ?1", params![id])
}
