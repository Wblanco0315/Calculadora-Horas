import { Component, computed, effect, inject, input, linkedSignal, resource, signal, untracked } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ButtonDirective } from 'primeng/button';
import { Tag } from 'primeng/tag';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { Skeleton } from 'primeng/skeleton';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerBrandGit,
  tablerExternalLink,
  tablerGitBranch,
  tablerGitCommit,
  tablerGitPullRequest,
  tablerPencil,
  tablerPlus,
  tablerRefresh,
  tablerSettings,
  tablerUnlink,
} from '@ng-icons/tabler-icons';
import { CodeLink, CodeLinkFormRequest } from '../../interfaces/code-link.interface';
import { CODE_LINK_STALE_MS, CodeLinkApiService } from '../../services/code-link-api.service';
import { CodeLinkFormComponent } from '../../modals/code-link-form/code-link-form.component';
import { CodeReferenceTableComponent } from '../code-reference-table/code-reference-table.component';
import { BitbucketApiService } from '../../../../core/services/bitbucket/bitbucket-api.service';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { codeRefIcon, codeStateKey, codeStateSeverity, shortRef } from '../../utils/code-ref.util';

/**
 * "Repositorios" section: the pull requests, branches and commits linked to one ticket (ticket
 * detail, `list` layout) or to one package and optionally its sub-tree (package detail, `table`
 * layout, listed with the same code reference table as the Repositorios page). Cached links show at once; pull requests and branches older than `CODE_LINK_STALE_MS`
 * are refreshed from Bitbucket in the background (commits never change).
 */
@Component({
  selector: 'app-code-link-section',
  standalone: true,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    FormsModule,
    ButtonDirective,
    Tag,
    ToggleSwitch,
    Skeleton,
    ConfirmDialog,
    NgIcon,
    TranslatePipe,
    CodeLinkFormComponent,
    CodeReferenceTableComponent,
  ],
  providers: [ConfirmationService],
  viewProviders: [
    provideIcons({
      tablerBrandGit,
      tablerExternalLink,
      tablerGitBranch,
      tablerGitCommit,
      tablerGitPullRequest,
      tablerPencil,
      tablerPlus,
      tablerRefresh,
      tablerSettings,
      tablerUnlink,
    }),
  ],
  host: { class: 'flex min-h-0 flex-col' },
  templateUrl: './code-link-section.component.html',
})
export class CodeLinkSectionComponent {
  private readonly api = inject(CodeLinkApiService);
  private readonly bitbucketApi = inject(BitbucketApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);
  private readonly router = inject(Router);

  /** Ticket mode: the links of this ticket. */
  readonly ticketId = input<number | null>(null);
  readonly ticketSubject = input<string | null>(null);
  /** OpenProject project of the ticket, stored with new links. */
  readonly ticketProject = input<string | null>(null);
  /** Package mode: the links of this package (and its sub-tree when the switch is on). */
  readonly workNodeId = input<string | null>(null);
  readonly layout = input<'table' | 'list'>('table');
  /** Hide the "Repositorios" heading when the host already shows it (e.g. a tab). */
  readonly showTitle = input(true);

  protected readonly isAvailable = this.api.isAvailable;
  /** Links can always be edited (git reference, package, or ticket when not fixed). */
  protected readonly canEdit = true;
  protected readonly includeDescendants = signal(true);
  protected readonly formRequest = signal<CodeLinkFormRequest | null>(null);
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

  /**
   * Links shown. A change of params (the sub-tree switch) empties the resource while it reloads, so
   * the previous links of the same package or ticket stay on screen until the new ones arrive.
   */
  private readonly owner = computed(() => `${this.workNodeId() ?? ''}|${this.ticketId() ?? ''}`);
  /** Package or ticket whose links finished loading at least once. */
  private readonly loadedOwner = signal<string | null>(null);

  protected readonly rows = linkedSignal<{ owner: string; value: CodeLink[] | undefined; loading: boolean }, CodeLink[]>({
    source: () => ({
      owner: this.owner(),
      value: this.links.hasValue() ? this.links.value() : undefined,
      loading: this.links.isLoading(),
    }),
    computation: (current, previous) => {
      if (current.value) return current.value;
      const sameOwner = previous?.source.owner === current.owner;
      return current.loading && sameOwner ? previous.value : [];
    },
  });
  /** Skeleton only until the first links of a package or ticket arrive, not on every reload. */
  protected readonly initialLoading = computed(() => this.links.isLoading() && this.loadedOwner() !== this.owner());
  /** Links whose Bitbucket data can change (commits are immutable). */
  private readonly refreshableIds = computed(() => this.rows().filter((link) => link.kind !== 'commit').map((link) => link.id));
  protected readonly canRefresh = computed(() => this.refreshableIds().length > 0);

  protected readonly iconOf = codeRefIcon;
  protected readonly shortRef = shortRef;
  protected readonly stateSeverity = codeStateSeverity;
  protected readonly stateKey = codeStateKey;

  /** Ids already refreshed in this view, so a failing refresh is not retried in a loop. */
  private readonly refreshedIds = new Set<number>();

  constructor() {
    effect(() => {
      if (this.links.isLoading()) return;
      const owner = this.owner();
      untracked(() => this.loadedOwner.set(owner));
    });
    // Background refresh of stale pull requests and branches once Bitbucket is configured.
    effect(() => {
      const rows = this.rows();
      const configured = this.configured.hasValue() && this.configured.value();
      if (!configured) return;
      const stale = rows
        .filter((link) => link.kind !== 'commit')
        .filter((link) => Date.now() - link.syncedAt > CODE_LINK_STALE_MS && !this.refreshedIds.has(link.id))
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
      ticketProject: this.ticketProject(),
      workNodeId: this.workNodeId(),
    });
  }

  /** Opens the form on an existing link to edit its reference, ticket (if unfixed) or package. */
  protected editLink(link: CodeLink): void {
    this.formRequest.set({
      ticketId: this.ticketId(),
      ticketSubject: link.ticketSubject,
      ticketProject: link.ticketProject,
      workNodeId: this.workNodeId(),
      link,
    });
  }

  protected openSettings(): void {
    void this.router.navigate(['/dashboard/settings'], { queryParams: { tab: 'bitbucket' } });
  }

  protected onLinked(): void {
    this.links.reload();
  }

  protected async open(link: CodeLink): Promise<void> {
    if (!link.url) return;
    try {
      await openUrl(link.url);
    } catch {
      window.open(link.url, '_blank', 'noopener');
    }
  }

  /** Re-reads the given links (every pull request and branch by default) and merges the result. */
  protected async refresh(ids = this.refreshableIds(), notify = true): Promise<void> {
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

  protected confirmUnlink(link: CodeLink): void {
    this.confirmation.confirm({
      header: this.languageService.t('work.code.unlinkTitle'),
      message: this.languageService.t('work.code.unlinkConfirm', {
        ref: shortRef(link.kind, link.refId),
        ticket: link.ticketId,
      }),
      acceptLabel: this.languageService.t('work.code.unlink'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.unlink(link),
    });
  }

  private async unlink(link: CodeLink): Promise<void> {
    try {
      await this.api.unlink(link.id);
      this.links.update((rows) => rows?.filter((row) => row.id !== link.id));
    } catch (error) {
      this.api.notifyError('unlink', error);
    }
  }
}
