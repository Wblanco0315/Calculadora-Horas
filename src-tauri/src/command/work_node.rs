//! Custom work package (work node) commands (local SQLite).

use tauri::AppHandle;

use crate::model::work_node::{WorkNodeInput, WorkTree};
use crate::repository::connection::open_connection;
use crate::service::work_node;

#[tauri::command]
pub(crate) fn get_work_tree(app: AppHandle) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_node::get_work_tree(&conn)
}

#[tauri::command]
pub(crate) fn save_work_node(app: AppHandle, node: WorkNodeInput) -> Result<WorkTree, String> {
    let mut conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_node::save_work_node(&mut conn, node)
}

#[tauri::command]
pub(crate) fn move_work_node(
    app: AppHandle,
    id: String,
    parent_id: Option<String>,
    index: usize,
) -> Result<WorkTree, String> {
    let mut conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_node::move_work_node(&mut conn, &id, parent_id, index)
}

#[tauri::command]
pub(crate) fn set_work_node_archived(app: AppHandle, id: String, archived: bool) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_node::set_work_node_archived(&conn, &id, archived)
}

#[tauri::command]
pub(crate) fn delete_work_node(app: AppHandle, id: String) -> Result<WorkTree, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_node::delete_work_node(&conn, &id)
}
