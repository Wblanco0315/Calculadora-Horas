import { Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { ButtonDirective } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { DatePicker } from 'primeng/datepicker';
import { Dialog } from 'primeng/dialog';
import { InputNumber } from 'primeng/inputnumber';
import { InputText } from 'primeng/inputtext';
import { SelectButton } from 'primeng/selectbutton';
import { Skeleton } from 'primeng/skeleton';
import { Textarea } from 'primeng/textarea';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerCalendar,
  tablerChecklist,
  tablerDeviceFloppy,
  tablerGripVertical,
  tablerPencil,
  tablerPlus,
  tablerTicket,
  tablerTrash,
} from '@ng-icons/tabler-icons';
import { SectionData, WorkItem, WorkItemInput, WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

type TodoFilter = 'all' | 'pending' | 'done';

/** `YYYY-MM-DD` of a date in local time. */
function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Local date of a `YYYY-MM-DD` string. */
function fromIsoDate(value: string | null): Date | null {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function toInput(item: WorkItem): WorkItemInput {
  return {
    id: item.id,
    sectionId: item.sectionId,
    columnId: null,
    title: item.title,
    notes: item.notes,
    done: item.done,
    dueDate: item.dueDate,
    ticketId: item.ticketId,
  };
}

/**
 * To-do section of a package: a checklist of local tasks with a due date and an optional
 * OpenProject ticket, filtered by state and reordered by dragging. Toggle, reorder and delete are
 * optimistic; every mutation replaces the local state with the section data returned by the backend.
 */
@Component({
  selector: 'app-section-todo',
  standalone: true,
  imports: [
    FormsModule,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
    ButtonDirective,
    Checkbox,
    DatePicker,
    Dialog,
    InputNumber,
    InputText,
    SelectButton,
    Skeleton,
    Textarea,
    NgIcon,
    TranslatePipe,
  ],
  viewProviders: [
    provideIcons({
      tablerCalendar,
      tablerChecklist,
      tablerDeviceFloppy,
      tablerGripVertical,
      tablerPencil,
      tablerPlus,
      tablerTicket,
      tablerTrash,
    }),
  ],
  host: { class: 'flex h-full min-h-0 flex-col' },
  templateUrl: './section-todo.component.html',
})
export class SectionTodoComponent {
  private readonly api = inject(WorkSectionApiService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);

  readonly section = input.required<WorkSection>();

  protected readonly data = resource({
    params: () => this.section().id,
    loader: ({ params }) => this.api.getSectionData(params),
  });

  /** Skeleton only on the first load of a section, not on reloads. */
  protected readonly initialLoading = computed(() => this.data.isLoading() && !this.data.hasValue());

  protected readonly items = computed(() => {
    const items = this.data.hasValue() ? this.data.value().items : [];
    return items.filter((item) => item.columnId === null).sort((a, b) => a.sortOrder - b.sortOrder);
  });

  protected readonly filter = signal<TodoFilter>('all');
  protected readonly filterOptions = computed(() => [
    { label: this.languageService.t('work.sections.todo.filterAll'), value: 'all' as TodoFilter },
    { label: this.languageService.t('work.sections.todo.filterPending'), value: 'pending' as TodoFilter },
    { label: this.languageService.t('work.sections.todo.filterDone'), value: 'done' as TodoFilter },
  ]);

  protected readonly visibleItems = computed(() => {
    const filter = this.filter();
    const items = this.items();
    if (filter === 'pending') return items.filter((item) => !item.done);
    if (filter === 'done') return items.filter((item) => item.done);
    return items;
  });

  protected readonly doneCount = computed(() => this.items().filter((item) => item.done).length);
  protected readonly progress = computed(() => {
    const total = this.items().length;
    return total === 0 ? 0 : Math.round((this.doneCount() / total) * 100);
  });

  /** Today in local time, to flag overdue tasks. */
  protected readonly today = toIsoDate(new Date());

  protected readonly newTitle = signal('');

  /** Task being edited in the dialog. */
  protected readonly editing = signal<WorkItem | null>(null);
  protected readonly editTitle = signal('');
  protected readonly editNotes = signal('');
  protected readonly editDueDate = signal<Date | null>(null);
  protected readonly editTicketId = signal<number | null>(null);
  protected readonly isSaving = signal(false);

  constructor() {
    effect(() => {
      const error = this.data.error();
      if (error) this.api.notifyError(error);
    });
  }

  protected isOverdue(item: WorkItem): boolean {
    return !item.done && !!item.dueDate && item.dueDate < this.today;
  }

  protected formatDate(value: string): string {
    const date = fromIsoDate(value);
    if (!date) return value;
    const locale = this.languageService.currentLang() === 'en' ? 'en-US' : 'es-CO';
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  }

  protected async addItem(): Promise<void> {
    const title = this.newTitle().trim();
    if (!title) return;
    const item: WorkItemInput = {
      id: crypto.randomUUID(),
      sectionId: this.section().id,
      columnId: null,
      title,
      notes: '',
      done: false,
      dueDate: null,
      ticketId: null,
    };
    this.newTitle.set('');
    await this.mutate(
      () => this.api.saveItem(item),
      (items) => [...items, { ...item, sortOrder: Number.MAX_SAFE_INTEGER }],
    );
  }

  protected async toggle(item: WorkItem): Promise<void> {
    const updated = { ...item, done: !item.done };
    await this.mutate(
      () => this.api.saveItem(toInput(updated)),
      (items) => items.map((row) => (row.id === item.id ? updated : row)),
    );
  }

  protected async remove(item: WorkItem): Promise<void> {
    await this.mutate(
      () => this.api.deleteItem(item.id),
      (items) => items.filter((row) => row.id !== item.id),
    );
  }

  protected async drop(event: CdkDragDrop<WorkItem[]>): Promise<void> {
    if (this.filter() !== 'all' || event.previousIndex === event.currentIndex) return;
    const ordered = [...this.items()];
    const moved = ordered[event.previousIndex];
    moveItemInArray(ordered, event.previousIndex, event.currentIndex);
    const reordered = ordered.map((item, index) => ({ ...item, sortOrder: index }));
    const ids = reordered.map((item) => item.id);
    await this.mutate(
      () => this.api.moveItem(moved.id, null, ids),
      (items) => [...items.filter((item) => item.columnId !== null), ...reordered],
    );
  }

  protected openTicket(ticketId: number): void {
    void this.router.navigate(['/dashboard/tickets', ticketId]);
  }

  protected openEdit(item: WorkItem): void {
    this.editTitle.set(item.title);
    this.editNotes.set(item.notes);
    this.editDueDate.set(fromIsoDate(item.dueDate));
    this.editTicketId.set(item.ticketId);
    this.editing.set(item);
  }

  protected closeEdit(): void {
    if (this.isSaving()) return;
    this.editing.set(null);
  }

  protected async saveEdit(): Promise<void> {
    const item = this.editing();
    const title = this.editTitle().trim();
    if (!item || !title || this.isSaving()) return;
    const dueDate = this.editDueDate();
    const ticketId = this.editTicketId();
    this.isSaving.set(true);
    try {
      const data = await this.api.saveItem({
        ...toInput(item),
        title,
        notes: this.editNotes(),
        dueDate: dueDate ? toIsoDate(dueDate) : null,
        ticketId: ticketId && ticketId > 0 ? ticketId : null,
      });
      this.data.set(data);
      this.isSaving.set(false);
      this.editing.set(null);
    } catch (error) {
      this.isSaving.set(false);
      this.api.notifyError(error);
    }
  }

  /** Applies `optimistic` to the local items, runs `request` and replaces the state with its result. */
  private async mutate(request: () => Promise<SectionData>, optimistic: (items: WorkItem[]) => WorkItem[]): Promise<void> {
    const sectionId = this.section().id;
    this.data.update((data) => (data ? { ...data, items: optimistic(data.items) } : data));
    try {
      const data = await request();
      if (this.section().id === sectionId) this.data.set(data);
    } catch (error) {
      this.api.notifyError(error);
      this.data.reload();
    }
  }
}
