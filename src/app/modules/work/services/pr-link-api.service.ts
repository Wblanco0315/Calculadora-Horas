import { Injectable, inject } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { PrLink, PrLinkInput } from '../interfaces/pr-link.interface';
import { ErrorReportService } from '../../../core/services/error-report.service';
import { BITBUCKET_ERRORS } from '../../../core/interfaces/bitbucket.interface';

/** Links older than this are re-read from Bitbucket when shown. */
export const PR_LINK_STALE_MS = 5 * 60 * 1000;

const KNOWN_ERRORS: readonly string[] = [...BITBUCKET_ERRORS, 'not_found'];

/** Ticket ↔ pull request links through the Tauri backend (desktop only). */
@Injectable({ providedIn: 'root' })
export class PrLinkApiService {
  private readonly errorReport = inject(ErrorReportService);

  readonly isAvailable = isTauri();

  getTicketLinks(ticketId: number): Promise<PrLink[]> {
    return invoke<PrLink[]>('get_ticket_pr_links', { ticketId });
  }

  getWorkNodeLinks(workNodeId: string, includeDescendants: boolean): Promise<PrLink[]> {
    return invoke<PrLink[]>('get_work_node_pr_links', { workNodeId, includeDescendants });
  }

  link(link: PrLinkInput): Promise<PrLink> {
    return invoke<PrLink>('link_pull_request', { link });
  }

  unlink(id: number): Promise<void> {
    return invoke<void>('unlink_pull_request', { id });
  }

  refresh(ids: number[]): Promise<PrLink[]> {
    return invoke<PrLink[]>('refresh_pr_links', { ids });
  }

  /** Logs the failure under `pr-link.<context>` and shows a friendly, translated toast. */
  notifyError(context: string, error: unknown): void {
    this.errorReport.report(`pr-link.${context}`, error, { knownCodes: KNOWN_ERRORS });
  }

  /** Logs a background failure without bothering the user. */
  logError(context: string, error: unknown): void {
    this.errorReport.log(`pr-link.${context}`, error);
  }
}
