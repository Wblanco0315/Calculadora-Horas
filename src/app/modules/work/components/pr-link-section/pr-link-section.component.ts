import { Component, computed, effect, inject, input, resource, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ButtonDirective } from 'primeng/button';
import { TableModule } from 'primeng/table';
import { Tag } from 'primeng/tag';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { Skeleton } from 'primeng/skeleton';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerExternalLink,
  tablerGitBranch,
  tablerGitPullRequest,
  tablerPlus,
  tablerRefresh,
  tablerSettings,
  tablerUnlink,
} from '@ng-icons/tabler-icons';
import { PrLink, PrLinkFormRequest } from '../../interfaces/pr-link.interface';
import { PR_LINK_STALE_MS, PrLinkApiService } from '../../services/pr-link-api.service';
import { PrLinkFormComponent } from '../../modals/pr-link-form/pr-link-form.component';
import { BitbucketApiService } from '../../../../core/services/bitbucket/bitbucket-api.service';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { prStateKey, prStateSeverity } from '../../utils/pr-state.util';

/**
 * "Pull requests" section: the ticket ↔ PR links of one ticket (ticket detail, `list` layout) or of
 * one package and optionally its sub-tree (package detail, `table` layout). Cached links show at
 * once and those older than `PR_LINK_STALE_MS` are refreshed from Bitbucket in the background.
 */
@Component({
  selector: 'app-pr-link-section',
  standalone: true,
  imports: [
    FormsModule,
    ButtonDirective,
    TableModule,
    Tag,
    ToggleSwitch,
    Skeleton,
    ConfirmDialog,
    NgIcon,
    TranslatePipe,
    PrLinkFormComponent,
  ],
  providers: [ConfirmationService],
  viewProviders: [
    provideIcons({
      tablerExternalLink,
      tablerGitBranch,
      tablerGitPullRequest,
      tablerPlus,
      tablerRefresh,
      tablerSettings,
      tablerUnlink,
    }),
  ],
  host: { class: 'block' },
  templateUrl: './pr-link-section.component.html',
})
export class PrLinkSectionComponent {
  private readonly api = inject(PrLinkApiService);
  private readonly bitbucketApi = inject(BitbucketApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);

  /** Ticket mode: the links of this ticket. */
  readonly ticketId = input<number | null>(null);
  readonly ticketSubject = input<string | null>(null);
  /** Package mode: the links of this package (and its sub-tree when the switch is on). */
  readonly workNodeId = input<string | null>(null);
  readonly layout = input<'table' | 'list'>('table');

  protected readonly isAvailable = this.api.isAvailable;
  protected readonly includeDescendants = signal(true);
  protected readonly formRequest = signal<PrLinkFormRequest | null>(null);
  protected readonly isRefreshing = signal(false);

  protected readonly configured = resource({
    params: () => (this.isAvailable ? true : undefined),
    loader: async () => {
      const config = await this.bitbucketApi.getConfig();
      return !!config && !!config.email.trim() && !!config.token.trim();
    },
  });

  protected readonly links = resource({
    params: () => {
      if (!this.isAvailable) return undefined;
      const workNodeId = this.workNodeId();
      const ticketId = this.ticketId();
      if (workNodeId) return { workNodeId, ticketId: null, include: this.includeDescendants() };
      if (ticketId) return { workNodeId: null, ticketId, include: false };
      return undefined;
    },
    loader: ({ params }) =>
      params.workNodeId
        ? this.api.getWorkNodeLinks(params.workNodeId, params.include)
        : this.api.getTicketLinks(params.ticketId!),
  });

  protected readonly rows = computed(() => (this.links.hasValue() ? this.links.value() : []));
  protected readonly stateSeverity = prStateSeverity;
  protected readonly stateKey = prStateKey;

  /** Ids already refreshed in this view, so a failing refresh is not retried in a loop. */
  private readonly refreshedIds = new Set<number>();

  constructor() {
    // Background refresh of stale links once Bitbucket is known to be configured.
    effect(() => {
      const rows = this.rows();
      const configured = this.configured.hasValue() && this.configured.value();
      if (!configured) return;
      const stale = rows
        .filter((link) => Date.now() - link.syncedAt > PR_LINK_STALE_MS && !this.refreshedIds.has(link.id))
        .map((link) => link.id);
      if (stale.length > 0) untracked(() => void this.refresh(stale, false));
    });
    effect(() => {
      const error = this.links.error();
      if (error) this.api.notifyError('load', error);
    });
  }

  protected openForm(): void {
    this.formRequest.set({
      ticketId: this.ticketId(),
      ticketSubject: this.ticketSubject(),
      workNodeId: this.workNodeId(),
    });
  }

  protected openSettings(): void {
    void this.router.navigate(['/dashboard/settings'], { queryParams: { tab: 'bitbucket' } });
  }

  protected onLinked(): void {
    this.links.reload();
  }

  protected async openPr(link: PrLink): Promise<void> {
    if (!link.url) return;
    try {
      await openUrl(link.url);
    } catch {
      window.open(link.url, '_blank', 'noopener');
    }
  }

  /** Re-reads the given links (all of them by default) and merges the result. */
  protected async refresh(ids = this.rows().map((link) => link.id), notify = true): Promise<void> {
    if (ids.length === 0 || this.isRefreshing()) return;
    ids.forEach((id) => this.refreshedIds.add(id));
    this.isRefreshing.set(true);
    try {
      const updated = new Map((await this.api.refresh(ids)).map((link) => [link.id, link]));
      this.links.update((rows) => rows?.map((link) => updated.get(link.id) ?? link));
    } catch (error) {
      if (notify) this.api.notifyError('refresh', error);
      else this.api.logError('refresh', error);
    } finally {
      this.isRefreshing.set(false);
    }
  }

  protected confirmUnlink(link: PrLink): void {
    this.confirmation.confirm({
      header: this.languageService.t('work.pr.unlinkTitle'),
      message: this.languageService.t('work.pr.unlinkConfirm', { pr: link.prId, ticket: link.ticketId }),
      acceptLabel: this.languageService.t('work.pr.unlink'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.unlink(link),
    });
  }

  private async unlink(link: PrLink): Promise<void> {
    try {
      await this.api.unlink(link.id);
      this.links.update((rows) => rows?.filter((row) => row.id !== link.id));
    } catch (error) {
      this.api.notifyError('unlink', error);
    }
  }
}
