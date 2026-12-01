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
| Scope change (2026-11-30) | The old phase 2 ("tickets inside packages", pending tab) was **dropped**. Phase 2 is now **ticket ↔ code links**: pull requests first, then (same day) also **branches and specific commits**. |
| Linking code to tickets | **Manual, assisted**: the user picks a pull request, branch or commit from the Bitbucket API (search per repository). References whose PR title/branch, branch name or commit message contain the ticket number (`12345`, `#12345`, `feature/12345-login`) are shown as suggestions. Nothing is linked automatically. |
| Where links show | **Both**: a "Repositorios" section in the package detail (links of that package and its sub-tree) and a "Repositorios" tab in the ticket detail (all links of that ticket). Both can link and unlink. |
| Code source | **Bitbucket Cloud API**: references are searched and read from the API and cached in SQLite. PR states and branch heads are refreshed; commits never change. |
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
| `code_link` | Ticket ↔ code link: `id`, `kind` (`pr` / `branch` / `commit`), `ticket_id`, `ticket_subject`, `workspace`, `repo_slug`, `ref_id` (PR number, branch name or commit hash), `work_node_id` (nullable, `ON DELETE SET NULL`), cached `title`, `detail`, `state`, `author`, `source_branch`, `destination_branch`, `url`, `ref_date`, `synced_at`, `created_at`. Unique on (`ticket_id`, `workspace`, `repo_slug`, `kind`, `ref_id`). Also `ticket_project`. Replaces the first `pr_link` table, whose rows are migrated as `pr` links | 2 ✅ |
| `work_section` | Tabs of a node: `kind` (`info` / `subpackages` / `repositories` / `page` / `kanban` / `todo` / `calendar`), `title` (empty for built-in tabs), `content` (page Markdown), `sort_order`. Cascade with the node; existing nodes get the three built-in tabs on migration | ✅ |
| `work_kanban_column` / `work_item` / `work_event` | Kanban columns, items (cards with `column_id`, to-do tasks without it: `done`, `due_date`, `ticket_id`) and calendar events (`start_at`, `end_at`, `all_day`, `color`, `ticket_id`), cascading with their section | ✅ |
| `work_template` | User templates: `name` (unique), `icon`, `color`, `sections` (JSON list of kind, title and kanban columns) | ✅ |
| `work_node_repository` | Default Bitbucket repos per package, inherited downwards (pre-selects the repo in the PR picker) | 3 |
| Commit history per branch | Recent commits of a linked branch, cached with the last sync date | 3 |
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
  - `components/work-node-detail` — `p-tabs` (Información, the default: description and own/inherited tags; Subpaquetes: the whole sub-tree as a `p-treetable` with expansion shared with the sidebar tree; Repositorios) with the actions beside the tabs (new sub-package, edit, archive, delete with confirmation). The package name and colored icon are shown in the page breadcrumb.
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

### Phase 2 — Ticket ↔ code links (PRs, branches, commits) ✅ (committed on `feature/work-node`)

Verified against the real Bitbucket API (WPOSS workspace) for authentication, workspaces, repositories, pull requests, branches and commits; the full flow inside the desktop app is still to be tried.

**Bitbucket connection**
- New infrastructure layer `src-tauri/src/bitbucket/`, separate from `openproject/`:
  - client with Basic auth (Atlassian email + API token) against `https://api.bitbucket.org/2.0`;
  - URL builders and `next`-link pagination;
  - error mapping to stable codes (`bitbucket_not_configured`, `bitbucket_unauthorized`, `bitbucket_token_without_scopes`, `bitbucket_forbidden`, `bitbucket_not_found`, `bitbucket_rate_limited`, `bitbucket_network`), with Bitbucket's own message in the log.
- Settings, a new "Bitbucket" section in `modules/setup` (settings panel):
  - email and API token (`pInputPassword`). The login is account-wide: no workspace is configured, each feature picks one of the account's workspaces;
  - the token must be an Atlassian **API token with scopes** (Bitbucket app): `read:workspace:bitbucket`, `read:repository:bitbucket`, `read:pullrequest:bitbucket` (+ optional `read:user:bitbucket`). Classic tokens get `401 "API Token provided has no Bitbucket scopes"`, mapped to `bitbucket_token_without_scopes`; a missing scope (`403`) maps to `bitbucket_forbidden`;
  - "Test connection", which lists the account's workspaces (`GET /user/workspaces`; the old `/workspaces` and `/user/permissions/workspaces` endpoints now answer 404) and reads `GET /user` for the name when the token allows it.
  - The credentials are stored in their own `bitbucket_config` table and saved with the rest of the settings (footer "Guardar").

**Bitbucket endpoints per kind**

| Kind | Search | Single read (link / refresh) |
|---|---|---|
| `pr` | `GET …/pullrequests?state=OPEN&state=MERGED&state=DECLINED&q=title ~ "x" OR source.branch.name ~ "x"` (`id = n` too for numbers) | `GET …/pullrequests/{id}` |
| `branch` | `GET …/refs/branches?sort=-target.date&q=name ~ "x"` | `GET …/refs/branches/{name}` (name percent-encoded) |
| `commit` | `GET …/commits?pagelen=100`, filtered locally by message, author or hash prefix; a 7–40 char hash not among them is read directly | `GET …/commit/{hash}` |

**Backend (command → service → bitbucket / repository)**

| Command | Purpose |
|---|---|
| `get_bitbucket_config` / `save_bitbucket_config` | Saved credentials |
| `test_bitbucket_connection` | Validates the credentials; returns the account name and how many workspaces it can access |
| `get_bitbucket_workspaces` | Workspaces the account can access |
| `get_bitbucket_repositories(workspace)` | Repos of one workspace (the frontend caches them per workspace for the session) |
| `search_code_refs(workspace, repo_slug, kind, query)` | Pull requests, branches or commits of one repo matching `query` (empty = latest) |
| `get_code_link_suggestions(ticket_id, workspace, repo_slug, kind)` | References of `kind` that mention the ticket number and are not linked yet |
| `get_ticket_code_links(ticket_id)` | Links of one ticket (PRs, then branches, then commits) |
| `get_work_node_code_links(work_node_id, include_descendants)` | Links of a package, optionally including its sub-tree |
| `link_code_ref(link)` | Reads the reference from Bitbucket and creates (or refreshes) the link |
| `update_code_link(update)` | Changes the package of a link |
| `set_code_link_ticket_info(ticket_id, subject, project)` | Stores the ticket subject and OpenProject project on every link of the ticket |
| `unlink_code_ref(id)` | Deletes the link |
| `refresh_code_links(ids)` | Re-reads PRs and branches (commits never change); a branch that no longer exists is marked `DELETED` |

The two `get_*_code_links` commands return the cached data at once. The frontend then calls `refresh_code_links` for PR and branch links whose `synced_at` is older than 5 minutes.

**Frontend**
- `core/services/bitbucket/bitbucket-api.service.ts`: config, connection test, workspaces, repositories, `searchRefs` and suggestions (used by `setup` and `work`).
- `modules/work` owns the feature:
  - `services/code-link-api.service.ts`, `interfaces/code-link.interface.ts`, `utils/code-ref.util.ts` (kind icons, short refs, state tags);
  - `components/code-link-section`: one component for both layouts (a table in the package, a list in the ticket), with the ticket, the reference (kind icon, `#42` / branch name / short hash, title; opens in Bitbucket), `workspace/repo`, a detail (PR branches, branch last commit, commit author and date), the state (`p-tag`: PR state or deleted branch) and an unlink action;
  - `modals/code-link-form`: ticket (fixed, or typed and validated), optional package (from a ticket), workspace, repository, kind (`p-selectbutton`: Pull request / Rama / Commit), a `p-listbox` that lists the latest references of that kind at once (its filter also searches Bitbucket) and suggestions for the ticket number. The last workspace, repository and kind are remembered.
- **Package detail**: a "Repositorios" tab, with an "only this package / whole sub-tree" switch and a "Vincular" button.
- **Ticket detail** (`modules/board/pages/ticket-detail`): a "Repositorios" tab, with the ticket fixed.
- Without a Bitbucket connection, both show a button that opens Settings → Bitbucket.

- **Repositorios module** (`modules/repository`, `/dashboard/repositories`, see `docs/modules/repository.md`): a general view of every linked pull request (or branch / commit) as a `p-treetable` whose rows expand to the tickets linked to it; a ticket row opens the ticket. Backed by `get_code_links`.

**Out of scope for phase 2**: automatic linking, commit history of a linked branch and repos per package.

### Phase 3 — More code context

- Default repos per package (`work_node_repository`), inherited by sub-packages, used to pre-select the repo in the PR picker.
- Automatic detection of branches and commits by the ticket number (configurable pattern), and the recent commits of a linked branch, cached in SQLite with the last sync date. API limits: scan only recent commits per branch.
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
