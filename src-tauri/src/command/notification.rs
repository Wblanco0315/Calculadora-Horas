//! OpenProject notification commands.

use crate::model::notification::NotificationPage;
use crate::service::notification;

#[tauri::command]
pub(crate) async fn fetch_notifications(
    url: String,
    token: String,
    unread_only: bool,
    reason: Option<String>,
    page: u32,
    page_size: u32,
) -> Result<NotificationPage, String> {
    notification::fetch_notifications(url, token, unread_only, reason, page, page_size).await
}

#[tauri::command]
pub(crate) async fn fetch_unread_notification_count(url: String, token: String) -> Result<i64, String> {
    notification::fetch_unread_notification_count(url, token).await
}

#[tauri::command]
pub(crate) async fn set_notification_read(
    url: String,
    token: String,
    ids: Vec<i64>,
    read: bool,
) -> Result<(), String> {
    notification::set_notification_read(url, token, ids, read).await
}

#[tauri::command]
pub(crate) async fn mark_all_notifications_read(url: String, token: String) -> Result<(), String> {
    notification::mark_all_notifications_read(url, token).await
}
