//! Ticket ↔ pull request link commands.

use tauri::AppHandle;

use crate::model::pr_link::{PrLink, PrLinkInput};
use crate::service::pr_link;

#[tauri::command]
pub(crate) fn get_ticket_pr_links(app: AppHandle, ticket_id: i64) -> Result<Vec<PrLink>, String> {
    pr_link::ticket_links(&app, ticket_id)
}

#[tauri::command]
pub(crate) fn get_work_node_pr_links(
    app: AppHandle,
    work_node_id: String,
    include_descendants: bool,
) -> Result<Vec<PrLink>, String> {
    pr_link::work_node_links(&app, &work_node_id, include_descendants)
}

#[tauri::command]
pub(crate) async fn link_pull_request(app: AppHandle, link: PrLinkInput) -> Result<PrLink, String> {
    pr_link::link(&app, link).await
}

#[tauri::command]
pub(crate) fn unlink_pull_request(app: AppHandle, id: i64) -> Result<(), String> {
    pr_link::unlink(&app, id)
}

#[tauri::command]
pub(crate) async fn refresh_pr_links(app: AppHandle, ids: Vec<i64>) -> Result<Vec<PrLink>, String> {
    pr_link::refresh(&app, ids).await
}
