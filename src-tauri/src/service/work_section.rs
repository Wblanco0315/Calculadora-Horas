//! Package sections: the tabs of a work node (built-in Información, Subpaquetes and Repositorios,
//! plus custom Página, Kanban, Todo and Calendario sections), their content and the templates
//! saved by the user.
//!
//! Section mutations return the node's sections; content mutations return the whole
//! `SectionData` of the section, so the frontend replaces its state in one step.

use rusqlite::Connection;

use crate::model::work_section::{
    kind, KanbanColumnInput, SectionData, SectionSpec, WorkEventInput, WorkItemInput, WorkSection,
    WorkSectionInput, WorkTemplate,
};
use crate::repository::{work_node, work_section};
use crate::service::work_node::error as work_error;

/// Stable error codes shared with the frontend (`work.error.<code>`).
pub(crate) mod error {
    pub(crate) const INVALID_SECTION: &str = "invalid_section";
    pub(crate) const SECTION_REQUIRED: &str = "section_required";
    pub(crate) const TITLE_REQUIRED: &str = "title_required";
    pub(crate) const INVALID_DATE: &str = "invalid_date";
}

const MAX_TITLE_LENGTH: usize = 120;

fn db<T>(result: rusqlite::Result<T>) -> Result<T, String> {
    result.map_err(|e| e.to_string())
}

fn clean_title(title: &str) -> String {
    title.trim().chars().take(MAX_TITLE_LENGTH).collect()
}

/// Random v4 UUID without an extra dependency (ids only need to be unique locally).
fn new_id() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut bytes = [0u8; 16];
    for chunk in bytes.chunks_mut(8) {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
        chunk.copy_from_slice(&hasher.finish().to_le_bytes()[..chunk.len()]);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Tabs of a node that has none: the three built-in ones.
pub(crate) fn default_specs() -> Vec<SectionSpec> {
    kind::BUILT_IN
        .iter()
        .map(|k| SectionSpec { kind: (*k).to_string(), title: String::new(), columns: Vec::new() })
        .collect()
}

/// Creates the tabs of a node from specs. Información is always present (first when missing),
/// each built-in tab appears at most once and unknown kinds are skipped.
pub(crate) fn create_sections(conn: &Connection, node_id: &str, specs: &[SectionSpec]) -> Result<(), String> {
    let mut specs: Vec<&SectionSpec> = specs.iter().filter(|spec| kind::ALL.contains(&spec.kind.as_str())).collect();
    let info = SectionSpec { kind: kind::INFO.into(), title: String::new(), columns: Vec::new() };
    if !specs.iter().any(|spec| spec.kind == kind::INFO) {
        specs.insert(0, &info);
    }
    let mut seen_built_in: Vec<&str> = Vec::new();
    for spec in specs {
        if kind::is_built_in(&spec.kind) {
            if seen_built_in.contains(&spec.kind.as_str()) {
                continue;
            }
            seen_built_in.push(&spec.kind);
        }
        insert_one(conn, &new_id(), node_id, spec)?;
    }
    Ok(())
}

/// Appends one section with its initial kanban columns.
fn insert_one(conn: &Connection, id: &str, node_id: &str, spec: &SectionSpec) -> Result<(), String> {
    let title = if kind::is_built_in(&spec.kind) { String::new() } else { clean_title(&spec.title) };
    db(work_section::insert_section(conn, id, node_id, &spec.kind, &title))?;
    if spec.kind == kind::KANBAN {
        for column in spec.columns.iter().map(|c| clean_title(c)).filter(|c| !c.is_empty()) {
            db(work_section::upsert_column(
                conn,
                &KanbanColumnInput { id: new_id(), section_id: id.to_string(), title: column, color: None },
            ))?;
        }
    }
    Ok(())
}

pub(crate) fn get_sections(conn: &Connection, node_id: &str) -> Result<Vec<WorkSection>, String> {
    if !db(work_node::exists(conn, node_id))? {
        return Err(work_error::NOT_FOUND.to_string());
    }
    let sections = db(work_section::load_sections(conn, node_id))?;
    if sections.is_empty() {
        create_sections(conn, node_id, &default_specs())?;
        return db(work_section::load_sections(conn, node_id));
    }
    Ok(sections)
}

/// Creates a section (new id, appended at the end) or renames it.
pub(crate) fn save_section(conn: &Connection, input: WorkSectionInput) -> Result<Vec<WorkSection>, String> {
    match db(work_section::find_section(conn, &input.id))? {
        Some(existing) => {
            if kind::is_built_in(&existing.kind) {
                return Err(error::INVALID_SECTION.to_string());
            }
            let title = clean_title(&input.title);
            if title.is_empty() {
                return Err(error::TITLE_REQUIRED.to_string());
            }
            db(work_section::rename_section(conn, &existing.id, &title))?;
            get_sections(conn, &existing.node_id)
        }
        None => {
            if !kind::ALL.contains(&input.kind.as_str()) {
                return Err(error::INVALID_SECTION.to_string());
            }
            let sections = get_sections(conn, &input.node_id)?;
            if kind::is_built_in(&input.kind) && sections.iter().any(|s| s.kind == input.kind) {
                return Err(error::INVALID_SECTION.to_string());
            }
            if !kind::is_built_in(&input.kind) && clean_title(&input.title).is_empty() {
                return Err(error::TITLE_REQUIRED.to_string());
            }
            insert_one(conn, &input.id, &input.node_id, &SectionSpec {
                kind: input.kind.clone(),
                title: input.title.clone(),
                columns: input.columns.clone(),
            })?;
            get_sections(conn, &input.node_id)
        }
    }
}

pub(crate) fn save_section_content(conn: &Connection, id: &str, content: &str) -> Result<(), String> {
    let section = require_section(conn, id)?;
    if section.kind != kind::PAGE {
        return Err(error::INVALID_SECTION.to_string());
    }
    db(work_section::set_section_content(conn, id, content))?;
    Ok(())
}

pub(crate) fn reorder_sections(conn: &Connection, node_id: &str, ordered_ids: &[String]) -> Result<Vec<WorkSection>, String> {
    get_sections(conn, node_id)?;
    db(work_section::reorder_sections(conn, node_id, ordered_ids))?;
    get_sections(conn, node_id)
}

/// Deletes a section and everything in it. Información cannot be removed.
pub(crate) fn delete_section(conn: &Connection, id: &str) -> Result<Vec<WorkSection>, String> {
    let section = require_section(conn, id)?;
    if section.kind == kind::INFO {
        return Err(error::INVALID_SECTION.to_string());
    }
    db(work_section::delete_section(conn, id))?;
    get_sections(conn, &section.node_id)
}

fn require_section(conn: &Connection, id: &str) -> Result<WorkSection, String> {
    db(work_section::find_section(conn, id))?.ok_or_else(|| work_error::NOT_FOUND.to_string())
}

fn require_kind(conn: &Connection, id: &str, allowed: &[&str]) -> Result<WorkSection, String> {
    let section = require_section(conn, id)?;
    if !allowed.contains(&section.kind.as_str()) {
        return Err(error::INVALID_SECTION.to_string());
    }
    Ok(section)
}

pub(crate) fn get_section_data(conn: &Connection, section_id: &str) -> Result<SectionData, String> {
    require_section(conn, section_id)?;
    db(work_section::load_section_data(conn, section_id))
}

// ---------------------------------------------------------------- kanban columns

pub(crate) fn save_column(conn: &Connection, mut input: KanbanColumnInput) -> Result<SectionData, String> {
    require_kind(conn, &input.section_id, &[kind::KANBAN])?;
    if let Some(owner) = db(work_section::find_column_section(conn, &input.id))? {
        if owner != input.section_id {
            return Err(error::INVALID_SECTION.to_string());
        }
    }
    input.title = clean_title(&input.title);
    if input.title.is_empty() {
        return Err(error::TITLE_REQUIRED.to_string());
    }
    input.color = input.color.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    db(work_section::upsert_column(conn, &input))?;
    get_section_data(conn, &input.section_id)
}

pub(crate) fn reorder_columns(conn: &Connection, section_id: &str, ordered_ids: &[String]) -> Result<SectionData, String> {
    require_kind(conn, section_id, &[kind::KANBAN])?;
    db(work_section::reorder_columns(conn, section_id, ordered_ids))?;
    get_section_data(conn, section_id)
}

pub(crate) fn delete_column(conn: &Connection, id: &str) -> Result<SectionData, String> {
    let section_id = db(work_section::find_column_section(conn, id))?.ok_or_else(|| work_error::NOT_FOUND.to_string())?;
    db(work_section::delete_column(conn, id))?;
    get_section_data(conn, &section_id)
}

// ---------------------------------------------------------------- items

pub(crate) fn save_item(conn: &Connection, mut input: WorkItemInput) -> Result<SectionData, String> {
    let section = require_kind(conn, &input.section_id, &[kind::KANBAN, kind::TODO])?;
    if let Some(owner) = db(work_section::find_item_section(conn, &input.id))? {
        if owner != input.section_id {
            return Err(error::INVALID_SECTION.to_string());
        }
    }
    if section.kind == kind::KANBAN {
        let column = input.column_id.as_deref().ok_or_else(|| error::SECTION_REQUIRED.to_string())?;
        if db(work_section::find_column_section(conn, column))?.as_deref() != Some(input.section_id.as_str()) {
            return Err(error::SECTION_REQUIRED.to_string());
        }
    } else {
        input.column_id = None;
    }
    input.title = input.title.trim().chars().take(500).collect();
    if input.title.is_empty() {
        return Err(error::TITLE_REQUIRED.to_string());
    }
    input.due_date = input.due_date.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    if let Some(date) = input.due_date.as_deref() {
        if !is_date(date) {
            return Err(error::INVALID_DATE.to_string());
        }
    }
    input.ticket_id = input.ticket_id.filter(|id| *id > 0);
    db(work_section::upsert_item(conn, &input))?;
    get_section_data(conn, &input.section_id)
}

/// Moves an item to `column_id` (kanban) or within its list (to-do) and stores the new order of
/// the target list (`ordered_ids`, including the item).
pub(crate) fn move_item(
    conn: &Connection,
    id: &str,
    column_id: Option<String>,
    ordered_ids: &[String],
) -> Result<SectionData, String> {
    let section_id = db(work_section::find_item_section(conn, id))?.ok_or_else(|| work_error::NOT_FOUND.to_string())?;
    let section = require_section(conn, &section_id)?;
    let column_id = if section.kind == kind::KANBAN {
        let column = column_id.ok_or_else(|| error::SECTION_REQUIRED.to_string())?;
        if db(work_section::find_column_section(conn, &column))?.as_deref() != Some(section_id.as_str()) {
            return Err(error::SECTION_REQUIRED.to_string());
        }
        Some(column)
    } else {
        None
    };
    db(work_section::move_item(conn, id, column_id.as_deref(), ordered_ids))?;
    get_section_data(conn, &section_id)
}

pub(crate) fn delete_item(conn: &Connection, id: &str) -> Result<SectionData, String> {
    let section_id = db(work_section::find_item_section(conn, id))?.ok_or_else(|| work_error::NOT_FOUND.to_string())?;
    db(work_section::delete_item(conn, id))?;
    get_section_data(conn, &section_id)
}

// ---------------------------------------------------------------- events

pub(crate) fn save_event(conn: &Connection, mut input: WorkEventInput) -> Result<SectionData, String> {
    require_kind(conn, &input.section_id, &[kind::CALENDAR])?;
    if let Some(owner) = db(work_section::find_event_section(conn, &input.id))? {
        if owner != input.section_id {
            return Err(error::INVALID_SECTION.to_string());
        }
    }
    input.title = input.title.trim().chars().take(500).collect();
    if input.title.is_empty() {
        return Err(error::TITLE_REQUIRED.to_string());
    }
    input.start_at = input.start_at.trim().to_string();
    input.end_at = input.end_at.map(|d| d.trim().to_string()).filter(|d| !d.is_empty());
    let valid = |value: &str| if input.all_day { is_date(value) } else { is_date_time(value) || is_date(value) };
    if !valid(&input.start_at) || input.end_at.as_deref().is_some_and(|end| !valid(end)) {
        return Err(error::INVALID_DATE.to_string());
    }
    if input.end_at.as_deref().is_some_and(|end| end < input.start_at.as_str()) {
        return Err(error::INVALID_DATE.to_string());
    }
    input.color = input.color.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    input.ticket_id = input.ticket_id.filter(|id| *id > 0);
    db(work_section::upsert_event(conn, &input))?;
    get_section_data(conn, &input.section_id)
}

pub(crate) fn delete_event(conn: &Connection, id: &str) -> Result<SectionData, String> {
    let section_id = db(work_section::find_event_section(conn, id))?.ok_or_else(|| work_error::NOT_FOUND.to_string())?;
    db(work_section::delete_event(conn, id))?;
    get_section_data(conn, &section_id)
}

/// `YYYY-MM-DD`.
fn is_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let digits = |range: std::ops::Range<usize>| value[range].chars().all(|c| c.is_ascii_digit());
    if !(digits(0..4) && digits(5..7) && digits(8..10)) {
        return false;
    }
    let month: u32 = value[5..7].parse().unwrap_or(0);
    let day: u32 = value[8..10].parse().unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&day)
}

/// `YYYY-MM-DDTHH:MM`.
fn is_date_time(value: &str) -> bool {
    if value.len() != 16 || value.as_bytes()[10] != b'T' || value.as_bytes()[13] != b':' {
        return false;
    }
    let hour: u32 = value[11..13].parse().unwrap_or(99);
    let minute: u32 = value[14..16].parse().unwrap_or(99);
    is_date(&value[..10]) && hour < 24 && minute < 60
}

// ---------------------------------------------------------------- templates

pub(crate) fn get_templates(conn: &Connection) -> Result<Vec<WorkTemplate>, String> {
    db(work_section::load_templates(conn))
}

pub(crate) fn save_template(conn: &Connection, mut template: WorkTemplate) -> Result<Vec<WorkTemplate>, String> {
    template.name = clean_title(&template.name);
    if template.name.is_empty() {
        return Err(work_error::NAME_REQUIRED.to_string());
    }
    if db(work_section::template_name_taken(conn, &template.id, &template.name))? {
        return Err(work_error::DUPLICATE_NAME.to_string());
    }
    template.sections.retain(|spec| kind::ALL.contains(&spec.kind.as_str()));
    for spec in &mut template.sections {
        spec.title = if kind::is_built_in(&spec.kind) { String::new() } else { clean_title(&spec.title) };
        spec.columns = spec.columns.iter().map(|c| clean_title(c)).filter(|c| !c.is_empty()).collect();
        if spec.kind != kind::KANBAN {
            spec.columns.clear();
        }
    }
    db(work_section::upsert_template(conn, &template))?;
    get_templates(conn)
}

pub(crate) fn delete_template(conn: &Connection, id: &str) -> Result<Vec<WorkTemplate>, String> {
    db(work_section::delete_template(conn, id))?;
    get_templates(conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::migration;

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migration::init_tables(&conn).unwrap();
        conn.execute(
            "INSERT INTO work_node (id, parent_id, name, created_at, updated_at) VALUES ('n', NULL, 'N', '0', '0')",
            [],
        )
        .unwrap();
        conn
    }

    fn section_input(id: &str, kind: &str, title: &str, columns: &[&str]) -> WorkSectionInput {
        WorkSectionInput {
            id: id.into(),
            node_id: "n".into(),
            kind: kind.into(),
            title: title.into(),
            columns: columns.iter().map(|c| c.to_string()).collect(),
        }
    }

    fn item(id: &str, section: &str, column: Option<&str>, title: &str) -> WorkItemInput {
        WorkItemInput {
            id: id.into(),
            section_id: section.into(),
            column_id: column.map(Into::into),
            title: title.into(),
            notes: String::new(),
            done: false,
            due_date: None,
            ticket_id: None,
        }
    }

    #[test]
    fn nodes_get_the_built_in_tabs_and_info_cannot_be_removed() {
        let conn = setup();
        let sections = get_sections(&conn, "n").unwrap();
        let kinds: Vec<&str> = sections.iter().map(|s| s.kind.as_str()).collect();
        assert_eq!(kinds, ["info", "subpackages", "repositories"]);
        assert_eq!(delete_section(&conn, &sections[0].id).unwrap_err(), error::INVALID_SECTION);

        // A built-in tab can be hidden and added back once.
        let repos = sections[2].id.clone();
        assert_eq!(delete_section(&conn, &repos).unwrap().len(), 2);
        save_section(&conn, section_input("r2", "repositories", "", &[])).unwrap();
        assert!(save_section(&conn, section_input("r3", "repositories", "", &[])).is_err());
    }

    #[test]
    fn custom_sections_are_created_renamed_and_reordered() {
        let conn = setup();
        let sections = save_section(&conn, section_input("k", "kanban", " Sprint ", &["Por hacer", "Hecho", " "])).unwrap();
        assert_eq!(sections.last().unwrap().title, "Sprint");
        assert_eq!(get_section_data(&conn, "k").unwrap().columns.len(), 2);
        assert_eq!(save_section(&conn, section_input("p", "page", "  ", &[])).unwrap_err(), error::TITLE_REQUIRED);

        save_section(&conn, section_input("p", "page", "Notas", &[])).unwrap();
        save_section(&conn, section_input("p", "page", "Acta", &[])).unwrap();
        save_section_content(&conn, "p", "# Hola").unwrap();

        let ids: Vec<String> = get_sections(&conn, "n").unwrap().iter().rev().map(|s| s.id.clone()).collect();
        let reordered = reorder_sections(&conn, "n", &ids).unwrap();
        assert_eq!(reordered[0].id, "p");
        assert_eq!(reordered[0].title, "Acta");
        assert_eq!(reordered[0].content, "# Hola");
    }

    #[test]
    fn kanban_cards_move_between_columns_and_todo_items_reorder() {
        let conn = setup();
        save_section(&conn, section_input("k", "kanban", "Board", &["A", "B"])).unwrap();
        let data = get_section_data(&conn, "k").unwrap();
        let (a, b) = (data.columns[0].id.clone(), data.columns[1].id.clone());

        assert_eq!(save_item(&conn, item("c1", "k", None, "Card")).unwrap_err(), error::SECTION_REQUIRED);
        save_item(&conn, item("c1", "k", Some(&a), "Card 1")).unwrap();
        save_item(&conn, item("c2", "k", Some(&b), "Card 2")).unwrap();
        let data = move_item(&conn, "c1", Some(b.clone()), &["c1".into(), "c2".into()]).unwrap();
        let c1 = data.items.iter().find(|i| i.id == "c1").unwrap();
        assert_eq!(c1.column_id.as_deref(), Some(b.as_str()));
        assert_eq!(c1.sort_order, 0);

        // Deleting a column deletes its cards.
        assert!(delete_column(&conn, &b).unwrap().items.is_empty());

        save_section(&conn, section_input("t", "todo", "Tareas", &[])).unwrap();
        save_item(&conn, item("t1", "t", Some(&a), "Uno")).unwrap();
        let mut two = item("t2", "t", None, "Dos");
        two.done = true;
        two.due_date = Some("2026-12-24".into());
        save_item(&conn, two).unwrap();
        let data = move_item(&conn, "t2", None, &["t2".into(), "t1".into()]).unwrap();
        assert_eq!(data.items[0].id, "t2");
        assert!(data.items[0].done);
        assert!(data.items.iter().all(|i| i.column_id.is_none()));

        let mut bad = item("t3", "t", None, "Tres");
        bad.due_date = Some("24/12/2026".into());
        assert_eq!(save_item(&conn, bad).unwrap_err(), error::INVALID_DATE);
    }

    #[test]
    fn calendar_events_validate_their_dates() {
        let conn = setup();
        save_section(&conn, section_input("c", "calendar", "Agenda", &[])).unwrap();
        let event = |id: &str, start: &str, end: Option<&str>, all_day: bool| WorkEventInput {
            id: id.into(),
            section_id: "c".into(),
            title: "Reunión".into(),
            notes: String::new(),
            start_at: start.into(),
            end_at: end.map(Into::into),
            all_day,
            color: None,
            ticket_id: Some(42),
        };
        save_event(&conn, event("e1", "2026-12-01T09:00", Some("2026-12-01T10:30"), false)).unwrap();
        save_event(&conn, event("e2", "2026-12-02", None, true)).unwrap();
        assert_eq!(save_event(&conn, event("e3", "2026-12-01T09:00", Some("2026-11-30T09:00"), false)).unwrap_err(), error::INVALID_DATE);
        assert_eq!(save_event(&conn, event("e4", "mañana", None, true)).unwrap_err(), error::INVALID_DATE);
        let data = delete_event(&conn, "e2").unwrap();
        assert_eq!(data.events.len(), 1);
        assert_eq!(data.events[0].ticket_id, Some(42));

        // A section of another kind does not take events.
        save_section(&conn, section_input("t", "todo", "Tareas", &[])).unwrap();
        let mut wrong = event("e5", "2026-12-02", None, true);
        wrong.section_id = "t".into();
        assert_eq!(save_event(&conn, wrong).unwrap_err(), error::INVALID_SECTION);
    }

    #[test]
    fn templates_create_the_tabs_of_new_nodes() {
        let conn = setup();
        let template = WorkTemplate {
            id: "tpl".into(),
            name: " Agenda ".into(),
            icon: Some("tablerCalendar".into()),
            color: None,
            sections: vec![
                SectionSpec { kind: "calendar".into(), title: "Agenda".into(), columns: vec!["x".into()] },
                SectionSpec { kind: "kanban".into(), title: "Board".into(), columns: vec!["A".into(), "B".into()] },
                SectionSpec { kind: "unknown".into(), title: "?".into(), columns: vec![] },
            ],
        };
        let templates = save_template(&conn, template.clone()).unwrap();
        assert_eq!(templates[0].name, "Agenda");
        assert_eq!(templates[0].sections.len(), 2);
        assert!(templates[0].sections[0].columns.is_empty());
        let mut duplicate = template.clone();
        duplicate.id = "other".into();
        assert_eq!(save_template(&conn, duplicate).unwrap_err(), work_error::DUPLICATE_NAME);

        conn.execute(
            "INSERT INTO work_node (id, parent_id, name, created_at, updated_at) VALUES ('m', NULL, 'M', '0', '0')",
            [],
        )
        .unwrap();
        create_sections(&conn, "m", &templates[0].sections).unwrap();
        let kinds: Vec<String> = get_sections(&conn, "m").unwrap().into_iter().map(|s| s.kind).collect();
        assert_eq!(kinds, ["info", "calendar", "kanban"]);

        assert!(delete_template(&conn, "tpl").unwrap().is_empty());
    }

    #[test]
    fn migration_gives_old_nodes_their_tabs_and_deleting_a_node_removes_them() {
        let conn = setup();
        migration::init_tables(&conn).unwrap();
        let kinds: Vec<String> = work_section::load_sections(&conn, "n").unwrap().into_iter().map(|s| s.kind).collect();
        assert_eq!(kinds, ["info", "subpackages", "repositories"]);
        migration::init_tables(&conn).unwrap();
        assert_eq!(work_section::load_sections(&conn, "n").unwrap().len(), 3);

        conn.execute("DELETE FROM work_node WHERE id = 'n'", []).unwrap();
        let left: i64 = conn.query_row("SELECT COUNT(*) FROM work_section", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 0);
    }
}
