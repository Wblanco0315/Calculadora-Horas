//! Related work packages: OpenProject relations plus the parent / child hierarchy.

use std::collections::HashMap;

use crate::model::work_package::WorkPackageRelationItem;
use crate::openproject::client::{build_auth_header, build_http_client};
use crate::openproject::url::sanitize_url;

const MAX_RELATIONS: usize = 200;

/// Summary of a related work package, read from a work package collection.
struct WorkPackageSummary {
    subject: String,
    type_name: Option<String>,
    status_name: Option<String>,
    project_name: Option<String>,
}

/// A relation found for the ticket, before the related work package's details are loaded.
struct PendingRelation {
    relation_id: Option<i64>,
    /// Type seen from the current ticket.
    relation_type: String,
    work_package_id: i64,
    /// Subject from the HAL link title, used when the work package itself cannot be read.
    fallback_subject: Option<String>,
    description: Option<String>,
}

fn id_from_href(href: Option<&str>) -> Option<i64> {
    href?.rsplit('/').next()?.parse().ok()
}

/// Same relation seen from the other side (used when OpenProject omits `reverseType`).
fn reverse_relation_type(relation_type: &str) -> String {
    match relation_type {
        "blocks" => "blocked",
        "blocked" => "blocks",
        "precedes" => "follows",
        "follows" => "precedes",
        "duplicates" => "duplicated",
        "duplicated" => "duplicates",
        "includes" => "partof",
        "partof" => "includes",
        "requires" => "required",
        "required" => "requires",
        other => other,
    }
    .to_string()
}

fn summary_of(work_package: &serde_json::Value) -> WorkPackageSummary {
    let links = &work_package["_links"];
    WorkPackageSummary {
        subject: work_package["subject"].as_str().unwrap_or_default().to_string(),
        type_name: links["type"]["title"].as_str().map(str::to_string),
        status_name: links["status"]["title"].as_str().map(str::to_string),
        project_name: links["project"]["title"].as_str().map(str::to_string),
    }
}

async fn get_json(
    client: &reqwest::Client,
    endpoint: &str,
    query: &[(&str, &str)],
    auth_value: &str,
) -> Result<serde_json::Value, String> {
    let response = client
        .get(endpoint)
        .query(query)
        .header("Authorization", auth_value)
        .header("Accept", "application/hal+json, application/json")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    response.json().await.map_err(|error| error.to_string())
}

/// Work packages matching `filters`, as raw collection elements.
async fn query_work_packages(
    client: &reqwest::Client,
    clean_url: &str,
    filters: serde_json::Value,
    auth_value: &str,
) -> Result<Vec<serde_json::Value>, String> {
    let endpoint = format!("{}/api/v3/work_packages", clean_url);
    let filters = filters.to_string();
    let page_size = MAX_RELATIONS.to_string();
    let data = get_json(
        client,
        &endpoint,
        &[("filters", filters.as_str()), ("pageSize", page_size.as_str())],
        auth_value,
    )
    .await?;
    Ok(data["_embedded"]["elements"].as_array().cloned().unwrap_or_default())
}

pub(crate) async fn fetch_work_package_relations(
    url: String,
    token: String,
    ticket: String,
) -> Result<Vec<WorkPackageRelationItem>, String> {
    let raw_ticket = ticket.trim().trim_start_matches('#').to_string();
    let ticket_id: i64 = raw_ticket.parse().map_err(|_| "Invalid ticket id".to_string())?;
    let clean_url = sanitize_url(&url);
    let auth_value = build_auth_header(&token);
    let client = build_http_client(15)?;

    let work_package_endpoint = format!("{}/api/v3/work_packages/{}", clean_url, ticket_id);
    let relation_endpoint = format!("{}/api/v3/relations", clean_url);
    let involved = serde_json::json!([{ "involved": { "operator": "=", "values": [raw_ticket] } }]).to_string();
    let page_size = MAX_RELATIONS.to_string();
    let children_filter = serde_json::json!([{ "parent": { "operator": "=", "values": [raw_ticket] } }]);

    let work_package = get_json(&client, &work_package_endpoint, &[], &auth_value).await?;
    let relations = get_json(
        &client,
        &relation_endpoint,
        &[("filters", involved.as_str()), ("pageSize", page_size.as_str())],
        &auth_value,
    )
    .await?;
    // Children are optional: older servers may reject the `parent` filter.
    let children = query_work_packages(&client, &clean_url, children_filter, &auth_value)
        .await
        .unwrap_or_default();

    let mut pending: Vec<PendingRelation> = Vec::new();

    let parent_link = &work_package["_links"]["parent"];
    if let Some(parent_id) = id_from_href(parent_link["href"].as_str()) {
        pending.push(PendingRelation {
            relation_id: None,
            relation_type: "parent".to_string(),
            work_package_id: parent_id,
            fallback_subject: parent_link["title"].as_str().map(str::to_string),
            description: None,
        });
    }

    for relation in relations["_embedded"]["elements"].as_array().into_iter().flatten() {
        let links = &relation["_links"];
        let from = id_from_href(links["from"]["href"].as_str());
        let to = id_from_href(links["to"]["href"].as_str());
        let relation_type = relation["type"].as_str().unwrap_or("relates");
        let (other, other_link, seen_type) = match (from, to) {
            (Some(from), Some(to)) if from == ticket_id => (to, &links["to"], relation_type.to_string()),
            (Some(from), Some(to)) if to == ticket_id => (
                from,
                &links["from"],
                relation["reverseType"]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| reverse_relation_type(relation_type)),
            ),
            _ => continue,
        };
        pending.push(PendingRelation {
            relation_id: relation["id"].as_i64(),
            relation_type: seen_type,
            work_package_id: other,
            fallback_subject: other_link["title"].as_str().map(str::to_string),
            description: relation["description"]
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_string),
        });
    }

    // Subject, type, status and project of the related work packages in one request.
    let mut summaries: HashMap<i64, WorkPackageSummary> = HashMap::new();
    let mut other_ids: Vec<String> = pending.iter().map(|p| p.work_package_id.to_string()).collect();
    other_ids.sort();
    other_ids.dedup();
    if !other_ids.is_empty() {
        let filters = serde_json::json!([{ "id": { "operator": "=", "values": other_ids } }]);
        if let Ok(elements) = query_work_packages(&client, &clean_url, filters, &auth_value).await {
            for element in &elements {
                if let Some(id) = element["id"].as_i64() {
                    summaries.insert(id, summary_of(element));
                }
            }
        }
    }

    let mut items: Vec<WorkPackageRelationItem> = pending
        .into_iter()
        .map(|p| {
            let summary = summaries.get(&p.work_package_id);
            WorkPackageRelationItem {
                relation_id: p.relation_id,
                relation_type: p.relation_type,
                work_package_id: p.work_package_id,
                subject: summary
                    .map(|s| s.subject.clone())
                    .filter(|subject| !subject.is_empty())
                    .or(p.fallback_subject)
                    .unwrap_or_default(),
                type_name: summary.and_then(|s| s.type_name.clone()),
                status_name: summary.and_then(|s| s.status_name.clone()),
                project_name: summary.and_then(|s| s.project_name.clone()),
                description: p.description,
            }
        })
        .collect();

    for child in &children {
        let Some(id) = child["id"].as_i64() else { continue };
        let summary = summary_of(child);
        items.push(WorkPackageRelationItem {
            relation_id: None,
            relation_type: "child".to_string(),
            work_package_id: id,
            subject: summary.subject,
            type_name: summary.type_name,
            status_name: summary.status_name,
            project_name: summary.project_name,
            description: None,
        });
    }

    Ok(items)
}
