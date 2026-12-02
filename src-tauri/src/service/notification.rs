//! OpenProject in-app notifications: list, unread count and read state.

use crate::model::notification::{NotificationActivity, NotificationItem, NotificationPage};
use crate::openproject::client::{build_auth_header, build_http_client};
use crate::openproject::url::sanitize_url;

const MAX_PAGE_SIZE: u32 = 100;
/// Longest comment excerpt returned for a notification's activity (characters).
const COMMENT_EXCERPT_CHARS: usize = 400;

fn id_from_href(href: Option<&str>) -> Option<String> {
    href?.rsplit('/').next().filter(|id| !id.is_empty()).map(str::to_string)
}

fn unread_filter() -> serde_json::Value {
    serde_json::json!({ "readIAN": { "operator": "=", "values": ["f"] } })
}

fn parse_notification(element: &serde_json::Value) -> Option<NotificationItem> {
    let links = &element["_links"];
    let resource_href = links["resource"]["href"].as_str();
    let is_work_package = resource_href.map(|href| href.contains("/work_packages/")).unwrap_or(false);
    Some(NotificationItem {
        id: element["id"].as_i64()?,
        reason: element["reason"].as_str().unwrap_or("unknown").to_string(),
        read: element["readIAN"].as_bool().unwrap_or(false),
        created_at: element["createdAt"].as_str().unwrap_or_default().to_string(),
        actor_name: links["actor"]["title"].as_str().map(str::to_string),
        project_id: id_from_href(links["project"]["href"].as_str()),
        project_name: links["project"]["title"].as_str().map(str::to_string),
        work_package_id: if is_work_package {
            id_from_href(resource_href).and_then(|id| id.parse().ok())
        } else {
            None
        },
        work_package_subject: if is_work_package {
            links["resource"]["title"].as_str().map(str::to_string)
        } else {
            None
        },
        activity_id: id_from_href(links["activity"]["href"].as_str()).and_then(|id| id.parse().ok()),
    })
}

async fn get_collection(
    url: &str,
    token: &str,
    query: &[(&str, &str)],
    timeout_secs: u64,
) -> Result<serde_json::Value, String> {
    let endpoint = format!("{}/api/v3/notifications", sanitize_url(url));
    let response = build_http_client(timeout_secs)?
        .get(&endpoint)
        .query(query)
        .header("Authorization", build_auth_header(token))
        .header("Accept", "application/hal+json, application/json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    response.json().await.map_err(|e| e.to_string())
}

/// Notifications, newest first. `page` is 1-based.
pub(crate) async fn fetch_notifications(
    url: String,
    token: String,
    unread_only: bool,
    reason: Option<String>,
    page: u32,
    page_size: u32,
) -> Result<NotificationPage, String> {
    let mut filters = Vec::new();
    if unread_only {
        filters.push(unread_filter());
    }
    if let Some(reason) = reason.map(|r| r.trim().to_string()).filter(|r| !r.is_empty()) {
        filters.push(serde_json::json!({ "reason": { "operator": "=", "values": [reason] } }));
    }
    let filters = serde_json::Value::Array(filters).to_string();
    let sort_by = serde_json::json!([["createdAt", "desc"]]).to_string();
    let offset = page.max(1).to_string();
    let page_size = page_size.clamp(1, MAX_PAGE_SIZE).to_string();
    let data = get_collection(
        &url,
        &token,
        &[
            ("filters", filters.as_str()),
            ("sortBy", sort_by.as_str()),
            ("offset", offset.as_str()),
            ("pageSize", page_size.as_str()),
        ],
        15,
    )
    .await?;
    let items = data["_embedded"]["elements"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(parse_notification)
        .collect();
    Ok(NotificationPage {
        total: data["total"].as_i64().unwrap_or(0),
        items,
    })
}

/// Number of unread notifications.
pub(crate) async fn fetch_unread_notification_count(url: String, token: String) -> Result<i64, String> {
    let filters = serde_json::json!([unread_filter()]).to_string();
    let data = get_collection(&url, &token, &[("filters", filters.as_str()), ("pageSize", "0")], 10).await?;
    Ok(data["total"].as_i64().unwrap_or(0))
}

/// OpenProject's API v3 rejects write requests that are not JSON (415 Unsupported Media Type), so
/// the read-state actions send an empty JSON object even though they take no parameters.
async fn post(url: &str, token: &str, path: &str, query: &[(&str, &str)]) -> Result<(), String> {
    let endpoint = format!("{}/api/v3/notifications{}", sanitize_url(url), path);
    let response = build_http_client(15)?
        .post(&endpoint)
        .query(query)
        .header("Authorization", build_auth_header(token))
        .header("Accept", "application/hal+json, application/json")
        .header("Content-Type", "application/json")
        .body("{}")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let body: serde_json::Value = response.json().await.unwrap_or_default();
        let message = body["message"].as_str().unwrap_or_default();
        log::warn!("[notifications] POST {} failed: HTTP {} {}", path, status, message);
        return Err(if message.is_empty() {
            format!("HTTP {}", status)
        } else {
            format!("HTTP {}: {}", status, message)
        });
    }
    Ok(())
}

/// Marks notifications as read (`read: true`) or unread.
pub(crate) async fn set_notification_read(
    url: String,
    token: String,
    ids: Vec<i64>,
    read: bool,
) -> Result<(), String> {
    let action = if read { "read_ian" } else { "unread_ian" };
    for id in ids {
        post(&url, &token, &format!("/{}/{}", id, action), &[]).await?;
    }
    Ok(())
}

/// Marks every unread notification as read.
pub(crate) async fn mark_all_notifications_read(url: String, token: String) -> Result<(), String> {
    let filters = serde_json::json!([unread_filter()]).to_string();
    post(&url, &token, "/read_ian", &[("filters", filters.as_str())]).await
}

/// The changes and comment of the activity (journal entry) behind a notification.
pub(crate) async fn fetch_notification_activity(
    url: &str,
    token: &str,
    activity_id: i64,
) -> Result<NotificationActivity, String> {
    let endpoint = format!("{}/api/v3/activities/{}", sanitize_url(url), activity_id);
    let response = build_http_client(10)?
        .get(&endpoint)
        .header("Authorization", build_auth_header(token))
        .header("Accept", "application/hal+json, application/json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let data: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    let changes = data["details"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|detail| detail["raw"].as_str().map(str::trim))
        .filter(|raw| !raw.is_empty())
        .map(str::to_string)
        .collect();
    let comment = data["comment"]["raw"]
        .as_str()
        .map(str::trim)
        .filter(|raw| !raw.is_empty())
        .map(|raw| {
            if raw.chars().count() > COMMENT_EXCERPT_CHARS {
                format!("{}…", raw.chars().take(COMMENT_EXCERPT_CHARS).collect::<String>())
            } else {
                raw.to_string()
            }
        });
    Ok(NotificationActivity { changes, comment })
}
