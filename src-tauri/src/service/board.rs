//! Project boards and board columns (queries with their work package cards).

use serde_json::{json, Value};
use tokio::sync::Semaphore;

use crate::model::board::{
    BoardColumnOptionItem, BoardColumnRevisionItem, BoardColumnSlotItem, BoardOptionItem,
    BoardWorkPackageCardItem, ProjectBoardItem,
};
use crate::openproject::client::{build_auth_header, shared_http_client};
use crate::openproject::url::sanitize_url;

/// Boards of every project: OpenProject returns them all in one list.
pub(crate) async fn fetch_boards(url: String, token: String) -> Result<Vec<ProjectBoardItem>, String> {
    request_boards(&url, &token)
        .await?
        .ok_or_else(|| "No se pudieron cargar los tableros".to_string())
}

pub(crate) async fn fetch_project_boards(
    url: String,
    token: String,
    project_id: String,
    project_identifier: Option<String>,
) -> Result<Vec<BoardOptionItem>, String> {
    let boards = request_boards(&url, &token).await?.unwrap_or_default();
    let identifier = project_identifier.unwrap_or_default();
    Ok(boards
        .into_iter()
        .filter(|item| belongs_to(item, project_id.trim(), identifier.trim()))
        .map(|item| item.board)
        .collect())
}

async fn request_boards(url: &str, token: &str) -> Result<Option<Vec<ProjectBoardItem>>, String> {
    let endpoint = format!("{}/api/v3/grids", sanitize_url(url));
    Ok(get_json(&endpoint, token).await?.map(|data| parse_boards(&data)))
}

fn parse_boards(data: &Value) -> Vec<ProjectBoardItem> {
    let grids = data["_embedded"]["elements"].as_array();
    grids.into_iter().flatten().filter_map(parse_board).collect()
}

/// `None` for grids that are not boards (dashboards) and for subtask hierarchy views (WBS).
fn parse_board(grid: &Value) -> Option<ProjectBoardItem> {
    let links = &grid["_links"];
    let scope = links["scope"]["href"].as_str().or_else(|| links["page"]["href"].as_str()).unwrap_or("");
    let has_query_widget = grid["widgets"]
        .as_array()
        .is_some_and(|widgets| widgets.iter().any(|w| w["identifier"].as_str() == Some("work_package_query")));
    let is_board = scope.ends_with("/boards") || has_query_widget;
    if !is_board || grid["options"]["attribute"].as_str() == Some("subtasks") {
        return None;
    }

    let name = grid["name"]
        .as_str()
        .or_else(|| links["scope"]["title"].as_str())
        .or_else(|| links["page"]["title"].as_str())
        .unwrap_or("Board");
    Some(ProjectBoardItem {
        board: BoardOptionItem {
            id: grid["id"].as_i64().map(|n| n.to_string()).unwrap_or_default(),
            name: name.to_string(),
            kind: grid["options"]["type"].as_str().map(str::to_string),
            attribute: grid["options"]["attribute"].as_str().map(str::to_string),
            created_at: grid["createdAt"].as_str().map(str::to_string),
        },
        project_id: last_segment(&links["project"]["href"]).unwrap_or_default(),
        scope: scope.to_string(),
    })
}

fn belongs_to(item: &ProjectBoardItem, project_id: &str, identifier: &str) -> bool {
    let in_scope = |key: &str| !key.is_empty() && item.scope.contains(&format!("/{}/", key));
    (!project_id.is_empty() && item.project_id == project_id) || in_scope(project_id) || in_scope(identifier)
}

/// Caps simultaneous column requests so a big project does not flood the OpenProject server.
static COLUMN_PERMIT: Semaphore = Semaphore::const_new(6);

const COLUMN_PAGE_SIZE: usize = 200;

async fn get_json(url: &str, token: &str) -> Result<Option<Value>, String> {
    let res = shared_http_client()?
        .get(url)
        .header("Authorization", build_auth_header(token))
        .header("Accept", "application/hal+json, application/json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Ok(None);
    }
    res.json().await.map(Some).map_err(|e| e.to_string())
}

async fn request_layout(
    url: &str,
    token: &str,
    grid_id: &str,
) -> Result<Option<Vec<BoardColumnSlotItem>>, String> {
    let endpoint = format!("{}/api/v3/grids/{}", sanitize_url(url), grid_id.trim());
    Ok(get_json(&endpoint, token).await?.map(|grid| parse_layout(&grid)))
}

/// Board column positions, without their names or tickets.
pub(crate) async fn fetch_board_layout(
    url: String,
    token: String,
    grid_id: String,
) -> Result<Vec<BoardColumnSlotItem>, String> {
    request_layout(&url, &token, &grid_id)
        .await?
        .ok_or_else(|| format!("No se pudo cargar el tablero {}", grid_id))
}

/// One board column with all its work package cards, page by page.
pub(crate) async fn fetch_board_column(
    url: String,
    token: String,
    slot: BoardColumnSlotItem,
) -> Result<BoardColumnOptionItem, String> {
    let _permit = COLUMN_PERMIT.acquire().await.map_err(|e| e.to_string())?;
    let first = request_column_page(&url, &token, &slot.query_id, 1).await?;
    let total = first["_embedded"]["results"]["total"].as_u64().unwrap_or(0) as usize;
    let mut column = parse_column(slot, &first);

    let mut page = 1;
    while column.work_packages.len() < total {
        page += 1;
        let query = request_column_page(&url, &token, &column.query_id, page).await?;
        if !append_cards(&mut column, parse_cards(&query)) {
            break;
        }
    }
    Ok(column)
}

async fn request_column_page(
    url: &str,
    token: &str,
    query_id: &str,
    page: usize,
) -> Result<Value, String> {
    let endpoint = format!(
        "{}/api/v3/queries/{}?pageSize={}&offset={}",
        sanitize_url(url),
        query_id,
        COLUMN_PAGE_SIZE,
        page
    );
    get_json(&endpoint, token)
        .await?
        .ok_or_else(|| format!("No se pudo cargar la columna {}", query_id))
}

/// Adds the cards the column does not have yet (tickets can shift between pages).
/// Returns whether any was new.
fn append_cards(column: &mut BoardColumnOptionItem, cards: Vec<BoardWorkPackageCardItem>) -> bool {
    let previous = column.work_packages.len();
    for card in cards {
        if !column.work_package_ids.contains(&card.id) {
            column.work_package_ids.push(card.id);
            column.work_packages.push(card);
        }
    }
    column.work_packages.len() > previous
}

/// Every column of a board, requested in parallel. Columns that fail are left out.
pub(crate) async fn fetch_board_columns(
    url: String,
    token: String,
    grid_id: String,
) -> Result<Vec<BoardColumnOptionItem>, String> {
    let layout = request_layout(&url, &token, &grid_id).await?.unwrap_or_default();
    let tasks: Vec<_> = layout
        .into_iter()
        .map(|slot| tauri::async_runtime::spawn(fetch_board_column(url.clone(), token.clone(), slot)))
        .collect();

    let mut columns = Vec::with_capacity(tasks.len());
    for task in tasks {
        if let Ok(Ok(column)) = task.await {
            columns.push(column);
        }
    }
    Ok(columns)
}

/// Columns changed after `since` (ISO 8601), in one light request without their tickets.
pub(crate) async fn fetch_updated_board_columns(
    url: String,
    token: String,
    query_ids: Vec<String>,
    since: String,
) -> Result<Vec<BoardColumnRevisionItem>, String> {
    let filters = json!([
        { "id": { "operator": "=", "values": query_ids } },
        { "updatedAt": { "operator": "<>d", "values": [since] } },
    ]);
    let endpoint = reqwest::Url::parse_with_params(
        &format!("{}/api/v3/queries", sanitize_url(&url)),
        [("filters", filters.to_string())],
    )
    .map_err(|e| e.to_string())?;
    let data = get_json(endpoint.as_str(), &token)
        .await?
        .ok_or("No se pudieron consultar los cambios del tablero")?;
    Ok(parse_revisions(&data))
}

fn parse_revisions(data: &Value) -> Vec<BoardColumnRevisionItem> {
    data["_embedded"]["elements"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|query| {
            Some(BoardColumnRevisionItem {
                query_id: text_or_number(&query["id"])?,
                updated_at: text(&query["updatedAt"])?,
            })
        })
        .collect()
}

fn text(value: &Value) -> Option<String> {
    value.as_str().map(str::to_string)
}

fn text_or_number(value: &Value) -> Option<String> {
    text(value).or_else(|| value.as_i64().map(|n| n.to_string()))
}

fn last_segment(href: &Value) -> Option<String> {
    href.as_str().and_then(|h| h.rsplit('/').next()).map(str::to_string)
}

fn parse_layout(grid: &Value) -> Vec<BoardColumnSlotItem> {
    let mut slots: Vec<_> = grid["widgets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|widget| {
            Some(BoardColumnSlotItem {
                query_id: text_or_number(&widget["options"]["queryId"])?,
                widget_id: widget["id"].as_i64().unwrap_or(0),
                start_column: widget["startColumn"].as_i64().unwrap_or(0),
            })
        })
        .collect();
    slots.sort_by_key(|slot| slot.start_column);
    slots
}

fn parse_cards(query: &Value) -> Vec<BoardWorkPackageCardItem> {
    query["_embedded"]["results"]["_embedded"]["elements"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(parse_card)
        .collect()
}

fn parse_column(slot: BoardColumnSlotItem, query: &Value) -> BoardColumnOptionItem {
    let work_packages = parse_cards(query);
    let (status_id, status_name) = parse_status_filter(query);

    BoardColumnOptionItem {
        name: text(&query["name"]).unwrap_or_else(|| format!("Columna {}", slot.query_id)),
        query_id: slot.query_id,
        widget_id: slot.widget_id,
        start_column: slot.start_column,
        work_package_ids: work_packages.iter().map(|card| card.id).collect(),
        work_packages,
        status_id,
        status_name,
        updated_at: text(&query["updatedAt"]),
    }
}

fn parse_card(element: &Value) -> Option<BoardWorkPackageCardItem> {
    let links = &element["_links"];
    let embedded = &element["_embedded"];
    Some(BoardWorkPackageCardItem {
        id: element["id"].as_i64()?,
        subject: text(&element["subject"]).unwrap_or_default(),
        type_name: text(&links["type"]["title"]),
        type_color: text(&embedded["type"]["color"]),
        status_id: last_segment(&links["status"]["href"]),
        status_name: text(&links["status"]["title"]),
        status_color: text(&embedded["status"]["color"]),
        priority_name: text(&links["priority"]["title"]),
        assignee_name: text(&links["assignee"]["title"]),
        project_name: text(&links["project"]["title"]),
        start_date: text(&element["startDate"]),
        due_date: text(&element["dueDate"]),
        lock_version: element["lockVersion"].as_i64(),
    })
}

/// Status a column filters by, for status action boards.
fn parse_status_filter(query: &Value) -> (Option<String>, Option<String>) {
    let filter = query["filters"].as_array().into_iter().flatten().find(|filter| {
        let href = filter["_links"]["filter"]["href"].as_str().unwrap_or("");
        let name = filter["name"].as_str().unwrap_or("").to_lowercase();
        href.ends_with("/status") || href.ends_with("/status_id") || name == "status" || name == "estado"
    });
    let Some(filter) = filter else {
        return (None, None);
    };

    let link = &filter["_links"]["values"][0];
    if link.is_null() {
        (text_or_number(&filter["values"][0]), None)
    } else if link["href"].is_string() {
        (last_segment(&link["href"]), text(&link["title"]))
    } else {
        (None, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boards_are_matched_to_their_project() {
        let boards = parse_boards(&json!({ "_embedded": { "elements": [
            { "id": 1, "name": "A", "_links": {
                "scope": { "href": "/op/projects/alpha/boards" }, "project": { "href": "/op/api/v3/projects/42" } } },
            { "id": 2, "name": "B", "_links": { "scope": { "href": "/op/projects/beta/boards" } } },
            { "id": 3, "name": "WBS", "options": { "attribute": "subtasks" },
              "_links": { "scope": { "href": "/op/projects/alpha/boards" } } },
            { "id": 4, "name": "Dashboard", "_links": { "scope": { "href": "/op/projects/alpha" } } }
        ] } }));
        let ids = |project: &str, identifier: &str| -> Vec<&str> {
            boards.iter().filter(|b| belongs_to(b, project, identifier)).map(|b| b.board.id.as_str()).collect()
        };
        assert_eq!(boards.len(), 2);
        assert_eq!(ids("42", ""), ["1"]);
        assert_eq!(ids("7", "beta"), ["2"]);
        assert!(ids("4", "").is_empty());
        assert!(ids("", "").is_empty());
    }

    #[test]
    fn layout_is_sorted_and_skips_widgets_without_query() {
        let slots = parse_layout(&json!({ "widgets": [
            { "id": 1, "startColumn": 3, "options": { "queryId": 30 } },
            { "id": 2, "startColumn": 1, "options": { "queryId": "10" } },
            { "id": 3, "startColumn": 2, "options": {} },
        ]}));
        let ids: Vec<_> = slots.iter().map(|slot| slot.query_id.as_str()).collect();
        assert_eq!(ids, ["10", "30"]);
    }

    #[test]
    fn column_reads_cards_and_status_filter() {
        let slot = BoardColumnSlotItem { query_id: "10".into(), widget_id: 2, start_column: 1 };
        let column = parse_column(slot, &json!({
            "name": "En curso",
            "filters": [{ "_links": {
                "filter": { "href": "/api/v3/queries/filters/status" },
                "values": [{ "href": "/api/v3/statuses/7", "title": "En curso" }],
            }}],
            "_embedded": { "results": { "_embedded": { "elements": [{
                "id": 5, "subject": "Login", "lockVersion": 4,
                "_links": { "status": { "href": "/api/v3/statuses/7", "title": "En curso" } },
            }]}}},
        }));
        assert_eq!(column.name, "En curso");
        assert_eq!(column.status_id.as_deref(), Some("7"));
        assert_eq!(column.work_package_ids, [5]);
        assert_eq!(column.work_packages[0].status_id.as_deref(), Some("7"));
        assert_eq!(column.work_packages[0].lock_version, Some(4));
    }

    #[test]
    fn revisions_need_id_and_date() {
        let revisions = parse_revisions(&json!({ "_embedded": { "elements": [
            { "id": 10, "updatedAt": "2026-12-16T10:00:00Z" },
            { "id": 11 },
        ]}}));
        assert_eq!(revisions.len(), 1);
        assert_eq!(revisions[0].query_id, "10");
    }

    #[test]
    fn appended_pages_skip_repeated_cards() {
        let page = |ids: &[i64]| {
            let elements: Vec<_> = ids.iter().map(|id| json!({ "id": id })).collect();
            json!({ "_embedded": { "results": { "_embedded": { "elements": elements } } } })
        };
        let slot = BoardColumnSlotItem { query_id: "10".into(), widget_id: 2, start_column: 1 };
        let mut column = parse_column(slot, &page(&[1, 2]));
        assert!(append_cards(&mut column, parse_cards(&page(&[2, 3]))));
        assert_eq!(column.work_package_ids, [1, 2, 3]);
        assert!(!append_cards(&mut column, parse_cards(&page(&[]))));
    }
}
