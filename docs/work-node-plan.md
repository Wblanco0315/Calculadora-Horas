# Work packages and Bitbucket integration — plan

Status as of 2026-11-30. Branch: `feature/work-node` (created from `develop`).

## Goal

A work management module inside PocketProject where the user:

- Creates **custom work packages** with any name, nested as a tree (e.g. `Bank X – Payments portal` → `Development`, `QA`, `Prod`).
- Organizes them with **custom tags** (`Client: Bank X`, `Country: Honduras`, `Type: Project`).
- Links OpenProject **tickets** to Bitbucket **pull requests**, and sees those links from the package and from the ticket.
- Later: branches and commits per ticket, and more code context.

## Decisions

| Topic | Decision |
|---|---|
| Bitbucket edition | **Bitbucket Cloud** (`api.bitbucket.org/2.0`), Atlassian API token (email + token). App passwords are deprecated. |
| Scope change (2026-11-30) | The old phase 2 ("tickets inside packages", pending tab) was **dropped**. Phase 2 is now **ticket ↔ pull request links**. |
| Linking PRs to tickets | **Manual, assisted**: the user picks a PR from the Bitbucket API (search by repo). PRs whose title or source branch contain the ticket number (`12345`, `#12345`, `feature/12345-login`) are shown as suggestions. Nothing is linked automatically. |
| Where links show | **Both**: a "Pull requests" section in the package detail (links of that package and its sub-tree) and in the ticket detail (all links of that ticket). Both can link and unlink. |
| PR source | **Bitbucket Cloud API**: PRs are searched and their state (open, merged, declined) is read from the API and cached in SQLite. |
| Packages | **Local** (SQLite), user-defined tree. Sub-packages (QA, Development, Prod) are **free organization**, not environments bound to branches. |
| Tags | **Category: value** (categories and their values are user-defined). |
| Tag inheritance | **Yes**: a sub-package inherits its ancestors' tags (shown dashed in the UI) and can add its own. |
| Naming | Code uses `work_node` / `WorkNode`, because `work_package` already means OpenProject tickets across the codebase. The UI calls them **"Paquetes"**. |

## Data model (SQLite)

| Table | Purpose | Phase |
|---|---|---|
| `work_node` | Tree: `id`, `parent_id` (cascade delete), `name`, `description`, `color`, `icon`, `sort_order`, `archived` | 1 ✅ |
| `tag_category` | Categories: `name` (unique, case-insensitive), `color`, `sort_order` | 1 ✅ |
| `tag` | Values per category (`category_id`, `value`, unique per category) | 1 ✅ |
| `work_node_tag` | Own tags of each node (inherited ones are computed on read) | 1 ✅ |
| `bitbucket_config` | Single row: `email`, `token` (the legacy `workspace` column is written empty). A separate table instead of `app_config` columns, because `save_app_config` overwrites the whole row and would clear them | 2 ✅ |
| `pr_link` | Ticket ↔ PR link: `id`, `ticket_id`, `workspace`, `repo_slug`, `pr_id`, `work_node_id` (nullable, `ON DELETE SET NULL`), cached `title`, `state`, `author`, `source_branch`, `destination_branch`, `url`, `pr_updated_at`, `synced_at`, `created_at`. Unique on (`ticket_id`, `workspace`, `repo_slug`, `pr_id`); `id` is an autoincrement integer | 2 ✅ |
| `work_node_repository` | Default Bitbucket repos per package, inherited downwards (pre-selects the repo in the PR picker) | 3 |
| Branch / commit cache | Branches and recent commits per ticket, with last sync date | 3 |
| `work_template` | Saved sub-tree structures (e.g. Development/QA/Prod) | 4 |

## Phases

### Phase 1 — Tree and tags ✅ (committed on `feature/work-node`)

Done:

- **Backend** (`src-tauri/src/`):
  - `model/work_node.rs`, `model/tag.rs`
  - `repository/work_node.rs`, `repository/tag.rs`, tables in `repository/migration.rs`
  - `service/work_node.rs` (tag inheritance, move validation without cycles, sibling ordering, stable error codes), `service/tag.rs`
  - `command/work_node.rs`, `command/tag.rs`, registered in `lib.rs`
  - Commands: `get_work_tree`, `save_work_node`, `move_work_node`, `set_work_node_archived`, `delete_work_node`, `save_tag_category`, `delete_tag_category`, `save_tag`, `delete_tag`. Every mutation returns the full `WorkTree`.
  - Error codes (translated by the frontend as `work.error.<code>`): `name_required`, `not_found`, `parent_not_found`, `invalid_move`, `duplicate_name`.
  - Unit test in `service/work_node.rs` (inheritance, invalid move, parent not found, reorder, cascade delete).
- **Frontend** (`src/app/modules/work/`):
  - `pages/work` — full-bleed layout: the package tree in its own collapsible `p-sidebar`, built only from sidebar parts (search with a filter button + popover showing the applied tag count, "Paquetes" group, "show archived") and the selected package filling the rest (toolbar with sidebar trigger + path breadcrumb). See `docs/modules/work.md`.
  - `components/work-node-tree` — nested `p-sidebar-menu` items with native drag and drop (before, after or inside a row, or to the root) and "+" per row to add a sub-package.
  - `components/work-tag-filter` — filter button with `p-overlaybadge` (applied count) opening a `p-popover` with tag checkboxes per category.
  - `components/work-node-detail` — header (name, description, own and inherited tags, actions) and the whole sub-tree as a `p-treetable` (name, own tags, descendant count; expansion shared with the sidebar tree); edit / archive / delete (with confirmation).
  - `components/tag-chip`, `components/tag-category-editor`.
  - `modals/work-node-form` (Signal Forms: name, description, icon, color, tags), `modals/tag-manager`.
  - `services/work-node-api.service.ts` (Tauri only), `services/work-node.state.ts` (signals: tree, selection, expansion, filters).
  - Route `/dashboard/work`, sidebar entry "Paquetes" (PocketProject group), breadcrumb, `work` texts in `shared/lang/es` and `shared/lang/en`.
- **Docs**: `docs/modules/work.md`, module list in `.claude/RULES.md` and `.agents/RULES.md`, file tree in `docs/backend.md`.

Tag filter rule: values of the **same** category combine with OR; **different** categories combine with AND. A node matches by its own or inherited tags; non-matching ancestors stay visible (dimmed) for context.

Pending before closing phases 1 and 2:

1. Try it in the desktop app (`bun run tauri dev`) with a real Bitbucket workspace. Both phases were only tested in the browser with a simulated backend (see "Testing" below).
2. ~~Commit on `feature/work-node`~~ (done; `.claude/launch.json` stays local).
3. Merge into `develop` following the usual flow (feature → develop → tag → main).

### Phase 2 — Ticket ↔ pull request links ✅ (committed on `feature/work-node`, not yet tried against a real Bitbucket workspace)

**Bitbucket connection**
- New infrastructure layer `src-tauri/src/bitbucket/`, separate from `openproject/`:
  - client with Basic auth (Atlassian email + API token) against `https://api.bitbucket.org/2.0`;
  - URL builders and `next`-link pagination;
  - error mapping to stable codes (`bitbucket_not_configured`, `bitbucket_unauthorized`, `bitbucket_not_found`, `bitbucket_rate_limited`, `bitbucket_network`).
- Settings, a new "Bitbucket" section in `modules/setup` (settings panel):
  - email and API token (`pInputPassword`). The login is account-wide: no workspace is configured, each feature picks one of the account's workspaces;
  - the token must be an Atlassian **API token with scopes** (Bitbucket app): `read:workspace:bitbucket`, `read:repository:bitbucket`, `read:pullrequest:bitbucket` (+ optional `read:user:bitbucket`). Classic tokens get `401 "API Token provided has no Bitbucket scopes"`, mapped to `bitbucket_token_without_scopes`; a missing scope (`403`) maps to `bitbucket_forbidden`;
  - "Test connection", which lists the account's workspaces (`GET /user/workspaces`; the old `/workspaces` and `/user/permissions/workspaces` endpoints now answer 404) and reads `GET /user` for the name when the token allows it.
  - The credentials are stored in their own `bitbucket_config` table and saved with the rest of the settings (footer "Guardar").

**Backend (command → service → bitbucket / repository)**

| Command | Purpose |
|---|---|
| `test_bitbucket_connection` | Validates the credentials; returns the account name and how many workspaces it can access |
| `get_bitbucket_workspaces` | Workspaces the account can access |
| `get_bitbucket_config` / `save_bitbucket_config` | Saved credentials |
| `get_bitbucket_repositories(workspace)` | Repos of one workspace (the frontend caches them per workspace for the session) |
| `search_pull_requests(workspace, repo_slug, query)` | PRs of one repo; `query` matches the title or source branch (Bitbucket `q` filter) |
| `get_pr_link_suggestions(ticket_id, workspace, repo_slug)` | PRs whose title or source branch contain the ticket number, not yet linked |
| `get_ticket_pr_links(ticket_id)` | Links of one ticket |
| `get_work_node_pr_links(work_node_id, include_descendants)` | Links of a package, optionally including its sub-tree |
| `link_pull_request(ticket_id, workspace, repo_slug, pr_id, work_node_id?)` | Creates the link and caches the PR data |
| `unlink_pull_request(id)` | Deletes the link |
| `refresh_pr_links(ids)` | Re-reads the state of the given PRs (`GET /repositories/{ws}/{repo}/pullrequests/{id}`) |

The two `get_*_pr_links` commands return the cached data at once. The frontend then calls `refresh_pr_links` for links whose `synced_at` is older than 5 minutes.

**Frontend**
- `core/services/bitbucket/bitbucket-api.service.ts`: config, connection test, repositories, PR search, suggestions (used by `setup` and `work`).
- `modules/work` owns the feature:
  - `services/pr-link-api.service.ts` and `interfaces/pr-link.interface.ts`;
  - `components/pr-link-section` (one component for both layouts: a table in the package, a list in the ticket): a `p-table` with the ticket (`#id` + subject), the PR (`#n` + title, opens in the browser), the repo, the branches (`source → destination`), the state as a `p-tag` (open / merged / declined) and an unlink action;
  - `modals/pr-link-form`: a ticket field (fixed when opened from a ticket; validated with `WorkPackageApiService` when opened from a package), a workspace `p-select` then a repo `p-select` (repos of that workspace), a PR `p-autocomplete` (search), suggestions for the ticket number, and an optional package `p-select` when opened from a ticket.
- **Package detail**: a "Pull requests" section under the sub-tree table, using `pr-link-list` with an "only this package / whole sub-tree" switch and a "Vincular PR" button.
- **Ticket detail** (`modules/board/pages/ticket-detail`): a "Pull requests" tab that imports `pr-link-list` and `pr-link-form` from `modules/work`, with the ticket fixed.
- Without a Bitbucket connection, both sections show a button that opens Settings → Bitbucket.

**Out of scope for phase 2**: branches, commits, automatic linking and repos per package.

### Phase 3 — More code context

- Default repos per package (`work_node_repository`), inherited by sub-packages, used to pre-select the repo in the PR picker.
- Branches and recent commits per ticket, detected by the ticket number in branch names and commit messages (configurable pattern), cached in SQLite with the last sync date. API limits: scan only recent commits per branch.
- Ticket "code status" summary: no branch / in progress / PR open / merged.

### Phase 4 — Templates (team tab to be revisited)

- Templates: save a sub-tree structure (e.g. Development/QA/Prod) and apply it when creating a package.
- The old "Team" tab depended on tickets inside packages; rethink it before planning.

### Phase 5 — Optional

- Create a Bitbucket branch from a ticket following the naming convention.
- MCP tools (e.g. `get_work_node`, `get_ticket_pull_requests`).

## Testing

- Rust: `cargo test --lib` in `src-tauri/` (the work node test lives in `service/work_node.rs`).
- Frontend build: `bun run build`.
- UI without the desktop app: the module only works under Tauri. To try the screens in a browser, start `bun run start`, set a configured app config in `localStorage` (`pocketproject_config_storage` with `is_configured: true` and a placeholder token), wait for the dashboard to load, then define `globalThis.isTauri = true` and a `window.__TAURI_INTERNALS__.invoke` mock that implements the work/tag commands in memory, and only then open "Paquetes" (the API service reads `isTauri()` when it is first created).
