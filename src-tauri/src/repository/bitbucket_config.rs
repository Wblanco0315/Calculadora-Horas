//! `bitbucket_config` table access (single row, id = 1).
//!
//! The `workspace` column is legacy: credentials are no longer tied to a workspace, so it is
//! written empty and ignored on read.

use rusqlite::{params, Connection, OptionalExtension, Result};

use crate::model::bitbucket::BitbucketConfig;
use crate::repository::connection::chrono_now;

pub(crate) fn load(conn: &Connection) -> Result<Option<BitbucketConfig>> {
    conn.query_row("SELECT email, token FROM bitbucket_config WHERE id = 1", [], |row| {
        Ok(BitbucketConfig { email: row.get(0)?, token: row.get(1)? })
    })
    .optional()
}

pub(crate) fn save(conn: &Connection, config: &BitbucketConfig) -> Result<()> {
    conn.execute(
        "INSERT INTO bitbucket_config (id, email, token, workspace, updated_at)
         VALUES (1, ?1, ?2, '', ?3)
         ON CONFLICT(id) DO UPDATE SET
            email = excluded.email,
            token = excluded.token,
            workspace = '',
            updated_at = excluded.updated_at",
        params![config.email.trim(), config.token.trim(), chrono_now()],
    )?;
    Ok(())
}
