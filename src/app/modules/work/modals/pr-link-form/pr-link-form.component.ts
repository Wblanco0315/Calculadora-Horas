import { Component, computed, effect, inject, input, linkedSignal, output, resource, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputNumber } from 'primeng/inputnumber';
import { Select } from 'primeng/select';
import { AutoComplete, AutoCompleteCompleteEvent } from 'primeng/autocomplete';
import { Tag } from 'primeng/tag';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerGitBranch, tablerGitPullRequest, tablerLink, tablerLoader2, tablerTicket } from '@ng-icons/tabler-icons';
import { PrLink, PrLinkFormRequest } from '../../interfaces/pr-link.interface';
import { PrLinkApiService } from '../../services/pr-link-api.service';
import { WorkNodeState } from '../../services/work-node.state';
import { BitbucketApiService } from '../../../../core/services/bitbucket/bitbucket-api.service';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';
import { PullRequest } from '../../../../core/interfaces/bitbucket.interface';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { prStateSeverity } from '../../utils/pr-state.util';

/** Last workspace and repository used (`{ workspace, repoSlug }`), to start the next link there. */
const LAST_REPO_KEY = 'pocketproject_last_pr_repo';

interface LastRepository {
  workspace: string;
  repoSlug: string | null;
}

function readLastRepository(): LastRepository | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_REPO_KEY) ?? 'null');
    return value && typeof value.workspace === 'string' ? value : null;
  } catch {
    return null;
  }
}

function storeLastRepository(value: LastRepository): void {
  localStorage.setItem(LAST_REPO_KEY, JSON.stringify(value));
}

/** Ticket lookup when the ticket is typed (form opened from a package). */
type TicketLookup = 'idle' | 'loading' | 'found' | 'missing';

/**
 * Links a ticket to a Bitbucket pull request. Opened from a package (ticket typed, package fixed)
 * or from a ticket (ticket fixed, package optional). The workspace is picked first (the account can
 * access several), then the repository; PRs are searched per repository and those mentioning the
 * ticket number are offered as suggestions.
 */
@Component({
  selector: 'app-pr-link-form',
  standalone: true,
  imports: [FormsModule, Dialog, ButtonDirective, InputNumber, Select, AutoComplete, Tag, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ tablerGitBranch, tablerGitPullRequest, tablerLink, tablerLoader2, tablerTicket })],
  templateUrl: './pr-link-form.component.html',
})
export class PrLinkFormComponent {
  private readonly api = inject(PrLinkApiService);
  private readonly bitbucketApi = inject(BitbucketApiService);
  private readonly workPackageApi = inject(WorkPackageApiService);
  protected readonly workState = inject(WorkNodeState);

  /** Open request; the dialog is visible while it is set. */
  readonly request = input<PrLinkFormRequest | null>(null);
  readonly closed = output<void>();
  readonly linked = output<PrLink>();

  protected readonly ticketFixed = computed(() => this.request()?.ticketId != null);
  /** The package can only be chosen when the form is opened from a ticket. */
  protected readonly nodeSelectable = computed(() => this.ticketFixed() && !this.request()?.workNodeId);

  protected readonly ticketId = linkedSignal<number | null>(() => this.request()?.ticketId ?? null);
  protected readonly ticketSubject = linkedSignal<string | null>(() => this.request()?.ticketSubject ?? null);
  protected readonly ticketLookup = linkedSignal<TicketLookup>(() => (this.request()?.ticketId != null ? 'found' : 'idle'));
  protected readonly workNodeId = linkedSignal<string | null>(() => this.request()?.workNodeId ?? null);
  /** Starts on the last workspace and repository used. */
  protected readonly workspace = linkedSignal<PrLinkFormRequest | null, string | null>({
    source: this.request,
    computation: (request) => (request ? readLastRepository()?.workspace ?? null : null),
  });
  protected readonly repoSlug = linkedSignal<PrLinkFormRequest | null, string | null>({
    source: this.request,
    computation: (request) => (request ? readLastRepository()?.repoSlug ?? null : null),
  });
  protected readonly selectedPr = linkedSignal<PrLinkFormRequest | null, PullRequest | null>({
    source: this.request,
    computation: () => null,
  });
  protected readonly prResults = signal<PullRequest[]>([]);
  protected readonly isSaving = signal(false);

  protected readonly workspaces = resource({
    params: () => (this.request() ? true : undefined),
    loader: () => this.bitbucketApi.getWorkspaces(),
  });

  protected readonly workspaceOptions = computed(() =>
    (this.workspaces.hasValue() ? this.workspaces.value() : []).map((ws) => ({ label: ws.name, value: ws.slug }))
  );

  protected readonly repositories = resource({
    params: () => {
      // Waits for the workspace list, so a failed login reports one error instead of two.
      const workspace = this.workspace();
      return this.request() && workspace && this.workspaces.hasValue() ? { workspace } : undefined;
    },
    loader: ({ params }) => this.bitbucketApi.getRepositories(params.workspace),
  });

  protected readonly repositoryOptions = computed(() =>
    (this.repositories.hasValue() ? this.repositories.value() : []).map((repo) => ({ label: repo.name, value: repo.slug }))
  );

  /** PRs of the chosen repo that mention the ticket number and are not linked yet. */
  protected readonly suggestions = resource({
    params: () => {
      const ticketId = this.ticketId();
      const workspace = this.workspace();
      const repoSlug = this.repoSlug();
      return this.request() && ticketId && workspace && repoSlug && this.ticketLookup() === 'found'
        ? { ticketId, workspace, repoSlug }
        : undefined;
    },
    loader: ({ params }) => this.bitbucketApi.getSuggestions(params.ticketId, params.workspace, params.repoSlug),
  });

  /** Packages as `Parent / Child` paths for the optional package selector. */
  protected readonly packageOptions = computed(() =>
    this.workState
      .tree()
      .nodes.filter((node) => !node.archived)
      .map((node) => ({
        value: node.id,
        label: [...this.workState.ancestorsOf(node), node].map((n) => n.name).join(' / '),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  );

  protected readonly canSave = computed(
    () =>
      !!this.ticketId() &&
      this.ticketLookup() === 'found' &&
      !!this.workspace() &&
      !!this.repoSlug() &&
      !!this.selectedPr() &&
      !this.isSaving()
  );

  protected readonly stateSeverity = prStateSeverity;

  constructor() {
    // The package list comes from the work tree, which is only loaded by the Paquetes page.
    effect(() => {
      if (this.nodeSelectable() && this.workState.isAvailable && !this.workState.isLoaded()) {
        void this.workState.load();
      }
    });
    // Keep the remembered workspace only if the account still has it; a single one is picked.
    effect(() => {
      if (!this.workspaces.hasValue()) return;
      const available = this.workspaces.value();
      const current = untracked(this.workspace);
      if (current && available.some((ws) => ws.slug === current)) return;
      untracked(() => this.onWorkspaceChange(available.length === 1 ? available[0].slug : null));
    });
    effect(() => {
      const error = this.workspaces.error();
      if (error) this.api.notifyError('workspaces', error);
    });
    effect(() => {
      const error = this.repositories.error();
      if (error) this.api.notifyError('repositories', error);
    });
    // Suggestions are a convenience: a failure is only logged.
    effect(() => {
      const error = this.suggestions.error();
      if (error) this.api.logError('suggestions', error);
    });
  }

  protected close(): void {
    this.prResults.set([]);
    this.closed.emit();
  }

  protected onTicketChange(value: number | null): void {
    this.ticketId.set(value);
    this.ticketSubject.set(null);
    this.ticketLookup.set('idle');
    this.selectedPr.set(null);
  }

  /** Validates the typed ticket against OpenProject and keeps its subject. */
  protected async lookupTicket(): Promise<void> {
    const id = this.ticketId();
    if (this.ticketFixed() || !id || this.ticketLookup() === 'loading') return;
    this.ticketLookup.set('loading');
    try {
      const info = await this.workPackageApi.getTicketInfo(String(id));
      if (this.ticketId() !== id) return;
      this.ticketSubject.set(info.subject ?? null);
      this.ticketLookup.set(info.success ? 'found' : 'missing');
    } catch {
      if (this.ticketId() === id) this.ticketLookup.set('missing');
    }
  }

  protected onWorkspaceChange(workspace: string | null): void {
    if (workspace === this.workspace()) return;
    this.workspace.set(workspace);
    this.onRepoChange(null);
  }

  protected onRepoChange(slug: string | null): void {
    this.repoSlug.set(slug);
    this.selectedPr.set(null);
    this.prResults.set([]);
    const workspace = this.workspace();
    if (workspace) storeLastRepository({ workspace, repoSlug: slug });
  }

  protected async searchPullRequests(event: AutoCompleteCompleteEvent): Promise<void> {
    const workspace = this.workspace();
    const repoSlug = this.repoSlug();
    if (!workspace || !repoSlug) return;
    try {
      this.prResults.set(await this.bitbucketApi.searchPullRequests(workspace, repoSlug, event.query ?? ''));
    } catch (error) {
      this.prResults.set([]);
      this.api.notifyError('search', error);
    }
  }

  protected async save(): Promise<void> {
    const ticketId = this.ticketId();
    const workspace = this.workspace();
    const repoSlug = this.repoSlug();
    const pr = this.selectedPr();
    if (!this.canSave() || !ticketId || !workspace || !repoSlug || !pr) return;
    this.isSaving.set(true);
    try {
      const link = await this.api.link({
        ticketId,
        ticketSubject: this.ticketSubject(),
        workspace,
        repoSlug,
        prId: pr.id,
        workNodeId: this.workNodeId(),
      });
      this.linked.emit(link);
      this.close();
    } catch (error) {
      this.api.notifyError('link', error);
    } finally {
      this.isSaving.set(false);
    }
  }
}
