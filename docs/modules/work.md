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
│   ├── work-node-detail/           # Selected package as p-tabs built from its sections (drag or menu to reorder, + to add, rename / remove) with the package actions beside the tabs
│   ├── section-page/               # "Página" section: Markdown document edited in place
│   ├── section-kanban/             # "Tablero" section: columns and cards (drag between columns, card dialog)
│   ├── section-todo/               # "Tareas" section: checklist with filter, progress and drag to reorder
│   ├── section-calendar/           # "Calendario" section: month grid and agenda list, event dialog
│   ├── code-link-section/          # "Repositorios" section: PRs, branches and commits of a package (sub-tree switch, code-reference-table) or a ticket (list); refresh, link, edit, unlink
│   ├── code-reference-table/       # Shared listing (package tab and Repositorios page): kind, search, filters, tree table of references and their tickets, pagination
│   ├── tag-chip/                   # `Category: value` chip, dashed when inherited
│   └── tag-category-editor/        # One category and its values inside the tag manager
├── modals/
│   ├── code-link-form/             # Link a ticket to a PR, branch or commit (ticket, package, workspace, repo, kind, list, suggestions) or edit a link (package)
│   ├── work-node-form/             # Create / edit a package (Signal Forms): template (new only), name, icon, color and own tags; the description is edited in the Información tab
│   ├── section-form/               # Add a section (kind and tab name) or rename one
│   ├── template-form/              # Save the package tabs as a template
│   └── tag-manager/                # Tag categories and values
├── services/
│   ├── code-link-api.service.ts    # Code link commands (desktop only) and translated error toasts
│   ├── work-section-api.service.ts # Section, kanban, to-do, calendar and template commands (desktop only)
│   ├── work-template.state.ts      # WorkTemplateState: predefined templates (translated) + the user's
│   ├── work-node-api.service.ts    # Tauri invoke wrappers (desktop only)
│   └── work-node.state.ts          # WorkNodeState: tree, selection, expansion, filters, sidebar state
├── interfaces/work-node.interface.ts
├── utils/work-node-style.util.ts   # Icon set and color helpers
├── utils/code-ref.util.ts          # Kind icons, short refs (#42 / branch / short hash), state → p-tag severity and translation key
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
  - toolbar with the `pSidebarTrigger` (shows or hides the tree) and a `p-breadcrumb` with the selected package's path: every package shows its colored icon, ancestors are clickable, and the current package also shows "Archivado" when archived;
  - below it, the package detail as `p-tabs`, which uses all the remaining width and scrolls on its own:
    - **Información** (first, the default): tags (own and inherited), then the description rendered as Markdown (`shared/components/markdown-view`, GFM via `marked`; links open in the system browser). "Editar" (or the empty placeholder) edits it in place with `rich-text-editor` (Markdown WYSIWYG; Ctrl+Enter saves, Esc cancels) and saves it with `save_work_node`. The description box scrolls on its own when it is taller than the panel, and each tab panel scrolls independently;
    - **Subpaquetes**: the whole sub-tree in a `p-treetable` (name, own tags, descendant count; expansion shared with the sidebar tree);
    - **Repositorios**: `code-link-section` (see below), created only while the tab is active.
  - The actions (Nuevo subpaquete, Editar, Archivar/Restaurar, Eliminar) sit at the right of the tab bar.
  - The selected tab is kept in `WorkNodeState.detailTab`, so it stays when another package is selected.

The trigger only targets `work-tree`, so it never touches the app's main sidebar. Whether the tree is open is kept in `WorkNodeState.treeOpen`, so it survives navigation.

## Sections and templates

Every package is modular: its tabs are **sections** stored in `work_section`, in the order the user chooses.

- **Built-in sections**: Información (always present, cannot be removed), Subpaquetes and Repositorios. The last two can be hidden and added back.
- **Custom sections** (any number, each with its own tab name):
  - **Página** (`section-page`): a Markdown document, rendered with `markdown-view` and edited in place with `rich-text-editor`.
  - **Tablero** (`section-kanban`): columns (add, rename, color, delete with its cards, drag to reorder) and cards (drag within and between columns; dialog with title, notes, due date, ticket).
  - **Tareas** (`section-todo`): a checklist with a Todas / Pendientes / Hechas filter, progress, drag to reorder (in "Todas"), and a dialog with notes, due date and ticket.
  - **Calendario** (`section-calendar`): a month grid (weeks start on Monday, "+N más" popover) and an agenda list (upcoming, optional past); the event dialog has title, all day, start / end, color, notes and ticket. Narrow widths open the agenda.
- Cards, tasks and events are stored locally (`work_kanban_column`, `work_item`, `work_event`); the ticket is an optional OpenProject number that opens the ticket detail.
- **Tab bar**: drag a tab to move it, or use its ⋮ menu (rename, move left / right, remove). The + button adds a section. The last chosen tab kind is kept when another package is selected (`WorkNodeState.detailTab`).
- **Templates**: when creating a package the form offers templates. The predefined ones are built in the frontend so they are translated (`builtInTemplates`: En blanco, Proyecto, Agenda, Notas). "Guardar como plantilla" in the package actions stores the current tabs (and the kanban column names, not the content) as a user template in `work_template`; user templates can be deleted from the form. A template also sets the package icon and color.
- Backend: `get_work_sections`, `save_work_section`, `save_work_section_content`, `reorder_work_sections`, `delete_work_section`, `get_work_section_data`, `save_kanban_column`, `reorder_kanban_columns`, `delete_kanban_column`, `save_work_item`, `move_work_item`, `delete_work_item`, `save_work_event`, `delete_work_event`, `get_work_templates`, `save_work_template`, `delete_work_template`. Content mutations return the whole `SectionData` of the section.

## Repositorios: pull requests, branches and commits (phase 2)

Tickets are linked to Bitbucket Cloud pull requests, branches and specific commits. Bitbucket is set up in Settings → Bitbucket.

- **Package detail**: the "Repositorios" tab shows `code-link-section` in `table` layout (`showTitle` off, the tab names it) with the links of the package. A switch ("Incluir subpaquetes", on by default) adds the links of its whole sub-tree.
  - The links are listed with `code-reference-table`, the same listing as the Repositorios page (kind selector, search, filters, references with their tickets, pagination; see [`repository.md`](repository.md)). The switch, refresh and link buttons go in its toolbar (`toolbar-end`).
  - With `editable`, ticket rows add edit and unlink buttons (`edit` / `unlink` outputs).
  - The state is the PR state, or "Eliminada" for a branch that no longer exists.
- **Ticket detail**: the same section in `list` layout, as the "Repositorios" tab (see `docs/modules/board.md`).
- **Linking** (`code-link-form`):
  - From a package, the ticket number is typed and validated with `WorkPackageApiService.getTicketInfo`, and the subject is cached with the link. From a ticket, the ticket is fixed and a package can optionally be chosen.
  - The workspace is chosen first (`get_bitbucket_workspaces` → `GET /user/workspaces`, shown by slug; a single one is preselected), then a repository of that workspace.
  - The kind is picked with a `p-selectbutton` (Pull request / Rama / Commit).
  - The latest references of that kind are listed right away in a `p-listbox` (`search_code_refs` with an empty query): PRs by last update, branches by last commit, the 100 latest commits.
  - Its filter narrows the loaded items at once and, after a 400 ms pause, searches Bitbucket: PRs by title, branch or number, branches by name, commits by message, author or hash (a pasted hash is read directly).
  - The list is recreated on every open, so the previous filter does not linger, and it keeps the selected item while a new search runs (`dataKey="refId"`).
  - References of the chosen kind that mention the ticket number are offered under "Sugeridos".
  - The last workspace, repository and kind used are remembered in `localStorage` (`pocketproject_last_pr_repo`).
- **Editing**: each link has an edit button. The form opens in edit mode (`CodeLinkFormRequest.link`): the reference is read-only, and the package can change (`update_code_link`).
- **Ticket project**: the OpenProject project of the ticket is stored with the link (from the ticket detail, or from the ticket lookup when linking from a package).
- **Freshness**: cached links show at once. PR and branch links last synced more than 5 minutes ago (`CODE_LINK_STALE_MS`) are refreshed in the background once per view, and the refresh button re-reads them. Commits never change and are not refreshed.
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
- `treeOpen`, `detailTab`

It derives these computed values: `treeNodes`, `matchingIds` (search and tag filter combined), `filterTagSet`, `textFilterActive`, `canDrag`.

Every mutation returns the full `WorkTree` from Rust. Backend error codes are translated as `work.error.<code>`.
