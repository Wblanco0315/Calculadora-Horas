import { Injectable, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import {
  BoardOption,
  BoardColumnDropPosition,
  BoardColumnOption,
  BoardColumnRevision,
  BoardColumnSlot,
  BoardWorkPackageCard,
  BoardLocation,
} from '../../interfaces/openproject.interface';
import { OpenprojectService } from './openproject.service';
import { WorkPackageApiService, isWorkPackageConflict } from './work-package-api.service';

const COLUMN_PAGE_SIZE = 200;

/** Boards (grids), their columns (queries) and moving work packages between columns (cached). */
@Injectable({ providedIn: 'root' })
export class BoardApiService {
  private readonly openprojectService = inject(OpenprojectService);
  private readonly workPackageApi = inject(WorkPackageApiService);

  private readonly boardsCache = new Map<string, BoardOption[]>();

  private readonly boardColumnsCache = new Map<string, BoardColumnOption[]>();
  private cacheGeneration = 0;

  invalidateBoardCache(projectId?: string, gridId?: string): void {
    if (projectId) {
      this.boardsCache.delete(projectId);
    } else if (!gridId) {
      this.boardsCache.clear();
    }
    if (gridId) {
      this.boardColumnsCache.delete(gridId);
    } else if (!projectId) {
      this.boardColumnsCache.clear();
    }
  }

  async getProjectBoards(projectId: string, projectIdentifier?: string): Promise<BoardOption[]> {
    if (!projectId) return [];
    if (this.boardsCache.has(projectId)) {
      return this.boardsCache.get(projectId)!;
    }

    const token = this.openprojectService.getToken();
    if (!token) return [];
    const url = this.openprojectService.sanitizeUrl();

    if (this.openprojectService.isTauriApp()) {
      try {
        const res = await invoke<BoardOption[]>('fetch_project_boards', {
          url,
          token,
          projectId,
          projectIdentifier: projectIdentifier || null,
        });
        if (res && res.length) {
          this.boardsCache.set(projectId, res);
          return res;
        }
      } catch (err) {
        console.warn('Could not fetch project boards via Tauri:', err);
      }
    }

    try {
      const res = await fetch(`${url}/api/v3/grids`, {
        headers: this.openprojectService.buildAuthHeaders(token),
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data?._embedded?.elements) return [];

      const boards: BoardOption[] = data._embedded.elements
        .filter((g: Record<string, unknown>) => {
          const links = g['_links'] as Record<string, { href?: string; title?: string }> | undefined;
          const scope = links?.['scope']?.href ?? links?.['page']?.href ?? '';
          const isBoard =
            scope.endsWith('/boards') ||
            (Array.isArray((g as any).widgets) &&
              (g as any).widgets.some((w: any) => w.identifier === 'work_package_query'));
          const isSubtaskView = (g as any).options?.attribute === 'subtasks';
          if (!isBoard || isSubtaskView) return false;

          const projHref = links?.['project']?.href ?? '';
          const projId = projHref.split('/').pop() || '';
          const pid = String(projectId).trim();
          const matchesProject =
            projId === pid ||
            projHref.endsWith(`/${pid}`) ||
            scope.includes(`/${pid}/`) ||
            Boolean(projectIdentifier && scope.includes(`/${projectIdentifier}/`));

          return matchesProject;
        })
        .map((g: Record<string, unknown>) => {
          const links = g['_links'] as Record<string, { title?: string }> | undefined;
          return {
            id: String(g['id']),
            name:
              (g['name'] as string) ||
              links?.['scope']?.title ||
              links?.['page']?.title ||
              `Board ${g['id']}`,
            kind: ((g as any).options?.type as string | undefined) ?? null,
            attribute: ((g as any).options?.attribute as string | undefined) ?? null,
            createdAt: (g['createdAt'] as string | undefined) ?? null,
          };
        });

      this.boardsCache.set(projectId, boards);
      return boards;
    } catch (err) {
      console.warn('Boards fetch error:', err);
      return [];
    }
  }

  async getBoardColumns(gridId: string, forceRefresh = false): Promise<BoardColumnOption[]> {
    if (!gridId) return [];
    if (forceRefresh) {
      this.dropColumnCache(gridId);
    } else if (this.boardColumnsCache.has(gridId)) {
      return this.boardColumnsCache.get(gridId)!;
    }

    const token = this.openprojectService.getToken();
    if (!token) return [];
    const url = this.openprojectService.sanitizeUrl();
    const generation = this.cacheGeneration;

    if (this.openprojectService.isTauriApp()) {
      try {
        const res = await invoke<BoardColumnOption[]>('fetch_board_columns', {
          url,
          token,
          gridId,
        });
        if (res && res.length) {
          this.cacheColumns(gridId, res, generation);
          return res;
        }
      } catch (err) {
        console.warn('Could not fetch board columns via Tauri:', err);
      }
    }

    try {
      const headers = this.openprojectService.buildAuthHeaders(token);
      const slots = await this.fetchLayout(url, gridId, headers);
      const results = await Promise.all(
        slots.map((slot) => this.fetchColumn(url, slot, headers).catch(() => null))
      );
      const columns = results.filter((column) => column !== null);
      this.cacheColumns(gridId, columns, generation);
      return columns;
    } catch (err) {
      console.warn('Columns fetch error:', err);
      return [];
    }
  }

  /**
   * Loads a board column by column: `onLayout` gets the column positions first, then `onColumn`
   * runs as each one arrives (`null` if it failed). Cached columns are shown right away and then
   * replaced by fresh ones. Throws if the layout cannot be loaded.
   */
  async loadBoardColumns(
    gridId: string,
    forceRefresh: boolean,
    handler: {
      onLayout: (slots: BoardColumnSlot[]) => void;
      onColumn: (slot: BoardColumnSlot, column: BoardColumnOption | null) => void;
    }
  ): Promise<void> {
    if (forceRefresh) this.dropColumnCache(gridId);
    const cached = this.boardColumnsCache.get(gridId);
    if (cached) {
      handler.onLayout(
        cached.map(({ queryId, widgetId, startColumn }) => ({ queryId, widgetId, startColumn }))
      );
      cached.forEach((column) => handler.onColumn(column, column));
    }

    const token = this.openprojectService.getToken();
    if (!token) return;
    const url = this.openprojectService.sanitizeUrl();
    const slots = this.openprojectService.isTauriApp()
      ? await invoke<BoardColumnSlot[]>('fetch_board_layout', { url, token, gridId })
      : await this.fetchLayout(url, gridId, this.openprojectService.buildAuthHeaders(token));
    handler.onLayout(slots);

    await Promise.all(
      slots.map(async (slot) => {
        const column = await this.getBoardColumn(slot).catch((err) => {
          console.warn(`Could not fetch board column ${slot.queryId}:`, err);
          return null;
        });
        handler.onColumn(slot, column);
      })
    );
  }

  async getBoardColumn(slot: BoardColumnSlot): Promise<BoardColumnOption> {
    const token = this.openprojectService.getToken();
    const url = this.openprojectService.sanitizeUrl();
    return this.openprojectService.isTauriApp()
      ? invoke<BoardColumnOption>('fetch_board_column', { url, token, slot })
      : this.fetchColumn(url, slot, this.openprojectService.buildAuthHeaders(token));
  }

  /** Columns changed after `since`, in one light request (same check as OpenProject's boards). */
  async getUpdatedColumns(queryIds: string[], since: Date): Promise<BoardColumnRevision[]> {
    const token = this.openprojectService.getToken();
    if (!token || queryIds.length === 0) return [];
    const url = this.openprojectService.sanitizeUrl();
    if (this.openprojectService.isTauriApp()) {
      return invoke<BoardColumnRevision[]>('fetch_updated_board_columns', {
        url,
        token,
        queryIds,
        since: since.toISOString(),
      });
    }

    const filters = JSON.stringify([
      { id: { operator: '=', values: queryIds } },
      { updatedAt: { operator: '<>d', values: [since.toISOString()] } },
    ]);
    const res = await fetch(`${url}/api/v3/queries?${new URLSearchParams({ filters })}`, {
      headers: this.openprojectService.buildAuthHeaders(token),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const elements: Array<{ id: number; updatedAt?: string }> = data._embedded?.elements ?? [];
    return elements.flatMap(({ id, updatedAt }) => (updatedAt ? [{ queryId: String(id), updatedAt }] : []));
  }

  /** Keeps the columns a board page is showing, so reopening the board paints them at once. */
  cacheBoardColumns(gridId: string, columns: BoardColumnOption[]): void {
    this.dropColumnCache(gridId);
    this.boardColumnsCache.set(gridId, columns);
  }

  private dropColumnCache(gridId: string): void {
    this.boardColumnsCache.delete(gridId);
    this.cacheGeneration += 1;
  }

  /** Skips the write when the cache changed after this load started, so stale data is not cached. */
  private cacheColumns(gridId: string, columns: BoardColumnOption[], generation: number): void {
    if (generation === this.cacheGeneration) this.boardColumnsCache.set(gridId, columns);
  }

  private async fetchLayout(
    url: string,
    gridId: string,
    headers: Record<string, string>
  ): Promise<BoardColumnSlot[]> {
    const res = await fetch(`${url}/api/v3/grids/${gridId}`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const widgets: Array<{ id: number; startColumn: number; options?: { queryId?: string | number } }> =
      data.widgets ?? [];
    return widgets
      .filter((widget) => widget.options?.queryId)
      .map((widget) => ({
        queryId: String(widget.options!.queryId),
        widgetId: widget.id,
        startColumn: widget.startColumn,
      }))
      .sort((a, b) => a.startColumn - b.startColumn);
  }

  private async fetchColumn(
    url: string,
    slot: BoardColumnSlot,
    headers: Record<string, string>
  ): Promise<BoardColumnOption> {
    const fetchPage = async (page: number) => {
      const res = await fetch(
        `${url}/api/v3/queries/${slot.queryId}?pageSize=${COLUMN_PAGE_SIZE}&offset=${page}`,
        { headers }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    const cardsOf = (data: any): Array<Record<string, any>> =>
      data._embedded?.results?._embedded?.elements ?? [];

    const qData = await fetchPage(1);
    const elements = cardsOf(qData);
    const total = Number(qData._embedded?.results?.total) || 0;
    const ids = new Set(elements.map((element) => element['id']));
    for (let page = 2; elements.length < total; page += 1) {
      // Tickets can shift between pages, so skip the repeated ones.
      const added = cardsOf(await fetchPage(page)).filter((element) => !ids.has(element['id']));
      if (added.length === 0) break;
      added.forEach((element) => ids.add(element['id']));
      elements.push(...added);
    }
    const workPackages: BoardWorkPackageCard[] = elements.map((el) => ({
      id: Number(el['id']),
      subject: String(el['subject'] || ''),
      typeName: el['_links']?.['type']?.['title'] || undefined,
      typeColor: el['_embedded']?.['type']?.['color'] || undefined,
      statusId: el['_links']?.['status']?.['href']?.split('/').pop() || undefined,
      statusName: el['_links']?.['status']?.['title'] || undefined,
      statusColor: el['_embedded']?.['status']?.['color'] || undefined,
      priorityName: el['_links']?.['priority']?.['title'] || undefined,
      assigneeName: el['_links']?.['assignee']?.['title'] || undefined,
      projectName: el['_links']?.['project']?.['title'] || undefined,
      startDate: el['startDate'] ?? null,
      dueDate: el['dueDate'] ?? null,
      lockVersion: typeof el['lockVersion'] === 'number' ? el['lockVersion'] : undefined,
    }));

    let statusId: string | undefined;
    let statusName: string | undefined;
    if (Array.isArray(qData.filters)) {
      const statusFilter = qData.filters.find((f: any) => {
        const href = f?._links?.filter?.href || '';
        const name = (f?.name || '').toLowerCase();
        return href.endsWith('/status') || href.endsWith('/status_id') || name === 'status' || name === 'estado';
      });
      if (statusFilter) {
        const valObj = statusFilter?._links?.values?.[0];
        if (valObj?.href) {
          statusId = valObj.href.split('/').pop();
          statusName = valObj.title;
        } else if (Array.isArray(statusFilter.values) && statusFilter.values.length > 0) {
          const firstVal = statusFilter.values[0];
          statusId = typeof firstVal === 'object' ? firstVal.id || firstVal.href?.split('/').pop() : String(firstVal);
        }
      }
    }

    return {
      ...slot,
      name: qData.name ?? `Columna ${slot.queryId}`,
      workPackageIds: elements.map((e) => Number(e['id'])),
      workPackages,
      statusId,
      statusName,
      updatedAt: qData.updatedAt ?? null,
    };
  }

  async findTicketBoardColumn(
    projectId: string,
    ticket: string,
    projectIdentifier?: string
  ): Promise<BoardLocation | null> {
    const ticketNum = parseInt(ticket.trim().replace(/^#/, ''), 10);
    if (isNaN(ticketNum)) return null;

    const boards = await this.getProjectBoards(projectId, projectIdentifier);
    if (!boards.length) return null;

    const results: Array<BoardLocation | null> = await Promise.all(
      boards.map(async (board): Promise<BoardLocation | null> => {
        const columns = await this.getBoardColumns(board.id);
        const col = columns.find((c) => c.workPackageIds.includes(ticketNum));
        if (!col) return null;
        return {
          boardId: board.id,
          boardName: board.name,
          boardColumnQueryId: col.queryId,
          boardColumnName: col.name,
          statusId: col.statusId,
          statusName: col.statusName,
        };
      })
    );

    return results.find((r): r is BoardLocation => r !== null) ?? null;
  }

  async moveWorkPackageToBoardColumn(
    ticket: string,
    targetQueryId: string,
    sourceQueryId?: string,
    targetStatusId?: string,
    dropPosition?: BoardColumnDropPosition,
    expectedLockVersion?: number
  ): Promise<{ ok: boolean; statusId?: string; error?: string; conflict?: boolean }> {
    const rawTicket = ticket.trim().replace(/^#/, '');
    const ticketNum = parseInt(rawTicket, 10);
    if (isNaN(ticketNum)) return { ok: false, error: 'Invalid ticket ID' };
    const token = this.openprojectService.getToken();
    if (!token) return { ok: false, error: 'No token' };
    const url = this.openprojectService.sanitizeUrl();

    if (this.openprojectService.isTauriApp()) {
      try {
        const res = await invoke<{ ok: boolean; statusId?: string; error?: string }>(
          'move_work_package_to_board_column',
          {
            url,
            token,
            ticket: rawTicket,
            targetQueryId,
            sourceQueryId: sourceQueryId || null,
            targetStatusId: targetStatusId || null,
            targetPositionIndex: dropPosition?.targetIndex ?? null,
            targetTicketIds: dropPosition?.targetTicketIds ?? null,
            expectedLockVersion: expectedLockVersion ?? null,
          }
        );

        if (res.ok) {
          this.boardColumnsCache.forEach((cols, gridId) => {
            if (cols.some((c) => c.queryId === targetQueryId || c.queryId === sourceQueryId)) {
              this.boardColumnsCache.delete(gridId);
            }
          });
        }
        return res.ok ? res : { ...res, conflict: isWorkPackageConflict(res.error || '') };
      } catch (err: any) {
        const error = err instanceof Error ? err.message : String(err);
        return { ok: false, error, conflict: isWorkPackageConflict(error) };
      }
    }

    const headers = this.openprojectService.buildAuthHeaders(token);

    try {
      const workPackageEndpoint = `${url}/api/v3/work_packages/${rawTicket}`;
      const snapshotResponse = await fetch(workPackageEndpoint, { headers });
      if (!snapshotResponse.ok) return { ok: false, error: `HTTP ${snapshotResponse.status}` };
      const snapshot = await snapshotResponse.json();
      const currentLockVersion = Number(snapshot.lockVersion);
      if (
        expectedLockVersion !== undefined &&
        Number.isFinite(currentLockVersion) &&
        currentLockVersion !== expectedLockVersion
      ) {
        return {
          ok: false,
          conflict: true,
          error: 'The ticket changed in OpenProject. Refresh it before moving the card.',
        };
      }
      const patchLockVersion = expectedLockVersion ?? currentLockVersion;

      // 1. Resolve target status if not explicitly passed
      let effectiveStatusId = targetStatusId;
      if (!effectiveStatusId) {
        for (const cols of this.boardColumnsCache.values()) {
          const matched = cols.find((c) => c.queryId === targetQueryId);
          if (matched?.statusId) {
            effectiveStatusId = matched.statusId;
            break;
          }
        }
      }

      // 2. If it is an action board for status, update the ticket status in OpenProject
      let statusWasUpdated = false;
      if (effectiveStatusId && sourceQueryId !== targetQueryId) {
        const statusRes = await this.workPackageApi.updateWorkPackageStatus(rawTicket, effectiveStatusId, patchLockVersion);
        if (!statusRes.ok) {
          return { ok: false, error: statusRes.error || 'Could not update work package status.' };
        }
        statusWasUpdated = true;
      }

      // 3. Remove order from source query if distinct (-1 tells OpenProject to remove_order)
      if (sourceQueryId && sourceQueryId !== targetQueryId) {
        await fetch(`${url}/api/v3/queries/${sourceQueryId}/order`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ delta: { [String(ticketNum)]: -1 } }),
        }).catch((err) => console.warn('Could not remove previous order:', err));
      }

      // 4. Persist the requested drop position, or keep the legacy first-position behavior.
      let orderMap: Record<string, number> = {};
      try {
        const orderRes = await fetch(`${url}/api/v3/queries/${targetQueryId}/order`, {
          method: 'GET',
          headers,
        });
        if (!orderRes.ok) {
          if (dropPosition) {
            const error = await orderRes.text();
            return { ok: false, error: error || `HTTP ${orderRes.status}` };
          }
        } else {
          orderMap = await orderRes.json();
        }
      } catch (error) {
        if (dropPosition) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        console.warn('Could not check existing query order:', error);
      }

      const orderDelta = buildQueryOrderDelta(ticketNum, orderMap, dropPosition);
      const putRes = await fetch(`${url}/api/v3/queries/${targetQueryId}/order`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ delta: orderDelta }),
      });

      if (!putRes.ok) {
        if (!statusWasUpdated) {
          const errData = await putRes.json().catch(() => null);
          return { ok: false, error: errData?.message || `HTTP ${putRes.status}` };
        }
      }

      // 5. Invalidate column cache for affected grids
      this.boardColumnsCache.forEach((cols, gridId) => {
        if (cols.some((c) => c.queryId === targetQueryId || c.queryId === sourceQueryId)) {
          this.boardColumnsCache.delete(gridId);
        }
      });

      return { ok: true, statusId: effectiveStatusId };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Returns the first board of the project with a column that contains the ticket (columns fetched in parallel). */
  async findBoardContainingTicket(
    projectId: string,
    identifier: string,
    ticketId: number
  ): Promise<string | null> {
    const boards = await this.getProjectBoards(projectId, identifier || undefined);
    const matches = await Promise.all(
      boards.map(async (board) => {
        try {
          const columns = await this.getBoardColumns(board.id);
          return columns.some(
            (column) =>
              column.workPackageIds.includes(ticketId) ||
              column.workPackages?.some((workPackage) => workPackage.id === ticketId)
          )
            ? board.id
            : null;
        } catch {
          return null;
        }
      })
    );
    return matches.find((boardId) => boardId !== null) ?? null;
  }
}

function buildQueryOrderDelta(
  ticketId: number,
  orderMap: Record<string, number>,
  dropPosition?: BoardColumnDropPosition
): Record<string, number> {
  const orderGap = 8192;
  const orderedEntry = Object.entries(orderMap)
    .map(([id, value]) => ({ id: Number(id), position: Number(value) }))
    .filter((entry) => Number.isSafeInteger(entry.id) && entry.id !== ticketId && Number.isFinite(entry.position))
    .sort((first, second) => first.position - second.position || first.id - second.id);

  if (!dropPosition) {
    const firstPosition = orderedEntry[0]?.position;
    return { [String(ticketId)]: firstPosition === undefined ? 0 : firstPosition - orderGap };
  }

  const targetTicketIds = [...new Set(dropPosition.targetTicketIds)]
    .filter((id) => Number.isSafeInteger(id) && id > 0 && id !== ticketId);
  const targetIndex = Math.max(0, Math.min(dropPosition.targetIndex, targetTicketIds.length));
  const previousTicketId = targetTicketIds[targetIndex - 1];
  const nextTicketId = targetTicketIds[targetIndex];
  const positionById = new Map(orderedEntry.map((entry) => [entry.id, entry.position]));
  const orderedTicketIds = orderedEntry.map((entry) => entry.id);

  for (let index = 0; index < targetTicketIds.length; index += 1) {
    const targetTicketId = targetTicketIds[index];
    if (orderedTicketIds.includes(targetTicketId)) continue;

    const nextKnownId = targetTicketIds.slice(index + 1).find((id) => orderedTicketIds.includes(id));
    if (nextKnownId !== undefined) {
      orderedTicketIds.splice(orderedTicketIds.indexOf(nextKnownId), 0, targetTicketId);
      continue;
    }

    const previousKnownId = targetTicketIds
      .slice(0, index)
      .reverse()
      .find((id) => orderedTicketIds.includes(id));
    if (previousKnownId !== undefined) {
      orderedTicketIds.splice(orderedTicketIds.indexOf(previousKnownId) + 1, 0, targetTicketId);
      continue;
    }

    orderedTicketIds.splice(Math.min(index, orderedTicketIds.length), 0, targetTicketId);
  }

  const nextIndex = nextTicketId === undefined ? -1 : orderedTicketIds.indexOf(nextTicketId);
  const previousIndex = previousTicketId === undefined ? -1 : orderedTicketIds.indexOf(previousTicketId);
  const insertionIndex = nextIndex >= 0
    ? nextIndex
    : previousIndex >= 0
      ? previousIndex + 1
      : Math.min(targetIndex, orderedTicketIds.length);
  const previousPosition = insertionIndex > 0 ? positionById.get(orderedTicketIds[insertionIndex - 1]) : undefined;
  const nextPosition = insertionIndex < orderedTicketIds.length
    ? positionById.get(orderedTicketIds[insertionIndex])
    : undefined;

  if (previousPosition !== undefined && nextPosition !== undefined && nextPosition - previousPosition > 1) {
    return { [String(ticketId)]: previousPosition + Math.floor((nextPosition - previousPosition) / 2) };
  }
  if (previousPosition !== undefined && insertionIndex === orderedTicketIds.length) {
    return { [String(ticketId)]: previousPosition + orderGap };
  }
  if (nextPosition !== undefined && insertionIndex === 0) {
    return { [String(ticketId)]: nextPosition - orderGap };
  }
  if (orderedTicketIds.length === 0) {
    return { [String(ticketId)]: 0 };
  }

  orderedTicketIds.splice(insertionIndex, 0, ticketId);
  return Object.fromEntries(orderedTicketIds.map((id, index) => [String(id), index * orderGap]));
}
