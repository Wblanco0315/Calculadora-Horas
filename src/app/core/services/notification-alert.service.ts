import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { isTauri } from '@tauri-apps/api/core';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { NotificationApiService } from './openproject/notification-api.service';
import { LanguageService } from './language.service';
import { OpenprojectNotification } from '../interfaces/openproject.interface';

/** Reasons the user can get system alerts for (OpenProject's notification reasons). */
export const ALERT_REASONS = [
  'mentioned',
  'assigned',
  'responsible',
  'commented',
  'watched',
  'created',
  'processed',
  'prioritized',
  'scheduled',
  'dateAlert',
  'shared',
] as const;

export interface NotificationAlertPreference {
  enabled: boolean;
  reasons: string[];
}

const PREFERENCE_KEY = 'pocketproject.notification.alerts';
/** More new notifications than this in one poll become a single summary alert. */
const MAX_SEPARATE_ALERTS = 3;

const DEFAULT_PREFERENCE: NotificationAlertPreference = { enabled: true, reasons: [...ALERT_REASONS] };

function readPreference(): NotificationAlertPreference {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFERENCE_KEY) ?? 'null');
    if (!parsed || typeof parsed.enabled !== 'boolean' || !Array.isArray(parsed.reasons)) return DEFAULT_PREFERENCE;
    return {
      enabled: parsed.enabled,
      reasons: parsed.reasons.filter((reason: unknown) => typeof reason === 'string'),
    };
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

/**
 * Operating system alerts for new OpenProject notifications (desktop only). `NotificationApiService`
 * detects the new ones on its minute poll; this service filters them by the user's preference
 * (stored on this device) and shows one alert each, or a summary when many arrive together.
 */
@Injectable({ providedIn: 'root' })
export class NotificationAlertService {
  private readonly notificationApi = inject(NotificationApiService);
  private readonly languageService = inject(LanguageService);
  private readonly destroyRef = inject(DestroyRef);
  private started = false;

  readonly available = isTauri();
  readonly preference = signal<NotificationAlertPreference>(readPreference());

  /** Starts the unread poll and the alerts (called once by `AppComponent`). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.notificationApi.startUnreadPolling();
    if (!this.available) return;
    this.notificationApi.newNotifications
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((items) => void this.alert(items));
  }

  setPreference(preference: NotificationAlertPreference): void {
    this.preference.set(preference);
    try {
      localStorage.setItem(PREFERENCE_KEY, JSON.stringify(preference));
    } catch {
      // Storage unavailable: the preference lasts for this session.
    }
  }

  /** Shows a sample alert so the user can check that system notifications work. */
  async test(): Promise<boolean> {
    if (!(await this.ensurePermission())) return false;
    sendNotification({
      title: this.languageService.t('notification.alert.testTitle'),
      body: this.languageService.t('notification.alert.testBody'),
    });
    return true;
  }

  async notifySystem(title: string, body: string): Promise<void> {
    if (!this.available || !(await this.ensurePermission())) return;
    sendNotification({ title, body });
  }

  private async alert(items: OpenprojectNotification[]): Promise<void> {
    const { enabled, reasons } = this.preference();
    if (!enabled) return;
    const wanted = items.filter((item) => reasons.includes(item.reason));
    if (wanted.length === 0 || !(await this.ensurePermission())) return;

    if (wanted.length > MAX_SEPARATE_ALERTS) {
      sendNotification({
        title: this.languageService.t('notification.alert.summaryTitle', { count: wanted.length }),
        body: wanted
          .slice(0, MAX_SEPARATE_ALERTS)
          .map((item) => this.ticketLabel(item))
          .join('\n'),
      });
      return;
    }
    for (const item of wanted) {
      sendNotification({ title: this.title(item), body: this.body(item) });
    }
  }

  private title(item: OpenprojectNotification): string {
    const key = (ALERT_REASONS as readonly string[]).includes(item.reason) ? item.reason : 'other';
    return this.languageService.t(`notification.alert.title.${key}`);
  }

  private body(item: OpenprojectNotification): string {
    const meta = [item.actorName, item.projectName].filter(Boolean).join(' · ');
    return meta ? `${this.ticketLabel(item)}\n${meta}` : this.ticketLabel(item);
  }

  private ticketLabel(item: OpenprojectNotification): string {
    const subject = item.workPackageSubject || this.languageService.t('notification.noSubject');
    return item.workPackageId ? `#${item.workPackageId} ${subject}` : subject;
  }

  private async ensurePermission(): Promise<boolean> {
    try {
      if (await isPermissionGranted()) return true;
      return (await requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
}
