import { Injectable, inject, signal } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { Subject } from 'rxjs';
import { OpenprojectNotification, OpenprojectNotificationPage } from '../../interfaces/openproject.interface';
import { OpenprojectService } from './openproject.service';

/** How often the unread counter is refreshed while the app runs. */
const UNREAD_POLL_MS = 60_000;
/** Newest unread notifications read when the counter goes up, to find the new ones. */
const NEW_NOTIFICATION_PEEK = 10;
const MAX_PAGE_SIZE = 100;

function idFromHref(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  return href.split('/').pop() || null;
}

/** Throws with OpenProject's error message (e.g. `HTTP 415: …`) when a request failed. */
async function ensureOk(response: Response): Promise<void> {
  if (response.ok) return;
  const body = await response.json().catch(() => null);
  const message = typeof body?.message === 'string' ? body.message : '';
  throw new Error(message ? `HTTP ${response.status}: ${message}` : `HTTP ${response.status}`);
}

function unreadFilter(): Record<string, unknown> {
  return { readIAN: { operator: '=', values: ['f'] } };
}

function parseNotification(element: any): OpenprojectNotification | null {
  if (typeof element?.id !== 'number') return null;
  const links = element._links ?? {};
  const resourceHref: string | undefined = links.resource?.href;
  const isWorkPackage = typeof resourceHref === 'string' && resourceHref.includes('/work_packages/');
  const workPackageId = isWorkPackage ? Number(idFromHref(resourceHref)) : NaN;
  return {
    id: element.id,
    reason: String(element.reason ?? 'unknown'),
    read: element.readIAN === true,
    createdAt: String(element.createdAt ?? ''),
    actorName: links.actor?.title ?? null,
    projectId: idFromHref(links.project?.href),
    projectName: links.project?.title ?? null,
    workPackageId: Number.isSafeInteger(workPackageId) ? workPackageId : null,
    workPackageSubject: isWorkPackage ? (links.resource?.title ?? null) : null,
  };
}

/**
 * OpenProject in-app notifications (`/api/v3/notifications`): pages of notifications, the unread
 * counter shown in the sidebar, and read / unread state.
 */
@Injectable({ providedIn: 'root' })
export class NotificationApiService {
  private readonly openprojectService = inject(OpenprojectService);
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  /** Unread notifications; null until the first successful count. */
  readonly unreadCount = signal<number | null>(null);

  /**
   * Notifications that arrived since the previous poll (newest first). The first poll only sets the
   * baseline, so what was already pending when the app started is not announced again.
   */
  readonly newNotifications = new Subject<OpenprojectNotification[]>();
  /** Highest notification id already known; null until the baseline is set. */
  private lastSeenId: number | null = null;

  /** Refreshes the unread counter now and then every minute (idempotent). */
  startUnreadPolling(): void {
    void this.refreshUnreadCount();
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => void this.refreshUnreadCount(), UNREAD_POLL_MS);
  }

  stopUnreadPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  async refreshUnreadCount(): Promise<void> {
    try {
      const previous = this.unreadCount();
      const count = await this.fetchUnreadCount();
      this.unreadCount.set(count);
      if (this.lastSeenId === null || (previous !== null && count > previous)) {
        await this.detectNewNotifications();
      }
    } catch {
      // Keep the last known value when OpenProject is unreachable.
    }
  }

  private async detectNewNotifications(): Promise<void> {
    const page = await this.getNotifications({ unreadOnly: true, page: 1, pageSize: NEW_NOTIFICATION_PEEK });
    const newestId = page.items.reduce((max, item) => Math.max(max, item.id), this.lastSeenId ?? 0);
    if (this.lastSeenId !== null) {
      const fresh = page.items.filter((item) => item.id > (this.lastSeenId ?? 0));
      if (fresh.length > 0) this.newNotifications.next(fresh);
    }
    this.lastSeenId = newestId;
  }

  async getNotifications(params: {
    unreadOnly: boolean;
    reason?: string | null;
    page: number;
    pageSize: number;
  }): Promise<OpenprojectNotificationPage> {
    const token = this.openprojectService.getToken();
    if (!token) return { total: 0, items: [] };
    const url = this.openprojectService.sanitizeUrl();
    const page = Math.max(1, Math.floor(params.page));
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(params.pageSize)));

    if (this.openprojectService.isTauriApp()) {
      return invoke<OpenprojectNotificationPage>('fetch_notifications', {
        url,
        token,
        unreadOnly: params.unreadOnly,
        reason: params.reason || null,
        page,
        pageSize,
      });
    }

    const filters: Record<string, unknown>[] = [];
    if (params.unreadOnly) filters.push(unreadFilter());
    if (params.reason) filters.push({ reason: { operator: '=', values: [params.reason] } });
    const query = new URLSearchParams({
      filters: JSON.stringify(filters),
      sortBy: JSON.stringify([['createdAt', 'desc']]),
      offset: String(page),
      pageSize: String(pageSize),
    });
    const response = await fetch(`${url}/api/v3/notifications?${query}`, {
      headers: this.openprojectService.buildAuthHeaders(token),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const items = ((data?._embedded?.elements ?? []) as unknown[])
      .map(parseNotification)
      .filter((item): item is OpenprojectNotification => item !== null);
    return { total: Number(data?.total) || 0, items };
  }

  /** Marks notifications as read (or unread) and refreshes the counter. */
  async setRead(ids: number[], read: boolean): Promise<void> {
    const token = this.openprojectService.getToken();
    if (!token || ids.length === 0) return;
    const url = this.openprojectService.sanitizeUrl();
    try {
      if (this.openprojectService.isTauriApp()) {
        await invoke('set_notification_read', { url, token, ids, read });
      } else {
        const headers = this.openprojectService.buildAuthHeaders(token);
        for (const id of ids) {
          // OpenProject rejects non-JSON writes, so send an empty JSON object.
          const response = await fetch(`${url}/api/v3/notifications/${id}/${read ? 'read_ian' : 'unread_ian'}`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: '{}',
          });
          await ensureOk(response);
        }
      }
    } finally {
      void this.refreshUnreadCount();
    }
  }

  /** Marks every unread notification as read. */
  async markAllRead(): Promise<void> {
    const token = this.openprojectService.getToken();
    if (!token) return;
    const url = this.openprojectService.sanitizeUrl();
    try {
      if (this.openprojectService.isTauriApp()) {
        await invoke('mark_all_notifications_read', { url, token });
      } else {
        const query = new URLSearchParams({ filters: JSON.stringify([unreadFilter()]) });
        const response = await fetch(`${url}/api/v3/notifications/read_ian?${query}`, {
          method: 'POST',
          headers: { ...this.openprojectService.buildAuthHeaders(token), 'Content-Type': 'application/json' },
          body: '{}',
        });
        await ensureOk(response);
      }
    } finally {
      void this.refreshUnreadCount();
    }
  }

  private async fetchUnreadCount(): Promise<number> {
    const token = this.openprojectService.getToken();
    if (!token) return 0;
    const url = this.openprojectService.sanitizeUrl();
    if (this.openprojectService.isTauriApp()) {
      return invoke<number>('fetch_unread_notification_count', { url, token });
    }
    const query = new URLSearchParams({ filters: JSON.stringify([unreadFilter()]), pageSize: '0' });
    const response = await fetch(`${url}/api/v3/notifications?${query}`, {
      headers: this.openprojectService.buildAuthHeaders(token),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return Number((await response.json())?.total) || 0;
  }
}
