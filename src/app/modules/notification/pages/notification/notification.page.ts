import { Component, computed, inject, resource, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ButtonDirective } from 'primeng/button';
import { SelectButton } from 'primeng/selectbutton';
import { Select } from 'primeng/select';
import { Paginator, PaginatorState } from 'primeng/paginator';
import { Skeleton } from 'primeng/skeleton';
import { Avatar } from 'primeng/avatar';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerAlertCircle,
  tablerBell,
  tablerChecks,
  tablerMail,
  tablerMailOpened,
  tablerRefresh,
} from '@ng-icons/tabler-icons';
import { NotificationApiService } from '../../../../core/services/openproject/notification-api.service';
import { LanguageService } from '../../../../core/services/language.service';
import { ErrorReportService } from '../../../../core/services/error-report.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { OpenprojectNotification } from '../../../../core/interfaces/openproject.interface';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/** Reasons OpenProject sends notifications for (filter options, in OpenProject's order). */
const NOTIFICATION_REASONS = [
  'mentioned',
  'assigned',
  'responsible',
  'watched',
  'commented',
  'created',
  'processed',
  'prioritized',
  'scheduled',
  'dateAlert',
  'shared',
] as const;

const PAGE_SIZES = [20, 50, 100];

/** OpenProject notification center: unread / all, by reason, read state and opening the ticket. */
@Component({
  selector: 'app-notification-page',
  standalone: true,
  imports: [FormsModule, ButtonDirective, SelectButton, Select, Paginator, Skeleton, Avatar, NgIcon, TranslatePipe],
  viewProviders: [
    provideIcons({ tablerAlertCircle, tablerBell, tablerChecks, tablerMail, tablerMailOpened, tablerRefresh }),
  ],
  host: { class: 'flex flex-1 min-h-0 w-full' },
  templateUrl: './notification.page.html',
})
export class NotificationPage {
  private readonly notificationApi = inject(NotificationApiService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly toast = inject(NotificationService);
  private readonly errorReport = inject(ErrorReportService);

  protected readonly unreadCount = this.notificationApi.unreadCount;
  protected readonly unreadOnly = signal(true);
  protected readonly reason = signal<string | null>(null);
  protected readonly first = signal(0);
  protected readonly rows = signal(PAGE_SIZES[0]);
  protected readonly pageSizes = PAGE_SIZES;
  protected readonly isMarkingAll = signal(false);
  /** Notifications whose read state is being changed. */
  protected readonly busyIds = signal<ReadonlySet<number>>(new Set());

  protected readonly scopeOptions = computed(() => {
    this.languageService.currentLang();
    return [
      { label: this.languageService.t('notification.unread'), value: true },
      { label: this.languageService.t('notification.all'), value: false },
    ];
  });

  protected readonly reasonOptions = computed(() => {
    this.languageService.currentLang();
    return NOTIFICATION_REASONS.map((value) => ({
      value,
      label: this.languageService.t(`notification.reason.${value}`),
    }));
  });

  protected readonly notifications = resource({
    params: () => ({
      unreadOnly: this.unreadOnly(),
      reason: this.reason(),
      page: Math.floor(this.first() / this.rows()) + 1,
      pageSize: this.rows(),
    }),
    loader: ({ params }) => this.notificationApi.getNotifications(params),
  });

  protected readonly items = computed<OpenprojectNotification[]>(() =>
    this.notifications.hasValue() ? this.notifications.value().items : []
  );
  protected readonly total = computed(() => (this.notifications.hasValue() ? this.notifications.value().total : 0));

  constructor() {
    void this.notificationApi.refreshUnreadCount();
  }

  protected setUnreadOnly(value: boolean): void {
    this.unreadOnly.set(value);
    this.first.set(0);
  }

  protected setReason(value: string | null): void {
    this.reason.set(value);
    this.first.set(0);
  }

  protected onPage(event: PaginatorState): void {
    this.rows.set(event.rows ?? this.rows());
    this.first.set(event.first ?? 0);
  }

  protected refresh(): void {
    this.notifications.reload();
    void this.notificationApi.refreshUnreadCount();
  }

  /** Opens the ticket (marking the notification read); back returns here. */
  protected async open(notification: OpenprojectNotification): Promise<void> {
    if (!notification.read) {
      this.patchRead(notification.id, true);
      void this.notificationApi.setRead([notification.id], true).catch((error: unknown) => {
        this.patchRead(notification.id, false);
        this.showError(error);
      });
    }
    if (notification.workPackageId) {
      await this.router.navigate(['/dashboard/tickets', notification.workPackageId], {
        queryParams: { returnUrl: this.router.url },
      });
    }
  }

  protected async toggleRead(notification: OpenprojectNotification, event: Event): Promise<void> {
    event.stopPropagation();
    const read = !notification.read;
    this.busyIds.update((ids) => new Set(ids).add(notification.id));
    try {
      await this.notificationApi.setRead([notification.id], read);
      this.patchRead(notification.id, read);
    } catch (error: unknown) {
      this.showError(error);
    } finally {
      this.busyIds.update((ids) => {
        const next = new Set(ids);
        next.delete(notification.id);
        return next;
      });
    }
  }

  protected async markAllRead(): Promise<void> {
    this.isMarkingAll.set(true);
    try {
      await this.notificationApi.markAllRead();
      this.first.set(0);
      this.notifications.reload();
    } catch (error: unknown) {
      this.showError(error);
    } finally {
      this.isMarkingAll.set(false);
    }
  }

  protected reasonLabel(reason: string): string {
    return (NOTIFICATION_REASONS as readonly string[]).includes(reason)
      ? `notification.reason.${reason}`
      : reason;
  }

  protected initials(name: string | null): string {
    const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '·';
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
  }

  /** "hace 5 minutos" / "5 minutes ago", in the app language. */
  protected relativeTime(iso: string): string {
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return '';
    const seconds = Math.round((time - Date.now()) / 1000);
    const format = new Intl.RelativeTimeFormat(this.languageService.currentLang(), { numeric: 'auto' });
    const units: [Intl.RelativeTimeFormatUnit, number][] = [
      ['year', 31_536_000],
      ['month', 2_592_000],
      ['week', 604_800],
      ['day', 86_400],
      ['hour', 3_600],
      ['minute', 60],
    ];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
    }
    return format.format(seconds, 'second');
  }

  protected absoluteTime(iso: string): string {
    const time = Date.parse(iso);
    return Number.isNaN(time) ? '' : new Date(time).toLocaleString(this.languageService.currentLang());
  }

  private showError(error: unknown): void {
    this.errorReport.reportApi('notification.update', error, { summaryKey: 'notification.updateError' });
  }

  /** Updates one notification's read state in the loaded page without refetching. */
  private patchRead(id: number, read: boolean): void {
    this.notifications.update((page) =>
      page ? { ...page, items: page.items.map((item) => (item.id === id ? { ...item, read } : item)) } : page
    );
  }
}
