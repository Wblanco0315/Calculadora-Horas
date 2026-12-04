//! Tag catalog commands (local SQLite).

use tauri::AppHandle;

use crate::model::tag::{TagCategoryInput, TagInput};
use crate::model::work_node::WorkTree;
use crate::repository::connection::open_connection;
use crate::service::tag;

#[tauri::command]
pub(crate) fn save_tag_category(app: AppHandle, category: TagCategoryInput) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    tag::save_tag_category(&conn, category)
}

#[tauri::command]
pub(crate) fn delete_tag_category(app: AppHandle, id: String) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    tag::delete_tag_category(&conn, &id)
}

#[tauri::command]
pub(crate) fn save_tag(app: AppHandle, tag: TagInput) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    tag::save_tag(&conn, tag)
}

#[tauri::command]
pub(crate) fn delete_tag(app: AppHandle, id: String) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    tag::delete_tag(&conn, &id)
}
