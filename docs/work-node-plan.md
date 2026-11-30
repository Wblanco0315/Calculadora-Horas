# Work packages and Bitbucket integration — plan

Status as of 2026-11-27. Branch: `feature/work-node` (created from `develop`).

## Goal

A work management module inside PocketProject where the user:

- Creates **custom work packages** with any name, nested as a tree (e.g. `Bank X – Payments portal` → `Development`, `QA`, `Prod`).
- Organizes them with **custom tags** (`Client: Bank X`, `Country: Honduras`, `Type: Project`).
- Adds OpenProject **tickets** to packages and sees pending work and the team per package.
- Links **Bitbucket** branches, commits and pull requests to those tickets.

## Decisions

| Topic | Decision |
|---|---|
| Bitbucket edition | **Bitbucket Cloud** (`api.bitbucket.org/2.0`), Atlassian API token (email + token). App passwords are deprecated. |
| Linking code to tickets | **Automatic + manual**: ticket number detected in branch names (`feature/12345-login`) and commit/PR messages (`#12345`); the user can also link or unlink by hand. |
| Teams and pending work | **From OpenProject**: project members and assignees; pending = open tickets per person, enriched with Bitbucket status. |
| Repositories | Linked to a package; sub-packages inherit them. A package can have several repos. |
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
| `work_node_ticket` | OpenProject tickets in each node (a ticket can be in several nodes) | 2 |
| `work_node_repository` | Bitbucket repos per node (`workspace`, `repo_slug`), inherited downwards | 3 |
| `work_link` | Branch / commit / PR linked to a ticket: `kind`, `repo`, `ref`, `source` (`auto` or `manual`), last sync | 3 |
| `work_template` | Saved sub-tree structures (e.g. Development/QA/Prod) | 4 |
| `app_config` columns | `bitbucket_email`, `bitbucket_token`, `bitbucket_workspace`, ticket detection pattern | 3 |

## Phases

### Phase 1 — Tree and tags ✅ (implemented, not committed)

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

Pending before closing Phase 1:

1. Try it in the desktop app (`bun run tauri dev`). It was only tested in the browser with a simulated backend (see "Testing" below).
2. Commit on `feature/work-node`. Leave out `src-tauri/AGENTS.md` and `src-tauri/Cargo.lock` (changes that existed before this work) and `.claude/launch.json` (local dev-server config).
3. Merge into `develop` following the usual flow (feature → develop → tag → main).

### Phase 2 — Tickets in packages

- Table `work_node_ticket`; commands to add/remove tickets and list them per node (optionally including descendants).
- "Pending" tab in the package detail: open tickets with status, assignee and version (from OpenProject).
- "Add to package" action in the ticket detail (`modules/board/pages/ticket-detail`), importing the picker from `modules/work`.
- Option to show only the node's tickets or the whole sub-tree.

### Phase 3 — Bitbucket

- New infrastructure layer `src-tauri/src/bitbucket/` (client, auth, URLs, pagination), separate from `openproject/`.
- Settings section for Bitbucket Cloud: email, API token, workspace, connection test (token stored in `app_config` like the OpenProject token).
- Repos per package (`work_node_repository`), inherited by sub-packages.
- Detection of ticket numbers in branch names and commit/PR messages (configurable pattern) + manual link/unlink (`work_link`).
- "Code" panel in the ticket detail and in the package: branches, recent commits, PR state (no branch / in progress / PR open / merged).
- API limits: scan only recent commits per branch and cache them in SQLite with the last sync date.

### Phase 4 — Team and templates

- "Team" tab: OpenProject assignees of the package's tickets, with their pending load and recent code activity.
- Templates: save a sub-tree structure (e.g. Development/QA/Prod) and apply it when creating a package.

### Phase 5 — Optional

- Create a Bitbucket branch from a ticket following the naming convention.
- MCP tools (e.g. `get_work_node`, `get_ticket_code`).

## Testing

- Rust: `cargo test --lib` in `src-tauri/` (the work node test lives in `service/work_node.rs`).
- Frontend build: `bun run build`.
- UI without the desktop app: the module only works under Tauri. To try the screens in a browser, start `bun run start`, set a configured app config in `localStorage` (`pocketproject_config_storage` with `is_configured: true` and a placeholder token), wait for the dashboard to load, then define `globalThis.isTauri = true` and a `window.__TAURI_INTERNALS__.invoke` mock that implements the work/tag commands in memory, and only then open "Paquetes" (the API service reads `isTauri()` when it is first created).
