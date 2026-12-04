//! OpenProject in-app notification DTOs.

use serde::Serialize;

/// One OpenProject notification (`/api/v3/notifications`).
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NotificationItem {
    pub id: i64,
    /// `mentioned`, `assigned`, `responsible`, `watched`, `dateAlert`, `commented`, `created`,
    /// `processed`, `prioritized`, `scheduled`, `shared`…
    pub reason: String,
    pub read: bool,
    pub created_at: String,
    /// Who triggered it; `None` for date alerts.
    pub actor_name: Option<String>,
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    /// Work package the notification is about.
    pub work_package_id: Option<i64>,
    pub work_package_subject: Option<String>,
    /// Journal entry (activity) that produced it, when OpenProject links one.
    pub activity_id: Option<i64>,
}

/// What an activity behind a notification changed: plain-text change lines and a comment excerpt.
#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NotificationActivity {
    pub changes: Vec<String>,
    pub comment: Option<String>,
}

/// One page of notifications plus the total that matches the filter.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NotificationPage {
    pub total: i64,
    pub items: Vec<NotificationItem>,
}
