//! Package section commands (tabs, kanban, to-do, calendar, templates; local SQLite).

use tauri::AppHandle;

use crate::model::work_section::{
    KanbanColumnInput, SectionData, WorkEventInput, WorkItemInput, WorkSection, WorkSectionInput, WorkTemplate,
};
use crate::repository::connection::open_connection;
use crate::service::work_section;

#[tauri::command]
pub(crate) fn get_work_sections(app: AppHandle, node_id: String) -> Result<Vec<WorkSection>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::get_sections(&conn, &node_id)
}

#[tauri::command]
pub(crate) fn save_work_section(app: AppHandle, section: WorkSectionInput) -> Result<Vec<WorkSection>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_section(&conn, section)
}

#[tauri::command]
pub(crate) fn save_work_section_content(app: AppHandle, id: String, content: String) -> Result<(), String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_section_content(&conn, &id, &content)
}

#[tauri::command]
pub(crate) fn reorder_work_sections(app: AppHandle, node_id: String, ids: Vec<String>) -> Result<Vec<WorkSection>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::reorder_sections(&conn, &node_id, &ids)
}

#[tauri::command]
pub(crate) fn delete_work_section(app: AppHandle, id: String) -> Result<Vec<WorkSection>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::delete_section(&conn, &id)
}

#[tauri::command]
pub(crate) fn get_work_section_data(app: AppHandle, section_id: String) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::get_section_data(&conn, &section_id)
}

#[tauri::command]
pub(crate) fn save_kanban_column(app: AppHandle, column: KanbanColumnInput) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_column(&conn, column)
}

#[tauri::command]
pub(crate) fn reorder_kanban_columns(app: AppHandle, section_id: String, ids: Vec<String>) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::reorder_columns(&conn, &section_id, &ids)
}

#[tauri::command]
pub(crate) fn delete_kanban_column(app: AppHandle, id: String) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::delete_column(&conn, &id)
}

#[tauri::command]
pub(crate) fn save_work_item(app: AppHandle, item: WorkItemInput) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_item(&conn, item)
}

#[tauri::command]
pub(crate) fn move_work_item(app: AppHandle, id: String, column_id: Option<String>, ids: Vec<String>) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::move_item(&conn, &id, column_id, &ids)
}

#[tauri::command]
pub(crate) fn delete_work_item(app: AppHandle, id: String) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::delete_item(&conn, &id)
}

#[tauri::command]
pub(crate) fn save_work_event(app: AppHandle, event: WorkEventInput) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_event(&conn, event)
}

#[tauri::command]
pub(crate) fn delete_work_event(app: AppHandle, id: String) -> Result<SectionData, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::delete_event(&conn, &id)
}

#[tauri::command]
pub(crate) fn get_work_templates(app: AppHandle) -> Result<Vec<WorkTemplate>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::get_templates(&conn)
}

#[tauri::command]
pub(crate) fn save_work_template(app: AppHandle, template: WorkTemplate) -> Result<Vec<WorkTemplate>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::save_template(&conn, template)
}

#[tauri::command]
pub(crate) fn delete_work_template(app: AppHandle, id: String) -> Result<Vec<WorkTemplate>, String> {
    let conn = open_connection(&app).map_err(|e| e.to_string())?;
    work_section::delete_template(&conn, &id)
}
