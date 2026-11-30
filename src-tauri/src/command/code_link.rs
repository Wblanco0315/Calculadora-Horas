//! Ticket ↔ code (pull request, branch, commit) commands: search in Bitbucket and link management.

use tauri::AppHandle;

use crate::model::bitbucket::CodeRef;
use crate::model::code_link::{CodeLink, CodeLinkInput, CodeLinkType, CodeLinkTypeInput, CodeLinkUpdate};
use crate::service::{code_link, code_link_type, code_ref};

/// Pull requests, branches or commits (`kind`) of a repository matching `query`.
#[tauri::command]
pub(crate) async fn search_code_refs(
    app: AppHandle,
    workspace: String,
    repo_slug: String,
    kind: String,
    query: String,
) -> Result<Vec<CodeRef>, String> {
    code_ref::search(&app, &workspace, &repo_slug, &kind, &query).await
}

/// References of `kind` that mention the ticket number and are not linked to it yet.
#[tauri::command]
pub(crate) async fn get_code_link_suggestions(
    app: AppHandle,
    ticket_id: i64,
    workspace: String,
    repo_slug: String,
    kind: String,
) -> Result<Vec<CodeRef>, String> {
    code_ref::suggestions(&app, ticket_id, &workspace, &repo_slug, &kind).await
}

/// Every link (overview of references and their tickets).
#[tauri::command]
pub(crate) fn get_code_links(app: AppHandle) -> Result<Vec<CodeLink>, String> {
    code_link::all_links(&app)
}

#[tauri::command]
pub(crate) fn get_ticket_code_links(app: AppHandle, ticket_id: i64) -> Result<Vec<CodeLink>, String> {
    code_link::ticket_links(&app, ticket_id)
}

#[tauri::command]
pub(crate) fn get_work_node_code_links(
    app: AppHandle,
    work_node_id: String,
    include_descendants: bool,
) -> Result<Vec<CodeLink>, String> {
    code_link::work_node_links(&app, &work_node_id, include_descendants)
}

#[tauri::command]
pub(crate) async fn link_code_ref(app: AppHandle, link: CodeLinkInput) -> Result<CodeLink, String> {
    code_link::link(&app, link).await
}

/// Changes the type and package of a link.
#[tauri::command]
pub(crate) fn update_code_link(app: AppHandle, update: CodeLinkUpdate) -> Result<CodeLink, String> {
    code_link::update(&app, update)
}

/// Stores the ticket subject and OpenProject project on every link of the ticket.
#[tauri::command]
pub(crate) fn set_code_link_ticket_info(
    app: AppHandle,
    ticket_id: i64,
    subject: Option<String>,
    project: Option<String>,
) -> Result<(), String> {
    code_link::set_ticket_info(&app, ticket_id, subject, project)
}

#[tauri::command]
pub(crate) fn get_code_link_types(app: AppHandle) -> Result<Vec<CodeLinkType>, String> {
    code_link_type::list(&app)
}

#[tauri::command]
pub(crate) fn save_code_link_type(app: AppHandle, link_type: CodeLinkTypeInput) -> Result<Vec<CodeLinkType>, String> {
    code_link_type::save(&app, link_type)
}

#[tauri::command]
pub(crate) fn delete_code_link_type(app: AppHandle, id: String) -> Result<Vec<CodeLinkType>, String> {
    code_link_type::delete(&app, &id)
}

#[tauri::command]
pub(crate) fn unlink_code_ref(app: AppHandle, id: i64) -> Result<(), String> {
    code_link::unlink(&app, id)
}

#[tauri::command]
pub(crate) async fn refresh_code_links(app: AppHandle, ids: Vec<i64>) -> Result<Vec<CodeLink>, String> {
    code_link::refresh(&app, ids).await
}
