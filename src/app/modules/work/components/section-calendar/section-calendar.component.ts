import { Component, ElementRef, afterNextRender, computed, effect, inject, input, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ButtonDirective } from 'primeng/button';
import { SelectButton } from 'primeng/selectbutton';
import { Dialog } from 'primeng/dialog';
import { DatePicker } from 'primeng/datepicker';
import { InputText } from 'primeng/inputtext';
import { InputNumber } from 'primeng/inputnumber';
import { Textarea } from 'primeng/textarea';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { Skeleton } from 'primeng/skeleton';
import { Popover } from 'primeng/popover';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerCalendarEvent,
  tablerCheck,
  tablerChevronLeft,
  tablerChevronRight,
  tablerPencil,
  tablerPlus,
  tablerTicket,
  tablerTrash,
} from '@ng-icons/tabler-icons';
import { WorkEvent, WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WORK_NODE_COLORS, normalizeHexColor } from '../../utils/work-node-style.util';

type CalendarView = 'month' | 'agenda';

/** One cell of the month grid. */
interface CalendarDay {
  key: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  events: WorkEvent[];
}

/** One day of the agenda list. */
interface AgendaGroup {
  key: string;
  label: string;
  isToday: boolean;
  events: WorkEvent[];
}

/** Event being created or edited in the dialog. */
interface EventDraft {
  id: string;
  isNew: boolean;
  title: string;
  allDay: boolean;
  start: Date;
  end: Date | null;
  color: string | null;
  notes: string;
  ticketId: number | null;
}

/** Events shown per day cell before the "+N more" link. */
const MAX_DAY_EVENTS = 3;
/** Host width below which the agenda is the default view. */
const NARROW_WIDTH = 640;
/** A Monday, used to build the weekday headers. */
const MONDAY = new Date(2024, 0, 1);

const pad = (value: number): string => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of a local date. */
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local ISO string for the backend: `YYYY-MM-DD` when all day, otherwise `YYYY-MM-DDTHH:mm`. */
function toLocalIso(date: Date, allDay: boolean): string {
  return allDay ? dayKey(date) : `${dayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Parses a local ISO string (date or date-time) without UTC shifting. */
function fromLocalIso(value: string): Date {
  const [datePart, timePart = '00:00'] = value.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hours, minutes] = timePart.split(':').map(Number);
  return new Date(year, month - 1, day, hours || 0, minutes || 0);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

const startDay = (event: WorkEvent): string => event.startAt.slice(0, 10);
const endDay = (event: WorkEvent): string => (event.endAt ?? event.startAt).slice(0, 10);

/** All-day events first, then by start time and title. */
function compareEvents(a: WorkEvent, b: WorkEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.startAt.localeCompare(b.startAt) || a.title.localeCompare(b.title);
}

/**
 * "Calendario" section of a package: a month grid (weeks start on Monday) and an agenda list of
 * the section's local events, with a dialog to create, edit and delete them. Every mutation
 * returns the whole section data, whose events replace the local list.
 */
@Component({
  selector: 'app-section-calendar',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    FormsModule,
    ButtonDirective,
    SelectButton,
    Dialog,
    DatePicker,
    InputText,
    InputNumber,
    Textarea,
    ToggleSwitch,
    Skeleton,
    Popover,
    ConfirmDialog,
    NgIcon,
    TranslatePipe,
  ],
  providers: [ConfirmationService],
  viewProviders: [
    provideIcons({
      tablerCalendarEvent,
      tablerCheck,
      tablerChevronLeft,
      tablerChevronRight,
      tablerPencil,
      tablerPlus,
      tablerTicket,
      tablerTrash,
    }),
  ],
  host: { class: 'flex h-full min-h-0 flex-col' },
  templateUrl: './section-calendar.component.html',
})
export class SectionCalendarComponent {
  private readonly api = inject(WorkSectionApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly section = input.required<WorkSection>();

  protected readonly isAvailable = this.api.isAvailable;
  protected readonly colors = WORK_NODE_COLORS;
  protected readonly maxDayEvents = MAX_DAY_EVENTS;

  protected readonly data = resource({
    params: () => (this.isAvailable ? this.section().id : undefined),
    loader: ({ params }) => this.api.getSectionData(params),
  });

  /** Local events; replaced by the `SectionData` every mutation returns. */
  protected readonly events = linkedSignal<WorkEvent[]>(() => (this.data.hasValue() ? this.data.value().events : []));
  /** Skeleton only until the section's events arrive the first time. */
  protected readonly initialLoading = computed(() => this.data.isLoading() && !this.data.hasValue());

  protected readonly view = signal<CalendarView>('month');
  protected readonly viewOptions = computed(() => {
    this.languageService.currentLang();
    return [
      { label: this.languageService.t('work.sections.calendar.month'), value: 'month' },
      { label: this.languageService.t('work.sections.calendar.agenda'), value: 'agenda' },
    ];
  });

  protected readonly today = signal(dayKey(new Date()));
  /** First day of the month shown in the grid. */
  protected readonly cursor = signal(this.firstOfMonth(new Date()));
  protected readonly showPast = signal(false);

  private readonly locale = computed(() => (this.languageService.currentLang() === 'en' ? 'en-US' : 'es-ES'));

  protected readonly monthTitle = computed(() => {
    const title = new Intl.DateTimeFormat(this.locale(), { month: 'long', year: 'numeric' }).format(this.cursor());
    return title.charAt(0).toUpperCase() + title.slice(1);
  });

  protected readonly weekdays = computed(() => {
    const format = new Intl.DateTimeFormat(this.locale(), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, index) => format.format(addDays(MONDAY, index)).replace('.', ''));
  });

  /** Weeks of the month grid, from the Monday on or before the 1st to the Sunday on or after the last day. */
  protected readonly weeks = computed<CalendarDay[][]>(() => {
    const first = this.cursor();
    const month = first.getMonth();
    const gridStart = addDays(first, -((first.getDay() + 6) % 7));
    const last = new Date(first.getFullYear(), month + 1, 0);
    const gridEnd = addDays(last, 6 - ((last.getDay() + 6) % 7));
    const byDay = this.eventsByDay(dayKey(gridStart), dayKey(gridEnd));
    const today = this.today();

    const weeks: CalendarDay[][] = [];
    for (let date = gridStart; date <= gridEnd; date = addDays(date, 7)) {
      weeks.push(
        Array.from({ length: 7 }, (_, index) => {
          const day = addDays(date, index);
          const key = dayKey(day);
          return {
            key,
            day: day.getDate(),
            inMonth: day.getMonth() === month,
            isToday: key === today,
            events: byDay.get(key) ?? [],
          };
        })
      );
    }
    return weeks;
  });

  /** Upcoming events (ongoing ones under today), grouped by day. */
  protected readonly upcoming = computed<AgendaGroup[]>(() => {
    const today = this.today();
    const events = this.events()
      .filter((event) => endDay(event) >= today)
      .sort(compareEvents);
    return this.groupByDay(events, (event) => (startDay(event) < today ? today : startDay(event)));
  });

  /** Past events, most recent day first. */
  protected readonly past = computed<AgendaGroup[]>(() => {
    const today = this.today();
    const events = this.events()
      .filter((event) => endDay(event) < today)
      .sort(compareEvents);
    return this.groupByDay(events, startDay).reverse();
  });
  protected readonly pastCount = computed(() => this.past().reduce((total, group) => total + group.events.length, 0));

  private readonly dayPopover = viewChild<Popover>('dayPopover');
  /** Day opened from a "+N more" link. */
  protected readonly popoverDay = signal<CalendarDay | null>(null);

  protected readonly draft = signal<EventDraft | null>(null);
  protected readonly isSaving = signal(false);
  protected readonly titleMissing = computed(() => !this.draft()?.title.trim());
  protected readonly endBeforeStart = computed(() => {
    const draft = this.draft();
    if (!draft?.end) return false;
    return toLocalIso(draft.end, draft.allDay) < toLocalIso(draft.start, draft.allDay);
  });

  constructor() {
    afterNextRender(() => {
      if (this.host.nativeElement.clientWidth < NARROW_WIDTH) this.view.set('agenda');
    });
    effect(() => {
      const error = this.data.error();
      if (error) this.api.notifyError(error);
    });
  }

  // Navigation

  protected previousMonth(): void {
    this.cursor.update((date) => new Date(date.getFullYear(), date.getMonth() - 1, 1));
  }

  protected nextMonth(): void {
    this.cursor.update((date) => new Date(date.getFullYear(), date.getMonth() + 1, 1));
  }

  protected goToday(): void {
    const now = new Date();
    this.today.set(dayKey(now));
    this.cursor.set(this.firstOfMonth(now));
  }

  protected setView(view: CalendarView | null): void {
    if (view) this.view.set(view);
  }

  // Display helpers

  /** Event color, or the theme primary color when none is set. */
  protected colorOf(event: WorkEvent | EventDraft): string {
    return normalizeHexColor(event.color) ?? 'var(--p-primary-500)';
  }

  protected chipBackground(event: WorkEvent): string {
    return `color-mix(in srgb, ${this.colorOf(event)} 16%, transparent)`;
  }

  /** Start time on the day the event starts; nothing for all-day events or on later days. */
  protected chipTime(event: WorkEvent, key: string): string {
    return !event.allDay && startDay(event) === key ? event.startAt.slice(11, 16) : '';
  }

  /** Time range shown in the agenda, with dates when the event spans several days. */
  protected timeRange(event: WorkEvent): string {
    const multiDay = endDay(event) !== startDay(event);
    const date = new Intl.DateTimeFormat(this.locale(), { day: 'numeric', month: 'short' });
    if (event.allDay) {
      if (!multiDay) return this.languageService.t('work.sections.calendar.allDay');
      return `${date.format(fromLocalIso(event.startAt))} – ${date.format(fromLocalIso(event.endAt!))}`;
    }
    const start = event.startAt.slice(11, 16);
    if (!event.endAt) return start;
    const end = event.endAt.slice(11, 16);
    if (!multiDay) return `${start} – ${end}`;
    return `${date.format(fromLocalIso(event.startAt))} ${start} – ${date.format(fromLocalIso(event.endAt))} ${end}`;
  }

  // Popover with all the events of a day

  protected openDay(domEvent: MouseEvent, day: CalendarDay, popover: Popover): void {
    domEvent.stopPropagation();
    this.popoverDay.set(day);
    popover.toggle(domEvent);
  }

  protected dayLabel(key: string): string {
    return this.formatDayLabel(key);
  }

  // Dialog

  /** New event: on a clicked day at 09:00, or today at the next full hour. */
  protected newEvent(key?: string): void {
    const now = new Date();
    const start = key
      ? new Date(fromLocalIso(key).setHours(9, 0, 0, 0))
      : new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0);
    this.draft.set({
      id: crypto.randomUUID(),
      isNew: true,
      title: '',
      allDay: false,
      start,
      end: new Date(start.getTime() + 60 * 60 * 1000),
      color: null,
      notes: '',
      ticketId: null,
    });
  }

  protected editEvent(event: WorkEvent, domEvent?: MouseEvent): void {
    domEvent?.stopPropagation();
    this.dayPopover()?.hide();
    this.draft.set({
      id: event.id,
      isNew: false,
      title: event.title,
      allDay: event.allDay,
      start: fromLocalIso(event.startAt),
      end: event.endAt ? fromLocalIso(event.endAt) : null,
      color: normalizeHexColor(event.color),
      notes: event.notes,
      ticketId: event.ticketId,
    });
  }

  protected patchDraft(changes: Partial<EventDraft>): void {
    this.draft.update((draft) => (draft ? { ...draft, ...changes } : draft));
  }

  /** Moving the start keeps the duration, so the end never ends up before it. */
  protected onStartChange(value: Date | null): void {
    const draft = this.draft();
    if (!draft || !value) return;
    const end = draft.end ? new Date(value.getTime() + (draft.end.getTime() - draft.start.getTime())) : null;
    this.patchDraft({ start: value, end });
  }

  protected closeDialog(): void {
    this.draft.set(null);
  }

  protected async save(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.isSaving() || this.titleMissing() || this.endBeforeStart()) return;
    this.isSaving.set(true);
    try {
      const data = await this.api.saveEvent({
        id: draft.id,
        sectionId: this.section().id,
        title: draft.title.trim(),
        notes: draft.notes.trim(),
        startAt: toLocalIso(draft.start, draft.allDay),
        endAt: draft.end ? toLocalIso(draft.end, draft.allDay) : null,
        allDay: draft.allDay,
        color: normalizeHexColor(draft.color),
        ticketId: draft.ticketId && draft.ticketId > 0 ? draft.ticketId : null,
      });
      this.events.set(data.events);
      this.draft.set(null);
    } catch (error) {
      this.api.notifyError(error);
    } finally {
      this.isSaving.set(false);
    }
  }

  protected confirmDelete(): void {
    const draft = this.draft();
    if (!draft || draft.isNew) return;
    this.confirmation.confirm({
      header: this.languageService.t('work.sections.calendar.deleteTitle'),
      message: this.languageService.t('work.sections.calendar.deleteConfirm', { title: draft.title }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.delete(draft.id),
    });
  }

  private async delete(id: string): Promise<void> {
    try {
      const data = await this.api.deleteEvent(id);
      this.events.set(data.events);
      this.draft.set(null);
    } catch (error) {
      this.api.notifyError(error);
    }
  }

  protected openTicket(ticketId: number, domEvent?: MouseEvent): void {
    domEvent?.stopPropagation();
    this.dayPopover()?.hide();
    void this.router.navigate(['/dashboard/tickets', ticketId]);
  }

  // Internals

  private firstOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  /** Events per visible day; an event spanning several days appears on each of them. */
  private eventsByDay(from: string, to: string): Map<string, WorkEvent[]> {
    const byDay = new Map<string, WorkEvent[]>();
    for (const event of [...this.events()].sort(compareEvents)) {
      const first = startDay(event) > from ? startDay(event) : from;
      const last = endDay(event) < to ? endDay(event) : to;
      if (first > last) continue;
      for (let date = fromLocalIso(first); dayKey(date) <= last; date = addDays(date, 1)) {
        const key = dayKey(date);
        const list = byDay.get(key);
        if (list) list.push(event);
        else byDay.set(key, [event]);
      }
    }
    return byDay;
  }

  private groupByDay(events: WorkEvent[], keyOf: (event: WorkEvent) => string): AgendaGroup[] {
    const groups = new Map<string, WorkEvent[]>();
    for (const event of events) {
      const key = keyOf(event);
      const list = groups.get(key);
      if (list) list.push(event);
      else groups.set(key, [event]);
    }
    const today = this.today();
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, list]) => ({ key, label: this.formatDayLabel(key), isToday: key === today, events: list.sort(compareEvents) }));
  }

  /** "lunes, 1 de diciembre" (with the year when it is not the current one). */
  private formatDayLabel(key: string): string {
    const date = fromLocalIso(key);
    const sameYear = key.slice(0, 4) === this.today().slice(0, 4);
    const label = new Intl.DateTimeFormat(this.locale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
    }).format(date);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
}
