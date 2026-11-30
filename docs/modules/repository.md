# Module `repository` (Repositorios)

## Purpose

An overview of everything linked in Bitbucket: every pull request, branch and commit that is linked to OpenProject tickets, with the tickets linked to each one.

- Links are created from the ticket detail (Repositorios tab) or the package detail (Repositorios tab). See [`docs/modules/work.md`](work.md), which owns the code-link feature.
- This module only reads and refreshes links.
- Desktop only, because the links live in local SQLite.

## Structure

```
modules/repository/
├── pages/repository/      # RepositoryPage: toolbar (kind, search, refresh) + p-treetable of references and their tickets
└── repository.routes.ts   # /dashboard/repositories
```

The page imports from `modules/work`, which owns the code links:

- `CodeLinkApiService` (`getAllLinks`, `refresh`, `setTicketInfo`, error toasts) and `CodeLinkTypeState` with `code-link-type-chip`;
- `CodeLink`;
- `code-ref.util` (icons, short refs, state tags).

## Layout and user flow

- Sidebar entry "Repositorios" in the PocketProject group. The page is full-bleed (`DashboardPage.isFullBleed`).
- **Toolbar**:
  - a `p-selectbutton` for Pull requests / Ramas / Commits, each with how many distinct references are linked (Pull requests by default);
  - a search over the reference (number, title, branch, repository, author) and its tickets (number, subject). A search that matches a ticket expands its reference to show it;
  - a button that refreshes pull requests and branches from Bitbucket.
- **Tree table** (`p-treetable`, `table-layout: fixed`):
  - Reference rows have these columns:
    - **Referencia**: toggler, kind icon, and `#42` or the short hash.
    - **Nombre**: the title (PR title, branch name or commit message) and an "open in Bitbucket" button.
    - **Rama**: source → destination for a PR, the branch name for a branch, the author for a commit.
    - **Repositorio**: `workspace/repo`.
    - **Estado**: `p-tag` with the PR state, or deleted branch.
    - **Tickets**: how many tickets are linked.
    - **Actualizado**: the date of the reference.
  - A click on a reference row (or its toggler) shows or hides its tickets.
  - Ticket rows show `#id` and the subject, the **OpenProject project** of the ticket and the link type chip. A click opens the ticket (`/dashboard/tickets/:id`).
- Links created before the project was cached get it once per visit: `WorkPackageApiService.getTicketInfo` for each such ticket, stored with `set_code_link_ticket_info`.

## State and data

- `links`: a `resource` over `get_code_links` (every `code_link` row, ordered by reference date, reference and ticket). It is grouped in the page by `workspace/repo/kind/ref`.
- `kind`, `query` and `expanded` (the set of open reference keys) are signals.
- Pull request and branch links older than `CODE_LINK_STALE_MS` are refreshed once in the background when the page loads (`refresh_code_links`); errors there are only logged. The refresh button reports errors with a toast.
