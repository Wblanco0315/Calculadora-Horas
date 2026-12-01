//! Package sections (the tabs of a work node) and their content: kanban columns, items (kanban
//! cards and to-do tasks), calendar events and user templates.

use serde::{Deserialize, Serialize};

/// Section kinds. The first three are the built-in tabs; the rest are custom sections.
pub(crate) mod kind {
    pub(crate) const INFO: &str = "info";
    pub(crate) const SUBPACKAGES: &str = "subpackages";
    pub(crate) const REPOSITORIES: &str = "repositories";
    pub(crate) const PAGE: &str = "page";
    pub(crate) const KANBAN: &str = "kanban";
    pub(crate) const TODO: &str = "todo";
    pub(crate) const CALENDAR: &str = "calendar";

    pub(crate) const BUILT_IN: [&str; 3] = [INFO, SUBPACKAGES, REPOSITORIES];
    pub(crate) const ALL: [&str; 7] = [INFO, SUBPACKAGES, REPOSITORIES, PAGE, KANBAN, TODO, CALENDAR];

    pub(crate) fn is_built_in(kind: &str) -> bool {
        BUILT_IN.contains(&kind)
    }
}

/// One tab of a package. `title` is empty for built-in tabs (the frontend translates them).
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkSection {
    pub id: String,
    pub node_id: String,
    pub kind: String,
    pub title: String,
    /// Page sections: Markdown body. Empty for the other kinds.
    pub content: String,
    pub sort_order: i64,
}

/// Creates a section (new id) or renames it (existing id). `columns` are the initial kanban columns.
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkSectionInput {
    pub id: String,
    pub node_id: String,
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub columns: Vec<String>,
}

/// Section shape used by templates and by new nodes: kind, title and initial kanban columns.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SectionSpec {
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub columns: Vec<String>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KanbanColumn {
    pub id: String,
    pub section_id: String,
    pub title: String,
    pub color: Option<String>,
    pub sort_order: i64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KanbanColumnInput {
    pub id: String,
    pub section_id: String,
    pub title: String,
    #[serde(default)]
    pub color: Option<String>,
}

/// A kanban card (`column_id` set) or a to-do task (`column_id` empty).
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkItem {
    pub id: String,
    pub section_id: String,
    pub column_id: Option<String>,
    pub title: String,
    pub notes: String,
    pub done: bool,
    /// `YYYY-MM-DD`.
    pub due_date: Option<String>,
    /// Optional OpenProject ticket.
    pub ticket_id: Option<i64>,
    pub sort_order: i64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkItemInput {
    pub id: String,
    pub section_id: String,
    #[serde(default)]
    pub column_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub ticket_id: Option<i64>,
}

/// Calendar event. Dates are local ISO strings: `YYYY-MM-DD` for all-day events, otherwise
/// `YYYY-MM-DDTHH:MM`.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkEvent {
    pub id: String,
    pub section_id: String,
    pub title: String,
    pub notes: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
    pub color: Option<String>,
    pub ticket_id: Option<i64>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkEventInput {
    pub id: String,
    pub section_id: String,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub start_at: String,
    #[serde(default)]
    pub end_at: Option<String>,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub ticket_id: Option<i64>,
}

/// Everything stored in one section: kanban columns, items and events.
#[derive(Debug, Serialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SectionData {
    pub columns: Vec<KanbanColumn>,
    pub items: Vec<WorkItem>,
    pub events: Vec<WorkEvent>,
}

/// Template saved by the user: a name, the package icon and color, and its sections.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkTemplate {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    pub sections: Vec<SectionSpec>,
}
