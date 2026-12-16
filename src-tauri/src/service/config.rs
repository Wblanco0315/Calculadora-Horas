//! Saving the configuration and what an OpenProject account change implies for the local data.

use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter};

use crate::model::config::AppConfig;
use crate::repository::account::{current_account, same_connection};
use crate::repository::connection::open_connection;
use crate::repository::{activity, config};

pub(crate) fn save(app: &AppHandle, new_config: &AppConfig) -> Result<(), String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    let write = || -> rusqlite::Result<bool> {
        let previous = config::load_config(&conn)?;
        let previous_account = current_account(&conn)?;
        config::save_config(&conn, new_config)?;
        if current_account(&conn)? == previous_account {
            return Ok(false);
        }
        let same = previous.is_some_and(|p| same_connection(&p, new_config));
        if !same {
            // Hidden with its account, a running timer would keep counting until the user returns.
            let now_ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
            activity::pause_running_timers(&conn, previous_account, now_ms)?;
        }
        Ok(same)
    };
    // The login arrived later and identified the account: its activities and favorites are available now.
    if write().map_err(|e| e.to_string())? {
        let _ = app.emit("db-changed", ());
    }
    Ok(())
}
