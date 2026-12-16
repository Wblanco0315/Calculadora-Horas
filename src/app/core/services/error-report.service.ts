import { Injectable, inject } from '@angular/core';
import { isTauri } from '@tauri-apps/api/core';
import { error as logError } from '@tauri-apps/plugin-log';
import { LanguageService } from './language.service';
import { NotificationService } from './notification.service';
import { apiErrorMessage } from '../utils/api-error.util';

/** A failure reduced to a stable code (when the backend sent one) plus the raw technical detail. */
export interface ErrorDescription {
  code: string;
  detail: string;
}

export interface ErrorReportOptions {
  /** Codes that have their own translation as `${prefix}${code}`. */
  knownCodes?: readonly string[];
  /** Translation prefix for known codes (default `work.error.`). */
  prefix?: string;
  /** Translation key shown for anything else (default `work.error.generic`). */
  fallbackKey?: string;
}

export interface ApiErrorOptions {
  /** Translation key of the toast title. */
  summaryKey: string;
  params?: Record<string, string | number>;
  /** What was being done, for the log only. Never include credentials. */
  attempt?: Record<string, unknown>;
}

const MAX_LOG_DETAIL = 2_000;

/**
 * Reduces any thrown value to its real cause. Tauri commands reject with plain strings (stable
 * codes such as `bitbucket_unauthorized`), and Angular's `resource()` wraps those in an `Error`
 * whose `cause` holds the original value, so the cause chain is followed first.
 */
export function describeError(error: unknown): ErrorDescription {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error && current.cause !== undefined; depth++) {
    current = current.cause;
  }
  if (typeof current === 'string') {
    return { code: current.trim(), detail: current };
  }
  if (current instanceof Error) {
    return { code: current.message.trim(), detail: current.stack ?? `${current.name}: ${current.message}` };
  }
  try {
    const text = JSON.stringify(current);
    return { code: text ?? String(current), detail: text ?? String(current) };
  } catch {
    return { code: String(current), detail: String(current) };
  }
}

/**
 * Turns failures into friendly, translated toasts and keeps the technical detail out of the UI:
 * it goes to the application log (`tauri-plugin-log`, log folder of the app) on desktop and to the
 * console on the web.
 */
@Injectable({ providedIn: 'root' })
export class ErrorReportService {
  private readonly notification = inject(NotificationService);
  private readonly languageService = inject(LanguageService);
  private readonly desktop = isTauri();

  /** Logs the failure under `context` (e.g. `code-link.refresh`) and shows a friendly toast. */
  report(context: string, error: unknown, options: ErrorReportOptions = {}): ErrorDescription {
    const description = this.log(context, error);
    const prefix = options.prefix ?? 'work.error.';
    const known = options.knownCodes?.includes(description.code) ?? false;
    this.notification.error(known ? `${prefix}${description.code}` : options.fallbackKey ?? 'work.error.generic');
    return description;
  }

  /** Logs a failed OpenProject action with what was attempted, and shows its cause in a toast. */
  reportApi(context: string, error: unknown, options: ApiErrorOptions): void {
    this.log(context, error, options.attempt);
    this.notification.error(options.summaryKey, this.userMessage(error), options.params);
  }

  /** Readable cause of an OpenProject failure, without JSON, URLs or codes. */
  userMessage(error: unknown): string {
    const { key, text } = apiErrorMessage(describeError(error ?? '').code);
    return text ?? this.languageService.t(key);
  }

  /** Writes the failure to the log without telling the user (background work). */
  log(context: string, error: unknown, attempt?: Record<string, unknown>): ErrorDescription {
    const description = describeError(error);
    const action = attempt ? `${JSON.stringify(attempt)} | ` : '';
    const detail = description.detail !== description.code ? ` | ${description.detail}` : '';
    const line = `[${context}] ${action}${(description.code + detail).slice(0, MAX_LOG_DETAIL)}`;
    if (this.desktop) {
      logError(line).catch(() => console.error(line));
    } else {
      console.error(line);
    }
    return description;
  }
}
