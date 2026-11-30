# Module `work` (Paquetes)

## Purpose

Custom work packages ("Paquetes"): a user-defined tree of packages and sub-packages (e.g. `Bank X – Payments portal` → `Development`, `QA`, `Prod`) organized with `Category: value` tags. Data lives in local SQLite through Tauri commands, so the module only works in the desktop app. Code uses `work_node` / `WorkNode` because `work_package` already means OpenProject tickets. Roadmap: [`docs/work-node-plan.md`](../work-node-plan.md).

## Structure

```
modules/work/
├── pages/work/                     # WorkPage: layout (tree sidebar + content), modals, confirm dialog
├── components/
│   ├── work-node-tree/             # Package tree as nested p-sidebar-menu items: selection, expansion, "+" per row, drag and drop
│   ├── work-tag-filter/            # Filter button (p-overlaybadge with the applied count) + p-popover with tag checkboxes
│   ├── work-node-detail/           # Selected package: header (tags, actions) + its whole sub-tree in a p-treetable
│   ├── pr-link-section/            # "Pull requests" section: links of a package (sub-tree switch, table) or a ticket (list); refresh, link, unlink
│   ├── tag-chip/                   # `Category: value` chip, dashed when inherited
│   └── tag-category-editor/        # One category and its values inside the tag manager
├── modals/
│   ├── pr-link-form/               # Link a ticket to a Bitbucket PR: ticket (typed + validated, or fixed), optional package, repo, PR search, suggestions
│   ├── work-node-form/             # Create / edit a package (Signal Forms)
│   └── tag-manager/                # Tag categories and values
├── services/
│   ├── pr-link-api.service.ts      # PR link commands (desktop only) and translated error toasts
│   ├── work-node-api.service.ts    # Tauri invoke wrappers (desktop only)
│   └── work-node.state.ts          # WorkNodeState: tree, selection, expansion, filters, sidebar state
├── interfaces/work-node.interface.ts
├── utils/work-node-style.util.ts   # Icon set and color helpers
├── utils/pr-state.util.ts          # PR state → p-tag severity and translation key
└── work.routes.ts                  # /dashboard/work
```

## Layout

The dashboard renders `/dashboard/work` full-bleed (`DashboardPage.isFullBleed`: no padding, no outer scroll), and the page fills the whole content area with its own `p-sidebar-layout`:

- **Left, `p-sidebar#work-tree`** (`collapsible="offcanvas"`, 20rem, with `pSidebarRail`). The sidebar is built only from `p-sidebar` parts:
  - `p-sidebar-header`: the search box (`p-iconfield`, same pattern as the app sidebar) and, next to it, the filter button. The button opens a `p-popover` with each category and its values as `p-checkbox`, a "Clear filter" action and "Manage tags". A `p-overlaybadge` on the button shows how many tags are applied and is hidden when there are none.
  - Group "Paquetes": the `p-sidebar-group-label` shows the count and is also the drop zone that moves a package to the end of the roots; `pSidebarGroupAction` creates a package. Each package is a `p-sidebar-menu-item` with a `pSidebarMenuButton` (chevron, icon, name) and a `pSidebarMenuAction` (`showOnHover`) for a new sub-package. Sub-packages render recursively inside `p-sidebar-menu-sub`.
  - `p-sidebar-footer`: "Show archived" as a `pSidebarMenuButton` (`isActive`).
  - The sidebar paints every `svg` with its icon token, so package icons use the `work-node-icon` class with `--work-node-color` to keep their own color.
- **Right, `p-sidebar-main`**:
  - toolbar with the `pSidebarTrigger` (shows or hides the tree) and a `p-breadcrumb` with the selected package's path (ancestors are clickable);
  - below it, the package detail, which uses all the remaining width and scrolls on its own.

The trigger only targets `work-tree`, so it never touches the app's main sidebar. Whether the tree is open is kept in `WorkNodeState.treeOpen`, so it survives navigation.

## Pull requests (phase 2)

Tickets are linked to Bitbucket Cloud pull requests. Bitbucket is set up in Settings → Bitbucket.

- **Package detail**: below the sub-tree table, `pr-link-section` in `table` layout shows the links of the package. A switch ("Incluir subpaquetes", on by default) adds the links of its whole sub-tree.
  - Columns: ticket, PR (opens in the browser), repository, branches, state (`p-tag`) and unlink.
  - The table uses `table-layout: fixed` so long titles and branches truncate.
- **Ticket detail**: the same section in `list` layout, as the "Pull requests" tab (see `docs/modules/board.md`).
- **Linking** (`pr-link-form`):
  - From a package, the ticket number is typed and validated with `WorkPackageApiService.getTicketInfo`, and the subject is cached with the link. From a ticket, the ticket is fixed and a package can optionally be chosen.
  - The workspace is chosen first (`get_bitbucket_workspaces` → `GET /user/workspaces`: every workspace the account can access, shown by slug; a single one is preselected), then a repository of that workspace. The last workspace and repository used are remembered in `localStorage` (`pocketproject_last_pr_repo`).
  - Each link stores its own workspace, so the lists show the repository as `workspace/repo`.
  - The PR is searched with `p-autocomplete` (title, branch or number).
  - PRs whose title or branch contain the ticket number are offered under "Sugeridos".
- **Freshness**: cached links show at once. Links last synced more than 5 minutes ago (`PR_LINK_STALE_MS`) are refreshed in the background once per view, and the refresh button re-reads them all.
- **Without Bitbucket**: the section shows "Configurar Bitbucket", which opens Settings on the Bitbucket tab.
- Backend errors come back as stable codes, translated as `work.error.bitbucket_*`.

## User flow

1. Create a root package from the sidebar "+" (or the empty state), or a sub-package from a row's "+" or the detail's "New sub-package".
2. Select a package in the tree (or a row of the sub-package tree table) to see its detail.
3. Edit, archive/restore or delete it (deleting asks for confirmation and removes the whole sub-tree).
4. Drag packages (native HTML drag and drop on the menu buttons) to move them:
   - the top quarter of a row drops before it;
   - the bottom quarter drops after it;
   - the middle nests the package inside it;
   - the "Paquetes" label moves it to the root.

   A package cannot be dropped inside itself or below itself, and dragging is disabled while a search or tag filter is active.
5. Search by name (accents and case are ignored) and filter by tags. Values of the same category combine with OR, and different categories combine with AND. Inherited tags count, and non-matching ancestors stay visible but dimmed.

## State

`WorkNodeState` (root singleton) holds these signals:

- `tree`, `isLoaded`
- `selectedId` / `selectedNode`
- `expandedIds`
- `showArchived`, `filterTagIds`, `textQuery`
- `treeOpen`

It derives these computed values: `treeNodes`, `matchingIds` (search and tag filter combined), `filterTagSet`, `textFilterActive`, `canDrag`.

Every mutation returns the full `WorkTree` from Rust. Backend error codes are translated as `work.error.<code>`.
