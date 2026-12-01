import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Textarea } from 'primeng/textarea';
import { DatePicker } from 'primeng/datepicker';
import { InputNumber } from 'primeng/inputnumber';
import { Dialog } from 'primeng/dialog';
import { Popover } from 'primeng/popover';
import { Skeleton } from 'primeng/skeleton';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerCalendar,
  tablerCheck,
  tablerDots,
  tablerGripVertical,
  tablerLayoutKanban,
  tablerNotes,
  tablerPencil,
  tablerPlus,
  tablerTicket,
  tablerTrash,
  tablerX,
} from '@ng-icons/tabler-icons';
import { KanbanColumn, SectionData, WorkItem, WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { WORK_NODE_COLORS } from '../../utils/work-node-style.util';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/** Card being edited in the dialog. */
interface CardDraft {
  item: WorkItem;
  title: string;
  notes: string;
  dueDate: Date | null;
  ticketId: number | null;
}

/** Local `YYYY-MM-DD` of a date (no UTC shift). */
function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Parses `YYYY-MM-DD` as a local date. */
function fromIsoDate(value: string | null): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

/** Focuses (and selects) an inline input when it appears. */
@Directive({ selector: 'input[appKanbanAutofocus]', standalone: true })
class KanbanAutofocusDirective {
  constructor() {
    const element = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      element.focus();
      element.select();
    });
  }
}

/**
 * Kanban section of a package: columns side by side (horizontal scroll, reorderable) with cards
 * that move within and between columns. Every mutation returns the section's whole data, which
 * replaces the local state; drags update the local order first (optimistic) and reload on error.
 */
@Component({
  selector: 'app-section-kanban',
  standalone: true,
  imports: [
    FormsModule,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
    ButtonDirective,
    InputText,
    Textarea,
    DatePicker,
    InputNumber,
    Dialog,
    Popover,
    Skeleton,
    ConfirmDialog,
    NgIcon,
    TranslatePipe,
    KanbanAutofocusDirective,
  ],
  providers: [ConfirmationService],
  viewProviders: [
    provideIcons({
      tablerCalendar,
      tablerCheck,
      tablerDots,
      tablerGripVertical,
      tablerLayoutKanban,
      tablerNotes,
      tablerPencil,
      tablerPlus,
      tablerTicket,
      tablerTrash,
      tablerX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex h-full min-h-0 flex-col' },
  templateUrl: './section-kanban.component.html',
})
export class SectionKanbanComponent {
  private readonly api = inject(WorkSectionApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);

  readonly section = input.required<WorkSection>();

  protected readonly isAvailable = this.api.isAvailable;
  protected readonly colors = WORK_NODE_COLORS;

  protected readonly data = resource({
    params: () => (this.api.isAvailable ? this.section().id : undefined),
    loader: ({ params }) => this.api.getSectionData(params),
  });

  protected readonly initialLoading = computed(() => this.data.isLoading() && !this.data.hasValue());

  protected readonly columns = computed<KanbanColumn[]>(() => {
    const data = this.data.hasValue() ? this.data.value() : undefined;
    return [...(data?.columns ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  });

  /** Cards per column id, in order. */
  protected readonly cardsByColumn = computed(() => {
    const data = this.data.hasValue() ? this.data.value() : undefined;
    const map = new Map<string, WorkItem[]>();
    for (const item of data?.items ?? []) {
      if (!item.columnId) continue;
      const list = map.get(item.columnId) ?? [];
      list.push(item);
      map.set(item.columnId, list);
    }
    map.forEach((list) => list.sort((a, b) => a.sortOrder - b.sortOrder));
    return map;
  });

  /** Drop list ids of the card lists, so cards only connect to other card lists (not the column list). */
  protected readonly cardListIds = computed(() => this.columns().map((column) => this.cardListId(column.id)));

  protected readonly today = signal(toIsoDate(new Date()));

  // Inline editors
  protected readonly addingColumn = signal(false);
  protected readonly newColumnTitle = signal('');
  protected readonly renamingColumnId = signal<string | null>(null);
  protected readonly renameTitle = signal('');
  protected readonly addingCardColumnId = signal<string | null>(null);
  protected readonly newCardTitle = signal('');
  /** Column whose actions popover is open. */
  protected readonly menuColumn = signal<KanbanColumn | null>(null);

  // Card dialog
  protected readonly draft = signal<CardDraft | null>(null);
  protected readonly isSaving = signal(false);

  /** Time the last drag ended, to ignore the click that may follow a drop. */
  private lastDragEnd = 0;

  constructor() {
    effect(() => {
      const error = this.data.error();
      if (error) this.api.notifyError(error);
    });
  }

  protected cardListId(columnId: string): string {
    return `kanban-cards-${columnId}`;
  }

  protected cardsOf(columnId: string): WorkItem[] {
    return this.cardsByColumn().get(columnId) ?? [];
  }

  protected isOverdue(item: WorkItem): boolean {
    return !!item.dueDate && !item.done && item.dueDate < this.today();
  }

  protected formatDate(value: string): string {
    const date = fromIsoDate(value);
    if (!date) return value;
    const locale = this.languageService.currentLang() === 'en' ? 'en-US' : 'es-CO';
    return date.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
  }

  // ---------- Columns ----------

  protected startAddColumn(): void {
    this.newColumnTitle.set('');
    this.addingColumn.set(true);
  }

  protected cancelAddColumn(): void {
    this.addingColumn.set(false);
    this.newColumnTitle.set('');
  }

  protected async addColumn(): Promise<void> {
    const title = this.newColumnTitle().trim();
    if (!title) {
      this.cancelAddColumn();
      return;
    }
    this.newColumnTitle.set('');
    await this.mutate(() =>
      this.api.saveColumn({ id: crypto.randomUUID(), sectionId: this.section().id, title, color: null }),
    );
  }

  protected startRename(column: KanbanColumn): void {
    this.renameTitle.set(column.title);
    this.renamingColumnId.set(column.id);
  }

  protected cancelRename(): void {
    this.renamingColumnId.set(null);
  }

  protected async commitRename(column: KanbanColumn): Promise<void> {
    if (this.renamingColumnId() !== column.id) return;
    const title = this.renameTitle().trim();
    this.renamingColumnId.set(null);
    if (!title || title === column.title) return;
    await this.mutate(() => this.api.saveColumn({ id: column.id, sectionId: column.sectionId, title, color: column.color }));
  }

  protected openColumnMenu(event: Event, column: KanbanColumn, popover: Popover): void {
    this.menuColumn.set(column);
    popover.toggle(event);
  }

  protected async setColor(column: KanbanColumn, color: string | null, popover: Popover): Promise<void> {
    popover.hide();
    if (column.color === color) return;
    await this.mutate(() => this.api.saveColumn({ id: column.id, sectionId: column.sectionId, title: column.title, color }));
  }

  protected renameFromMenu(column: KanbanColumn, popover: Popover): void {
    popover.hide();
    this.startRename(column);
  }

  protected confirmDeleteColumn(column: KanbanColumn, popover: Popover): void {
    popover.hide();
    const cards = this.cardsOf(column.id).length;
    this.confirmation.confirm({
      header: this.languageService.t('work.sections.kanban.deleteColumnTitle'),
      message:
        cards > 0
          ? this.languageService.t('work.sections.kanban.deleteColumnWithCards', { name: column.title, count: cards })
          : this.languageService.t('work.sections.kanban.deleteColumnConfirm', { name: column.title }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.mutate(() => this.api.deleteColumn(column.id)),
    });
  }

  protected async onColumnDrop(event: CdkDragDrop<KanbanColumn[], KanbanColumn[], KanbanColumn>): Promise<void> {
    this.lastDragEnd = Date.now();
    if (event.previousIndex === event.currentIndex) return;
    const ordered = [...this.columns()];
    moveItemInArray(ordered, event.previousIndex, event.currentIndex);
    const ids = ordered.map((column) => column.id);
    const order = new Map(ids.map((id, index) => [id, index]));
    this.data.update((data) =>
      data ? { ...data, columns: data.columns.map((column) => ({ ...column, sortOrder: order.get(column.id) ?? column.sortOrder })) } : data,
    );
    await this.mutate(() => this.api.reorderColumns(this.section().id, ids), true);
  }

  // ---------- Cards ----------

  protected startAddCard(columnId: string): void {
    this.newCardTitle.set('');
    this.addingCardColumnId.set(columnId);
  }

  protected cancelAddCard(): void {
    this.addingCardColumnId.set(null);
    this.newCardTitle.set('');
  }

  protected async addCard(columnId: string): Promise<void> {
    const title = this.newCardTitle().trim();
    if (!title) {
      this.cancelAddCard();
      return;
    }
    this.newCardTitle.set('');
    await this.mutate(() =>
      this.api.saveItem({
        id: crypto.randomUUID(),
        sectionId: this.section().id,
        columnId,
        title,
        notes: '',
        done: false,
        dueDate: null,
        ticketId: null,
      }),
    );
  }

  protected async onCardDrop(event: CdkDragDrop<string, string, WorkItem>): Promise<void> {
    this.lastDragEnd = Date.now();
    const item = event.item.data;
    const target = event.container.data;
    const source = event.previousContainer.data;
    if (source === target && event.previousIndex === event.currentIndex) return;
    const ids = this.cardsOf(target)
      .filter((card) => card.id !== item.id)
      .map((card) => card.id);
    ids.splice(event.currentIndex, 0, item.id);
    const order = new Map(ids.map((id, index) => [id, index]));
    this.data.update((data) =>
      data
        ? {
            ...data,
            items: data.items.map((card) =>
              order.has(card.id) ? { ...card, columnId: target, sortOrder: order.get(card.id)! } : card,
            ),
          }
        : data,
    );
    await this.mutate(() => this.api.moveItem(item.id, target, ids), true);
  }

  protected openCard(item: WorkItem): void {
    if (Date.now() - this.lastDragEnd < 250) return;
    this.draft.set({
      item,
      title: item.title,
      notes: item.notes,
      dueDate: fromIsoDate(item.dueDate),
      ticketId: item.ticketId,
    });
  }

  protected patchDraft(patch: Partial<CardDraft>): void {
    this.draft.update((draft) => (draft ? { ...draft, ...patch } : draft));
  }

  protected closeCard(): void {
    this.draft.set(null);
  }

  protected async saveCard(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.isSaving()) return;
    const title = draft.title.trim();
    if (!title) return;
    this.isSaving.set(true);
    const ok = await this.mutate(() =>
      this.api.saveItem({
        id: draft.item.id,
        sectionId: draft.item.sectionId,
        columnId: draft.item.columnId,
        title,
        notes: draft.notes,
        done: draft.item.done,
        dueDate: draft.dueDate ? toIsoDate(draft.dueDate) : null,
        ticketId: draft.ticketId && draft.ticketId > 0 ? Math.trunc(draft.ticketId) : null,
      }),
    );
    this.isSaving.set(false);
    if (ok) this.draft.set(null);
  }

  protected confirmDeleteCard(): void {
    const draft = this.draft();
    if (!draft) return;
    this.confirmation.confirm({
      header: this.languageService.t('work.sections.kanban.deleteCardTitle'),
      message: this.languageService.t('work.sections.kanban.deleteCardConfirm', { name: draft.item.title }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: async () => {
        const ok = await this.mutate(() => this.api.deleteItem(draft.item.id));
        if (ok) this.draft.set(null);
      },
    });
  }

  protected openTicket(event: Event, ticketId: number): void {
    event.stopPropagation();
    void this.router.navigate(['/dashboard/tickets', ticketId]);
  }

  /** Runs a mutation and replaces the local state with its result; reloads on error when asked. */
  private async mutate(request: () => Promise<SectionData>, reloadOnError = false): Promise<boolean> {
    try {
      this.data.set(await request());
      return true;
    } catch (error) {
      this.api.notifyError(error);
      if (reloadOnError) this.data.reload();
      return false;
    }
  }
}
