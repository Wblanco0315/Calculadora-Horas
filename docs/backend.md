# Backend architecture (Tauri / Rust)

The desktop backend lives in `src-tauri/src/`. It exposes Tauri commands to the Angular
frontend, talks to the OpenProject REST API (`/api/v3`), persists local data in SQLite and
runs a small local HTTP server (`ipc.rs`) used by the PocketProject MCP server.

The code is split into layers. Each layer only depends on the layers below it:

```
command  ──►  service  ──►  openproject / bitbucket (HTTP infrastructure)
   │             │
   └─────────────┴──────►  repository (SQLite)
                 all layers use  ──►  model (DTOs / records)
```

## Folder tree

```
src-tauri/src/
├── main.rs                 Binary entry point, calls pocketproject_lib::run()
├── lib.rs                  Module declarations and run(): plugins, setup, generate_handler!
├── ipc.rs                  Local HTTP server for the PocketProject MCP (/ping, /api/<operation>, /action, /notify, /show; token, thread per connection)
├── app/                    Application bootstrap
│   ├── setup.rs            Tauri setup hook: IPC server, autostart (release builds only), --minimized, tray
│   ├── tray.rs             System tray icon and menu
│   └── window.rs           Close hides to the tray; show_main_window (tray, second launch)
├── command/                Thin #[tauri::command] handlers, one file per domain
│   ├── activity.rs         Local activities, retention purge (purge_synced_activities), AI stats
│   ├── app.rs              exit_app
│   ├── attachment.rs       Attachment preview, download, upload
│   ├── bitbucket.rs        Bitbucket settings, connection test, repositories, PR search and suggestions
│   ├── board.rs            Boards, board columns, moving cards
│   ├── config.rs           App configuration, database path
│   ├── connection.rs       Connection test, current user id
│   ├── favorite_ticket.rs  Favorite tickets
│   ├── mcp.rs              MCP client install, AI rules injection, MCP contract/status
│   ├── code_link.rs        Ticket ↔ code (PR / branch / commit): search, suggestions, links per ticket or package (sub-tree), link, unlink, refresh
│   ├── project.rs          Projects, versions, statuses
│   ├── report.rs           Time-cost report entries
│   ├── statistic.rs        Overview time statistics: cached rollup and refresh from OpenProject
│   ├── tag.rs              Tag catalog: categories and values (custom work packages)
│   ├── ticket.rs           Ticket info and full ticket context
│   ├── time_entry.rs       Time entry activities, create/update time entries
│   ├── window.rs           resize_window, set_window_bounds, set_window_restore_size (mode switch, startup restore, restore size while maximized)
│   ├── work_node.rs        Custom work packages (tree): get, save, move, archive, delete
│   └── work_package.rs     Work package form, search, revisions, updates, comments
├── service/                Business logic per domain
│   ├── attachment.rs
│   ├── bitbucket.rs        Bitbucket account credentials (own table, no workspace), connection test, account workspaces (`/user/workspaces`; the old `/workspaces` and `/user/permissions/workspaces` were removed by Atlassian) and repositories
│   ├── board.rs            Board discovery and column/query loading
│   ├── board_move.rs       Column move + query order delta (build_query_order_delta)
│   ├── config.rs           Saves the configuration; on an account change pauses the timers of the previous one
│   ├── connection.rs
│   ├── mcp.rs              MCP config injection into AI clients, versioned AI rules block per project (registered and refreshed on startup), client/rules status
│   ├── mcp_api.rs          MCP local API: operation dispatch (local first, then OpenProject), lock_version / user_authorized / same-origin guards, interface actions
│   ├── mcp_contract.rs     App <-> pocketproject-mcp contract: protocol version, min MCP version, package spec, single system prompt (resources/mcp/system-prompt.md)
│   ├── code_link.rs        Code links: sub-tree listing, link with data read from Bitbucket, refresh of PRs and branches (deleted branches marked DELETED)
│   ├── code_ref.rs         PRs, branches and commits of a repo: search per kind, ticket-number suggestions, single reads
│   ├── project.rs
│   ├── report.rs           Paged time-cost report loading (fetch_time_cost_report_entries fails on HTTP errors; the report command keeps returning [])
│   ├── statistic.rs        Summarises the user's time entries (time-cost report query, user = me) per day/project and refreshes the cache
│   ├── tag.rs              Tag category and value validation; mutations return the WorkTree
│   ├── ticket.rs           fetch_ticket_info
│   ├── ticket_context.rs   fetch_ticket_context (description, comments, attachments)
│   ├── time_entry.rs
│   ├── window.rs           Window bounds: target rectangle around the window center inside the monitor work area, applied in one SetWindowPos (Windows); restore rectangle of a maximized window (SetWindowPlacement)
│   ├── work_node.rs        Work tree: inherited tags, move validation (no cycles), sibling ordering
│   ├── work_package.rs     Status/version updates, search, revisions, update stream, costs
│   ├── work_package_edit.rs Edit form schema, field updates, comments
│   ├── work_package_relation.rs Relations, parent and children of a work package
│   └── notification.rs      OpenProject notifications: list, unread count, read state
├── openproject/            OpenProject infrastructure (no business decisions)
│   ├── client.rs           HTTP client builder, auth header, redirect-safe attachment request
│   ├── schema.rs           allowedValues / form schema parsing and paged fetching
│   ├── time_entry.rs       Time entry resource parsing
│   ├── url.rs              Base URL sanitising, origin, href resolution
│   └── work_package.rs     Work package hierarchy (descendant ids)
├── bitbucket/              Bitbucket Cloud infrastructure (no business decisions)
│   ├── client.rs           Basic auth (email + API token), GET with stable error codes, `next` pagination, path segment encoding
│   └── parse.rs            Repository, workspace, pull request, branch and commit parsing, whole-number ticket matching, q-literal escaping
├── repository/             SQLite access, one file per table or aggregate
│   ├── account.rs          openproject_account table: owner (server + login) of the local activities, favorites and cached statistics
│   ├── activity.rs         activities table (purge of synced activities older than the retention window)
│   ├── bitbucket_config.rs bitbucket_config table (single row; kept out of app_config so whole-config saves never clear it)
│   ├── config.rs           app_config table
│   ├── connection.rs       Database path, connection setup, timestamp helper
│   ├── favorite_ticket.rs  favorite_tickets table
│   ├── migration.rs        CREATE TABLE + additive ALTER TABLE migrations
│   ├── code_link.rs        code_link table (ticket ↔ PR / branch / commit links with cached data and ticket project; migrates the old pr_link rows)
│   ├── statistic.rs        time_entry_daily_statistic cache (OpenProject time entries per day/project), unsynced totals, AI counter
│   ├── tag.rs              tag_category and tag tables
│   └── work_node.rs        work_node and work_node_tag tables
└── model/                  DTOs and records (serde shapes = IPC contract)
    ├── activity.rs  attachment.rs  bitbucket.rs  board.rs  config.rs  connection.rs
    ├── favorite_ticket.rs  mcp.rs  code_link.rs  project.rs  statistic.rs  tag.rs  ticket.rs  time_entry.rs
    ├── work_node.rs
    └── work_package.rs
```

## Logging

`tauri-plugin-log` is registered in `lib.rs`:

- Targets: stdout, plus `pocketproject.log` in the app log folder.
- Level: `Info`.
- Rotation: at 2 MB, keeping 5 files.

Use the `log::` macros (`log::warn!`, `log::error!`) instead of `eprintln!`. Never log credentials, tokens or full URLs with query strings. For example, the Bitbucket client logs only the request path, the HTTP status and Bitbucket's own error message behind each error code. The frontend writes to the same file through `@tauri-apps/plugin-log` (`log:default` permission in `capabilities/default.json`).

## Layer responsibilities

- **`command/`**: the IPC boundary. A command declares the exact argument names and return
  type the frontend (and MCP) rely on and returns `Result<T, String>`. It contains no logic:
  it forwards its arguments to a service function, or, for plain local CRUD, opens a
  connection and calls a repository function.
- **`service/`**: the behaviour of each feature: which OpenProject endpoints are called, in
  what order, fallbacks, and how results are assembled into DTOs. Services may call other
  services (e.g. ticket services fall back to `project::fetch_statuses`).
- **`openproject/`**: reusable infrastructure to talk to OpenProject: HTTP client creation
  (user agent, timeouts), the `Authorization` header (API key vs. bearer token), URL
  normalisation, and parsers for recurring HAL structures. It knows nothing about screens or
  features.
- **`repository/`**: SQLite. `connection::open_connection` opens the database and runs
  `migration::init_tables`; every other module is a set of functions taking `&Connection`.
- **`model/`**: plain data structs with `serde` derives. Field names, `rename_all`, aliases
  and `Option`-ness define the JSON contract with the frontend and the MCP server; change
  them only together with the consumers.
- **`app/`** and **`ipc.rs`**: process-level wiring (setup hook, tray, window events, MCP IPC
  server).

Visibility is `pub(crate)` everywhere; nothing besides `run()` is exported from the crate.
Modules are imported by explicit path (`crate::service::board`), no glob re-exports.

## Adding a new command

1. Add or reuse the DTOs in `model/<domain>.rs` (`#[serde(rename_all = "camelCase")]` for new
   structs, matching the TypeScript interface).
2. Implement the logic in `service/<domain>.rs` as a `pub(crate)` function. Use
   `openproject::url::sanitize_url`, `openproject::client::build_auth_header` and
   `build_http_client` for OpenProject calls; put reusable parsing in `openproject/`.
   For local data, add functions to `repository/<table>.rs` (and a migration in
   `repository/migration.rs` if the schema changes).
3. Add a thin wrapper in `command/<domain>.rs`:

   ```rust
   #[tauri::command]
   pub(crate) async fn fetch_something(url: String, token: String) -> Result<Something, String> {
       something::fetch_something(url, token).await
   }
   ```

   The parameter names are the IPC argument names (Tauri converts them to camelCase on the
   JS side), so pick them deliberately.
4. Register it in `generate_handler!` in `lib.rs` as `domain::fetch_something`.
5. Run `cargo check` (and `cargo clippy`) from `src-tauri/`.

**Rule: commands stay thin.** No HTTP calls, SQL, JSON parsing or branching in `command/`;
if a command grows beyond forwarding its arguments, move that code into a service.

## Known large functions

Some functions were moved verbatim and are still long because splitting them would mean
rewriting their logic: `service::ticket_context::fetch_ticket_context`,
`service::board_move::move_work_package_to_board_column`
and `service::time_entry::fetch_time_entry_activities`. The allowed-status lookup from the work
package form is duplicated in `service::ticket` and `service::ticket_context`, so it is a good
first candidate for a shared helper.

## Resources

- `src-tauri/resources/mcp/system-prompt.md`: the only copy of the AI system prompt. Embedded with `include_str!` in `service/mcp_contract.rs`, published in `mcp-contract.json` on startup and exposed through `get_mcp_contract`. See `docs/MCP_INTEGRATION.md` (sections 4 and 5) for the compatibility contract.
