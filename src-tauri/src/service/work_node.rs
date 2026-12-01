//! Custom work packages: a tree of user-defined nodes with tags inherited from their ancestors.
//!
//! Every mutation returns the full `WorkTree` so the frontend replaces its state in one step.
//! Errors are stable codes (see `error`) that the frontend translates.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;

use crate::model::work_node::{WorkNodeInput, WorkNodeRecord, WorkNodeRow, WorkTree};
use crate::repository::{tag, work_node};
use crate::service::work_section;

/// Stable error codes shared with the frontend (`work.error.<code>`).
pub(crate) mod error {
    pub(crate) const NAME_REQUIRED: &str = "name_required";
    pub(crate) const NOT_FOUND: &str = "not_found";
    pub(crate) const PARENT_NOT_FOUND: &str = "parent_not_found";
    pub(crate) const INVALID_MOVE: &str = "invalid_move";
    pub(crate) const DUPLICATE_NAME: &str = "duplicate_name";
}

const MAX_NAME_LENGTH: usize = 120;

pub(crate) fn get_work_tree(conn: &Connection) -> Result<WorkTree, String> {
    let rows = work_node::load_work_nodes(conn).map_err(|e| e.to_string())?;
    let pairs = work_node::load_work_node_tags(conn).map_err(|e| e.to_string())?;
    let tag_categories = tag::load_tag_categories(conn).map_err(|e| e.to_string())?;

    let mut own_tags: HashMap<String, Vec<String>> = HashMap::new();
    for (node_id, tag_id) in pairs {
        own_tags.entry(node_id).or_default().push(tag_id);
    }
    let parents: HashMap<&str, Option<&str>> =
        rows.iter().map(|row| (row.id.as_str(), row.parent_id.as_deref())).collect();

    let nodes = rows
        .iter()
        .map(|row| to_record(row, &own_tags, &parents))
        .collect();
    Ok(WorkTree { nodes, tag_categories })
}

fn to_record(
    row: &WorkNodeRow,
    own_tags: &HashMap<String, Vec<String>>,
    parents: &HashMap<&str, Option<&str>>,
) -> WorkNodeRecord {
    let tag_ids = own_tags.get(&row.id).cloned().unwrap_or_default();
    let own: HashSet<&String> = tag_ids.iter().collect();

    // Walk up to the root collecting the ancestors' tags (guarding against corrupt cycles).
    let mut inherited_tag_ids: Vec<String> = Vec::new();
    let mut visited: HashSet<&str> = HashSet::from([row.id.as_str()]);
    let mut current = row.parent_id.as_deref();
    while let Some(ancestor) = current {
        if !visited.insert(ancestor) {
            break;
        }
        for tag_id in own_tags.get(ancestor).into_iter().flatten() {
            if !own.contains(tag_id) && !inherited_tag_ids.contains(tag_id) {
                inherited_tag_ids.push(tag_id.clone());
            }
        }
        current = parents.get(ancestor).copied().flatten();
    }

    WorkNodeRecord {
        id: row.id.clone(),
        parent_id: row.parent_id.clone(),
        name: row.name.clone(),
        description: row.description.clone(),
        color: row.color.clone(),
        icon: row.icon.clone(),
        sort_order: row.sort_order,
        archived: row.archived,
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
        tag_ids,
        inherited_tag_ids,
    }
}

/// Creates the node when its id is new, otherwise updates it. Tags are replaced.
pub(crate) fn save_work_node(conn: &mut Connection, input: WorkNodeInput) -> Result<WorkTree, String> {
    let input = normalize(input)?;
    let is_new = !work_node::exists(conn, &input.id).map_err(|e| e.to_string())?;

    if is_new {
        if let Some(parent_id) = input.parent_id.as_deref() {
            if !work_node::exists(conn, parent_id).map_err(|e| e.to_string())? {
                return Err(error::PARENT_NOT_FOUND.to_string());
            }
        }
    }

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if is_new {
        work_node::insert_work_node(&tx, &input).map_err(|e| e.to_string())?;
        let specs = input.sections.clone().unwrap_or_else(work_section::default_specs);
        work_section::create_sections(&tx, &input.id, &specs)?;
    } else {
        work_node::update_work_node(&tx, &input).map_err(|e| e.to_string())?;
    }
    work_node::replace_work_node_tags(&tx, &input.id, &input.tag_ids).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    get_work_tree(conn)
}

fn normalize(mut input: WorkNodeInput) -> Result<WorkNodeInput, String> {
    input.name = input.name.trim().chars().take(MAX_NAME_LENGTH).collect();
    if input.name.is_empty() {
        return Err(error::NAME_REQUIRED.to_string());
    }
    input.description = non_empty(input.description);
    input.color = non_empty(input.color);
    input.icon = non_empty(input.icon);
    input.parent_id = non_empty(input.parent_id);
    input.tag_ids.sort();
    input.tag_ids.dedup();
    Ok(input)
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

/// Moves `id` under `parent_id` (root when `None`) at position `index` among its new siblings.
pub(crate) fn move_work_node(
    conn: &mut Connection,
    id: &str,
    parent_id: Option<String>,
    index: usize,
) -> Result<WorkTree, String> {
    if !work_node::exists(conn, id).map_err(|e| e.to_string())? {
        return Err(error::NOT_FOUND.to_string());
    }
    let parent_id = non_empty(parent_id);
    if let Some(parent) = parent_id.as_deref() {
        if !work_node::exists(conn, parent).map_err(|e| e.to_string())? {
            return Err(error::PARENT_NOT_FOUND.to_string());
        }
        if is_self_or_descendant(conn, parent, id)? {
            return Err(error::INVALID_MOVE.to_string());
        }
    }

    let mut siblings: Vec<String> = work_node::load_child_ids(conn, parent_id.as_deref())
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|sibling| sibling != id)
        .collect();
    siblings.insert(index.min(siblings.len()), id.to_string());

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    work_node::reorder_children(&tx, id, parent_id.as_deref(), &siblings).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;

    get_work_tree(conn)
}

/// True when `candidate` is `ancestor` itself or lies somewhere below it.
fn is_self_or_descendant(conn: &Connection, candidate: &str, ancestor: &str) -> Result<bool, String> {
    let mut visited = HashSet::new();
    let mut current = Some(candidate.to_string());
    while let Some(node) = current {
        if node == ancestor {
            return Ok(true);
        }
        if !visited.insert(node.clone()) {
            return Ok(false);
        }
        current = work_node::find_parent_id(conn, &node).map_err(|e| e.to_string())?;
    }
    Ok(false)
}

pub(crate) fn set_work_node_archived(conn: &Connection, id: &str, archived: bool) -> Result<WorkTree, String> {
    let changed = work_node::set_archived(conn, id, archived).map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(error::NOT_FOUND.to_string());
    }
    get_work_tree(conn)
}

pub(crate) fn delete_work_node(conn: &Connection, id: &str) -> Result<WorkTree, String> {
    work_node::delete_work_node(conn, id).map_err(|e| e.to_string())?;
    get_work_tree(conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::tag::{TagCategoryInput, TagInput};
    use crate::repository::migration::init_tables;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        init_tables(&conn).unwrap();
        conn
    }

    fn node(id: &str, parent: Option<&str>, tags: &[&str]) -> WorkNodeInput {
        WorkNodeInput {
            id: id.into(),
            parent_id: parent.map(Into::into),
            name: format!(" {id} "),
            description: None,
            color: None,
            icon: None,
            tag_ids: tags.iter().map(|t| t.to_string()).collect(),
            sections: None,
        }
    }

    fn find<'a>(tree: &'a WorkTree, id: &str) -> &'a WorkNodeRecord {
        tree.nodes.iter().find(|n| n.id == id).unwrap()
    }

    #[test]
    fn inherits_ancestor_tags_and_blocks_cycles() {
        let mut conn = conn();
        crate::repository::tag::save_tag_category(&conn, &TagCategoryInput { id: "c".into(), name: "Client".into(), color: None }).unwrap();
        crate::repository::tag::save_tag(&conn, &TagInput { id: "bank".into(), category_id: "c".into(), value: "Bank X".into() }).unwrap();
        crate::repository::tag::save_tag(&conn, &TagInput { id: "hn".into(), category_id: "c".into(), value: "HN".into() }).unwrap();

        save_work_node(&mut conn, node("root", None, &["bank"])).unwrap();
        save_work_node(&mut conn, node("qa", Some("root"), &["hn"])).unwrap();
        let tree = save_work_node(&mut conn, node("smoke", Some("qa"), &[])).unwrap();

        assert_eq!(find(&tree, "root").name, "root");
        assert_eq!(find(&tree, "smoke").inherited_tag_ids, vec!["hn", "bank"]);
        assert!(find(&tree, "qa").inherited_tag_ids == vec!["bank"]);

        assert_eq!(move_work_node(&mut conn, "root", Some("smoke".into()), 0).unwrap_err(), error::INVALID_MOVE);
        assert_eq!(save_work_node(&mut conn, node("x", Some("missing"), &[])).unwrap_err(), error::PARENT_NOT_FOUND);

        let tree = move_work_node(&mut conn, "smoke", None, 0).unwrap();
        let smoke = find(&tree, "smoke");
        assert!(smoke.parent_id.is_none() && smoke.inherited_tag_ids.is_empty() && smoke.sort_order == 0);
        assert_eq!(find(&tree, "root").sort_order, 1);

        let tree = delete_work_node(&conn, "root").unwrap();
        assert_eq!(tree.nodes.len(), 1, "children are deleted with their parent");
    }
}
