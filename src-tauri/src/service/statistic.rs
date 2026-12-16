//! Overview time statistics from OpenProject.
//!
//! The user's time entries are read with the same query as the time-cost report (user = `me`,
//! `spent_on` range), summarised per (date, project) and cached in SQLite
//! (`time_entry_daily_statistic`). The overview reads the cache first and refreshes it in the
//! background, so only the small rollup crosses the IPC boundary.

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use tauri::AppHandle;

use crate::model::statistic::{DailyProjectStatistic, TimeStatistics};
use crate::model::time_entry::{PlatformTimeEntryItem, TimeCostReportFilter};
use crate::openproject::time_entry::iso_duration_to_minutes;
use crate::openproject::url::sanitize_url;
use crate::repository::account::current_account;
use crate::repository::config;
use crate::repository::connection::open_connection;
use crate::repository::statistic;
use crate::service::report;

/// Whether the saved configuration still uses this server and token.
fn is_configured(conn: &Connection, url: &str, token: &str) -> rusqlite::Result<bool> {
    Ok(config::load_config(conn)?.is_some_and(|c| {
        sanitize_url(&c.openproject_url) == sanitize_url(url) && c.openproject_token.trim() == token.trim()
    }))
}

/// Cached statistics since `from` plus the local unsynced totals. No network access. A cache that
/// belongs to another account reads as empty and never refreshed.
pub(crate) fn load_cached(app: &AppHandle, from: &str) -> Result<TimeStatistics, String> {
    let conn = open_connection(app).map_err(|e| e.to_string())?;
    read_cached(&conn, from).map_err(|e| e.to_string())
}

fn read_cached(conn: &Connection, from: &str) -> rusqlite::Result<TimeStatistics> {
    let account = current_account(conn)?;
    let unsynced = statistic::load_unsynced(conn, account)?;
    if statistic::load_account(conn)? != Some(account) {
        return Ok(TimeStatistics { days: Vec::new(), unsynced, refreshed_at: None });
    }
    Ok(TimeStatistics {
        days: statistic::load_time_entry_statistics(conn, from)?,
        unsynced,
        refreshed_at: statistic::load_refreshed_at(conn)?,
    })
}

/// Reads the user's OpenProject time entries between `from` and `to`, replaces the cache and
/// returns the fresh statistics. On any OpenProject error the cache is left untouched.
pub(crate) async fn refresh(
    app: &AppHandle,
    url: String,
    token: String,
    from: String,
    to: String,
) -> Result<TimeStatistics, String> {
    let filter = TimeCostReportFilter {
        user_id: Some("me".to_string()),
        spent_on_from: Some(from.clone()),
        spent_on_to: Some(to.clone()),
        ..TimeCostReportFilter::default()
    };
    let entries = report::fetch_time_cost_report_entries(&url, &token, &filter).await?;
    let rows = summarize(&entries);

    let refreshed_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let mut conn = open_connection(app).map_err(|e| e.to_string())?;
    // The account may have changed while OpenProject was answering.
    if is_configured(&conn, &url, &token).map_err(|e| e.to_string())? {
        let account = current_account(&conn).map_err(|e| e.to_string())?;
        statistic::replace_time_entry_statistics(&mut conn, account, &from, &to, &rows, refreshed_at)
            .map_err(|e| e.to_string())?;
    }
    drop(conn);

    load_cached(app, &from)
}

/// Sums time entries per (date, project).
pub(crate) fn summarize(entries: &[PlatformTimeEntryItem]) -> Vec<DailyProjectStatistic> {
    let mut rows: BTreeMap<(String, String), DailyProjectStatistic> = BTreeMap::new();
    for entry in entries.iter().filter(|e| !e.spent_on.is_empty()) {
        let key = (entry.spent_on.clone(), entry.project_id.clone().unwrap_or_default());
        let row = rows.entry(key).or_insert_with(|| DailyProjectStatistic {
            date: entry.spent_on.clone(),
            project_id: entry.project_id.clone(),
            project_name: entry.project_name.clone(),
            minutes: 0,
            entry_count: 0,
        });
        row.minutes += iso_duration_to_minutes(&entry.hours);
        row.entry_count += 1;
        if row.project_name.is_none() {
            row.project_name = entry.project_name.clone();
        }
    }
    rows.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::account::tests::use_account;

    fn entry(spent_on: &str, project: Option<&str>, hours: &str) -> PlatformTimeEntryItem {
        PlatformTimeEntryItem {
            id: "1".into(),
            hours: hours.into(),
            spent_on: spent_on.into(),
            start_time: None,
            comment: String::new(),
            user_id: None,
            user_name: String::new(),
            activity_name: String::new(),
            activity_id: None,
            project_id: project.map(Into::into),
            project_name: project.map(|p| format!("Project {p}")),
            work_package_id: None,
            work_package_name: None,
            registered_by_name: None,
            costs: None,
            created_at: None,
            updated_at: None,
        }
    }

    #[test]
    fn cache_of_another_account_reads_as_empty() {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::repository::migration::init_tables(&conn).unwrap();
        let account = use_account(&conn, "https://a.test", "one", "ana");
        let rows = summarize(&[entry("2026-11-02", Some("1"), "PT1H")]);
        statistic::replace_time_entry_statistics(&mut conn, account, "2026-11-01", "2026-11-30", &rows, 5).unwrap();
        assert_eq!(read_cached(&conn, "2026-11-01").unwrap().days.len(), 1);
        assert!(is_configured(&conn, "https://a.test/", "one").unwrap());

        for (url, token, login) in [("https://a.test", "two", "luis"), ("https://b.test", "one", "ana")] {
            use_account(&conn, url, token, login);
            let cached = read_cached(&conn, "2026-11-01").unwrap();
            assert!(cached.days.is_empty());
            assert_eq!(cached.refreshed_at, None);
            assert!(!is_configured(&conn, "https://a.test", "one").unwrap());
        }
    }

    #[test]
    fn summarizes_per_day_and_project() {
        let rows = summarize(&[
            entry("2026-11-02", Some("1"), "PT1H"),
            entry("2026-11-02", Some("1"), "PT30M"),
            entry("2026-11-02", None, "PT0.5H"),
            entry("2026-11-03", Some("1"), "PT2H"),
        ]);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].project_id, None);
        assert_eq!(rows[0].minutes, 30);
        assert_eq!(rows[1].minutes, 90);
        assert_eq!(rows[1].entry_count, 2);
        assert_eq!(rows[2].date, "2026-11-03");
    }
}
