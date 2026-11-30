import { Injectable, inject } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  CodeLink,
  CodeLinkInput,
  CodeLinkType,
  CodeLinkTypeInput,
  CodeLinkUpdate,
} from '../interfaces/code-link.interface';
import { ErrorReportService } from '../../../core/services/error-report.service';
import { BITBUCKET_ERRORS } from '../../../core/interfaces/bitbucket.interface';

/** Pull request and branch links older than this are re-read from Bitbucket when shown (commits never change). */
export const CODE_LINK_STALE_MS = 5 * 60 * 1000;

const KNOWN_ERRORS: readonly string[] = [...BITBUCKET_ERRORS, 'not_found', 'name_required', 'duplicate_name'];

/** Ticket ↔ code (pull request, branch, commit) links through the Tauri backend (desktop only). */
@Injectable({ providedIn: 'root' })
export class CodeLinkApiService {
  private readonly errorReport = inject(ErrorReportService);

  readonly isAvailable = isTauri();

  /** Every link, ordered by reference (newest first) and ticket. */
  getAllLinks(): Promise<CodeLink[]> {
    return invoke<CodeLink[]>('get_code_links');
  }

  getTicketLinks(ticketId: number): Promise<CodeLink[]> {
    return invoke<CodeLink[]>('get_ticket_code_links', { ticketId });
  }

  getWorkNodeLinks(workNodeId: string, includeDescendants: boolean): Promise<CodeLink[]> {
    return invoke<CodeLink[]>('get_work_node_code_links', { workNodeId, includeDescendants });
  }

  link(link: CodeLinkInput): Promise<CodeLink> {
    return invoke<CodeLink>('link_code_ref', { link });
  }

  /** Changes the type and package of a link. */
  update(update: CodeLinkUpdate): Promise<CodeLink> {
    return invoke<CodeLink>('update_code_link', { update });
  }

  /** Stores the ticket subject and OpenProject project on every link of the ticket. */
  setTicketInfo(ticketId: number, subject: string | null, project: string | null): Promise<void> {
    return invoke<void>('set_code_link_ticket_info', { ticketId, subject, project });
  }

  getTypes(): Promise<CodeLinkType[]> {
    return invoke<CodeLinkType[]>('get_code_link_types');
  }

  saveType(linkType: CodeLinkTypeInput): Promise<CodeLinkType[]> {
    return invoke<CodeLinkType[]>('save_code_link_type', { linkType });
  }

  deleteType(id: string): Promise<CodeLinkType[]> {
    return invoke<CodeLinkType[]>('delete_code_link_type', { id });
  }

  unlink(id: number): Promise<void> {
    return invoke<void>('unlink_code_ref', { id });
  }

  refresh(ids: number[]): Promise<CodeLink[]> {
    return invoke<CodeLink[]>('refresh_code_links', { ids });
  }

  /** Logs the failure under `code-link.<context>` and shows a friendly, translated toast. */
  notifyError(context: string, error: unknown): void {
    this.errorReport.report(`code-link.${context}`, error, { knownCodes: KNOWN_ERRORS });
  }

  /** Logs a background failure without bothering the user. */
  logError(context: string, error: unknown): void {
    this.errorReport.log(`code-link.${context}`, error);
  }
}
