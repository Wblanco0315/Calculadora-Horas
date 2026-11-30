//! User-defined link types (e.g. "Hotfix", "QA"). Every mutation returns the full list.

use rusqlite::Connection;
use tauri::AppHandle;

use crate::model::code_link::{CodeLinkType, CodeLinkTypeInput};
use crate::repository::code_link_type;
use crate::repository::connection::open_connection;
use crate::service::work_node::error;

const MAX_NAME_LENGTH: usize = 40;

pub(crate) fn list(app: &AppHandle) -> Result<Vec<CodeLinkType>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link_type::load_all(&conn).map_err(|e| e.to_string())
}

pub(crate) fn save(app: &AppHandle, input: CodeLinkTypeInput) -> Result<Vec<CodeLinkType>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    save_with(&conn, input)?;
    code_link_type::load_all(&conn).map_err(|e| e.to_string())
}

pub(crate) fn delete(app: &AppHandle, id: &str) -> Result<Vec<CodeLinkType>, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    code_link_type::delete(&conn, id).map_err(|e| e.to_string())?;
    code_link_type::load_all(&conn).map_err(|e| e.to_string())
}

fn save_with(conn: &Connection, mut input: CodeLinkTypeInput) -> Result<(), String> {
    input.name = input.name.trim().chars().take(MAX_NAME_LENGTH).collect();
    if input.name.is_empty() {
        return Err(error::NAME_REQUIRED.to_string());
    }
    input.color = input.color.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    code_link_type::save(conn, &input).map_err(|e| {
        if e.to_string().contains("UNIQUE constraint failed") {
            error::DUPLICATE_NAME.to_string()
        } else {
            e.to_string()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::migration;

    fn input(id: &str, name: &str) -> CodeLinkTypeInput {
        CodeLinkTypeInput { id: id.into(), name: name.into(), color: Some(" #E11D48 ".into()) }
    }

    #[test]
    fn saves_renames_and_rejects_duplicates() {
        let conn = Connection::open_in_memory().unwrap();
        migration::init_tables(&conn).unwrap();
        save_with(&conn, input("a", "  Hotfix ")).unwrap();
        save_with(&conn, input("b", "QA")).unwrap();
        assert_eq!(save_with(&conn, input("c", "hotfix")).err().as_deref(), Some(error::DUPLICATE_NAME));
        assert_eq!(save_with(&conn, input("d", "  ")).err().as_deref(), Some(error::NAME_REQUIRED));

        save_with(&conn, input("a", "Hotfix urgente")).unwrap();
        let types = code_link_type::load_all(&conn).unwrap();
        assert_eq!(types.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), vec!["Hotfix urgente", "QA"]);
        assert_eq!(types[0].color.as_deref(), Some("#E11D48"));
        assert_eq!(types[1].sort_order, 1);
    }
}
