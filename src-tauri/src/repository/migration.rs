//! Schema creation and additive column migrations.

use rusqlite::{Connection, Result};

pub(crate) fn init_tables(conn: &Connection) -> Result<()> {
    conn.execute(
        "CREATE TABLE IF NOT EXISTS app_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            entry_time TEXT NOT NULL,
            exit_time TEXT NOT NULL,
            lunch_minutes INTEGER NOT NULL,
            openproject_url TEXT NOT NULL,
            openproject_token TEXT NOT NULL,
            theme_mode TEXT NOT NULL DEFAULT 'system',
            primary_color TEXT NOT NULL DEFAULT 'indigo',
            is_configured INTEGER NOT NULL DEFAULT 0,
            schedule_json TEXT,
            language TEXT NOT NULL DEFAULT 'es',
            user_name TEXT,
            user_login TEXT,
            updated_at TEXT NOT NULL
        )",
        [],
    )?;

    // Migrations for app_config
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN schedule_json TEXT", []);
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN language TEXT DEFAULT 'es'", []);
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN is_configured INTEGER NOT NULL DEFAULT 0", []);
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN user_name TEXT", []);
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN user_login TEXT", []);
    let _ = conn.execute("ALTER TABLE app_config ADD COLUMN min_daily_minutes INTEGER DEFAULT 510", []);

    conn.execute(
        "CREATE TABLE IF NOT EXISTS activities (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            minutes INTEGER NOT NULL,
            seconds INTEGER DEFAULT 0,
            date TEXT NOT NULL,
            project_id TEXT,
            project_name TEXT,
            ticket TEXT,
            ticket_title TEXT,
            status_id TEXT,
            status_name TEXT,
            status_color TEXT,
            version_id TEXT,
            version_name TEXT,
            board_id TEXT,
            board_column_id TEXT,
            board_column_name TEXT,
            synced INTEGER DEFAULT 0,
            timer_seconds INTEGER DEFAULT 0,
            timer_state TEXT DEFAULT 'idle',
            created_at TEXT NOT NULL
        )",
        [],
    )?;

    let _ = conn.execute("ALTER TABLE activities ADD COLUMN project_name TEXT", []);
    let _ = conn.execute("ALTER TABLE activities ADD COLUMN activity_type_id TEXT", []);
    let _ = conn.execute("ALTER TABLE activities ADD COLUMN activity_type_name TEXT", []);
    let _ = conn.execute("ALTER TABLE activities ADD COLUMN timer_last_started INTEGER", []);
    let _ = conn.execute("ALTER TABLE activities ADD COLUMN created_by_ai INTEGER DEFAULT 0", []);

    crate::repository::statistic::init_tables(conn)?;

    conn.execute(
        "CREATE TABLE IF NOT EXISTS favorite_tickets (
            ticket TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            project_id TEXT,
            project_name TEXT,
            created_at TEXT NOT NULL
        )",
        [],
    )?;

    init_work_node_tables(conn)?;
    init_work_section_tables(conn)?;
    init_bitbucket_tables(conn)?;

    Ok(())
}

/// Custom work packages (tree of nodes) and the tag catalog (category: value).
fn init_work_node_tables(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS work_node (
            id TEXT PRIMARY KEY,
            parent_id TEXT REFERENCES work_node(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            description TEXT,
            color TEXT,
            icon TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_node_parent ON work_node(parent_id);

        CREATE TABLE IF NOT EXISTS tag_category (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            color TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tag (
            id TEXT PRIMARY KEY,
            category_id TEXT NOT NULL REFERENCES tag_category(id) ON DELETE CASCADE,
            value TEXT NOT NULL COLLATE NOCASE,
            created_at TEXT NOT NULL,
            UNIQUE (category_id, value)
        );

        CREATE TABLE IF NOT EXISTS work_node_tag (
            node_id TEXT NOT NULL REFERENCES work_node(id) ON DELETE CASCADE,
            tag_id TEXT NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
            PRIMARY KEY (node_id, tag_id)
        );",
    )
}

/// Package sections (the tabs of a node) with their content, and the templates saved by the user.
fn init_work_section_tables(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS work_section (
            id TEXT PRIMARY KEY,
            node_id TEXT NOT NULL REFERENCES work_node(id) ON DELETE CASCADE,
            kind TEXT NOT NULL CHECK (kind IN ('info', 'subpackages', 'repositories', 'page', 'kanban', 'todo', 'calendar')),
            title TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_section_node ON work_section(node_id);

        CREATE TABLE IF NOT EXISTS work_kanban_column (
            id TEXT PRIMARY KEY,
            section_id TEXT NOT NULL REFERENCES work_section(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            color TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_work_kanban_column_section ON work_kanban_column(section_id);

        CREATE TABLE IF NOT EXISTS work_item (
            id TEXT PRIMARY KEY,
            section_id TEXT NOT NULL REFERENCES work_section(id) ON DELETE CASCADE,
            column_id TEXT REFERENCES work_kanban_column(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            done INTEGER NOT NULL DEFAULT 0,
            due_date TEXT,
            ticket_id INTEGER,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_item_section ON work_item(section_id);

        CREATE TABLE IF NOT EXISTS work_event (
            id TEXT PRIMARY KEY,
            section_id TEXT NOT NULL REFERENCES work_section(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            notes TEXT NOT NULL DEFAULT '',
            start_at TEXT NOT NULL,
            end_at TEXT,
            all_day INTEGER NOT NULL DEFAULT 0,
            color TEXT,
            ticket_id INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_work_event_section ON work_event(section_id);

        CREATE TABLE IF NOT EXISTS work_template (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            icon TEXT,
            color TEXT,
            sections TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
        );

        -- Nodes created before sections existed get the three built-in tabs.
        INSERT INTO work_section (id, node_id, kind, title, content, sort_order, created_at, updated_at)
        SELECT lower(hex(randomblob(16))), n.id, k.kind, '', '', k.ord, n.created_at, n.created_at
        FROM work_node n
        CROSS JOIN (SELECT 'info' AS kind, 0 AS ord UNION ALL SELECT 'subpackages', 1 UNION ALL SELECT 'repositories', 2) k
        WHERE NOT EXISTS (SELECT 1 FROM work_section s WHERE s.node_id = n.id);",
    )
}

/// Bitbucket Cloud credentials (own table, so saving `app_config` never touches them) and the
/// ticket ↔ code links (pull requests, branches, commits) with their cached Bitbucket data.
fn init_bitbucket_tables(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS bitbucket_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            email TEXT NOT NULL,
            token TEXT NOT NULL,
            workspace TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS code_link (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL CHECK (kind IN ('pr', 'branch', 'commit')),
            ticket_id INTEGER NOT NULL,
            ticket_subject TEXT,
            workspace TEXT NOT NULL,
            repo_slug TEXT NOT NULL,
            ref_id TEXT NOT NULL,
            work_node_id TEXT REFERENCES work_node(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            state TEXT NOT NULL DEFAULT '',
            author TEXT NOT NULL DEFAULT '',
            source_branch TEXT NOT NULL DEFAULT '',
            destination_branch TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            ref_date TEXT NOT NULL DEFAULT '',
            synced_at INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            UNIQUE (ticket_id, workspace, repo_slug, kind, ref_id)
        );
        CREATE INDEX IF NOT EXISTS idx_code_link_ticket ON code_link(ticket_id);
        CREATE INDEX IF NOT EXISTS idx_code_link_node ON code_link(work_node_id);",
    )?;
    // Additive column (ignored when it already exists): the OpenProject project of the ticket.
    let _ = conn.execute("ALTER TABLE code_link ADD COLUMN ticket_project TEXT", []);
    drop_link_types(conn)?;
    migrate_pr_links(conn)
}

/// Earlier development builds had user-defined link types (`code_link_type` and
/// `code_link.link_type_id`); the feature was removed, so drop both where they exist.
pub(crate) fn drop_link_types(conn: &Connection) -> Result<()> {
    let has_column: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('code_link') WHERE name = 'link_type_id')",
        [],
        |row| row.get(0),
    )?;
    if has_column {
        // A column used by a foreign key cannot be dropped: rebuild the table without it.
        let columns: Vec<String> = conn
            .prepare("SELECT name FROM pragma_table_info('code_link') WHERE name <> 'link_type_id' ORDER BY cid")?
            .query_map([], |row| row.get(0))?
            .collect::<Result<_>>()?;
        let sql: String = conn.query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'code_link'",
            [],
            |row| row.get(0),
        )?;
        let create = strip_link_type_column(&sql).replacen("CREATE TABLE code_link", "CREATE TABLE code_link_new", 1);
        let list = columns.join(", ");
        conn.execute_batch(&format!(
            "PRAGMA foreign_keys = OFF;
            BEGIN;
            {create};
            INSERT INTO code_link_new ({list}) SELECT {list} FROM code_link;
            DROP TABLE code_link;
            ALTER TABLE code_link_new RENAME TO code_link;
            CREATE INDEX IF NOT EXISTS idx_code_link_ticket ON code_link(ticket_id);
            CREATE INDEX IF NOT EXISTS idx_code_link_node ON code_link(work_node_id);
            COMMIT;
            PRAGMA foreign_keys = ON;"
        ))?;
    }
    conn.execute("DROP TABLE IF EXISTS code_link_type", [])?;
    Ok(())
}

/// The `CREATE TABLE` statement without its `link_type_id` column definition.
fn strip_link_type_column(sql: &str) -> String {
    let start = match sql.find("link_type_id") {
        Some(index) => index,
        None => return sql.to_string(),
    };
    // The definition runs from the comma before it up to the next comma or the closing parenthesis.
    let before = sql[..start].rfind(',').unwrap_or(start);
    let rest = &sql[start..];
    let end = rest.find(',').or_else(|| rest.rfind(')')).map(|i| start + i).unwrap_or(sql.len());
    if sql[end..].starts_with(',') {
        // Not the last column: drop the definition and its trailing comma.
        format!("{}{}", &sql[..start], &sql[end + 1..].trim_start())
    } else {
        format!("{}{}", &sql[..before], &sql[end..])
    }
}

/// The first version only linked pull requests (`pr_link`): move those rows into `code_link`.
fn migrate_pr_links(conn: &Connection) -> Result<()> {
    let has_pr_link: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pr_link')",
        [],
        |row| row.get(0),
    )?;
    if !has_pr_link {
        return Ok(());
    }
    conn.execute_batch(
        "BEGIN;
        INSERT OR IGNORE INTO code_link (
            kind, ticket_id, ticket_subject, workspace, repo_slug, ref_id, work_node_id, title,
            state, author, source_branch, destination_branch, url, ref_date, synced_at, created_at
        )
        SELECT 'pr', ticket_id, ticket_subject, workspace, repo_slug, CAST(pr_id AS TEXT), work_node_id,
               title, state, author, source_branch, destination_branch, url, pr_updated_at, synced_at,
               created_at
        FROM pr_link;
        DROP TABLE pr_link;
        COMMIT;",
    )
}
