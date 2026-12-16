//! `openproject_account` table: owner of the local activities, favorites and cached statistics.
//!
//! An account is a server plus a user login, so a renewed token keeps its data. Until the login is
//! known (offline change) it is recognised by the token and merged later.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use rusqlite::{params, Connection, OptionalExtension, Result, Transaction, TransactionBehavior};

use crate::model::config::AppConfig;
use crate::repository::config;

/// Owner of the rows saved before any account was configured.
pub(crate) const NO_ACCOUNT: i64 = 0;

pub(crate) fn init_tables(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS openproject_account (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            url TEXT NOT NULL,
            login TEXT NOT NULL DEFAULT '',
            token_hash TEXT NOT NULL,
            UNIQUE (url, token_hash)
        );",
    )?;
    let _ = conn.execute("ALTER TABLE activities ADD COLUMN account_id INTEGER NOT NULL DEFAULT 0", []);
    conn.execute("CREATE INDEX IF NOT EXISTS idx_activities_account ON activities(account_id, date)", [])?;
    if !has_favorite_account(conn)? {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        if !has_favorite_account(&tx)? {
            tx.execute_batch(
                "CREATE TABLE favorite_ticket_new (
                    account_id INTEGER NOT NULL DEFAULT 0,
                    ticket TEXT NOT NULL,
                    title TEXT NOT NULL,
                    project_id TEXT,
                    project_name TEXT,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (account_id, ticket)
                );
                INSERT INTO favorite_ticket_new (ticket, title, project_id, project_name, created_at)
                SELECT ticket, title, project_id, project_name, created_at FROM favorite_tickets;
                DROP TABLE favorite_tickets;
                ALTER TABLE favorite_ticket_new RENAME TO favorite_tickets;",
            )?;
        }
        tx.commit()?;
    }
    Ok(())
}

fn has_favorite_account(conn: &Connection) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('favorite_tickets') WHERE name = 'account_id')",
        [],
        |row| row.get(0),
    )
}

/// Account of the saved configuration. Rows without an owner are assigned to it.
pub(crate) fn current_account(conn: &Connection) -> Result<i64> {
    let Some(config) = config::load_config(conn)? else {
        return Ok(NO_ACCOUNT);
    };
    if config.openproject_token.trim().is_empty() {
        return Ok(NO_ACCOUNT);
    }
    let url = normalize_url(&config);
    let hash = hash_token(&config.openproject_token);
    let login = config.user_login.unwrap_or_default().trim().to_lowercase();

    let known: Option<i64> = conn
        .query_row(
            "SELECT id FROM openproject_account WHERE url = ?1 AND token_hash = ?2 AND (login = ?3 OR ?3 = '')",
            params![url, hash, login],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(id) = known {
        if !has_unowned_row(conn)? {
            return Ok(id);
        }
    }

    let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let id = match known {
        Some(id) => id,
        None => register(&tx, &url, &hash, &login)?,
    };
    move_rows(&tx, NO_ACCOUNT, id)?;
    tx.commit()?;
    Ok(id)
}

fn register(conn: &Connection, url: &str, hash: &str, login: &str) -> Result<i64> {
    let by_token: Option<(i64, String)> = conn
        .query_row(
            "SELECT id, login FROM openproject_account WHERE url = ?1 AND token_hash = ?2",
            params![url, hash],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let by_login: Option<i64> = if login.is_empty() {
        None
    } else {
        conn.query_row(
            "SELECT id FROM openproject_account WHERE url = ?1 AND login = ?2",
            params![url, login],
            |row| row.get(0),
        )
        .optional()?
    };
    match (by_token, by_login) {
        (Some((id, _)), None) => {
            if !login.is_empty() {
                conn.execute("UPDATE openproject_account SET login = ?1 WHERE id = ?2", params![login, id])?;
            }
            Ok(id)
        }
        (token_account, Some(id)) => {
            if let Some((old, _)) = token_account.filter(|(old, _)| *old != id) {
                move_rows(conn, old, id)?;
                conn.execute("DELETE FROM openproject_account WHERE id = ?1", params![old])?;
            }
            conn.execute("UPDATE openproject_account SET token_hash = ?1 WHERE id = ?2", params![hash, id])?;
            Ok(id)
        }
        (None, None) => {
            conn.execute(
                "INSERT INTO openproject_account (url, login, token_hash) VALUES (?1, ?2, ?3)",
                params![url, login, hash],
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

fn has_unowned_row(conn: &Connection) -> Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM activities WHERE account_id = 0)
             OR EXISTS(SELECT 1 FROM favorite_tickets WHERE account_id = 0)",
        [],
        |row| row.get(0),
    )
}

fn move_rows(conn: &Connection, from: i64, to: i64) -> Result<()> {
    conn.execute("UPDATE activities SET account_id = ?2 WHERE account_id = ?1", params![from, to])?;
    conn.execute("UPDATE OR IGNORE favorite_tickets SET account_id = ?2 WHERE account_id = ?1", params![from, to])?;
    // Left over: favorites the target account already had.
    conn.execute("DELETE FROM favorite_tickets WHERE account_id = ?1", params![from])?;
    Ok(())
}

/// Whether both configurations use the same server and token.
pub(crate) fn same_connection(a: &AppConfig, b: &AppConfig) -> bool {
    normalize_url(a) == normalize_url(b) && a.openproject_token.trim() == b.openproject_token.trim()
}

fn normalize_url(config: &AppConfig) -> String {
    crate::openproject::url::sanitize_url(&config.openproject_url)
}

/// The token is already in `app_config`; only a hash is kept here to recognise it.
fn hash_token(token: &str) -> String {
    let mut hasher = DefaultHasher::new();
    token.trim().hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::repository::{activity, favorite_ticket};

    pub(crate) fn use_account(conn: &Connection, url: &str, token: &str, login: &str) -> i64 {
        let config = serde_json::from_value(serde_json::json!({
            "entry_time": "08:00", "exit_time": "17:00", "lunch_minutes": 60,
            "openproject_url": url, "openproject_token": token, "user_login": login,
            "theme_mode": "light", "primary_color": "blue", "is_configured": true
        }))
        .unwrap();
        config::save_config(conn, &config).unwrap();
        current_account(conn).unwrap()
    }

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        crate::repository::migration::init_tables(&conn).unwrap();
        conn
    }

    fn add_activity(conn: &Connection, id: &str, account: i64) {
        let record = serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "minutes": 10, "date": "2026-12-01"
        }))
        .unwrap();
        activity::save_activity(conn, account, &record).unwrap();
    }

    fn add_favorite(conn: &Connection, account: i64, title: &str) {
        let record =
            serde_json::from_value(serde_json::json!({ "ticket": "7", "title": title })).unwrap();
        favorite_ticket::save_favorite_ticket(conn, account, &record).unwrap();
    }

    fn ids(conn: &Connection, account: i64) -> Vec<String> {
        activity::load_activities(conn, account, None).unwrap().into_iter().map(|a| a.id).collect()
    }

    #[test]
    fn each_account_keeps_its_own_rows() {
        let conn = setup();
        let a = use_account(&conn, "https://a.test", "t1", "ana");
        add_activity(&conn, "a1", a);
        add_favorite(&conn, a, "From A");
        let b = use_account(&conn, "https://b.test", "t2", "ana");
        assert_ne!(a, b);
        assert!(ids(&conn, b).is_empty());
        add_favorite(&conn, b, "From B");
        activity::clear_activities_for_date(&conn, b, "2026-12-01").unwrap();

        assert_eq!(use_account(&conn, "https://a.test/api/v3", "t1", "ana"), a);
        assert_eq!(ids(&conn, a), ["a1"]);
        assert_eq!(favorite_ticket::load_favorite_tickets(&conn, a).unwrap()[0].title, "From A");
    }

    #[test]
    fn renewed_token_keeps_the_account() {
        let conn = setup();
        let a = use_account(&conn, "https://a.test", "t1", "Ana");
        assert_eq!(use_account(&conn, "https://a.test", "t2", "ana"), a);
    }

    #[test]
    fn offline_change_is_merged_when_the_login_arrives() {
        let conn = setup();
        let a = use_account(&conn, "https://a.test", "t1", "ana");
        add_activity(&conn, "a1", a);
        let provisional = use_account(&conn, "https://a.test", "t2", "");
        assert_ne!(provisional, a);
        add_activity(&conn, "a2", provisional);
        assert_eq!(use_account(&conn, "https://a.test", "t2", "ana"), a);
        assert_eq!(ids(&conn, a).len(), 2);
    }

    #[test]
    fn previous_version_rows_go_to_the_configured_account() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE activities (id TEXT PRIMARY KEY, name TEXT NOT NULL, minutes INTEGER NOT NULL,
                seconds INTEGER DEFAULT 0, date TEXT NOT NULL, project_id TEXT, project_name TEXT, ticket TEXT,
                ticket_title TEXT, status_id TEXT, status_name TEXT, status_color TEXT, version_id TEXT,
                version_name TEXT, board_id TEXT, board_column_id TEXT, board_column_name TEXT,
                synced INTEGER DEFAULT 0, timer_seconds INTEGER DEFAULT 0, timer_state TEXT DEFAULT 'idle',
                created_at TEXT NOT NULL);
             CREATE TABLE favorite_tickets (ticket TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT,
                project_name TEXT, created_at TEXT NOT NULL);
             INSERT INTO activities (id, name, minutes, date, created_at) VALUES ('old', 'x', 5, '2026-12-01', '1');
             INSERT INTO favorite_tickets (ticket, title, created_at) VALUES ('7', 'Old', '1');",
        )
        .unwrap();
        crate::repository::migration::init_tables(&conn).unwrap();
        crate::repository::migration::init_tables(&conn).unwrap();
        let a = use_account(&conn, "https://a.test", "t1", "ana");
        assert_eq!(ids(&conn, a), ["old"]);
        assert_eq!(favorite_ticket::load_favorite_tickets(&conn, a).unwrap().len(), 1);
    }

    #[test]
    fn leaving_an_account_pauses_its_running_timer() {
        let conn = setup();
        let a = use_account(&conn, "https://a.test", "t1", "ana");
        add_activity(&conn, "a1", a);
        conn.execute(
            "UPDATE activities SET timer_state = 'running', timer_seconds = 30, timer_last_started = 1000",
            [],
        )
        .unwrap();
        activity::pause_running_timers(&conn, a, 61_000).unwrap();
        let paused = &activity::load_activities(&conn, a, None).unwrap()[0];
        assert_eq!(paused.timer_state.as_deref(), Some("paused"));
        assert_eq!(paused.timer_seconds, Some(90));
    }
}
