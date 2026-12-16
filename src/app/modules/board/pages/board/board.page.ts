import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { exhaustMap, filter, interval } from 'rxjs';
import { Select } from 'primeng/select';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { ButtonDirective } from 'primeng/button';
import { Skeleton } from 'primeng/skeleton';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerLayoutKanban,
  tablerSearch,
  tablerRefresh,
  tablerArrowLeft,
  tablerFilterOff,
} from '@ng-icons/tabler-icons';
import { ErrorReportService } from '../../../../core/services/error-report.service';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';
import { ProjectApiService } from '../../../../core/services/openproject/project-api.service';
import { BoardApiService } from '../../../../core/services/openproject/board-api.service';
import {
  BoardColumnOption,
  BoardColumnSlot,
  BoardOption,
  BoardWorkPackageCard,
  StatusOption,
} from '../../../../core/interfaces/openproject.interface';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import {
  BoardColumnComponent,
  BoardCardDropEvent,
} from '../../components/board-column/board-column.component';

/** Same pace as OpenProject's own boards. */
const UPDATE_CHECK_MS = 2_000;
/** Overlap between checks, to absorb clock differences with the server. */
const UPDATE_CHECK_OVERLAP_MS = 60_000;

@Component({
  selector: 'app-board-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    Select,
    IconField,
    InputIcon,
    InputText,
    ButtonDirective,
    Skeleton,
    NgIcon,
    TranslatePipe,
    BoardColumnComponent,
  ],
  viewProviders: [
    provideIcons({
      tablerLayoutKanban,
      tablerSearch,
      tablerRefresh,
      tablerArrowLeft,
      tablerFilterOff,
    }),
  ],
  templateUrl: './board.page.html',
  host: {
    class: 'flex flex-col flex-1 min-h-0 min-w-0 w-full',
  },
})
export class BoardPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly workPackageApi = inject(WorkPackageApiService);
  private readonly projectApi = inject(ProjectApiService);
  private readonly boardApi = inject(BoardApiService);
  private readonly errorReport = inject(ErrorReportService);

  readonly projectId = signal<string>('');
  readonly projectName = signal<string>('');
  readonly projectIdentifier = signal<string>('');

  readonly boards = signal<BoardOption[]>([]);
  readonly selectedBoardId = signal<string | null>(null);
  readonly columnSlots = signal<BoardColumnSlot[]>([]);
  /** Columns already loaded; slots without one are still loading. */
  readonly columns = signal<BoardColumnOption[]>([]);
  readonly statuses = signal<StatusOption[]>([]);

  readonly searchQuery = signal<string>('');
  readonly selectedAssigneeFilter = signal<string | null>(null);

  readonly isLoaded = signal<boolean>(false);
  readonly isLoadingBoards = signal<boolean>(true);
  readonly isRefreshing = signal<boolean>(false);
  readonly isMovingTicket = signal<boolean>(false);
  readonly isDragging = signal<boolean>(false);

  private columnLoadId = 0;
  private loadedBoardId: string | null = null;
  private hasFailedColumn = false;
  private lastUpdateCheck = Date.now();
  /** Newest request of each column; older responses are ignored. */
  private readonly columnRequest = new Map<string, number>();
  private columnRequestSerial = 0;

  readonly assigneeOptions = computed(() => {
    const names = new Set<string>();
    for (const col of this.columns()) {
      for (const wp of col.workPackages ?? []) {
        if (wp.assigneeName) names.add(wp.assigneeName);
      }
    }
    return Array.from(names)
      .sort()
      .map((name) => ({ label: name, value: name }));
  });

  readonly dropListIds = computed(() =>
    this.columns().map((column) => `board-column-${encodeURIComponent(column.queryId)}`)
  );

  readonly selectedBoardName = computed(
    () => this.boards().find((board) => board.id === this.selectedBoardId())?.name ?? this.projectName()
  );

  readonly filteredColumns = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const assignee = this.selectedAssigneeFilter();

    return this.columns().map((col) => {
      const cards = (col.workPackages ?? []).filter((wp) => {
        const matchesQuery =
          !q ||
          wp.subject.toLowerCase().includes(q) ||
          String(wp.id).includes(q) ||
          (wp.typeName || '').toLowerCase().includes(q);
        const matchesAssignee = !assignee || wp.assigneeName === assignee;
        return matchesQuery && matchesAssignee;
      });
      return { column: col, cards };
    });
  });

  readonly columnViews = computed(() => {
    const loaded = new Map(this.filteredColumns().map((item) => [item.column.queryId, item]));
    return this.columnSlots().map(({ queryId }) => ({ queryId, loaded: loaded.get(queryId) }));
  });

  constructor() {
    // The component is reused when navigating between boards/projects (e.g. from the sidebar),
    // so react to route parameter changes instead of reading the snapshot once.
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      void this.applyRoute(params.get('projectId') || '', params.get('boardId'));
    });

    interval(UPDATE_CHECK_MS)
      .pipe(
        filter(() => document.visibilityState === 'visible' && this.canApplyUpdates()),
        exhaustMap(() => this.reloadUpdatedColumns()),
        takeUntilDestroyed()
      )
      .subscribe();
  }

  private async applyRoute(projectId: string, boardId: string | null): Promise<void> {
    const queryParams = this.route.snapshot.queryParamMap;

    if (projectId === this.projectId() && this.boards().length > 0) {
      const targetBoardId = boardId && this.boards().some((b) => b.id === boardId) ? boardId : this.boards()[0].id;
      if (targetBoardId !== this.selectedBoardId()) {
        this.selectedBoardId.set(targetBoardId);
        await this.loadColumns(targetBoardId);
      }
      return;
    }

    this.projectId.set(projectId);
    this.projectName.set(queryParams.get('name') || projectId);
    this.projectIdentifier.set(queryParams.get('identifier') || '');
    this.resetColumns();
    this.boards.set([]);
    this.selectedBoardId.set(null);
    this.searchQuery.set('');
    this.selectedAssigneeFilter.set(null);
    this.isLoadingBoards.set(true);

    void this.projectApi.getStatuses().then((statuses) => this.statuses.set(statuses));
    const boards = await this.boardApi.getProjectBoards(projectId, this.projectIdentifier() || undefined);
    if (projectId !== this.projectId()) return;

    this.boards.set(boards);
    this.isLoadingBoards.set(false);
    this.isLoaded.set(true);

    if (boards.length > 0) {
      const targetBoardId = boardId && boards.some((b) => b.id === boardId) ? boardId : boards[0].id;
      this.selectedBoardId.set(targetBoardId);
      await this.loadColumns(targetBoardId);
    } else {
      this.selectedBoardId.set(null);
    }
  }

  async loadColumns(boardId: string, forceRefresh = false): Promise<void> {
    if (boardId !== this.loadedBoardId) this.resetColumns();
    this.loadedBoardId = boardId;
    const loadId = ++this.columnLoadId;
    const isCurrent = () => loadId === this.columnLoadId;
    let isLatest = new Map<string, () => boolean>();

    this.isRefreshing.set(true);
    try {
      await this.boardApi.loadBoardColumns(boardId, forceRefresh, {
        onLayout: (slots) => {
          if (!isCurrent()) return;
          const queryIds = new Set(slots.map((slot) => slot.queryId));
          isLatest = new Map(slots.map(({ queryId }) => [queryId, this.claimColumn(queryId)]));
          this.hasFailedColumn = false;
          this.columnSlots.set(slots);
          this.columns.update((columns) => columns.filter((column) => queryIds.has(column.queryId)));
        },
        onColumn: (slot, column) => {
          if (isCurrent() && isLatest.get(slot.queryId)?.()) this.applyColumn(slot, column);
        },
      });
      if (isCurrent()) this.cacheColumns(boardId);
    } catch (error) {
      console.warn('Could not load the board columns:', error);
    } finally {
      if (isCurrent()) this.isRefreshing.set(false);
    }
  }

  /** Requests again only the given columns, without touching the rest. */
  private async reloadColumns(boardId: string, queryIds: Set<string>): Promise<void> {
    const slots = this.columnSlots().filter((slot) => queryIds.has(slot.queryId));
    await Promise.all(
      slots.map(async (slot) => {
        const isLatest = this.claimColumn(slot.queryId);
        try {
          const column = await this.boardApi.getBoardColumn(slot);
          if (isLatest()) this.applyColumn(slot, column);
        } catch (error) {
          console.warn(`Could not reload board column ${slot.queryId}:`, error);
        }
      })
    );
    if (boardId === this.loadedBoardId) this.cacheColumns(boardId);
  }

  /** Reloads the columns other people changed since the last check. */
  private async reloadUpdatedColumns(): Promise<void> {
    const boardId = this.loadedBoardId;
    if (!boardId) return;
    const checkedAt = Date.now();
    try {
      const revisions = await this.boardApi.getUpdatedColumns(
        this.columns().map((column) => column.queryId),
        new Date(this.lastUpdateCheck - UPDATE_CHECK_OVERLAP_MS)
      );
      if (boardId !== this.loadedBoardId || !this.canApplyUpdates()) return;
      this.lastUpdateCheck = checkedAt;

      const loadedAt = new Map(
        this.columns().map((column) => [column.queryId, Date.parse(column.updatedAt ?? '') || 0])
      );
      const updatedIds = revisions
        .filter(({ queryId, updatedAt }) => Date.parse(updatedAt) > (loadedAt.get(queryId) ?? Infinity))
        .map(({ queryId }) => queryId);
      if (updatedIds.length > 0) await this.reloadColumns(boardId, new Set(updatedIds));
    } catch {
      // Offline or server error: the next check covers this period too.
    }
  }

  private canApplyUpdates(): boolean {
    return !this.isRefreshing() && !this.isMovingTicket() && !this.isDragging();
  }

  /** Marks a new request of the column. Returns whether it is still the newest one. */
  private claimColumn(queryId: string): () => boolean {
    const request = ++this.columnRequestSerial;
    this.columnRequest.set(queryId, request);
    return () => this.columnRequest.get(queryId) === request;
  }

  private cacheColumns(boardId: string): void {
    if (!this.hasFailedColumn && this.columns().length === this.columnSlots().length) {
      this.boardApi.cacheBoardColumns(boardId, this.columns());
    }
  }

  private columnIdsWithTicket(ticketId: number): string[] {
    return this.columns()
      .filter((column) => column.workPackages?.some((card) => card.id === ticketId))
      .map((column) => column.queryId);
  }

  private applyColumn(slot: BoardColumnSlot, column: BoardColumnOption | null): void {
    if (column) {
      this.columns.update((columns) =>
        [...columns.filter((item) => item.queryId !== slot.queryId), column].sort(
          (first, second) => first.startColumn - second.startColumn
        )
      );
    } else if (!this.columns().some((item) => item.queryId === slot.queryId)) {
      this.hasFailedColumn = true;
      this.columnSlots.update((slots) => slots.filter((item) => item.queryId !== slot.queryId));
    }
  }

  private resetColumns(): void {
    this.columnLoadId += 1;
    this.columnRequest.clear();
    this.isRefreshing.set(false);
    this.isDragging.set(false);
    this.lastUpdateCheck = Date.now();
    this.loadedBoardId = null;
    this.columnSlots.set([]);
    this.columns.set([]);
  }

  async refreshBoard(): Promise<void> {
    const boardId = this.selectedBoardId();
    if (!boardId) return;
    await this.loadColumns(boardId, true);
  }

  goBackToBoardList(): void {
    this.router.navigate(['/dashboard/boards', this.projectId()], {
      queryParams: { name: this.projectName(), identifier: this.projectIdentifier() },
    });
  }

  openTicketDetail(card: BoardWorkPackageCard, columnQueryId: string): void {
    const boardId = this.selectedBoardId();
    if (!boardId) return;

    this.router.navigate(['/dashboard/boards', this.projectId(), boardId, 'tickets', card.id], {
      queryParams: {
        name: this.projectName(),
        identifier: this.projectIdentifier(),
        column: columnQueryId,
      },
    });
  }

  async onCardDrop(event: BoardCardDropEvent): Promise<void> {
    const boardId = this.selectedBoardId();
    if (!boardId || this.isMovingTicket()) return;

    const previousColumns = this.columns();
    let movedCard: BoardWorkPackageCard | undefined;
    const remainingColumns = previousColumns.map((column) => {
      if (column.queryId !== event.sourceQueryId) return column;
      const workPackages = column.workPackages ?? [];
      movedCard = workPackages.find((card) => card.id === event.ticketId);
      return {
        ...column,
        workPackages: workPackages.filter((card) => card.id !== event.ticketId),
      };
    });

    if (!movedCard) return;

    const targetStatus = event.targetStatusId
      ? this.statuses().find((status) => status.id === event.targetStatusId)
      : undefined;
    const targetTicketIds = event.position.targetTicketIds;
    const nextTicketId = targetTicketIds[event.position.targetIndex];
    const previousTicketId = targetTicketIds[event.position.targetIndex - 1];
    const optimisticColumns = remainingColumns.map((column) => {
      if (column.queryId !== event.targetQueryId || !movedCard) return column;
      const updatedCard: BoardWorkPackageCard = targetStatus
        ? {
            ...movedCard,
            statusId: targetStatus.id,
            statusName: targetStatus.name,
            statusColor: targetStatus.color,
          }
        : movedCard;
      const workPackages = (column.workPackages ?? []).filter((card) => card.id !== event.ticketId);
      const nextIndex = nextTicketId
        ? workPackages.findIndex((card) => card.id === nextTicketId)
        : -1;
      const previousIndex = previousTicketId
        ? workPackages.findIndex((card) => card.id === previousTicketId)
        : -1;
      const targetIndex = nextIndex >= 0
        ? nextIndex
        : previousIndex >= 0
          ? previousIndex + 1
          : Math.min(event.position.targetIndex, workPackages.length);
      workPackages.splice(targetIndex, 0, updatedCard);
      return { ...column, workPackages };
    });

    const affectedIds = new Set([
      event.sourceQueryId,
      event.targetQueryId,
      ...this.columnIdsWithTicket(event.ticketId),
    ]);
    // Responses requested before the move would bring the ticket back to its old place.
    affectedIds.forEach((queryId) => this.claimColumn(queryId));
    const columnName = (queryId: string) => previousColumns.find((column) => column.queryId === queryId)?.name;
    const revertMove = async (error: unknown) => {
      this.errorReport.reportApi('board.move-ticket', error, {
        summaryKey: 'toast.columnUpdateFailed',
        attempt: {
          ticket: event.ticketId,
          boardId,
          fromColumn: columnName(event.sourceQueryId),
          toColumn: columnName(event.targetQueryId),
          fromStatus: movedCard?.statusName,
          toStatusId: event.targetStatusId,
          toStatus: targetStatus?.name,
          lockVersion: event.lockVersion,
        },
      });
      if (boardId !== this.loadedBoardId) return;
      const previous = new Map(previousColumns.map((column) => [column.queryId, column]));
      this.columns.update((columns) =>
        columns.map((column) =>
          affectedIds.has(column.queryId) ? (previous.get(column.queryId) ?? column) : column
        )
      );
      await this.reloadColumns(boardId, affectedIds);
    };
    this.columns.set(optimisticColumns);
    this.isMovingTicket.set(true);
    try {
      const result = await this.boardApi.moveWorkPackageToBoardColumn(
        String(event.ticketId),
        event.targetQueryId,
        event.sourceQueryId,
        event.targetStatusId,
        event.position,
        event.lockVersion
      );
      if (!result.ok) {
        await revertMove(result.error);
        return;
      }
      if (boardId === this.loadedBoardId) await this.reloadColumns(boardId, affectedIds);
    } catch (error) {
      await revertMove(error);
    } finally {
      this.isMovingTicket.set(false);
    }
  }

  async onCardStatusChange(event: { card: BoardWorkPackageCard; statusId: string }): Promise<void> {
    const boardId = this.selectedBoardId();
    const status = this.statuses().find((item) => item.id === event.statusId);
    // Painted right away so that, if it is rejected, the card select goes back to the real status.
    this.paintCardStatus(event.card.id, {
      statusId: event.statusId,
      statusName: status?.name ?? event.card.statusName,
      statusColor: status?.color ?? event.card.statusColor,
    });
    const res = await this.workPackageApi.updateWorkPackageStatus(
      String(event.card.id),
      event.statusId,
      event.card.lockVersion
    );
    if (res.ok && boardId) {
      if (boardId !== this.loadedBoardId) return;
      const statusColumnIds = this.columns()
        .filter((column) => column.statusId === event.statusId)
        .map((column) => column.queryId);
      await this.reloadColumns(
        boardId,
        new Set([...this.columnIdsWithTicket(event.card.id), ...statusColumnIds])
      );
    } else if (!res.ok) {
      const { statusId, statusName, statusColor, lockVersion } = event.card;
      this.paintCardStatus(event.card.id, { statusId, statusName, statusColor });
      this.errorReport.reportApi('board.ticket-status', res.error, {
        summaryKey: 'toast.statusUpdateFailed',
        attempt: {
          ticket: event.card.id,
          fromStatusId: statusId,
          fromStatus: statusName,
          toStatusId: event.statusId,
          toStatus: status?.name,
          lockVersion,
        },
      });
      if (boardId && boardId === this.loadedBoardId) {
        await this.reloadColumns(boardId, new Set(this.columnIdsWithTicket(event.card.id)));
      }
    }
  }

  private paintCardStatus(
    ticketId: number,
    status: Pick<BoardWorkPackageCard, 'statusId' | 'statusName' | 'statusColor'>
  ): void {
    this.columns.update((columns) =>
      columns.map((column) =>
        column.workPackages?.some((card) => card.id === ticketId)
          ? {
              ...column,
              workPackages: column.workPackages.map((card) =>
                card.id === ticketId ? { ...card, ...status } : card
              ),
            }
          : column
      )
    );
  }

}
