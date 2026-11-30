//! Tag catalog management (categories and their values). Mutations return the full `WorkTree`
//! so node tags (own and inherited) stay consistent after a delete.

use rusqlite::Connection;

use crate::model::tag::{TagCategoryInput, TagInput};
use crate::model::work_node::WorkTree;
use crate::repository::tag;
use crate::service::work_node::{error, get_work_tree};

const MAX_LABEL_LENGTH: usize = 60;

fn clean_label(value: &str) -> Result<String, String> {
    let label: String = value.trim().chars().take(MAX_LABEL_LENGTH).collect();
    if label.is_empty() {
        return Err(error::NAME_REQUIRED.to_string());
    }
    Ok(label)
}

/// Unique-constraint failures become `duplicate_name`; anything else is passed through.
fn map_sql_error(e: rusqlite::Error) -> String {
    if e.to_string().contains("UNIQUE constraint failed") {
        error::DUPLICATE_NAME.to_string()
    } else {
        e.to_string()
    }
}

pub(crate) fn save_tag_category(conn: &Connection, mut input: TagCategoryInput) -> Result<WorkTree, String> {
    input.name = clean_label(&input.name)?;
    input.color = input.color.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    tag::save_tag_category(conn, &input).map_err(map_sql_error)?;
    get_work_tree(conn)
}

pub(crate) fn delete_tag_category(conn: &Connection, id: &str) -> Result<WorkTree, String> {
    tag::delete_tag_category(conn, id).map_err(|e| e.to_string())?;
    get_work_tree(conn)
}

pub(crate) fn save_tag(conn: &Connection, mut input: TagInput) -> Result<WorkTree, String> {
    input.value = clean_label(&input.value)?;
    tag::save_tag(conn, &input).map_err(map_sql_error)?;
    get_work_tree(conn)
}

pub(crate) fn delete_tag(conn: &Connection, id: &str) -> Result<WorkTree, String> {
    tag::delete_tag(conn, id).map_err(|e| e.to_string())?;
    get_work_tree(conn)
}
