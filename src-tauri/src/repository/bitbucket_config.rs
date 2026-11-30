//! `bitbucket_config` table access (single row, id = 1).

use rusqlite::{params, Connection, OptionalExtension, Result};

use crate::model::bitbucket::BitbucketConfig;
use crate::repository::connection::chrono_now;

pub(crate) fn load(conn: &Connection) -> Result<Option<BitbucketConfig>> {
    conn.query_row(
        "SELECT email, token, workspace FROM bitbucket_config WHERE id = 1",
        [],
        |row| {
            Ok(BitbucketConfig {
                email: row.get(0)?,
                token: row.get(1)?,
                workspace: row.get(2)?,
            })
        },
    )
    .optional()
}

pub(crate) fn save(conn: &Connection, config: &BitbucketConfig) -> Result<()> {
    conn.execute(
        "INSERT INTO bitbucket_config (id, email, token, workspace, updated_at)
         VALUES (1, ?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET
            email = excluded.email,
            token = excluded.token,
            workspace = excluded.workspace,
            updated_at = excluded.updated_at",
        params![config.email.trim(), config.token.trim(), config.workspace.trim(), chrono_now()],
    )?;
    Ok(())
}
